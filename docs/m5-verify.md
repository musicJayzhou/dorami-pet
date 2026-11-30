# 系统集成与高 DPI 验证记录

> 环境：Windows 11（3840×2160 @ **200% 缩放，`dpi=192`**，逻辑桌面 `1920×1080`，工作区 `1920×1032`）· Tauri 2.13 + Rust + WebView2

---

## 1. 编译与单元测试（`cargo test` / `cargo build`）

### 命令
```powershell
cargo test --offline --manifest-path "src-tauri\Cargo.toml" -- --test-threads=1
cargo build --offline --manifest-path "src-tauri\Cargo.toml"
```

### 预期
- 全部单元测试通过（含 DPI 夹紧、椭圆/矩形命中测试、全屏几何/目标匹配/真实 Win32 全屏 `HWND` 检测、`diag.log` 轮转、配置读写、全局键鼠钩子）。
- `cargo build` 0 error / 0 warning。

### 实测输出
```text
running 19 tests
test config::tests::parses_legacy_schema_and_imports_readonly ... ok
test diag::tests::appends_timestamped_line ... ok
test diag::tests::rotates_to_backup_when_exceeding_max_bytes ... ok
test fullscreen::tests::matches_target_rules_empty_and_non_empty ... ok
test fullscreen::tests::rect_is_fullscreen_handles_maximized_and_autohide_taskbar ... ok
test fullscreen::tests::running_app_serializes_expected_fields ... ok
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
```

---

## 2. 高 DPI 适配（PerMonitorV2 + 200% 完整可见 + `reset_window_bounds` 不乘 DPR）

### 实现要点
- `src-tauri/app.manifest` 声明 `<dpiAwareness>PerMonitorV2, PerMonitor</dpiAwareness>` 与 Common-Controls v6，经 `src-tauri/build.rs` 通过 `tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"))` 嵌入可执行文件 `RT_MANIFEST`。
- `src-tauri/tauri.conf.json` 主窗口按**逻辑尺寸** `564 × 480` 创建（`transparent: true`, `alwaysOnTop: true`, `decorations: false`, `skipTaskbar: true`, `resizable: false`, `shadow: false`, `focus: false`, `focusable: false`, `backgroundColor: "#00000000"`, `backgroundThrottling: "disabled"`）。
- `reset_window_bounds` 仅接受逻辑尺寸（默认 `564×480`），调用 `Size::Logical(LogicalSize::new(w, h))`，禁止再乘 `devicePixelRatio`。

### 命令
```powershell
# 1) 验证 PE 内嵌 manifest 含 PerMonitorV2
$ascii = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes("src-tauri\target\release\dorami-pet.exe"))
$ascii.IndexOf("PerMonitorV2") -ge 0
```

### 预期
- PE manifest 含 `PerMonitorV2`。
- 200% 缩放下 `GetDpiForWindow = 192`，`GetWindowRect` 物理尺寸 = `1128 × 960`（`564×2`, `480×2`）。
- 页面 `innerWidth=564`, `innerHeight=480`, `devicePixelRatio=2`, `canvas.width=1128`, `canvas.height=960`；桌宠完整可见、不被裁剪。
- 调用 `reset_window_bounds({ width: 564, height: 480 })` 后物理尺寸仍为 `1128 × 960`（不发生二次缩放）。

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

reset_window_bounds({ width: 564, height: 480 }):
  "目标 564×480 (logical), actual 1128×960 (physical @2.00x)"
After reset_window_bounds: physSize=1128x960
```
200% 缩放下整只猫、键盘与鼠标完整可见，无裁剪。

---

## 3. 位置保存（逻辑坐标）与启动越界夹紧

### 命令
```powershell
# 1) 预置越界坐标 position: { x: 3155, y: 1017 } 到 %APPDATA%\dev.zhenp.dorami\settings.json 后启动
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
- `set_hit_regions` 接收逻辑坐标的 `ellipse` 与 `rect` 区域列表并校验有限性；后台 `dorami-system-monitor` 线程（30ms 轮询、无变化零 Win32 写操作）通过 `GetCursorPos` + `ClientToScreen` + `GetClientRect` + `GetDpiForWindow` 计算相对逻辑坐标并驱动 `WS_EX_TRANSPARENT` 切换（始终保留 `WS_EX_LAYERED`）。
- `settings.clickThrough == true` 时恒定穿透；左键拖动中（`begin_drag` → `win.start_dragging()` / `WM_NCLBUTTONDOWN HTCAPTION`）保持可交互不断触。

### 预期与实测
- 光标在宠物命中区外：`WS_EX_TRANSPARENT` 置位（`0x080C0138`），点击穿透落到下层窗口。
- 光标在宠物命中区内：`WS_EX_TRANSPARENT` 清除（`0x08040118`），窗口接收左键拖动与右键菜单事件。

---

## 5. 开机自启（`set_autostart` + `reg query`）

### 命令
```powershell
# 分别调用 set_autostart({ enabled: true }) 与 set_autostart({ enabled: false })，每次随后执行：
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
```

### 预期与实测
- 开启后在 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入值名 **`Dorami Pet`**（类型 `REG_SZ`），指向本程序可执行路径 `dorami-pet.exe`。
- 关闭后该注册表项被清理删除。

---

## 6. 全屏自动隐藏 + `list_running_apps` + `pick_fullscreen_app`

### 命令
```powershell
cargo test --offline --manifest-path "src-tauri\Cargo.toml" win32_inspect_hwnd_detects_real_borderless_fullscreen_and_filters_targets
```

### 预期与实测
- `list_running_apps` 返回 `{ id, appName, title, dir }` 结构（含 PE `FileDescription` 读取）。
- `pick_fullscreen_app` 使用 `rfd 0.15` 异步打开 `.exe` 文件选择框（标题 `选择要隐藏桌宠的程序`，筛选器 `应用程序` / `.exe`），选中后追加到 `fullscreenTargets` 并广播 `pet-settings`。
- `hideInFullscreen=true` 且前景窗口覆盖显示器整屏时自动隐藏桌宠（`fullscreenTargets` 为空则任意全屏应用隐藏；非空则仅匹配目标隐藏），退出全屏后恢复显示。
- 真实 Win32 全屏 `HWND` 检测与目标过滤测试通过。

---

## 7. 诊断日志（`diag.log` 与轮转策略）

- 路径：`%APPDATA%\dev.zhenp.dorami\diag.log`
- 行格式：`<unix_ms> <message>`（换行符清洗为空格；前端 `diag_note` 兼容 `note` 与 `message` 参数名，统一追加 `frontend ` 前缀）
- 体积上限与轮转：单文件上限 **1 MiB**（`DEFAULT_MAX_LOG_BYTES = 1_048_576`）；写入前若超出上限，轮转重命名为单代备份 `diag.log.1`（总磁盘上限 ≤ 2 MiB；若重命名被占用则原地截断兜底）。
- 轮转单测：`test diag::tests::rotates_to_backup_when_exceeding_max_bytes ... ok`。

---

## 8. 单实例唤醒（`tauri-plugin-single-instance`）

- 实例 1 运行中隐藏主窗，随后启动第 2 个 `dorami-pet.exe`；第 2 个进程快速退出，系统仅保留 1 个 `dorami-pet` 进程，原实例主窗口被唤醒重新显示。
- 实测：`Single-instance: beforeVisible=False secondExited=True afterVisible=True runningCount=1`。
