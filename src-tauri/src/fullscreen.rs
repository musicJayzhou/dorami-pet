use crate::config::FullscreenTarget;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunningApp {
    pub id: String,
    pub app_name: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcessIdentity {
    pub id: String,
    pub full_path: String,
    pub dir: Option<String>,
}

/// Returns `true` if the current foreground window is fullscreen and satisfies `targets`:
/// - `targets` empty: any foreground fullscreen app (excluding desktop/shell/own process) matches.
/// - `targets` non-empty: only foreground fullscreen apps matching an entry in `targets` match.
pub fn is_foreground_fullscreen(targets: &[FullscreenTarget]) -> bool {
    detect_foreground_fullscreen(targets).is_some()
}

/// Returns the matching foreground fullscreen app identifier (e.g. `msedge.exe`), if any.
pub fn detect_foreground_fullscreen(targets: &[FullscreenTarget]) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        win::detect_foreground_fullscreen_win(targets)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = targets;
        None
    }
}

/// Enumerates visible top-level desktop windows (excluding own process & shell windows).
pub fn list_running_apps() -> Vec<RunningApp> {
    #[cfg(target_os = "windows")]
    {
        win::list_running_apps_win()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// Opens a native `rfd` executable file picker and converts the selection into a `FullscreenTarget`.
pub fn pick_fullscreen_app() -> Result<Option<FullscreenTarget>, String> {
    let picked = rfd::FileDialog::new()
        .set_title("选择要隐藏桌宠的程序")
        .add_filter("应用程序", &["exe"])
        .pick_file();

    let Some(path) = picked else {
        return Ok(None);
    };

    target_from_exe_path(&path).map(Some)
}

pub fn target_from_exe_path(path: &Path) -> Result<FullscreenTarget, String> {
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "无法读取文件名".to_string())?;

    let id = file_name.to_ascii_lowercase();
    let dir = path
        .parent()
        .and_then(|p| p.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let fallback_name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(file_name)
        .to_string();

    #[cfg(target_os = "windows")]
    let name = win::read_pe_file_description(path).unwrap_or(fallback_name);
    #[cfg(not(target_os = "windows"))]
    let name = fallback_name;

    Ok(FullscreenTarget {
        id,
        name,
        dir,
        executable: None,
        extra: BTreeMap::new(),
    })
}

pub fn target_matches_process(proc_id: &ProcessIdentity, target: &FullscreenTarget) -> bool {
    let normalize = |s: &str| {
        s.trim()
            .trim_end_matches(['\\', '/'])
            .to_ascii_lowercase()
    };

    let proc_exe = normalize(&proc_id.id);
    let proc_full = normalize(&proc_id.full_path);
    let proc_dir = proc_id.dir.as_deref().map(normalize);

    let target_id = normalize(&target.id);
    let target_exec = target.executable.as_deref().map(normalize);
    let target_dir = target.dir.as_deref().map(normalize).filter(|s| !s.is_empty());

    let id_matches = !target_id.is_empty()
        && (target_id == proc_exe
            || target_id == proc_full
            || Path::new(&target_id)
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case(&proc_exe))
                .unwrap_or(false));

    let exec_matches = target_exec.as_deref().is_some_and(|ex| {
        !ex.is_empty()
            && (ex == proc_exe
                || ex == proc_full
                || Path::new(ex)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.eq_ignore_ascii_case(&proc_exe))
                    .unwrap_or(false))
    });

    if !id_matches && !exec_matches {
        return false;
    }

    if let Some(tdir) = target_dir {
        if let Some(pdir) = proc_dir {
            if tdir != pdir {
                return false;
            }
        }
    }

    true
}

pub fn process_matches_targets(proc_id: &ProcessIdentity, targets: &[FullscreenTarget]) -> bool {
    if targets.is_empty() {
        return true;
    }
    targets.iter().any(|t| target_matches_process(proc_id, t))
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct RectI32 {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl RectI32 {
    pub fn width(self) -> i32 {
        self.right - self.left
    }

    pub fn height(self) -> i32 {
        self.bottom - self.top
    }
}

pub(crate) fn rect_is_fullscreen(
    win: RectI32,
    monitor: RectI32,
    work_area: RectI32,
    has_caption: bool,
    is_zoomed: bool,
) -> bool {
    if monitor.width() <= 0 || monitor.height() <= 0 {
        return false;
    }
    const TOL: i32 = 2;
    let covers_monitor = win.left <= monitor.left + TOL
        && win.top <= monitor.top + TOL
        && win.right >= monitor.right - TOL
        && win.bottom >= monitor.bottom - TOL;

    if !covers_monitor {
        return false;
    }

    // If taskbar is auto-hidden, work_area == monitor; distinguish maximized titled windows from fullscreen.
    let work_matches_monitor = work_area.left == monitor.left
        && work_area.top == monitor.top
        && work_area.right == monitor.right
        && work_area.bottom == monitor.bottom;
    if work_matches_monitor && has_caption && is_zoomed {
        return false;
    }

    true
}

#[cfg(target_os = "windows")]
mod win {
    use super::*;
    use std::collections::HashSet;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow,
        GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, GWL_EXSTYLE, GWL_STYLE,
        GW_OWNER, WS_CAPTION, WS_EX_TOOLWINDOW,
    };

    const IGNORED_SHELL_CLASSES: &[&str] = &[
        "progman",
        "workerw",
        "shell_traywnd",
        "shell_secondarytraywnd",
        "notifyiconoverflowwindow",
        "tasklistthumbnailwnd",
        "xamlexplorerhostislandwindow",
        "toplevelwindowforoverflowxamlisland",
    ];

    pub fn detect_foreground_fullscreen_win(targets: &[FullscreenTarget]) -> Option<String> {
        unsafe {
            let hwnd = GetForegroundWindow();
            inspect_hwnd_fullscreen_win(hwnd, targets, true)
        }
    }

    pub(crate) unsafe fn inspect_hwnd_fullscreen_win(
        hwnd: HWND,
        targets: &[FullscreenTarget],
        ignore_own_pid: bool,
    ) -> Option<String> {
        if hwnd.is_null() {
            return None;
        }
        if hwnd == GetDesktopWindow() || hwnd == GetShellWindow() {
            return None;
        }
        if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
            return None;
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || (ignore_own_pid && pid == std::process::id()) {
            return None;
        }

        if let Some(cls) = window_class_name(hwnd) {
            let lower = cls.to_ascii_lowercase();
            if IGNORED_SHELL_CLASSES.iter().any(|c| *c == lower) {
                return None;
            }
        }

        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW) != 0 {
            return None;
        }

        let mut win_rect: RECT = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut win_rect) == 0 {
            return None;
        }

        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return None;
        }
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut mi) == 0 {
            return None;
        }

        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let has_caption = (style & WS_CAPTION) == WS_CAPTION;
        let is_zoomed = IsZoomed(hwnd) != 0;

        let is_fs = rect_is_fullscreen(
            RectI32 {
                left: win_rect.left,
                top: win_rect.top,
                right: win_rect.right,
                bottom: win_rect.bottom,
            },
            RectI32 {
                left: mi.rcMonitor.left,
                top: mi.rcMonitor.top,
                right: mi.rcMonitor.right,
                bottom: mi.rcMonitor.bottom,
            },
            RectI32 {
                left: mi.rcWork.left,
                top: mi.rcWork.top,
                right: mi.rcWork.right,
                bottom: mi.rcWork.bottom,
            },
            has_caption,
            is_zoomed,
        );

        if !is_fs {
            return None;
        }

        let proc_id = process_identity_for_pid(pid)?;
        if process_matches_targets(&proc_id, targets) {
            Some(proc_id.id)
        } else {
            None
        }
    }

    struct EnumCollector {
        own_pid: u32,
        seen: HashSet<(String, String)>,
        apps: Vec<RunningApp>,
    }

    pub fn list_running_apps_win() -> Vec<RunningApp> {
        let mut collector = EnumCollector {
            own_pid: std::process::id(),
            seen: HashSet::new(),
            apps: Vec::new(),
        };

        unsafe {
            EnumWindows(
                Some(enum_windows_proc),
                (&mut collector as *mut EnumCollector) as LPARAM,
            );
        }

        collector
            .apps
            .sort_by(|a, b| a.app_name.to_ascii_lowercase().cmp(&b.app_name.to_ascii_lowercase()));
        collector.apps
    }

    unsafe extern "system" fn enum_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if lparam == 0 {
            return 1;
        }
        let collector = &mut *(lparam as *mut EnumCollector);

        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        if !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW) != 0 {
            return 1;
        }

        let mut cloaked: u32 = 0;
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED as u32,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        );
        if hr == 0 && cloaked != 0 {
            return 1;
        }

        let title = match window_title(hwnd) {
            Some(t) if !t.is_empty() => t,
            _ => return 1,
        };

        if let Some(cls) = window_class_name(hwnd) {
            let lower = cls.to_ascii_lowercase();
            if IGNORED_SHELL_CLASSES.iter().any(|c| *c == lower)
                || lower == "windows.ui.core.corewindow"
            {
                return 1;
            }
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 || pid == collector.own_pid {
            return 1;
        }

        let Some(proc_id) = process_identity_for_pid(pid) else {
            return 1;
        };

        // Ignore explorer desktop shell without meaningful window
        let dedup_key = (
            proc_id.id.to_ascii_lowercase(),
            proc_id
                .dir
                .as_deref()
                .unwrap_or_default()
                .to_ascii_lowercase(),
        );
        if !collector.seen.insert(dedup_key) {
            return 1;
        }

        let path = PathBuf::from(&proc_id.full_path);
        let fallback_name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&proc_id.id)
            .to_string();
        let app_name = read_pe_file_description(&path).unwrap_or(fallback_name);

        collector.apps.push(RunningApp {
            id: proc_id.id,
            app_name,
            title,
            dir: proc_id.dir,
        });

        1
    }

    unsafe fn window_class_name(hwnd: HWND) -> Option<String> {
        let mut buf = [0u16; 256];
        let len = GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }

    unsafe fn window_title(hwnd: HWND) -> Option<String> {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return None;
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if copied <= 0 {
            return None;
        }
        Some(
            String::from_utf16_lossy(&buf[..copied as usize])
                .trim()
                .to_string(),
        )
    }

    unsafe fn process_identity_for_pid(pid: u32) -> Option<ProcessIdentity> {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }

        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);

        if ok == 0 || size == 0 {
            return None;
        }

        let full_path = String::from_utf16_lossy(&buf[..size as usize]);
        let path = Path::new(&full_path);
        let id = path
            .file_name()
            .and_then(|s| s.to_str())
            .map(|s| s.to_ascii_lowercase())?;
        let dir = path
            .parent()
            .and_then(|p| p.to_str())
            .map(ToString::to_string);

        Some(ProcessIdentity { id, full_path, dir })
    }

    fn to_wide_null(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn read_pe_file_description(path: &Path) -> Option<String> {
        unsafe {
            let wide_path = to_wide_null(path.as_os_str());
            let mut handle: u32 = 0;
            let size = GetFileVersionInfoSizeW(wide_path.as_ptr(), &mut handle);
            if size == 0 {
                return None;
            }

            let mut data = vec![0u8; size as usize];
            if GetFileVersionInfoW(wide_path.as_ptr(), 0, size, data.as_mut_ptr().cast()) == 0 {
                return None;
            }

            let mut queries: Vec<String> = Vec::new();

            // Query translation table first if present
            let trans_key = to_wide_null(OsStr::new("\\VarFileInfo\\Translation"));
            let mut trans_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
            let mut trans_len: u32 = 0;
            if VerQueryValueW(
                data.as_ptr().cast(),
                trans_key.as_ptr(),
                &mut trans_ptr,
                &mut trans_len,
            ) != 0
                && !trans_ptr.is_null()
                && trans_len >= 4
            {
                let pairs = std::slice::from_raw_parts(
                    trans_ptr as *const u16,
                    (trans_len as usize) / 2,
                );
                for chunk in pairs.chunks_exact(2) {
                    let lang = chunk[0];
                    let cp = chunk[1];
                    queries.push(format!(
                        "\\StringFileInfo\\{lang:04x}{cp:04x}\\FileDescription"
                    ));
                }
            }

            queries.push("\\StringFileInfo\\040904b0\\FileDescription".to_string());
            queries.push("\\StringFileInfo\\080404b0\\FileDescription".to_string());
            queries.push("\\StringFileInfo\\040904e4\\FileDescription".to_string());

            for q in queries {
                let wide_q = to_wide_null(OsStr::new(&q));
                let mut val_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
                let mut val_len: u32 = 0;
                if VerQueryValueW(
                    data.as_ptr().cast(),
                    wide_q.as_ptr(),
                    &mut val_ptr,
                    &mut val_len,
                ) != 0
                    && !val_ptr.is_null()
                    && val_len > 1
                {
                    let slice =
                        std::slice::from_raw_parts(val_ptr as *const u16, val_len as usize);
                    let trimmed = match slice.iter().position(|&c| c == 0) {
                        Some(idx) => &slice[..idx],
                        None => slice,
                    };
                    let text = String::from_utf16_lossy(trimmed).trim().to_string();
                    if !text.is_empty() {
                        return Some(text);
                    }
                }
            }

            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_target_rules_empty_and_non_empty() {
        let edge = ProcessIdentity {
            id: "msedge.exe".to_string(),
            full_path: r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe".to_string(),
            dir: Some(r"C:\Program Files (x86)\Microsoft\Edge\Application".to_string()),
        };

        // Empty targets: any fullscreen app matches.
        assert!(process_matches_targets(&edge, &[]));

        // Non-empty targets: only matching app matches.
        let vlc = FullscreenTarget {
            id: "vlc.exe".to_string(),
            name: "VLC media player".to_string(),
            dir: Some(r"C:\Program Files\VideoLAN\VLC".to_string()),
            ..Default::default()
        };
        assert!(!process_matches_targets(&edge, &[vlc.clone()]));

        let edge_target = FullscreenTarget {
            id: "MSEDGE.EXE".to_string(),
            name: "Microsoft Edge".to_string(),
            dir: Some(r"c:\program files (x86)\microsoft\edge\application\".to_string()),
            ..Default::default()
        };
        assert!(process_matches_targets(&edge, &[vlc, edge_target]));

        // Same exe name in different dir should NOT match when dir is specified.
        let wrong_dir = FullscreenTarget {
            id: "msedge.exe".to_string(),
            name: "Other Edge".to_string(),
            dir: Some(r"D:\Portable\Edge".to_string()),
            ..Default::default()
        };
        assert!(!process_matches_targets(&edge, &[wrong_dir]));
    }

    #[test]
    fn rect_is_fullscreen_handles_maximized_and_autohide_taskbar() {
        let mon = RectI32 {
            left: 0,
            top: 0,
            right: 3840,
            bottom: 2160,
        };
        let work_with_taskbar = RectI32 {
            left: 0,
            top: 0,
            right: 3840,
            bottom: 2064,
        };
        // Normal maximized window stops above taskbar
        let maximized = RectI32 {
            left: -8,
            top: -8,
            right: 3848,
            bottom: 2072,
        };
        assert!(!rect_is_fullscreen(
            maximized,
            mon,
            work_with_taskbar,
            true,
            true
        ));

        // Fullscreen browser (F11 / HTML5 video) covers full monitor
        let fs = RectI32 {
            left: 0,
            top: 0,
            right: 3840,
            bottom: 2160,
        };
        assert!(rect_is_fullscreen(fs, mon, work_with_taskbar, false, false));
        assert!(rect_is_fullscreen(fs, mon, work_with_taskbar, true, false));

        // Auto-hide taskbar: maximized titled window should NOT count as fullscreen
        assert!(!rect_is_fullscreen(fs, mon, mon, true, true));
        // Auto-hide taskbar: borderless fullscreen (no caption) DOES count as fullscreen
        assert!(rect_is_fullscreen(fs, mon, mon, false, true));
    }

    #[test]
    fn running_app_serializes_spec_ui_h1_fields() {
        let app = RunningApp {
            id: "msedge.exe".to_string(),
            app_name: "Microsoft Edge".to_string(),
            title: "Example".to_string(),
            dir: Some(r"C:\Program Files (x86)\Microsoft\Edge\Application".to_string()),
        };
        let val = serde_json::to_value(&app).unwrap();
        assert_eq!(val["id"], "msedge.exe");
        assert_eq!(val["appName"], "Microsoft Edge");
        assert_eq!(val["title"], "Example");
        assert_eq!(
            val["dir"],
            r"C:\Program Files (x86)\Microsoft\Edge\Application"
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn win32_inspect_hwnd_detects_real_borderless_fullscreen_and_filters_targets() {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
        };
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER, WS_POPUP,
            WS_VISIBLE,
        };

        let class_name: Vec<u16> = OsStr::new("STATIC")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let title: Vec<u16> = OsStr::new("clack-fs-test")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        unsafe {
            let hmon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            assert_ne!(GetMonitorInfoW(hmon, &mut mi), 0);
            let mon = mi.rcMonitor;

            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                title.as_ptr(),
                WS_POPUP | WS_VISIBLE,
                mon.left,
                mon.top,
                mon.right - mon.left,
                mon.bottom - mon.top,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null(),
            );
            assert!(!hwnd.is_null());

            // 1. Fullscreen window + empty targets => detected
            let detected = win::inspect_hwnd_fullscreen_win(hwnd, &[], false);
            assert!(detected.is_some(), "expected fullscreen detection on monitor-sized WS_POPUP");
            let exe_id = detected.unwrap();

            // 2. Non-matching target => ignored
            let dummy = FullscreenTarget {
                id: "nonexistent-player.exe".to_string(),
                name: "Dummy".to_string(),
                ..Default::default()
            };
            assert!(win::inspect_hwnd_fullscreen_win(hwnd, &[dummy], false).is_none());

            // 3. Matching target => detected
            let matching = FullscreenTarget {
                id: exe_id.clone(),
                name: "Self Test".to_string(),
                ..Default::default()
            };
            assert_eq!(
                win::inspect_hwnd_fullscreen_win(hwnd, &[matching], false),
                Some(exe_id)
            );

            // 4. Shrunk to non-fullscreen => restored (None)
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                100,
                100,
                640,
                480,
                SWP_NOZORDER | SWP_NOACTIVATE,
            );
            assert!(win::inspect_hwnd_fullscreen_win(hwnd, &[], false).is_none());

            DestroyWindow(hwnd);
        }
    }
}
