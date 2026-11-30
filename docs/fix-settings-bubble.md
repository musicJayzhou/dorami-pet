# 修复报告：设置窗口打不开 + 键名气泡不随缩放变化

> 验证环境：Windows 11（200% DPI，`dpi=192`，`devicePixelRatio=2`）· Tauri 2.13.0 + wry 0.58.2 + WebView2
> 构建产物：`src-tauri/target/release/dorami-pet.exe`（Bundle ID：`dev.zhenp.dorami`）

---

## 一、问题 1：设置窗口打不开

### 1. 根因分析
定位到 **3 个叠加缺陷**（主阻断根因为 #1）：

1. **WebView2 `CoreWebView2EnvironmentOptions` 参数不一致（主根因）**
   - `src-tauri/tauri.conf.json` 中 `main` 窗口显式配置了 `"additionalBrowserArgs": "--autoplay-policy=no-user-gesture-required"`。
   - `wry 0.58.2`（`src/lib.rs:882, 1796-1800` 与 `src/webview2/mod.rs:343-351`）默认 `autoplay = true`，在未指定 `additional_browser_args` 时会自动传入 `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required`。
   - `tray.rs` 通过 `WebviewWindowBuilder::new(app, "settings", ...)` 创建设置窗口时未传 `additional_browser_args`，导致两窗口共享同一 WebView2 `userDataFolder` 却携带不同的 `AdditionalBrowserArguments`。WebView2 规范明确禁止同目录不同环境参数，`CreateCoreWebView2EnvironmentWithOptions` 直接返回失败（`HRESULT 0x8007139F / ERROR_INVALID_STATE`），导致第二个 `Tauri Window` 根本无法构建。
2. **错误被静默吞掉 + 菜单事件同步阻塞风险**
   - `tray.rs::handle_menu_action` 中 `MENU_SETTINGS` 分支写成 `let _ = open_or_focus_settings_window(app);`，将 `WebviewWindowBuilder::build()` 返回的 `Err` 彻底丢弃，因此 `diag.log` 没有任何错误记录。
   - 同时，`tauri 2.13.0`（`src/app.rs:2960-2967`）在持有 `menu.global_event_listeners` 锁的主线程上同步回调 `on_menu_event`，在回调内直接创建 WebView2（内部执行 `webview2_com::wait_with_pump` 嵌套消息泵）存在重入/死锁隐患。
3. **前端 Esc 隐藏权限缺口**
   - `settings/main.ts` 按 `Escape` 调用 `getCurrentWindow().hide()`，但 `core:window:default` 仅含只读权限，未含 `core:window:allow-hide` / `core:window:allow-close`。

### 2. 改动点
- `src-tauri/tauri.conf.json`：移除 `main` 窗口冗余的 `"additionalBrowserArgs"`，让 `main` 与 `settings` 统一复用 `wry` 默认的 WebView2 环境参数（仍自带 `--autoplay-policy=no-user-gesture-required` 与防迷你菜单/SmartScreen 参数）。
- `src-tauri/src/tray.rs`：
  - `handle_menu_action` 中 `MENU_SETTINGS` 改为经 `tauri::async_runtime::spawn` 异步派发，避免在 `on_menu_event` 持锁回调中同步创建窗口；所有菜单分支失败均写入 `diag.log`，不再吞异常。
  - `open_or_focus_settings_window` 增加并发创建防重入守卫（`SETTINGS_CREATING` `AtomicBool` RAII 守卫）、完整生命周期日志（`creating` / `created` / `focused (existing)` / `hidden on CloseRequested` / `build failed` 等），保持尺寸 `760×596`、最小 `340×260`，`CloseRequested` 时 `prevent_close()` + `hide()` 且不触碰桌宠 `main` 窗口。
- `src-tauri/src/ipc.rs`、`src-tauri/src/lib.rs`：补充 `open_settings` 异步命令（复用 `tray::open_or_focus_settings_window`），并为 `show_pet_menu` 失败路径补写 `diag.log`。
- `src-tauri/capabilities/default.json`：补充 `core:window:allow-hide`、`core:window:allow-close`。
- `settings/main.ts`：`hideOrCloseSettingsWindow` 失败路径改为写 `diagNote`，不再静默捕获。

---

## 二、问题 2：桌宠缩小时键名气泡不随缩放变化

### 1. 根因分析
- 原 `src/pet/renderer.ts` 中 `drawBubbles` 位于 `ctx.scale(S, S)`（`S = scale * 0.84`）的场景变换栈内（`ctx.restore()` 之前），导致 `scale` 调小时气泡外框（`h=25`、圆角、阴影、边框）与 `14px` 键名文字一同等比缩小。
- 说明：`showKeyLabels` 对应键盘 64 颗键帽表面的透视刻字（`src/pet/draw-peripherals.ts` `drawKeyboard`，须贴合键帽几何）；`showKeyBubbles` 对应爪子/键位上方浮出的键名气泡与键名文本（`src/pet/renderer.ts` `drawBubbles`）。

### 2. 改动点
- `src/pet/renderer.ts`：
  - 将 `drawBubbles` 移至 `ctx.restore()` 之后，在逻辑舞台坐标系（`564×480` CSS px，仅受 DPR 影响、不受 `settings.scale` 影响）中以固定视觉尺寸绘制（`font = "600 14px ..."`、`h = 25`、`w = max(28, round(textW + 18))`、圆角 `8`、`lineWidth = 1.5`、`3px` 阴影）。
  - 通过 `sceneToStage({ x: bubble.x, y: bubble.y + h }, userScale)` 将气泡底边中心锚定到缩放后的爪子/键位/鼠标上方，再以固定舞台像素速度上浮并夹紧在舞台可视范围内，避免在极端缩放下被窗口边缘裁切。
  - 保持 `!inHandover && settings.showKeyBubbles && !pose.privacy && !pose.systemPrivacy && !pose.paused` 条件，`privacyMode` 下仍完全隐藏。

---

## 三、验收与实测证据

### 1. 编译与单元测试
- `npm run build`（`tsc --noEmit && vite build`）：**通过**（0 error，产出 `dist/index.html`、`dist/settings.html` 及资源，206ms）。
- `cargo test --offline -- --test-threads=1`：**20 passed, 0 failed**。
- `cargo build --release --offline`：**通过**（0 error, 0 warning，产出 `src-tauri/target/release/dorami-pet.exe`）。

### 2. 设置窗口验收（Win32 枚举 + 关闭重开 + 截图）
对真实 `release` 进程（`PID=42612`，PerMonitorV2 `DPI=192`）的 Win32 `EnumWindows` 实测输出：

```text
=== STEP 1: Initial Windows (PID=42612) ===
HWND=0x8F0A62 Vis=True Ex=0x08080198 DPI=192 Class='Tauri Window' Title='Dorami Pet' Win=1128x960 ClientPhys=1128x960 ClientLogical=564x480

=== STEP 2: Open Settings ===
open_settings result: ok
SETTINGS_INFO={"url":"http://tauri.localhost/settings.html","title":"Dorami Pet 设置","innerW":760,"innerH":596,"dpr":2,"navButtons":["通用","键鼠同步","隐私与权限","关于"],"pageCount":4,"heading":"通用"}
HWND=0x8F0A62 Vis=True Ex=0x08080198 DPI=192 Class='Tauri Window' Title='Dorami Pet' Win=1128x960 ClientPhys=1128x960 ClientLogical=564x480
HWND=0x420A18 Vis=True Ex=0x00040110 DPI=192 Class='Tauri Window' Title='Dorami Pet 设置' Win=1546x1263 ClientPhys=1520x1192 ClientLogical=760x596

=== STEP 3: Send WM_CLOSE to Settings HWND=0x420A18 ===
HWND=0x8F0A62 Vis=True Ex=0x08080198 DPI=192 Class='Tauri Window' Title='Dorami Pet' Win=1128x960 ClientPhys=1128x960 ClientLogical=564x480
HWND=0x420A18 Vis=False Ex=0x00040110 DPI=192 Class='Tauri Window' Title='Dorami Pet 设置' Win=1546x1263 ClientPhys=1520x1192 ClientLogical=760x596

=== STEP 4: Reopen Settings ===
reopen_settings result: ok elapsedMs: 6
HWND=0x8F0A62 Vis=True Ex=0x08080198 DPI=192 Class='Tauri Window' Title='Dorami Pet' Win=1128x960 ClientPhys=1128x960 ClientLogical=564x480
HWND=0x420A18 Vis=True Ex=0x00040110 DPI=192 Class='Tauri Window' Title='Dorami Pet 设置' Win=1546x1263 ClientPhys=1520x1192 ClientLogical=760x596
SettingsCountAfterReopen=1 SameHwnd=True Visible=True
```

对应 `diag.log` 实测记录（无任何错误行）：
```text
1796057326724 settings window creating (760x596)
1796057326791 settings window created (760x596)
1796057326844 frontend settings window bootstrapped (M3)
1796057328007 settings window hidden on CloseRequested
1796057328687 settings window focused (existing)
1796057329225 settings window hidden on CloseRequested
```

验证结论：
- 出现第二个独立 `Tauri Window`（`HWND=0x420A18`），逻辑客户区精确为 **`760×596`**（200% DPI 物理 `1520×1192`），加载 `settings.html` 全部 4 页面板（`通用`、`键鼠同步`、`隐私与权限`、`关于`）。
- 发送 `WM_CLOSE` 后 `Vis=False`（隐藏不销毁）；再次打开耗时 `6ms`，`SettingsCountAfterReopen=1`、`SameHwnd=True`（复用原窗口、不重复创建）。
- 桌宠主窗全程保持 `Vis=True`、`Ex=0x08080198`（`WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`），置顶透明未被抢占。
- 截图路径：`docs/fix-settings-window.png`（[fix-settings-window.png](./fix-settings-window.png)）

### 3. 气泡固定尺寸验收（`scale=0.4` vs `scale=1.4` 同帧实测）
在真实 `release` 窗口（`1128×960` 物理像素 `@2x DPR`）注入同一按键脉冲 `Space`（`空格`），于 `scale=0.4` 与 `scale=1.4` 采集同帧 canvas 截图并量测像素外接框：

| 指标（物理像素 @2x DPR） | `scale = 0.4` | `scale = 1.4` | 差值 / 缩放比 | 验收结论 |
|---|---:|---:|---:|---|
| 猫身 + 键鼠外接框 | `219 × 218 px`（21,090 px） | `764 × 757 px`（252,633 px） | **3.49× / 3.47×**（理论 3.50×） | 场景正常随 `scale` 缩放 |
| 气泡主体外接框（`#fffdf6`） | `88 × 46 px`（`44 × 23` CSS px） | `88 × 46 px`（`44 × 23` CSS px） | **`dw = 0 px, dh = 0 px`** | ≤ 2px，通过 |
| 气泡完整外接框（含边框+阴影） | `96 × 58 px`（`48 × 29` CSS px） | `96 × 58 px`（`48 × 29` CSS px） | **`dw = 0 px, dh = 0 px`** | ≤ 2px，通过 |
| `privacyMode = true` 气泡像素 | `0 px` | — | 完全隐藏 | 通过 |

- `scale=0.4` 截图：`docs/fix-bubble-scale-0.4.png`（[fix-bubble-scale-0.4.png](./fix-bubble-scale-0.4.png)）
- `scale=1.4` 截图：`docs/fix-bubble-scale-1.4.png`（[fix-bubble-scale-1.4.png](./fix-bubble-scale-1.4.png)）
