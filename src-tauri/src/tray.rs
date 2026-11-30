use crate::config::SavedPosition;
use crate::ipc::{
    AppState, PanelStatusEvent, PetActionEvent, EVENT_PANEL_STATUS, EVENT_PET_ACTION,
    EVENT_PET_SETTINGS,
};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, PhysicalPosition,
    Position, Size, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry,
};

pub const TRAY_ID: &str = "dorami-tray";
pub const TRAY_TOOLTIP: &str = "Dorami Pet — 键鼠桌面伙伴";

pub const MENU_VISIBILITY: &str = "visibility";
pub const MENU_SETTINGS: &str = "settings";
pub const MENU_PAUSE: &str = "pause";
pub const MENU_PRIVACY: &str = "privacy";
pub const MENU_CLICKTHROUGH: &str = "clickthrough";
pub const MENU_RESET: &str = "reset";
pub const MENU_QUIT: &str = "quit";

pub const MAIN_WINDOW_LABEL: &str = "main";
pub const SETTINGS_WINDOW_LABEL: &str = "settings";

/// Logical stage dimensions (CSS px). Never multiply by devicePixelRatio in Rust.
pub const DEFAULT_PET_WIDTH: f64 = 564.0;
pub const DEFAULT_PET_HEIGHT: f64 = 480.0;

pub const SETTINGS_WIDTH: f64 = 760.0;
pub const SETTINGS_HEIGHT: f64 = 596.0;
pub const SETTINGS_MIN_WIDTH: f64 = 340.0;
pub const SETTINGS_MIN_HEIGHT: f64 = 260.0;

static SETTINGS_CREATING: AtomicBool = AtomicBool::new(false);

struct SettingsCreatingGuard;

impl SettingsCreatingGuard {
    fn try_acquire() -> Option<Self> {
        SETTINGS_CREATING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()
            .map(|_| Self)
    }
}

impl Drop for SettingsCreatingGuard {
    fn drop(&mut self) {
        SETTINGS_CREATING.store(false, Ordering::Release);
    }
}

#[cfg(target_os = "windows")]
pub fn compute_pet_exstyle(current: u32, click_through: bool) -> u32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    };

    let mut desired =
        (current | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
    if click_through {
        desired |= WS_EX_TRANSPARENT;
    } else {
        desired &= !WS_EX_TRANSPARENT;
    }
    desired
}

/// Applies and preserves the Win32 extended styles for the transparent pet overlay:
/// always keeps `WS_EX_LAYERED`, `WS_EX_NOACTIVATE`, and `WS_EX_TOOLWINDOW` (clearing
/// `WS_EX_APPWINDOW`), and toggles `WS_EX_TRANSPARENT` without ever stripping `WS_EX_LAYERED`.
pub fn apply_pet_window_exstyle(win: &WebviewWindow, click_through: bool) -> Result<u32, String> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW, WS_EX_LAYERED,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };

        let hwnd = win
            .hwnd()
            .map_err(|e| format!("failed to get pet window HWND: {e}"))?;
        let raw = hwnd.0 as HWND;
        let current = unsafe { GetWindowLongW(raw, GWL_EXSTYLE) } as u32;
        let desired = compute_pet_exstyle(current, click_through);

        if desired != current {
            let structural_change = ((current ^ desired)
                & (WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_APPWINDOW | WS_EX_NOACTIVATE))
                != 0;
            unsafe {
                SetWindowLongW(raw, GWL_EXSTYLE, desired as i32);
                if structural_change {
                    SetWindowPos(
                        raw,
                        std::ptr::null_mut(),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE
                            | SWP_NOSIZE
                            | SWP_NOZORDER
                            | SWP_NOACTIVATE
                            | SWP_FRAMECHANGED,
                    );
                }
            }
        }
        Ok(unsafe { GetWindowLongW(raw, GWL_EXSTYLE) } as u32)
    }
    #[cfg(not(target_os = "windows"))]
    {
        win.set_ignore_cursor_events(click_through)
            .map_err(|e| format!("set_ignore_cursor_events failed: {e}"))?;
        Ok(0)
    }
}

pub fn show_pet_window_noactivate(win: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};

        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                ShowWindow(hwnd.0 as HWND, SW_SHOWNOACTIVATE);
            }
            return Ok(());
        }
    }
    win.show()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LogicalRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy)]
struct MonitorLogicalInfo {
    work_area: LogicalRect,
    scale_factor: f64,
}

pub fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let visibility_item =
        MenuItem::with_id(app, MENU_VISIBILITY, "显示 / 隐藏桌宠", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, MENU_SETTINGS, "设置…", true, None::<&str>)?;
    let pause_item = MenuItem::with_id(app, MENU_PAUSE, "切换暂停 / 恢复", true, None::<&str>)?;
    let privacy_item = MenuItem::with_id(app, MENU_PRIVACY, "切换隐私模式", true, None::<&str>)?;
    let clickthrough_item =
        MenuItem::with_id(app, MENU_CLICKTHROUGH, "切换完全穿透", true, None::<&str>)?;
    let reset_item = MenuItem::with_id(app, MENU_RESET, "重置桌宠位置", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "退出 Dorami Pet", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &visibility_item,
            &settings_item,
            &pause_item,
            &privacy_item,
            &clickthrough_item,
            &reset_item,
            &sep,
            &quit_item,
        ],
    )
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_tray_menu(app)?;

    // NOTE: Do NOT attach `.on_menu_event` here because `tauri::Builder::on_menu_event`
    // already receives all tray and popup menu events (attaching both fires twice).
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(TRAY_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Err(err) = show_and_focus_pet(app) {
                    app.state::<AppState>()
                        .diag
                        .log(&format!("tray left-click show_and_focus_pet error: {err}"));
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

pub fn handle_menu_action(app: &AppHandle, id: &str) {
    match id {
        MENU_VISIBILITY => {
            if let Err(err) = toggle_pet_visibility(app, None) {
                app.state::<AppState>()
                    .diag
                    .log(&format!("menu visibility error: {err}"));
            }
        }
        MENU_SETTINGS => {
            // Spawn off the synchronous `on_menu_event` callback so Tauri's
            // `menu.global_event_listeners` mutex is released before WebView2
            // pumps Win32 messages during window creation.
            let app_handle = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(err) = open_or_focus_settings_window(&app_handle) {
                    app_handle
                        .state::<AppState>()
                        .diag
                        .log(&format!("menu open_settings error: {err}"));
                }
            });
        }
        MENU_PAUSE => {
            toggle_bool_setting(app, |s| s.paused = !s.paused);
        }
        MENU_PRIVACY => {
            toggle_bool_setting(app, |s| s.privacy_mode = !s.privacy_mode);
        }
        MENU_CLICKTHROUGH => {
            toggle_bool_setting(app, |s| s.click_through = !s.click_through);
        }
        MENU_RESET => {
            if let Err(err) = reset_pet_position(app) {
                app.state::<AppState>()
                    .diag
                    .log(&format!("menu reset_position error: {err}"));
            }
        }
        MENU_QUIT => {
            let state = app.state::<AppState>();
            state.diag.log("tray quit requested");
            state.shutdown();
            app.exit(0);
        }
        _ => {}
    }
}

fn toggle_bool_setting<F: FnOnce(&mut crate::config::Settings)>(app: &AppHandle, mutate: F) {
    let state = app.state::<AppState>();
    let updated = {
        let mut guard = state.runtime.lock().unwrap_or_else(|e| e.into_inner());
        mutate(&mut guard.stored.settings);
        let _ = state.config_store.save(&guard.stored);
        guard.stored.settings.clone()
    };

    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.set_always_on_top(updated.always_on_top);
        let _ = apply_pet_window_exstyle(&win, updated.click_through);
    }
    state
        .input_hook
        .update_settings(updated.privacy_mode, updated.paused);
    state.mark_hit_state_dirty();

    let _ = app.emit(EVENT_PET_SETTINGS, &updated);
    emit_panel_status(app);
}

pub fn show_and_focus_pet(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<AppState>();
    state.set_pet_hidden_flag(false);
    state.set_fullscreen_suppressed(false);
    apply_effective_visibility(app)?;

    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.unminimize();
        let _ = apply_pet_window_exstyle(&win, state.click_through());
        let _ = show_pet_window_noactivate(&win);
        let always_on_top = state.always_on_top();
        let _ = win.set_always_on_top(always_on_top);
    }
    Ok(())
}

pub fn toggle_pet_visibility(app: &AppHandle, target_hidden: Option<bool>) -> tauri::Result<bool> {
    let state = app.state::<AppState>();
    let hidden = target_hidden.unwrap_or_else(|| !state.is_pet_hidden());
    state.set_pet_hidden_flag(hidden);
    apply_effective_visibility(app)?;
    Ok(hidden)
}

pub fn apply_effective_visibility(app: &AppHandle) -> tauri::Result<()> {
    let state = app.state::<AppState>();
    let effective_hidden = state.is_effectively_hidden();

    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        if effective_hidden {
            win.hide()?;
        } else {
            let _ = apply_pet_window_exstyle(&win, state.click_through());
            show_pet_window_noactivate(&win)?;
            let _ = win.unminimize();
            let _ = win.set_always_on_top(state.always_on_top());
        }
    }

    state.mark_hit_state_dirty();
    emit_panel_status(app);

    let _ = app.emit(
        EVENT_PET_ACTION,
        PetActionEvent {
            action: if effective_hidden { "hide" } else { "show" }.to_string(),
            payload: None,
        },
    );

    Ok(())
}

pub fn emit_panel_status(app: &AppHandle) {
    let state = app.state::<AppState>();
    let input = state.input_hook.snapshot();
    let settings_open = app
        .get_webview_window(SETTINGS_WINDOW_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);

    let _ = app.emit(
        EVENT_PANEL_STATUS,
        PanelStatusEvent {
            pet_hidden: state.is_pet_hidden(),
            fullscreen_suppressed: state.is_fullscreen_suppressed(),
            settings_open,
            permissions: input.permissions,
            paused: input.paused,
            system_privacy: input.system_privacy,
            privacy: input.privacy,
        },
    );
}

pub fn open_or_focus_settings_window(app: &AppHandle) -> tauri::Result<()> {
    let diag = &app.state::<AppState>().diag;

    if let Some(win) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        if let Err(err) = win.unminimize() {
            diag.log(&format!("settings window unminimize error: {err}"));
        }
        if let Err(err) = win.show() {
            diag.log(&format!("settings window show error: {err}"));
            return Err(err);
        }
        if let Err(err) = win.set_focus() {
            diag.log(&format!("settings window focus error: {err}"));
            return Err(err);
        }
        emit_panel_status(app);
        diag.log("settings window focused (existing)");
        return Ok(());
    }

    let Some(_creating_guard) = SettingsCreatingGuard::try_acquire() else {
        diag.log("settings window creation already in progress");
        return Ok(());
    };

    // Re-check after acquiring creation guard in case another task finished creating it.
    if let Some(win) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        let _ = win.unminimize();
        win.show()?;
        win.set_focus()?;
        emit_panel_status(app);
        diag.log("settings window focused (after guard)");
        return Ok(());
    }

    diag.log(&format!(
        "settings window creating ({}x{})",
        SETTINGS_WIDTH as i32, SETTINGS_HEIGHT as i32
    ));

    let win = match WebviewWindowBuilder::new(
        app,
        SETTINGS_WINDOW_LABEL,
        WebviewUrl::App("settings.html".into()),
    )
    .title("Dorami Pet 设置")
    .inner_size(SETTINGS_WIDTH, SETTINGS_HEIGHT)
    .min_inner_size(SETTINGS_MIN_WIDTH, SETTINGS_MIN_HEIGHT)
    .resizable(true)
    .decorations(true)
    .skip_taskbar(false)
    .center()
    .visible(true)
    .focused(true)
    .build()
    {
        Ok(win) => win,
        Err(err) => {
            diag.log(&format!("settings window build failed: {err}"));
            return Err(err);
        }
    };

    let app_for_close = app.clone();
    let win_for_close = win.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Err(err) = win_for_close.hide() {
                app_for_close
                    .state::<AppState>()
                    .diag
                    .log(&format!("settings window hide on close error: {err}"));
            } else {
                app_for_close
                    .state::<AppState>()
                    .diag
                    .log("settings window hidden on CloseRequested");
            }
            emit_panel_status(&app_for_close);
        }
    });

    if let Err(err) = win.show() {
        diag.log(&format!("settings window initial show error: {err}"));
    }
    if let Err(err) = win.set_focus() {
        diag.log(&format!("settings window initial focus error: {err}"));
    }
    emit_panel_status(app);
    diag.log(&format!(
        "settings window created ({}x{})",
        SETTINGS_WIDTH as i32, SETTINGS_HEIGHT as i32
    ));

    Ok(())
}

/// Resizes the pet window strictly in **logical** dimensions (never multiplied by DPR)
/// and clamps it back into a visible monitor if off-screen.
pub fn reset_pet_bounds(
    app: &AppHandle,
    logical_width: Option<f64>,
    logical_height: Option<f64>,
) -> Result<String, String> {
    let target_w = logical_width.unwrap_or(DEFAULT_PET_WIDTH);
    let target_h = logical_height.unwrap_or(DEFAULT_PET_HEIGHT);

    if !target_w.is_finite()
        || !target_h.is_finite()
        || target_w < 64.0
        || target_h < 64.0
        || target_w > 4096.0
        || target_h > 4096.0
    {
        return Err("Invalid logical window bounds".to_string());
    }

    let win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Window is unavailable".to_string())?;

    win.set_size(Size::Logical(LogicalSize::new(target_w, target_h)))
        .map_err(|e| format!("set_size failed: {e}"))?;

    let state = app.state::<AppState>();
    let current_logical = current_logical_position(&win).or_else(|| state.saved_position());
    let monitors = collect_monitors(&win);

    if let Some(cur) = current_logical {
        let w_i = target_w.round() as i32;
        let h_i = target_h.round() as i32;
        if let Some((clamped, jumped, target_scale)) =
            clamp_logical_position(cur, w_i, h_i, &monitors)
        {
            if jumped {
                apply_logical_position(&win, clamped, target_scale);
                let _ = win.set_size(Size::Logical(LogicalSize::new(target_w, target_h)));
                state.save_position_now(clamped);
                state.diag.log(&format!(
                    "window jumped from Some(({},{})) to ({},{}) Ok(({},{}))",
                    cur.x, cur.y, clamped.x, clamped.y, w_i, h_i
                ));
            }
        }
    }

    state.input_hook.refresh_window_metrics(app);
    state.mark_hit_state_dirty();

    let scale = win.scale_factor().unwrap_or(1.0);
    let phys = win
        .outer_size()
        .map(|s| (s.width, s.height))
        .unwrap_or((
            (target_w * scale).round() as u32,
            (target_h * scale).round() as u32,
        ));
    let summary = format!(
        "目标 {}×{} (logical), actual {}×{} (physical @{:.2}x)",
        target_w.round() as i32,
        target_h.round() as i32,
        phys.0,
        phys.1,
        scale
    );
    state
        .diag
        .log(&format!("reset_window_bounds -> {summary}"));
    Ok(summary)
}

pub fn reset_pet_position(app: &AppHandle) -> Result<SavedPosition, String> {
    let win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Window is unavailable".to_string())?;

    let w_i = DEFAULT_PET_WIDTH.round() as i32;
    let h_i = DEFAULT_PET_HEIGHT.round() as i32;

    let (pos, scale) = default_logical_position(&win, w_i, h_i)?;
    let _ = win.set_size(Size::Logical(LogicalSize::new(
        DEFAULT_PET_WIDTH,
        DEFAULT_PET_HEIGHT,
    )));
    apply_logical_position(&win, pos, scale);

    let state = app.state::<AppState>();
    state.save_position_now(pos);
    state.input_hook.refresh_window_metrics(app);
    state.mark_hit_state_dirty();
    state
        .diag
        .log(&format!("reset_position -> ({}, {})", pos.x, pos.y));

    let _ = app.emit(
        EVENT_PET_ACTION,
        PetActionEvent {
            action: "reset-position".to_string(),
            payload: serde_json::to_value(pos).ok(),
        },
    );

    Ok(pos)
}

/// Restores saved logical position on startup, ensuring logical size `564×480`
/// and clamping off-screen coordinates onto the nearest available monitor.
pub fn restore_or_default_position(app: &AppHandle) {
    let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };

    let state = app.state::<AppState>();
    let w_i = DEFAULT_PET_WIDTH.round() as i32;
    let h_i = DEFAULT_PET_HEIGHT.round() as i32;

    // Enforce logical stage size on startup (fixes 200% DPI clipping).
    let _ = win.set_size(Size::Logical(LogicalSize::new(
        DEFAULT_PET_WIDTH,
        DEFAULT_PET_HEIGHT,
    )));

    let monitors = collect_monitors(&win);

    if let Some(saved) = state.saved_position() {
        if let Some((clamped, jumped, target_scale)) =
            clamp_logical_position(saved, w_i, h_i, &monitors)
        {
            apply_logical_position(&win, clamped, target_scale);
            let _ = win.set_size(Size::Logical(LogicalSize::new(
                DEFAULT_PET_WIDTH,
                DEFAULT_PET_HEIGHT,
            )));
            if jumped {
                state.save_position_now(clamped);
                state.diag.log(&format!(
                    "window jumped from Some(({},{})) to ({},{}) Ok(({},{}))",
                    saved.x, saved.y, clamped.x, clamped.y, w_i, h_i
                ));
            }
            state.input_hook.refresh_window_metrics(app);
            return;
        }
    }

    let _ = reset_pet_position(app);
}

pub fn current_logical_position(win: &WebviewWindow) -> Option<SavedPosition> {
    let phys = win.outer_position().ok()?;
    let scale = win.scale_factor().ok().unwrap_or(1.0).max(0.5);
    Some(physical_to_logical_position(phys, scale))
}

pub fn physical_to_logical_position(pos: PhysicalPosition<i32>, scale_factor: f64) -> SavedPosition {
    let scale = scale_factor.max(0.5);
    SavedPosition {
        x: (pos.x as f64 / scale).round() as i32,
        y: (pos.y as f64 / scale).round() as i32,
    }
}

fn apply_logical_position(win: &WebviewWindow, pos: SavedPosition, target_scale: f64) {
    let scale = target_scale.max(0.5);
    let phys_x = (pos.x as f64 * scale).round() as i32;
    let phys_y = (pos.y as f64 * scale).round() as i32;
    if win
        .set_position(Position::Physical(PhysicalPosition::new(phys_x, phys_y)))
        .is_err()
    {
        let _ = win.set_position(Position::Logical(LogicalPosition::new(
            pos.x as f64,
            pos.y as f64,
        )));
    }
}

fn monitor_to_logical(monitor: &Monitor) -> MonitorLogicalInfo {
    let scale = monitor.scale_factor().max(0.5);
    let area = monitor.work_area();
    MonitorLogicalInfo {
        work_area: LogicalRect {
            x: (area.position.x as f64 / scale).round() as i32,
            y: (area.position.y as f64 / scale).round() as i32,
            width: (area.size.width as f64 / scale).round() as i32,
            height: (area.size.height as f64 / scale).round() as i32,
        },
        scale_factor: scale,
    }
}

fn collect_monitors(win: &WebviewWindow) -> Vec<MonitorLogicalInfo> {
    let mut result = Vec::new();
    if let Ok(list) = win.available_monitors() {
        for m in list {
            result.push(monitor_to_logical(&m));
        }
    }
    if result.is_empty() {
        if let Ok(Some(primary)) = win.primary_monitor() {
            result.push(monitor_to_logical(&primary));
        }
    }
    result
}

fn default_logical_position(
    win: &WebviewWindow,
    win_w: i32,
    win_h: i32,
) -> Result<(SavedPosition, f64), String> {
    let monitor = win
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| win.available_monitors().ok().and_then(|v| v.into_iter().next()))
        .ok_or_else(|| "No monitor is available".to_string())?;

    let info = monitor_to_logical(&monitor);
    let margin_x = 24;
    let margin_y = 8;
    let x = info.work_area.x + (info.work_area.width - win_w - margin_x).max(0);
    let y = info.work_area.y + (info.work_area.height - win_h - margin_y).max(0);
    Ok((SavedPosition { x, y }, info.scale_factor))
}

fn clamp_logical_position(
    pos: SavedPosition,
    win_w: i32,
    win_h: i32,
    monitors: &[MonitorLogicalInfo],
) -> Option<(SavedPosition, bool, f64)> {
    let rects: Vec<LogicalRect> = monitors.iter().map(|m| m.work_area).collect();
    let (clamped, jumped, idx) = clamp_position_to_monitors(pos, win_w, win_h, &rects)?;
    Some((clamped, jumped, monitors[idx].scale_factor))
}

/// Pure monitor clamping helper (logical coordinates).
/// Returns `(final_pos, did_jump, monitor_index)`.
pub fn clamp_position_to_monitors(
    pos: SavedPosition,
    win_w: i32,
    win_h: i32,
    monitors: &[LogicalRect],
) -> Option<(SavedPosition, bool, usize)> {
    if monitors.is_empty() {
        return None;
    }

    // 1. Check if already fully within any monitor's visible work area.
    for (idx, m) in monitors.iter().enumerate() {
        let max_x = (m.x + m.width - win_w).max(m.x);
        let max_y = (m.y + m.height - win_h).max(m.y);
        if pos.x >= m.x && pos.x <= max_x && pos.y >= m.y && pos.y <= max_y {
            return Some((pos, false, idx));
        }
    }

    // 2. Otherwise clamp to the nearest available monitor's visible work area.
    let mut best: Option<(i64, SavedPosition, usize)> = None;
    for (idx, m) in monitors.iter().enumerate() {
        let max_x = (m.x + m.width - win_w).max(m.x);
        let max_y = (m.y + m.height - win_h).max(m.y);
        let cx = pos.x.clamp(m.x, max_x);
        let cy = pos.y.clamp(m.y, max_y);
        let dx = (pos.x - cx) as i64;
        let dy = (pos.y - cy) as i64;
        let dist2 = dx * dx + dy * dy;

        if best.is_none_or(|(best_d, _, _)| dist2 < best_d) {
            best = Some((dist2, SavedPosition { x: cx, y: cy }, idx));
        }
    }

    let (_, clamped, idx) = best?;
    let jumped = clamped != pos;
    Some((clamped, jumped, idx))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_offscreen_legacy_position_to_nearest_monitor() {
        let primary = LogicalRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let (pos, jumped, idx) =
            clamp_position_to_monitors(SavedPosition { x: 3155, y: 1017 }, 564, 480, &[primary])
                .expect("clamped");
        assert!(jumped);
        assert_eq!(idx, 0);
        assert_eq!(
            pos,
            SavedPosition {
                x: 1920 - 564,
                y: 1032 - 480
            }
        );
    }

    #[test]
    fn keeps_valid_inbounds_position_unchanged() {
        let primary = LogicalRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let saved = SavedPosition { x: 1200, y: 400 };
        let (pos, jumped, idx) =
            clamp_position_to_monitors(saved, 564, 480, &[primary]).expect("in bounds");
        assert!(!jumped);
        assert_eq!(idx, 0);
        assert_eq!(pos, saved);
    }

    #[test]
    fn selects_nearest_monitor_in_multi_monitor_setup() {
        let left = LogicalRect {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1040,
        };
        let right = LogicalRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1032,
        };
        let (pos, jumped, idx) = clamp_position_to_monitors(
            SavedPosition { x: -2400, y: 200 },
            564,
            480,
            &[left, right],
        )
        .expect("clamped");
        assert!(jumped);
        assert_eq!(idx, 0);
        assert_eq!(pos, SavedPosition { x: -1920, y: 200 });
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn computes_pet_exstyle_with_layered_toolwindow_and_transparent_toggle() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
            WS_EX_TRANSPARENT,
        };

        let base = 0x0804_0118u32; // NOACTIVATE | APPWINDOW | WINDOWEDGE | ACCEPTFILES | TOPMOST
        let interactive = compute_pet_exstyle(base, false);
        assert_ne!(interactive & WS_EX_LAYERED, 0);
        assert_ne!(interactive & WS_EX_NOACTIVATE, 0);
        assert_ne!(interactive & WS_EX_TOOLWINDOW, 0);
        assert_ne!(interactive & WS_EX_TOPMOST, 0);
        assert_eq!(interactive & WS_EX_APPWINDOW, 0);
        assert_eq!(interactive & WS_EX_TRANSPARENT, 0);

        let passthrough = compute_pet_exstyle(interactive, true);
        assert_ne!(passthrough & WS_EX_LAYERED, 0);
        assert_ne!(passthrough & WS_EX_TRANSPARENT, 0);
        assert_ne!(passthrough & WS_EX_TOOLWINDOW, 0);
        assert_eq!(passthrough & WS_EX_APPWINDOW, 0);

        // Turning click-through back off must preserve WS_EX_LAYERED.
        let back_to_interactive = compute_pet_exstyle(passthrough, false);
        assert_ne!(back_to_interactive & WS_EX_LAYERED, 0);
        assert_eq!(back_to_interactive & WS_EX_TRANSPARENT, 0);
    }
}
