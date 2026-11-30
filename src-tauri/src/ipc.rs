use crate::characters::{CharacterCatalog, CharacterStore};
use crate::config::{
    ConfigStore, FullscreenTarget, SavedPosition, Settings, SettingsPatch, StoredSettings,
};
use crate::diag::DiagLogger;
use crate::fullscreen::{self, RunningApp};
use crate::input::{InputFeed, InputHookHandle, InputPermissions};
use crate::tray::{
    self, apply_effective_visibility, build_tray_menu, emit_panel_status,
    physical_to_logical_position, reset_pet_bounds, reset_pet_position, toggle_pet_visibility,
    MAIN_WINDOW_LABEL,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt;

pub const EVENT_PET_INPUT: &str = "pet-input";
pub const EVENT_PET_SETTINGS: &str = "pet-settings";
pub const EVENT_PET_ACTION: &str = "pet-action";
pub const EVENT_PANEL_STATUS: &str = "panel-status";
pub const EVENT_CHARACTERS_UPDATED: &str = "characters-updated";

const HIT_POLL_INTERVAL: Duration = Duration::from_millis(30);
const FULLSCREEN_POLL_EVERY_TICKS: u32 = 12; // ~360 ms
const POSITION_SAVE_DEBOUNCE: Duration = Duration::from_millis(150);

fn default_hit_kind() -> String {
    "rect".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HitRegion {
    #[serde(default = "default_hit_kind")]
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PetActionEvent {
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payload: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PanelStatusEvent {
    pub pet_hidden: bool,
    pub fullscreen_suppressed: bool,
    pub settings_open: bool,
    pub permissions: InputPermissions,
    pub paused: bool,
    pub system_privacy: bool,
    pub privacy: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartState {
    pub enabled: bool,
    pub requires_approval: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStateSnapshot {
    pub settings: Settings,
    pub input: InputFeed,
    pub position: Option<SavedPosition>,
    pub pet_hidden: bool,
    pub autostart_enabled: bool,
    pub imported_legacy_config: bool,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsStateSnapshot {
    #[serde(flatten)]
    pub base: AppStateSnapshot,
    pub status: InputFeed,
    pub config_path: String,
    pub diag_log_path: String,
}

pub struct RuntimeData {
    pub stored: StoredSettings,
    pub pet_hidden: bool,
    pub fullscreen_suppressed: bool,
    pub imported_legacy: bool,
    pub hit_regions: Vec<HitRegion>,
    pub pending_position_save_at: Option<Instant>,
}

pub struct AppState {
    pub config_store: ConfigStore,
    pub characters: Mutex<CharacterStore>,
    pub diag: Arc<DiagLogger>,
    pub input_hook: InputHookHandle,
    pub runtime: Mutex<RuntimeData>,
    hit_state_version: AtomicU64,
    monitor_stop: Arc<AtomicBool>,
    monitor_thread: Mutex<Option<JoinHandle<()>>>,
}

impl AppState {
    pub fn new(
        config_store: ConfigStore,
        character_store: CharacterStore,
        diag: Arc<DiagLogger>,
        stored: StoredSettings,
        imported_legacy: bool,
        input_hook: InputHookHandle,
    ) -> Self {
        Self {
            config_store,
            characters: Mutex::new(character_store),
            diag,
            input_hook,
            runtime: Mutex::new(RuntimeData {
                stored,
                pet_hidden: false,
                fullscreen_suppressed: false,
                imported_legacy,
                hit_regions: Vec::new(),
                pending_position_save_at: None,
            }),
            hit_state_version: AtomicU64::new(1),
            monitor_stop: Arc::new(AtomicBool::new(false)),
            monitor_thread: Mutex::new(None),
        }
    }

    pub fn is_pet_hidden(&self) -> bool {
        self.runtime
            .lock()
            .map(|r| r.pet_hidden)
            .unwrap_or(false)
    }

    pub fn is_fullscreen_suppressed(&self) -> bool {
        self.runtime
            .lock()
            .map(|r| r.fullscreen_suppressed)
            .unwrap_or(false)
    }

    pub fn is_effectively_hidden(&self) -> bool {
        self.runtime
            .lock()
            .map(|r| r.pet_hidden || r.fullscreen_suppressed)
            .unwrap_or(false)
    }

    pub fn always_on_top(&self) -> bool {
        self.runtime
            .lock()
            .map(|r| r.stored.settings.always_on_top)
            .unwrap_or(true)
    }

    pub fn click_through(&self) -> bool {
        self.runtime
            .lock()
            .map(|r| r.stored.settings.click_through)
            .unwrap_or(false)
    }

    pub fn set_pet_hidden_flag(&self, hidden: bool) {
        if let Ok(mut guard) = self.runtime.lock() {
            guard.pet_hidden = hidden;
        }
    }

    pub fn set_fullscreen_suppressed(&self, suppressed: bool) {
        if let Ok(mut guard) = self.runtime.lock() {
            guard.fullscreen_suppressed = suppressed;
        }
    }

    pub fn mark_hit_state_dirty(&self) {
        self.hit_state_version.fetch_add(1, Ordering::Release);
    }

    pub fn hit_state_version(&self) -> u64 {
        self.hit_state_version.load(Ordering::Acquire)
    }

    pub fn saved_position(&self) -> Option<SavedPosition> {
        self.runtime.lock().ok().and_then(|r| r.stored.position)
    }

    pub fn save_position_now(&self, pos: SavedPosition) {
        if let Ok(mut guard) = self.runtime.lock() {
            guard.stored.position = Some(pos);
            guard.pending_position_save_at = None;
            let _ = self.config_store.save(&guard.stored);
        }
    }

    pub fn queue_position_save(&self, pos: SavedPosition) {
        if let Ok(mut guard) = self.runtime.lock() {
            if guard.stored.position == Some(pos) {
                return;
            }
            guard.stored.position = Some(pos);
            guard.pending_position_save_at = Some(Instant::now());
        }
    }

    pub fn flush_pending_position_save(&self, force: bool) {
        let to_save = if let Ok(mut guard) = self.runtime.lock() {
            let due = match guard.pending_position_save_at {
                Some(at) => force || at.elapsed() >= POSITION_SAVE_DEBOUNCE,
                None => false,
            };
            if due {
                guard.pending_position_save_at = None;
                Some(guard.stored.clone())
            } else {
                None
            }
        } else {
            None
        };

        if let Some(stored) = to_save {
            let _ = self.config_store.save(&stored);
        }
    }

    pub fn start_system_monitor(&self, app: AppHandle) {
        let stop = Arc::clone(&self.monitor_stop);
        let join = thread::Builder::new()
            .name("dorami-system-monitor".to_string())
            .spawn(move || {
                run_system_monitor(app, stop);
            })
            .ok();
        if let Ok(mut slot) = self.monitor_thread.lock() {
            *slot = join;
        }
    }

    pub fn shutdown(&self) {
        self.monitor_stop.store(true, Ordering::SeqCst);
        if let Ok(mut slot) = self.monitor_thread.lock() {
            if let Some(join) = slot.take() {
                let _ = join.join();
            }
        }
        self.flush_pending_position_save(true);
        self.input_hook.stop();
    }

    pub fn snapshot(&self, app: &AppHandle) -> AppStateSnapshot {
        let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
        let input = self.input_hook.snapshot();
        let guard = self.runtime.lock().unwrap_or_else(|e| e.into_inner());
        AppStateSnapshot {
            settings: guard.stored.settings.clone(),
            input,
            position: guard.stored.position,
            pet_hidden: guard.pet_hidden,
            autostart_enabled,
            imported_legacy_config: guard.imported_legacy,
            version: app.package_info().version.to_string(),
        }
    }
}

pub fn point_hits_regions(lx: f64, ly: f64, regions: &[HitRegion]) -> bool {
    for r in regions {
        if !r.x.is_finite()
            || !r.y.is_finite()
            || !r.width.is_finite()
            || !r.height.is_finite()
            || r.width <= 0.0
            || r.height <= 0.0
        {
            continue;
        }
        if r.kind.eq_ignore_ascii_case("ellipse") {
            let nx = ((lx - r.x) / r.width) * 2.0 - 1.0;
            let ny = ((ly - r.y) / r.height) * 2.0 - 1.0;
            if nx * nx + ny * ny <= 1.0 {
                return true;
            }
        } else if lx >= r.x && lx <= r.x + r.width && ly >= r.y && ly <= r.y + r.height {
            return true;
        }
    }
    false
}

fn run_system_monitor(app: AppHandle, stop: Arc<AtomicBool>) {
    let mut last_ignored: Option<bool> = None;
    let mut last_cursor: Option<(i32, i32)> = None;
    let mut last_hit_version: u64 = 0;
    let mut tick_count: u32 = 0;

    while !stop.load(Ordering::Acquire) {
        let Some(state) = app.try_state::<AppState>() else {
            break;
        };

        // 1. Flush debounced logical position writes after window drag settles.
        state.flush_pending_position_save(false);

        // 2. Drive WS_EX_TRANSPARENT click-through from hit regions + settings.click_through.
        sync_hit_region_click_through(
            &app,
            &state,
            &mut last_ignored,
            &mut last_cursor,
            &mut last_hit_version,
        );

        // 3. Periodically check foreground fullscreen auto-hide (~360 ms).
        if tick_count % FULLSCREEN_POLL_EVERY_TICKS == 0 {
            sync_fullscreen_suppression(&app, &state);
        }
        tick_count = tick_count.wrapping_add(1);

        thread::sleep(HIT_POLL_INTERVAL);
    }
}

fn sync_fullscreen_suppression(app: &AppHandle, state: &AppState) {
    let (hide_in_fullscreen, targets, was_suppressed) = {
        let guard = state.runtime.lock().unwrap_or_else(|e| e.into_inner());
        (
            guard.stored.settings.hide_in_fullscreen,
            guard.stored.settings.fullscreen_targets.clone(),
            guard.fullscreen_suppressed,
        )
    };

    let detected = if hide_in_fullscreen {
        fullscreen::detect_foreground_fullscreen(&targets)
    } else {
        None
    };
    let should_suppress = detected.is_some();

    if should_suppress != was_suppressed {
        state.set_fullscreen_suppressed(should_suppress);
        if should_suppress {
            state.diag.log(&format!(
                "fullscreen: suppressed pet (app={})",
                detected.as_deref().unwrap_or("unknown")
            ));
        } else {
            state.diag.log("fullscreen: restored pet");
        }
        let _ = apply_effective_visibility(app);
    }
}

fn sync_hit_region_click_through(
    app: &AppHandle,
    state: &AppState,
    last_ignored: &mut Option<bool>,
    last_cursor: &mut Option<(i32, i32)>,
    last_hit_version: &mut u64,
) {
    let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };

    let hit_ver = state.hit_state_version();
    let (click_through, effectively_hidden, has_regions) = {
        let guard = state.runtime.lock().unwrap_or_else(|e| e.into_inner());
        (
            guard.stored.settings.click_through,
            guard.pet_hidden || guard.fullscreen_suppressed,
            !guard.hit_regions.is_empty(),
        )
    };

    if effectively_hidden {
        return;
    }

    if click_through {
        if *last_ignored != Some(true) {
            if tray::apply_pet_window_exstyle(&win, true).is_ok() {
                *last_ignored = Some(true);
            }
        }
        *last_hit_version = hit_ver;
        return;
    }

    if !has_regions {
        if *last_ignored != Some(false) {
            if tray::apply_pet_window_exstyle(&win, false).is_ok() {
                *last_ignored = Some(false);
            }
        }
        *last_hit_version = hit_ver;
        return;
    }

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::{POINT, RECT};
        use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
        use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetCursorPos};

        let mut pt = POINT { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut pt) } == 0 {
            return;
        }

        // Preserve interactivity while user is actively left-dragging the pet.
        let lbutton_down = unsafe { (GetAsyncKeyState(VK_LBUTTON as i32) as u16 & 0x8000) != 0 };
        if lbutton_down && *last_ignored == Some(false) {
            return;
        }

        let cur = (pt.x, pt.y);
        if *last_cursor == Some(cur) && *last_hit_version == hit_ver && last_ignored.is_some() {
            return;
        }
        *last_cursor = Some(cur);
        *last_hit_version = hit_ver;

        let Ok(hwnd) = win.hwnd() else {
            return;
        };
        let raw_hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;

        let mut origin = POINT { x: 0, y: 0 };
        let mut client: RECT = unsafe { std::mem::zeroed() };
        let ok_origin = unsafe { ClientToScreen(raw_hwnd, &mut origin) } != 0;
        let ok_client = unsafe { GetClientRect(raw_hwnd, &mut client) } != 0;
        if !ok_origin || !ok_client {
            return;
        }

        let right = origin.x + (client.right - client.left);
        let bottom = origin.y + (client.bottom - client.top);

        let desired_ignore = if pt.x < origin.x || pt.x >= right || pt.y < origin.y || pt.y >= bottom
        {
            true
        } else {
            let dpi = unsafe { GetDpiForWindow(raw_hwnd) };
            let scale = if dpi > 0 {
                dpi as f64 / 96.0
            } else {
                win.scale_factor().unwrap_or(1.0).max(0.5)
            };
            let lx = (pt.x - origin.x) as f64 / scale;
            let ly = (pt.y - origin.y) as f64 / scale;

            let guard = state.runtime.lock().unwrap_or_else(|e| e.into_inner());
            !point_hits_regions(lx, ly, &guard.hit_regions)
        };

        if *last_ignored != Some(desired_ignore) {
            if tray::apply_pet_window_exstyle(&win, desired_ignore).is_ok() {
                *last_ignored = Some(desired_ignore);
            }
        }
    }
}

#[tauri::command]
pub fn get_state(app: AppHandle, state: State<'_, AppState>) -> AppStateSnapshot {
    state.snapshot(&app)
}

#[tauri::command]
pub fn get_settings_state(app: AppHandle, state: State<'_, AppState>) -> SettingsStateSnapshot {
    let base = state.snapshot(&app);
    let status = base.input.clone();
    SettingsStateSnapshot {
        base,
        status,
        config_path: state.config_store.primary_path().display().to_string(),
        diag_log_path: state.diag.path().display().to_string(),
    }
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut patch: SettingsPatch,
) -> Result<Settings, String> {
    if let Some(scale) = patch.scale {
        if !scale.is_finite() {
            return Err("Scale must be a finite number".to_string());
        }
    }
    if let Some(raw_bubble) = patch.bubble_scale {
        let (clamped, note) = crate::config::sanitize_bubble_scale(raw_bubble);
        if let Some(msg) = note {
            state.diag.log(&format!("update_settings: {msg}"));
        }
        patch.bubble_scale = Some(clamped);
    }

    let updated = {
        let mut guard = state
            .runtime
            .lock()
            .map_err(|_| "Settings are unavailable".to_string())?;
        guard.stored.settings.apply_patch(patch);
        state.config_store.save(&guard.stored)?;
        guard.stored.settings.clone()
    };

    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = win.set_always_on_top(updated.always_on_top);
        let _ = tray::apply_pet_window_exstyle(&win, updated.click_through);
    }

    state
        .input_hook
        .update_settings(updated.privacy_mode, updated.paused);
    state.mark_hit_state_dirty();

    if !updated.hide_in_fullscreen && state.is_fullscreen_suppressed() {
        state.set_fullscreen_suppressed(false);
        let _ = apply_effective_visibility(&app);
    }

    let _ = app.emit(EVENT_PET_SETTINGS, &updated);
    emit_panel_status(&app);
    Ok(updated)
}

#[tauri::command]
pub fn set_hit_regions(
    state: State<'_, AppState>,
    regions: Vec<HitRegion>,
) -> Result<(), String> {
    for r in &regions {
        if !r.x.is_finite()
            || !r.y.is_finite()
            || !r.width.is_finite()
            || !r.height.is_finite()
            || r.width < 0.0
            || r.height < 0.0
        {
            return Err("Invalid interaction geometry".to_string());
        }
    }
    let mut guard = state
        .runtime
        .lock()
        .map_err(|_| "Interaction geometry is unavailable".to_string())?;
    guard.hit_regions = regions;
    drop(guard);
    state.mark_hit_state_dirty();
    Ok(())
}

#[tauri::command]
pub fn begin_drag(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Window is unavailable".to_string())?;
    let _ = tray::apply_pet_window_exstyle(&win, false);
    state.mark_hit_state_dirty();
    win.start_dragging()
        .map_err(|e| format!("start_dragging failed: {e}"))
}

#[tauri::command]
pub fn reset_position(app: AppHandle) -> Result<SavedPosition, String> {
    reset_pet_position(&app)
}

#[tauri::command]
pub fn reset_window_bounds(
    app: AppHandle,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<String, String> {
    reset_pet_bounds(&app, width, height)
}

#[tauri::command]
pub fn pet_hidden(state: State<'_, AppState>) -> bool {
    state.is_pet_hidden()
}

#[tauri::command]
pub fn set_pet_hidden(app: AppHandle, hidden: bool) -> Result<bool, String> {
    toggle_pet_visibility(&app, Some(hidden)).map_err(|e| format!("set_pet_hidden failed: {e}"))
}

#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> Result<AutostartState, String> {
    let enabled = app
        .autolaunch()
        .is_enabled()
        .map_err(|_| "无法读取开机自启状态".to_string())?;
    Ok(AutostartState {
        enabled,
        requires_approval: false,
    })
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<AutostartState, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("系统没有接受这个设置: {e}"))?;
    } else {
        manager
            .disable()
            .map_err(|e| format!("系统没有接受这个设置: {e}"))?;
    }
    let current = manager
        .is_enabled()
        .map_err(|_| "无法确认开机自启状态".to_string())?;
    app.state::<AppState>()
        .diag
        .log(&format!("set_autostart -> {current}"));
    Ok(AutostartState {
        enabled: current,
        requires_approval: false,
    })
}

#[tauri::command]
pub fn open_link(state: State<'_, AppState>, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("不允许打开该地址".to_string());
    }
    state.diag.log(&format!("open_link requested: {url}"));
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|_| "无法打开浏览器".to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_privacy_settings(
    state: State<'_, AppState>,
    kind: Option<String>,
) -> Result<InputPermissions, String> {
    state
        .diag
        .log(&format!("open_privacy_settings requested: {kind:?}"));
    #[cfg(target_os = "windows")]
    {
        if matches!(kind.as_deref(), Some("inputMonitoring")) {
            return Err(
                "Windows 无对应的输入监控授权页面；可在应用中暂停或开启隐私模式。".to_string(),
            );
        }
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-settings:privacy"])
            .spawn();
    }
    Ok(state.input_hook.snapshot().permissions)
}

#[tauri::command]
pub fn request_permission(
    state: State<'_, AppState>,
    kind: String,
) -> Result<InputPermissions, String> {
    if kind != "inputMonitoring" && kind != "accessibility" {
        return Err("Unknown permission".to_string());
    }
    state
        .diag
        .log(&format!("request_permission requested: {kind}"));
    Ok(state.input_hook.snapshot().permissions)
}

#[tauri::command]
pub fn list_running_apps() -> Vec<RunningApp> {
    fullscreen::list_running_apps()
}

#[tauri::command]
pub async fn pick_fullscreen_app(app: AppHandle) -> Result<Option<FullscreenTarget>, String> {
    let picked = tauri::async_runtime::spawn_blocking(fullscreen::pick_fullscreen_app)
        .await
        .map_err(|e| format!("file dialog failed: {e}"))??;

    let Some(target) = picked else {
        return Ok(None);
    };

    let state = app.state::<AppState>();
    let updated = {
        let mut guard = state
            .runtime
            .lock()
            .map_err(|_| "Settings are unavailable".to_string())?;
        let exists = guard.stored.settings.fullscreen_targets.iter().any(|item| {
            item.id.eq_ignore_ascii_case(&target.id)
                && item
                    .dir
                    .as_deref()
                    .unwrap_or_default()
                    .eq_ignore_ascii_case(target.dir.as_deref().unwrap_or_default())
        });
        if !exists {
            guard.stored.settings.fullscreen_targets.push(target.clone());
            state.config_store.save(&guard.stored)?;
        }
        guard.stored.settings.clone()
    };

    let _ = app.emit(EVENT_PET_SETTINGS, &updated);
    state
        .diag
        .log(&format!("pick_fullscreen_app added: {} ({})", target.name, target.id));
    Ok(Some(target))
}

#[tauri::command]
pub fn show_pet_menu(app: AppHandle) -> Result<(), String> {
    let diag = &app.state::<AppState>().diag;
    let win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| {
            diag.log("show_pet_menu error: main window is unavailable");
            "Window is unavailable".to_string()
        })?;
    let menu = build_tray_menu(&app).map_err(|e| {
        diag.log(&format!("show_pet_menu build menu failed: {e}"));
        format!("build menu failed: {e}")
    })?;
    win.popup_menu(&menu).map_err(|e| {
        diag.log(&format!("show_pet_menu popup_menu failed: {e}"));
        format!("popup_menu failed: {e}")
    })?;
    Ok(())
}

#[tauri::command]
pub async fn open_settings(app: AppHandle) -> Result<(), String> {
    let app_handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || tray::open_or_focus_settings_window(&app_handle))
        .await
        .map_err(|e| {
            let msg = format!("open_settings task join failed: {e}");
            app.state::<AppState>().diag.log(&msg);
            msg
        })?
        .map_err(|e| {
            let msg = format!("open_settings failed: {e}");
            app.state::<AppState>().diag.log(&msg);
            msg
        })
}

#[tauri::command]
pub fn quit_app(app: AppHandle, state: State<'_, AppState>) {
    state.diag.log("quit_app command invoked");
    state.shutdown();
    app.exit(0);
}

#[tauri::command]
pub fn diag_note(
    state: State<'_, AppState>,
    note: Option<String>,
    message: Option<String>,
) -> Result<(), String> {
    let text = note.or(message).unwrap_or_default();
    state
        .diag
        .try_log(&format!("frontend {text}"))
        .map_err(|e| format!("diag_note write failed: {e}"))
}

#[tauri::command]
pub fn list_characters(state: State<'_, AppState>) -> CharacterCatalog {
    state
        .characters
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .catalog()
}

#[tauri::command]
pub fn reload_characters(app: AppHandle, state: State<'_, AppState>) -> CharacterCatalog {
    let catalog = state
        .characters
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .reload();
    let _ = app.emit(EVENT_CHARACTERS_UPDATED, &catalog);
    catalog
}

pub fn attach_main_window_handlers(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let app_handle = app.clone();
        win.on_window_event(move |event| match event {
            tauri::WindowEvent::Moved(phys_pos) => {
                let state = app_handle.state::<AppState>();
                // Ignore Windows minimized sentinel coordinates (-32000, -32000).
                if phys_pos.x > -16_000 && phys_pos.y > -16_000 {
                    let scale = app_handle
                        .get_webview_window(MAIN_WINDOW_LABEL)
                        .and_then(|w| w.scale_factor().ok())
                        .unwrap_or(1.0);
                    let logical = physical_to_logical_position(*phys_pos, scale);
                    state.queue_position_save(logical);
                }
                state.input_hook.refresh_window_metrics(&app_handle);
                state.mark_hit_state_dirty();
            }
            tauri::WindowEvent::ScaleFactorChanged { .. } | tauri::WindowEvent::Resized(_) => {
                let state = app_handle.state::<AppState>();
                state.input_hook.refresh_window_metrics(&app_handle);
                state.mark_hit_state_dirty();
            }
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = tray::toggle_pet_visibility(&app_handle, Some(true));
            }
            _ => {}
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hit_testing_supports_ellipse_and_rect() {
        let regions = vec![
            HitRegion {
                kind: "ellipse".to_string(),
                x: 100.0,
                y: 100.0,
                width: 100.0,
                height: 80.0,
            },
            HitRegion {
                kind: "rect".to_string(),
                x: 220.0,
                y: 300.0,
                width: 120.0,
                height: 40.0,
            },
        ];

        // Center of ellipse (150, 140) -> hit
        assert!(point_hits_regions(150.0, 140.0, &regions));
        // Corner of ellipse bounding box (101, 101) -> outside ellipse!
        assert!(!point_hits_regions(101.0, 101.0, &regions));
        // Inside rect (250, 320) -> hit
        assert!(point_hits_regions(250.0, 320.0, &regions));
        // Outside all regions (10, 10) -> miss (click-through)
        assert!(!point_hits_regions(10.0, 10.0, &regions));
    }
}
