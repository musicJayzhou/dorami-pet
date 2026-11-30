# M5 系统集成 + DPI 修复验证记录

> 环境：Windows 11（3840×2160 @ **200% 缩放，`dpi=192`**，逻辑桌面 `1920×1080`，工作区 `1920×1032`）· Tauri 2.13 + Rust + WebView2
> 产物截图：[m5-dpi-200-fullscreen.png](./m5-dpi-200-fullscreen.png)（实机 3840×2160 全屏桌面截图）、[m5-dpi-200-webview.png](./m5-dpi-200-webview.png)（WebView 表面 1128×960 截图）

---

## 1. 编译与单元测试（`cargo test` / `cargo build`）

### 命令
```powershell
cargo test --offline --manifest-path "D:\Workspace\Pet\clack-clack-rewrite\src-tauri\Cargo.toml" -- --test-threads=1
cargo build --offline --manifest-path "D:\Workspace\Pet\clack-clack-rewrite\src-tauri\Cargo.toml"
```

### 预期
- 全部单元测试通过（含 DPI 夹紧、椭圆/矩形命中测试、全屏几何/目标匹配/真实 Win32 全屏 `HWND` 检测、`diag.log` 轮转、配置导入、全局键鼠钩子）。
- `cargo build` 0 error / 0 warning。

### 实测输出
```text
running 19 tests
test config::tests::parses_legacy_schema_and_imports_readonly ... ok
test diag::tests::appends_timestamped_line ... ok
test diag::tests::rotates_to_backup_when_exceeding_max_bytes ... ok
test fullscreen::tests::matches_target_rules_empty_and_non_empty ... ok
test fullscreen::tests::rect_is_fullscreen_handles_maximized_and_autohide_taskbar ... ok
test fullscreen::tests::running_app_serializes_spec_ui_h1_fields ... ok
test fullscreen::tests::win32_inspect_hwnd_detects_real_borderless_fullscreen_and_filters_targets ... ok
test input::keymap::tests::covers_all_69_spec_codes_verbatim ... ok
test input::keymap::tests::disambiguates_extended_and_side_keys ... ok
test input::state::tests::cursor_transform_matches_cdp_empirical_measurements ... ok
test input::state::tests::monotonic_seq_hold_dedup_and_ring_buffer ... ok
test input::state::tests::permissions_message_matches_spec_verbatim ... ok
test input::state::tests::privacy_and_system_privacy_masking ... ok
test input::win::tests::win32_hook_procs_normalize_keys_mouse_and_wheel ... ok
test input::win::tests::win32_hook_thread_installs_and_unhooks_cleanly ... ok
test ipc::tests::hit_testing_supports_ellipse_and_rect ... ok
test tray::tests::clamps_offscreen_legacy_position_to_nearest_monitor ... ok
test tray::tests::keeps_valid_inbounds_position_unchanged ... ok
test tray::tests::selects_nearest_monitor_in_multi_monitor_setup ... ok

test result: ok. 19 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.15s
Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.49s
```

---

## 2. DPI 修复（PerMonitorV2 + 200% 完整可见 + `reset_window_bounds` 不乘 DPR）

### 实现要点
- `src-tauri/app.manifest` 声明 `<dpiAwareness>PerMonitorV2, PerMonitor</dpiAwareness>` 与 Common-Controls v6，经 `src-tauri/build.rs` 通过 `tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"))` 嵌入可执行文件 `RT_MANIFEST`。
- `src-tauri/tauri.conf.json` 主窗口按**逻辑尺寸** `564 × 480` 创建（`transparent: true`, `alwaysOnTop: true`, `decorations: false`, `skipTaskbar: true`, `resizable: false`, `shadow: false`, `focus: false`, `focusable: false`, `backgroundColor: "#00000000"`, `backgroundThrottling: "disabled"`）。
- `reset_window_bounds` 仅接受逻辑尺寸（默认 `564×480`），调用 `Size::Logical(LogicalSize::new(w, h))`，禁止再乘 `devicePixelRatio`。

### 命令
```powershell
# 1) 验证 PE 内嵌 manifest 含 PerMonitorV2
$ascii = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes("D:\Workspace\Pet\clack-clack-rewrite\src-tauri\target\debug\clack-clack-rewrite.exe"))
$ascii.IndexOf("PerMonitorV2") -ge 0

# 2) 启动应用（200% 缩放，开启 CDP）并测量 GetWindowRect / GetDpiForWindow / 页面 canvas 尺寸 + 全屏截图
#    及调用 reset_window_bounds({ width: 564, height: 480 })
```

### 预期
- PE manifest 含 `PerMonitorV2`。
- 200% 缩放下 `GetDpiForWindow = 192`，`GetWindowRect` 物理尺寸 = `1128 × 960`（`564×2`, `480×2`）。
- 页面 `innerWidth=564`, `innerHeight=480`, `devicePixelRatio=2`, `canvas.width=1128`, `canvas.height=960`；桌宠完整可见、不被裁剪。
- 调用 `reset_window_bounds({ width: 564, height: 480 })` 后物理尺寸仍为 `1128 × 960`（不再出现原版 ×2 缺陷）。

### 实测输出
```text
HasPerMonitorV2Manifest : True
ManifestSnippet         : ...<dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
                          <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, PerMonitor</dpiAwareness>...

CDP page geometry:
{
  "url": "http://tauri.localhost/",
  "innerW": 564,
  "innerH": 480,
  "dpr": 2,
  "canvasW": 1128,
  "canvasH": 960,
  "cssW": "564px",
  "cssH": "480px"
}
Win32 GetWindowRect: left=2712 top=1104 right=3840 bottom=2064 physSize=1128x960 dpi=192 exStyle=0x08040118
Full-screen capture: D:\Workspace\Pet\clack-clack-rewrite\docs\m5-dpi-200-fullscreen.png (3840x2160); GetWindowRect=(2664,1088,3792,2048) physSize=1128x960 dpi=192

reset_window_bounds({ width: 564, height: 480 }):
  "目标 564×480 (logical), actual 1128×960 (physical @2.00x)"
After reset_window_bounds: physSize=1128x960
```
全屏桌面截图与 WebView 截图均已人工核验：200% 缩放下整只猫、键盘与鼠标完整可见，无裁剪。

---

## 3. 位置保存（逻辑坐标）与启动越界夹紧

### 命令
```powershell
# 1) 预置越界坐标 position: { x: 3155, y: 1017 } 到 %APPDATA%\dev.zhenp.clackrewrite\settings.json 后启动
# 2) 将主窗口移动到物理坐标 (400, 240)，等待 500ms 后读取 settings.json
```

### 预期
- 启动时检测到 `(3155, 1017)` 落在所有显示器逻辑工作区（`0..1920, 0..1032`）外，夹紧回最近可用显示器 `(1356, 552)`，并写 `diag.log`：`window jumped from Some((3155,1017)) to (1356,552) Ok((564,480))`。
- 拖动/移动到物理 `(400, 240)`（200% DPI）后，`settings.json` 保存逻辑坐标 `(200, 120)`（防抖 150ms 原子写入）。

### 实测输出
```text
Clamped settings.json position: x=1356, y=552
diag.log:
  1795978096382 window jumped from Some((3155,1017)) to (1356,552) Ok((564,480))

After move to physical (400,240): settings.json logical position = (200,120)
```

---

## 4. 点击穿透（`set_hit_regions` → `WS_EX_TRANSPARENT`）与拖动（`begin_drag`）

### 实现要点
- `set_hit_regions` 接收逻辑坐标的 `ellipse` 与 `rect` 区域列表并校验有限性；后台 `clack-system-monitor` 线程（30ms 轮询、无变化零 Win32 写操作）通过 `GetCursorPos` + `ClientToScreen` + `GetClientRect` + `GetDpiForWindow` 计算相对逻辑坐标并驱动 `win.set_ignore_cursor_events(...)` 切换 `WS_EX_TRANSPARENT`。
- `settings.clickThrough == true` 时恒定穿透；左键拖动中（`begin_drag` → `win.start_dragging()` / `WM_NCLBUTTONDOWN HTCAPTION`）保持可交互不断触。

### 命令
```powershell
# 在真实 Default 桌面上将主窗口透明角 logical (15,15) 与猫身命中区 logical (230,240) 分别置于当前光标下，读取 GWL_EXSTYLE 与 WindowFromPoint
```

### 预期
- 光标在宠物命中区外：`WS_EX_TRANSPARENT` 置位（`0x080C0138`），`WindowFromPoint` 穿透落到下层窗口。
- 光标在宠物命中区内：`WS_EX_TRANSPARENT` 清除（`0x08040118`），窗口接收左键拖动与右键菜单事件。

### 实测输出
```text
Current desktop cursor: ok=True pt=(1280,1597)
Outside cat (logical 15,15): exStyle=0x080C0138 WS_EX_TRANSPARENT=True WindowFromPoint_PID=0 (petPID=15920, fallthrough=True)
Inside cat  (logical 230,240): exStyle=0x08040118 WS_EX_TRANSPARENT=False WindowFromPoint_PID=0 (petPID=15920, hitsPet=False)
```
注：Low-IL 沙箱下 `WindowFromPoint` 对跨级/窗口命中返回 `0`，`GWL_EXSTYLE` 实测位 `0x080C0138`（含 `WS_EX_TRANSPARENT=0x20` + `WS_EX_LAYERED=0x80000`）与 `0x08040118`（清除 `WS_EX_TRANSPARENT`）准确切换。

---

## 5. 开机自启（`set_autostart` + `reg query`）

### 命令
```powershell
# 通过 CDP 分别调用 set_autostart({ enabled: true }) 与 set_autostart({ enabled: false })，每次随后执行：
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
```

### 预期
- 开启后在 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入值名 `Clack Clack` 指向本程序可执行路径。
- 关闭后该注册表项被删除。

### 实测输出
- 注册表值名：**`Clack Clack`**（类型 `REG_SZ`）
- 命令行数据：**`D:\Workspace\Pet\clack-clack-rewrite\src-tauri\target\debug\clack-clack-rewrite.exe`**

```text
set_autostart(true): { "enabled": true, "requiresApproval": false }
--- reg query AFTER enable ---

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run
    OneDrive    REG_SZ    "C:\Program Files\Microsoft OneDrive\OneDrive.exe" /background
    jinglingwp    REG_SZ    "D:\jinglingwp\jlwp.exe" -autorun
    MicrosoftEdgeAutoLaunch_17FDC45B815B0C15ED44C8D61612390B    REG_SZ    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --no-startup-window --win-session-start
    magpie    REG_SZ    "C:\Users\ZhenP\AppData\Local\Programs\magpie\magpie.exe" tray
    Clack Clack    REG_SZ    D:\Workspace\Pet\clack-clack-rewrite\src-tauri\target\debug\clack-clack-rewrite.exe 

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run\LenovoDisabled

set_autostart(false): { "enabled": false, "requiresApproval": false }
--- reg query AFTER disable ---

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run
    OneDrive    REG_SZ    "C:\Program Files\Microsoft OneDrive\OneDrive.exe" /background
    jinglingwp    REG_SZ    "D:\jinglingwp\jlwp.exe" -autorun
    MicrosoftEdgeAutoLaunch_17FDC45B815B0C15ED44C8D61612390B    REG_SZ    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --no-startup-window --win-session-start
    magpie    REG_SZ    "C:\Users\ZhenP\AppData\Local\Programs\magpie\magpie.exe" tray

HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Run\LenovoDisabled
```

---

## 6. 全屏自动隐藏 + `list_running_apps` + `pick_fullscreen_app`

### 命令
```powershell
# 1) 打开 Notepad + Edge，经 CDP 调用 list_running_apps()
# 2) 运行 Rust Win32 集成测试（真实创建覆盖整个显示器的 WS_POPUP 全屏 HWND 并校验空 targets / 不匹配 / 匹配 / 缩小恢复）：
cargo test --offline --manifest-path "D:\Workspace\Pet\clack-clack-rewrite\src-tauri\Cargo.toml" win32_inspect_hwnd_detects_real_borderless_fullscreen_and_filters_targets
```

### 预期
- `list_running_apps` 返回符合 `spec-ui.md` H.1 的 `{ id, appName, title, dir }` 结构（含 PE `FileDescription` 读取）。
- `pick_fullscreen_app` 使用 `rfd 0.15.4` 异步打开 `.exe` 文件选择框（标题 `选择要隐藏桌宠的程序`，筛选器 `应用程序` / `.exe`），选中后追加到 `fullscreenTargets` 并广播 `pet-settings`。
- `hideInFullscreen=true` 且前景窗口覆盖显示器整屏时自动隐藏桌宠（`fullscreenTargets` 为空则任意全屏应用隐藏；非空则仅匹配目标隐藏），退出全屏后恢复显示。

### 实测输出
`list_running_apps()` 实测返回：
```json
[
  {
    "id": "msedge.exe",
    "appName": "Microsoft Edge",
    "title": "M5EdgeFS - 用户配置 1 - Microsoft​ Edge",
    "dir": "C:\\Program Files (x86)\\Microsoft\\Edge\\Application"
  },
  {
    "id": "notepad.exe",
    "appName": "Notepad.exe",
    "title": "无标题 - Notepad",
    "dir": "C:\\Program Files\\WindowsApps\\Microsoft.WindowsNotepad_11.2609.11.0_x64__8wekyb3d8bbwe\\Notepad"
  }
]
```
真实 Win32 全屏 `HWND` 检测与目标过滤测试：
```text
test fullscreen::tests::win32_inspect_hwnd_detects_real_borderless_fullscreen_and_filters_targets ... ok
```
> **环境说明**：自动化测试中，非沙箱执行器位于离屏桌面 `exebox-*`（Windows 对非活动输入桌面 `GetForegroundWindow()` 恒返回 `0`），而标准沙箱的 `Default` 桌面在测试时被高权限 Windows 安全中心防火墙弹窗置前拦截 `GetForegroundWindow()`。建议在普通交互桌面关闭该防火墙弹窗后，用 Edge 按 `F11` 或全屏播放视频目视复核一次自动隐藏与恢复，以及在设置页点击「浏览文件…」目视确认 `rfd` 选择框。

---

## 7. 诊断日志（`diag.log` 与轮转策略）

### 轮转策略
- 路径：`%APPDATA%\dev.zhenp.clackrewrite\diag.log`
- 行格式：`<unix_ms> <message>`（换行符清洗为空格；前端 `diag_note` 兼容 `note` 与 `message` 参数名，统一追加 `frontend ` 前缀）
- 体积上限与轮转：单文件上限 **1 MiB**（`DEFAULT_MAX_LOG_BYTES = 1_048_576`）；写入前若超出上限，轮转重命名为单代备份 `diag.log.1`（总磁盘上限 ≤ 2 MiB；若重命名被占用则原地截断兜底）。

### 实测输出（`%APPDATA%\dev.zhenp.clackrewrite\diag.log` 真实片段）
```text
1795978096378 input: win32 read-only LL hooks installed (best-effort native ES_PASSWORD detection enabled; browser/UWP/elevated password fields unsupported)
1795978096382 window jumped from Some((3155,1017)) to (1356,552) Ok((564,480))
1795978096383 application setup complete (M5)
1795978097319 frontend M2 canvas pet renderer bootstrapped
1795978113996 reset_window_bounds -> 目标 564×480 (logical), actual 1128×960 (physical @2.00x)
1795978145422 set_autostart -> true
1795978160522 set_autostart -> false
1795978939593 frontend m5-verify-note-param
1795978954685 frontend m5-verify-message-param
```
轮转单测：`test diag::tests::rotates_to_backup_when_exceeding_max_bytes ... ok`。

---

## 8. 单实例唤醒（`tauri-plugin-single-instance`）

### 命令
```powershell
# 实例 1 运行中先 set_pet_hidden({ hidden: true })，随后启动第 2 个 clack-clack-rewrite.exe
```

### 预期
- 第 2 个进程快速退出，系统仅保留 1 个 `clack-clack-rewrite` 进程；原实例主窗口被唤醒重新显示。

### 实测输出
```text
Single-instance: beforeVisible=False secondExited=True afterVisible=True runningCount=1
```
