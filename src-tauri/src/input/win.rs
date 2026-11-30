//! Win32 read-only global keyboard & mouse low-level hook implementation.
//!
//! Architecture:
//! - Dedicated hook thread (`dorami-input-windows`) owns `WH_KEYBOARD_LL`, `WH_MOUSE_LL`,
//!   optional `SetWinEventHook` focus hooks, and a Win32 `GetMessageW` loop.
//! - Hook callbacks are strictly read-only (always return `CallNextHookEx` unmodified)
//!   and never perform IPC, file I/O, or blocking Win32 calls.
//! - Dedicated 60 Hz coalescing emitter thread (`dorami-input-emitter`) sleeps on a `Condvar`
//!   when idle (0% idle CPU), batches bursts to <= 60 Hz `app.emit("pet-input", feed)`,
//!   and runs best-effort native `ES_PASSWORD` detection off the hook thread.

use crate::diag::DiagLogger;
use crate::input::state::{unix_now_ms, InputFeed, InputState};
use crate::ipc::EVENT_PET_INPUT;
use crate::tray::MAIN_WINDOW_LABEL;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "windows")]
use crate::input::keymap::{
    vk_to_code, CODE_MOUSE_LEFT, CODE_MOUSE_MIDDLE, CODE_MOUSE_RIGHT, CODE_WHEEL_DOWN,
    CODE_WHEEL_UP,
};

/// 60 Hz coalescing interval (~16.67 ms).
const EMIT_INTERVAL: Duration = Duration::from_micros(16_667);

/// Minimum interval between best-effort password-box inspections.
const PRIVACY_CHECK_MIN_INTERVAL: Duration = Duration::from_millis(100);

struct SharedInput {
    state: Mutex<InputState>,
    cv: Condvar,
    stop: AtomicBool,
    privacy_check_needed: AtomicBool,
    hook_thread_id: AtomicU32,
}

impl SharedInput {
    fn new(initial_privacy: bool, initial_paused: bool) -> Self {
        Self {
            state: Mutex::new(InputState::new(initial_privacy, initial_paused)),
            cv: Condvar::new(),
            stop: AtomicBool::new(false),
            privacy_check_needed: AtomicBool::new(true),
            hook_thread_id: AtomicU32::new(0),
        }
    }

    fn notify(&self) {
        self.cv.notify_one();
    }
}

#[cfg(target_os = "windows")]
static HOOK_SHARED: RwLock<Option<Arc<SharedInput>>> = RwLock::new(None);

pub struct InputHookHandle {
    shared: Arc<SharedInput>,
    hook_thread: Mutex<Option<JoinHandle<()>>>,
    emitter_thread: Mutex<Option<JoinHandle<()>>>,
    diag: Arc<DiagLogger>,
}

impl InputHookHandle {
    pub fn start(
        app: AppHandle,
        diag: Arc<DiagLogger>,
        initial_privacy: bool,
        initial_paused: bool,
    ) -> Self {
        let shared = Arc::new(SharedInput::new(initial_privacy, initial_paused));

        #[cfg(target_os = "windows")]
        let hook_thread = {
            if let Ok(mut slot) = HOOK_SHARED.write() {
                *slot = Some(Arc::clone(&shared));
            }

            let (ready_tx, ready_rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);
            let shared_for_hook = Arc::clone(&shared);
            let diag_for_hook = Arc::clone(&diag);

            let join = thread::Builder::new()
                .name("dorami-input-windows".to_string())
                .spawn(move || {
                    run_win32_hook_thread(shared_for_hook, diag_for_hook, ready_tx);
                })
                .ok();

            if join.is_some() {
                match ready_rx.recv_timeout(Duration::from_secs(3)) {
                    Ok(Ok(())) => {
                        let mut st = shared.state.lock().unwrap_or_else(|e| e.into_inner());
                        st.set_listener_running(true);
                        diag.log("input: win32 read-only LL hooks installed (best-effort native ES_PASSWORD detection enabled; browser/UWP/elevated password fields unsupported)");
                    }
                    Ok(Err(err)) => {
                        diag.log(&format!("input: win32 hook startup failed: {err}"));
                    }
                    Err(_) => {
                        diag.log("input: win32 hook startup timed out");
                    }
                }
            } else {
                diag.log("input: failed to spawn dorami-input-windows thread");
            }
            join
        };

        #[cfg(not(target_os = "windows"))]
        let hook_thread = {
            diag.log("input: global hooks unsupported on non-Windows target");
            None
        };

        let shared_for_emitter = Arc::clone(&shared);
        let diag_for_emitter = Arc::clone(&diag);
        let app_for_emitter = app.clone();
        let emitter_thread = thread::Builder::new()
            .name("dorami-input-emitter".to_string())
            .spawn(move || {
                run_emitter_thread(app_for_emitter, shared_for_emitter, diag_for_emitter);
            })
            .ok();

        let handle = Self {
            shared,
            hook_thread: Mutex::new(hook_thread),
            emitter_thread: Mutex::new(emitter_thread),
            diag,
        };
        handle.refresh_window_metrics(&app);
        handle
    }

    pub fn is_running(&self) -> bool {
        self.shared
            .state
            .lock()
            .map(|s| s.is_listener_running())
            .unwrap_or(false)
    }

    pub fn snapshot(&self) -> InputFeed {
        let now_ms = unix_now_ms();
        let st = self.shared.state.lock().unwrap_or_else(|e| e.into_inner());
        st.snapshot(now_ms)
    }

    pub fn update_settings(&self, privacy_mode: bool, paused: bool) {
        let changed = {
            let mut st = self.shared.state.lock().unwrap_or_else(|e| e.into_inner());
            st.set_settings(privacy_mode, paused)
        };
        if changed {
            self.shared.notify();
        }
    }

    pub fn update_window_metrics(&self, origin_x: i32, origin_y: i32, scale_factor: f64) {
        let changed = {
            let mut st = self.shared.state.lock().unwrap_or_else(|e| e.into_inner());
            st.set_window_metrics(origin_x, origin_y, scale_factor)
        };
        if changed {
            self.shared.notify();
        }
    }

    pub fn refresh_window_metrics(&self, app: &AppHandle) {
        if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            if let (Ok(inner), Ok(scale)) = (win.inner_position(), win.scale_factor()) {
                self.update_window_metrics(inner.x, inner.y, scale);
            }
        }
    }

    pub fn stop(&self) {
        if self.shared.stop.swap(true, Ordering::SeqCst) {
            return;
        }

        self.shared.notify();

        #[cfg(target_os = "windows")]
        {
            let tid = self.shared.hook_thread_id.load(Ordering::Acquire);
            if tid != 0 {
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(
                        tid,
                        windows_sys::Win32::UI::WindowsAndMessaging::WM_QUIT,
                        0,
                        0,
                    );
                }
            }
        }

        if let Ok(mut guard) = self.hook_thread.lock() {
            if let Some(join) = guard.take() {
                let _ = join.join();
            }
        }

        if let Ok(mut guard) = self.emitter_thread.lock() {
            if let Some(join) = guard.take() {
                let _ = join.join();
            }
        }

        {
            let mut st = self.shared.state.lock().unwrap_or_else(|e| e.into_inner());
            st.set_listener_running(false);
        }
        self.diag.log("input: win32 hooks stopped cleanly");
    }
}

impl Drop for InputHookHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run_emitter_thread(app: AppHandle, shared: Arc<SharedInput>, diag: Arc<DiagLogger>) {
    let mut last_emit = Instant::now() - EMIT_INTERVAL;
    let mut last_privacy_check = Instant::now() - PRIVACY_CHECK_MIN_INTERVAL;

    loop {
        if shared.stop.load(Ordering::Acquire) {
            break;
        }

        // Perform best-effort native password-box inspection outside the hook thread & mutex.
        if shared.privacy_check_needed.load(Ordering::Acquire)
            && last_privacy_check.elapsed() >= PRIVACY_CHECK_MIN_INTERVAL
        {
            shared.privacy_check_needed.store(false, Ordering::Release);
            last_privacy_check = Instant::now();
            let detected = detect_password_input_focus();
            let transitioned = {
                let mut st = shared.state.lock().unwrap_or_else(|e| e.into_inner());
                st.set_system_privacy(detected)
            };
            if transitioned {
                diag.log(&format!("input: systemPrivacy -> {detected}"));
            }
        }

        let maybe_feed = {
            let mut st = shared.state.lock().unwrap_or_else(|e| e.into_inner());
            let now_ms = unix_now_ms();
            st.expire_typing_if_needed(now_ms);

            if st.is_dirty() {
                while st.is_dirty()
                    && last_emit.elapsed() < EMIT_INTERVAL
                    && !shared.stop.load(Ordering::Acquire)
                {
                    let wait_for = EMIT_INTERVAL.saturating_sub(last_emit.elapsed());
                    let (st2, _) = shared
                        .cv
                        .wait_timeout(st, wait_for)
                        .unwrap_or_else(|e| e.into_inner());
                    st = st2;
                }
                if shared.stop.load(Ordering::Acquire) {
                    break;
                }
                let now_ms2 = unix_now_ms();
                st.expire_typing_if_needed(now_ms2);
                if st.is_dirty() {
                    st.clear_dirty();
                    Some(st.snapshot(now_ms2))
                } else {
                    None
                }
            } else if shared.privacy_check_needed.load(Ordering::Acquire) {
                let wait_for = PRIVACY_CHECK_MIN_INTERVAL
                    .saturating_sub(last_privacy_check.elapsed())
                    .max(Duration::from_millis(5));
                drop(shared.cv.wait_timeout(st, wait_for));
                None
            } else if let Some(remaining_ms) = st.typing_active_remaining_ms(now_ms) {
                drop(
                    shared
                        .cv
                        .wait_timeout(st, Duration::from_millis(remaining_ms.saturating_add(5))),
                );
                None
            } else {
                // Deep idle: 0% CPU until the next hook or focus event notifies the condvar.
                drop(shared.cv.wait(st));
                None
            }
        };

        if let Some(feed) = maybe_feed {
            last_emit = Instant::now();
            let _ = app.emit(EVENT_PET_INPUT, &feed);
        }
    }
}

#[cfg(target_os = "windows")]
fn run_win32_hook_thread(
    shared: Arc<SharedInput>,
    diag: Arc<DiagLogger>,
    ready_tx: std::sync::mpsc::SyncSender<Result<(), String>>,
) {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, EVENT_OBJECT_FOCUS, EVENT_SYSTEM_FOREGROUND, GetCursorPos, GetMessageW,
        MSG, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx, WH_KEYBOARD_LL, WH_MOUSE_LL,
        WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS,
    };

    unsafe {
        let tid = GetCurrentThreadId();
        shared.hook_thread_id.store(tid, Ordering::Release);

        let hmod = GetModuleHandleW(std::ptr::null());
        let kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook_proc), hmod, 0);
        if kb_hook.is_null() {
            clear_global_hook_state();
            let _ = ready_tx.send(Err("SetWindowsHookExW(WH_KEYBOARD_LL) returned null".into()));
            return;
        }

        let mouse_hook = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook_proc), hmod, 0);
        if mouse_hook.is_null() {
            UnhookWindowsHookEx(kb_hook);
            clear_global_hook_state();
            let _ = ready_tx.send(Err("SetWindowsHookExW(WH_MOUSE_LL) returned null".into()));
            return;
        }

        // Event-driven focus/foreground hooks for 0%-idle-CPU best-effort password-field detection.
        let fg_event_hook: HWINEVENTHOOK = SetWinEventHook(
            EVENT_SYSTEM_FOREGROUND,
            EVENT_SYSTEM_FOREGROUND,
            std::ptr::null_mut(),
            Some(win_event_proc),
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        let focus_event_hook: HWINEVENTHOOK = SetWinEventHook(
            EVENT_OBJECT_FOCUS,
            EVENT_OBJECT_FOCUS,
            std::ptr::null_mut(),
            Some(win_event_proc),
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        );
        if fg_event_hook.is_null() || focus_event_hook.is_null() {
            diag.log("input: SetWinEventHook partially unavailable; falling back to input-triggered ES_PASSWORD checks");
        }

        // Seed initial cursor position so get_state() has valid coordinates immediately.
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) != 0 {
            if let Ok(mut st) = shared.state.lock() {
                st.on_mouse_move(pt.x, pt.y);
            }
            shared.notify();
        }

        let _ = ready_tx.send(Ok(()));

        // Standard Win32 message loop required for WH_KEYBOARD_LL / WH_MOUSE_LL / WinEvent delivery.
        let mut msg: MSG = std::mem::zeroed();
        while !shared.stop.load(Ordering::Acquire) {
            let ret = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
            if ret <= 0 {
                break;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        if !focus_event_hook.is_null() {
            UnhookWinEvent(focus_event_hook);
        }
        if !fg_event_hook.is_null() {
            UnhookWinEvent(fg_event_hook);
        }
        UnhookWindowsHookEx(mouse_hook);
        UnhookWindowsHookEx(kb_hook);
        clear_global_hook_state();
        shared.hook_thread_id.store(0, Ordering::Release);
    }
}

#[cfg(target_os = "windows")]
fn clear_global_hook_state() {
    if let Ok(mut slot) = HOOK_SHARED.write() {
        *slot = None;
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn keyboard_hook_proc(
    ncode: i32,
    wparam: windows_sys::Win32::Foundation::WPARAM,
    lparam: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    if ncode >= 0 && lparam != 0 {
        let _ = std::panic::catch_unwind(|| {
            let info = &*(lparam as *const KBDLLHOOKSTRUCT);
            let msg = wparam as u32;
            let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
            let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

            if is_down || is_up {
                if let Some(code) = vk_to_code(info.vkCode, info.scanCode, info.flags) {
                    if let Ok(guard) = HOOK_SHARED.read() {
                        if let Some(shared) = guard.as_ref() {
                            let now_ms = unix_now_ms();
                            let changed = if let Ok(mut st) = shared.state.lock() {
                                if is_down {
                                    shared.privacy_check_needed.store(true, Ordering::Release);
                                    st.on_key_down(code, now_ms)
                                } else {
                                    st.on_key_up(code)
                                }
                            } else {
                                false
                            };
                            if changed {
                                shared.notify();
                            }
                        }
                    }
                }
            }
        });
    }

    // Read-only invariant: ALWAYS pass unmodified to the next hook in the chain.
    CallNextHookEx(std::ptr::null_mut(), ncode, wparam, lparam)
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn mouse_hook_proc(
    ncode: i32,
    wparam: windows_sys::Win32::Foundation::WPARAM,
    lparam: windows_sys::Win32::Foundation::LPARAM,
) -> windows_sys::Win32::Foundation::LRESULT {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, MSLLHOOKSTRUCT, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN,
        WM_MBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP,
    };

    if ncode >= 0 && lparam != 0 {
        let _ = std::panic::catch_unwind(|| {
            let info = &*(lparam as *const MSLLHOOKSTRUCT);
            let msg = wparam as u32;

            if let Ok(guard) = HOOK_SHARED.read() {
                if let Some(shared) = guard.as_ref() {
                    let changed = if let Ok(mut st) = shared.state.lock() {
                        match msg {
                            WM_MOUSEMOVE => st.on_mouse_move(info.pt.x, info.pt.y),
                            WM_LBUTTONDOWN => {
                                shared.privacy_check_needed.store(true, Ordering::Release);
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let clicked = st.on_mouse_button_down(CODE_MOUSE_LEFT, unix_now_ms());
                                moved || clicked
                            }
                            WM_LBUTTONUP => {
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let released = st.on_mouse_button_up(CODE_MOUSE_LEFT);
                                moved || released
                            }
                            WM_RBUTTONDOWN => {
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let clicked = st.on_mouse_button_down(CODE_MOUSE_RIGHT, unix_now_ms());
                                moved || clicked
                            }
                            WM_RBUTTONUP => {
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let released = st.on_mouse_button_up(CODE_MOUSE_RIGHT);
                                moved || released
                            }
                            WM_MBUTTONDOWN => {
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let clicked = st.on_mouse_button_down(CODE_MOUSE_MIDDLE, unix_now_ms());
                                moved || clicked
                            }
                            WM_MBUTTONUP => {
                                let moved = st.on_mouse_move(info.pt.x, info.pt.y);
                                let released = st.on_mouse_button_up(CODE_MOUSE_MIDDLE);
                                moved || released
                            }
                            WM_MOUSEWHEEL => {
                                let delta = ((info.mouseData >> 16) & 0xFFFF) as u16 as i16;
                                if delta > 0 {
                                    st.on_mouse_wheel(CODE_WHEEL_UP, unix_now_ms())
                                } else if delta < 0 {
                                    st.on_mouse_wheel(CODE_WHEEL_DOWN, unix_now_ms())
                                } else {
                                    false
                                }
                            }
                            _ => false,
                        }
                    } else {
                        false
                    };
                    if changed {
                        shared.notify();
                    }
                }
            }
        });
    }

    // Read-only invariant: ALWAYS pass unmodified to the next hook in the chain.
    CallNextHookEx(std::ptr::null_mut(), ncode, wparam, lparam)
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn win_event_proc(
    _hook: windows_sys::Win32::UI::Accessibility::HWINEVENTHOOK,
    _event: u32,
    _hwnd: windows_sys::Win32::Foundation::HWND,
    _id_object: i32,
    _id_child: i32,
    _event_thread: u32,
    _event_time: u32,
) {
    let _ = std::panic::catch_unwind(|| {
        if let Ok(guard) = HOOK_SHARED.read() {
            if let Some(shared) = guard.as_ref() {
                shared.privacy_check_needed.store(true, Ordering::Release);
                shared.notify();
            }
        }
    });
}

/// Best-effort native Windows password input detection (`ES_PASSWORD` / `EM_GETPASSWORDCHAR`).
///
/// Only inspects native Win32 Edit/RichEdit controls (by class name) to avoid false positives
/// on non-Edit windows where style bit `0x0020` has unrelated meanings. Browser/UWP/elevated
/// password fields cannot be read via Win32 Edit styles and truthfully return `false`.
#[cfg(target_os = "windows")]
fn detect_password_input_focus() -> bool {
    use windows_sys::Win32::UI::Controls::EM_GETPASSWORDCHAR;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        ES_PASSWORD, GUITHREADINFO, GWL_STYLE, GetClassNameW, GetForegroundWindow,
        GetGUIThreadInfo, GetWindowLongW, GetWindowThreadProcessId, SMTO_ABORTIFHUNG, SMTO_BLOCK,
        SendMessageTimeoutW,
    };

    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return false;
        }
        let fg_tid = GetWindowThreadProcessId(fg, std::ptr::null_mut());
        if fg_tid == 0 {
            return false;
        }

        let mut gui: GUITHREADINFO = std::mem::zeroed();
        gui.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        let target = if GetGUIThreadInfo(fg_tid, &mut gui) != 0 && !gui.hwndFocus.is_null() {
            gui.hwndFocus
        } else {
            fg
        };

        let mut class_buf = [0u16; 256];
        let len = GetClassNameW(target, class_buf.as_mut_ptr(), class_buf.len() as i32);
        if len <= 0 {
            return false;
        }
        let class_name = String::from_utf16_lossy(&class_buf[..len as usize]).to_ascii_lowercase();
        if !class_name.contains("edit") {
            return false;
        }

        let style = GetWindowLongW(target, GWL_STYLE) as u32;
        if (style & (ES_PASSWORD as u32)) != 0 {
            return true;
        }

        let mut pass_char: usize = 0;
        let ok = SendMessageTimeoutW(
            target,
            EM_GETPASSWORDCHAR,
            0,
            0,
            SMTO_ABORTIFHUNG | SMTO_BLOCK,
            15,
            &mut pass_char,
        );
        ok != 0 && pass_char != 0
    }
}

#[cfg(not(target_os = "windows"))]
fn detect_password_input_focus() -> bool {
    false
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::*;
    use crate::input::state::InputCursor;
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        KBDLLHOOKSTRUCT, MSLLHOOKSTRUCT, PostThreadMessageW, WM_KEYDOWN, WM_KEYUP,
        WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_QUIT,
    };

    #[test]
    fn win32_hook_procs_normalize_keys_mouse_and_wheel() {
        let shared = Arc::new(SharedInput::new(false, false));
        {
            let mut st = shared.state.lock().unwrap();
            st.set_listener_running(true);
            st.set_window_metrics(3140, 1197, 2.0);
        }
        {
            let mut slot = HOOK_SHARED.write().unwrap();
            *slot = Some(Arc::clone(&shared));
        }

        unsafe {
            let mut k_down = KBDLLHOOKSTRUCT {
                vkCode: 0x41, // KeyA
                scanCode: 0x1E,
                flags: 0,
                time: 0,
                dwExtraInfo: 0,
            };
            keyboard_hook_proc(0, WM_KEYDOWN as usize, (&mut k_down as *mut _) as isize);
            // Repeat keydown while held must NOT add duplicate pulse
            keyboard_hook_proc(0, WM_KEYDOWN as usize, (&mut k_down as *mut _) as isize);

            let held = shared.state.lock().unwrap().snapshot(unix_now_ms());
            assert_eq!(held.keys, vec!["KeyA"]);
            assert_eq!(held.pulses.len(), 1);
            assert_eq!(held.pulses[0].code, "KeyA");

            keyboard_hook_proc(0, WM_KEYUP as usize, (&mut k_down as *mut _) as isize);

            let mut m_move = MSLLHOOKSTRUCT {
                pt: POINT { x: 1280, y: 1597 },
                mouseData: 0,
                flags: 0,
                time: 0,
                dwExtraInfo: 0,
            };
            mouse_hook_proc(0, WM_MOUSEMOVE as usize, (&mut m_move as *mut _) as isize);
            mouse_hook_proc(0, WM_LBUTTONDOWN as usize, (&mut m_move as *mut _) as isize);

            let clicked = shared.state.lock().unwrap().snapshot(unix_now_ms());
            assert!(clicked.keys.is_empty());
            assert_eq!(clicked.buttons, vec!["MouseLeft"]);
            assert_eq!(clicked.cursor, InputCursor { x: -930.0, y: 200.0 });

            mouse_hook_proc(0, WM_LBUTTONUP as usize, (&mut m_move as *mut _) as isize);

            let mut w_up = MSLLHOOKSTRUCT {
                pt: POINT { x: 1280, y: 1597 },
                mouseData: (120i16 as u16 as u32) << 16,
                flags: 0,
                time: 0,
                dwExtraInfo: 0,
            };
            let mut w_dn = MSLLHOOKSTRUCT {
                pt: POINT { x: 1280, y: 1597 },
                mouseData: ((-120i16) as u16 as u32) << 16,
                flags: 0,
                time: 0,
                dwExtraInfo: 0,
            };
            mouse_hook_proc(0, WM_MOUSEWHEEL as usize, (&mut w_up as *mut _) as isize);
            mouse_hook_proc(0, WM_MOUSEWHEEL as usize, (&mut w_dn as *mut _) as isize);

            let final_snap = shared.state.lock().unwrap().snapshot(unix_now_ms());
            assert!(final_snap.buttons.is_empty());
            let codes: Vec<&str> = final_snap.pulses.iter().map(|p| p.code.as_str()).collect();
            assert_eq!(codes, vec!["KeyA", "MouseLeft", "WheelUp", "WheelDown"]);
        }

        clear_global_hook_state();
    }

    #[test]
    fn win32_hook_thread_installs_and_unhooks_cleanly() {
        let shared = Arc::new(SharedInput::new(false, false));
        let diag_path = std::env::temp_dir().join(format!(
            "dorami-hook-test-{}.log",
            std::process::id()
        ));
        let diag = Arc::new(DiagLogger::new(diag_path.clone()));
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let shared_clone = Arc::clone(&shared);

        let join = thread::spawn(move || {
            run_win32_hook_thread(shared_clone, diag, tx);
        });

        let ready = rx.recv_timeout(Duration::from_secs(3)).expect("hook thread response");
        assert!(ready.is_ok(), "hooks failed: {ready:?}");

        let tid = shared.hook_thread_id.load(Ordering::Acquire);
        assert_ne!(tid, 0);

        shared.stop.store(true, Ordering::Release);
        unsafe {
            PostThreadMessageW(tid, WM_QUIT, 0, 0);
        }
        join.join().expect("hook thread exited cleanly");
        assert_eq!(shared.hook_thread_id.load(Ordering::Acquire), 0);
        let _ = std::fs::remove_file(diag_path);
    }
}
