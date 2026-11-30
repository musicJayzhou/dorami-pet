# Dorami Pet 架构与模块概览报告

- Bundle ID：`dev.zhenp.dorami` / 产品名：`Dorami Pet` / 二进制：`dorami-pet.exe`
- 技术栈：Tauri 2 + Rust + 原生 TypeScript + Vite（零前端框架、完全离线运行）

---

## 1. 文件清单

| 路径（相对仓库根目录） | 用途 |
|---|---|
| `.gitignore` | 忽略 `node_modules/`、`dist/`、`src-tauri/target/` 等构建产物 |
| `package.json` / `package-lock.json` | 前端脚本与锁定依赖 |
| `tsconfig.json` | TypeScript 严格模式配置 |
| `vite.config.ts` | Vite 双入口构建（`index.html` + `settings.html`），dev 端口 `127.0.0.1:1420` |
| `index.html` | 桌宠透明窗口入口 |
| `settings.html` | 独立设置窗口入口 |
| `src/main.ts` / `src/style.css` / `src/pet/*` | 透明背景 + Canvas 2D 宠物渲染器、姿态状态机、拖动/右键菜单、事件订阅与 `diag_note` |
| `settings/main.ts` / `settings/style.css` | 设置窗口入口与样式 |
| `shared/types.ts` / `shared/ipc.ts` / `shared/settings-panel.ts` | 契约类型、Tauri IPC 封装、设置面板 UI |
| `src-tauri/Cargo.toml` / `Cargo.lock` / `build.rs` | Rust 工程清单、锁定表与 `tauri-build` |
| `src-tauri/tauri.conf.json` | 主窗口（564×480、transparent/alwaysOnTop/decorations=false/skipTaskbar/resizable=false）、CSP、NSIS |
| `src-tauri/capabilities/default.json` | `main` 与 `settings` 窗口权限（`core:default` + 窗口控制 + `autostart`） |
| `src-tauri/icons/{32x32.png,128x128.png,icon.png,icon.ico}` | 程序化生成的几何应用图标 |
| `src-tauri/src/main.rs` / `src/lib.rs` | 入口、单实例插件、自启插件、启动恢复位置与托盘装配 |
| `src-tauri/src/config.rs` | `StoredSettings{settings,position}` 原子写（`.settings-*.tmp` → rename）与可选外部配置只读导入 |
| `src-tauri/src/diag.rs` | `diag.log` 追加写入（`<unix_ms> <msg>`）及 1 MiB 轮转 |
| `src-tauri/src/tray.rs` | 系统托盘（显示/隐藏桌宠、设置、暂停、隐私、穿透、重置位置、退出）与窗口/位置管理 |
| `src-tauri/src/ipc.rs` | Tauri 命令实现、事件常量、窗口移动/关闭拦截、命中区轮询 |
| `src-tauri/src/input/{mod.rs,keymap.rs,state.rs,win.rs}` | Windows 全局只读低级键鼠钩子与输入状态机 |
| `src-tauri/src/fullscreen.rs` | 全屏检测与运行中应用列表 |
| `README.md` | 开发、构建、目录说明与配置路径 |

---

## 2. 依赖版本（已锁定）

### 前端（`package-lock.json`）
- `@tauri-apps/api`: `2.13.0`
- `@tauri-apps/cli`: `2.13.0`
- `vite`: `6.4.6`
- `typescript`: `5.9.3`
- `@types/node`: `22.20.7`

### Rust（`src-tauri/Cargo.lock`）
- `tauri`: `2.13.0`（features: `tray-icon`, `image-png`）
- `tauri-build`: `2.8.0`
- `tauri-plugin-single-instance`: `2.5.5`
- `tauri-plugin-autostart`: `2.7.0`
- `tray-icon`: `0.27.0` / `muda`: `0.22.0` / `wry`: `0.58.2` / `tao`: `0.38.0`
- `serde`: `1.0.229` / `serde_json`: `1.0.154`

---

## 3. 命令与契约注册表

### 已注册 Tauri Commands
| # | 命令名 | 状态 | 说明 |
|---|---|---|---|
| 1 | `get_state` | 已实现 | 返回设置、输入快照、位置、隐藏状态、自启状态、版本 |
| 2 | `get_settings_state` | 已实现 | 在 `get_state` 基础上附带 `configPath`、`diagLogPath` |
| 3 | `update_settings` | 已实现 | 合并 20 项设置补丁（含独立 `bubbleScale`）、原子落盘、更新 `alwaysOnTop`/`clickThrough`、广播 `pet-settings` |
| 4 | `set_hit_regions` | 已实现 | 接收前端上报命中区域并驱动透明区域点击穿透 |
| 5 | `begin_drag` | 已实现 | 调用主窗 `start_dragging()` |
| 6 | `reset_position` | 已实现 | 重置主窗至主屏右下安全区并落盘，广播 `pet-action` |
| 7 | `reset_window_bounds` | 已实现 | 恢复 564×480 逻辑尺寸并重置位置 |
| 8 | `set_pet_hidden` | 已实现 | 隐藏/显示主窗、刷新托盘状态、广播 `panel-status` + `pet-action` |
| 9 | `set_autostart` | 已实现 | 调用 `tauri-plugin-autostart` 启停并写 `diag.log` |
| 10 | `open_link` | 已实现 | 校验 `http(s)://` 后唤起系统默认浏览器 |
| 11 | `open_privacy_settings` | 已实现 | Windows 唤起 `ms-settings:privacy` |
| 12 | `list_running_apps` | 已实现 | 枚举当前可见顶层窗口应用列表 |
| 13 | `pick_fullscreen_app` | 已实现 | 通过原生文件选择框选取目标 `.exe` |
| 14 | `show_pet_menu` | 已实现 | 在主窗弹出上下文菜单 |
| 15 | `open_settings` | 已实现 | 打开或聚焦独立设置窗口 |
| 16 | `quit_app` | 已实现 | 记 `diag.log` 并 `app.exit(0)` |
| 17 | `diag_note` | 已实现 | 追加 `frontend <msg>` 至 `diag.log` |

### 事件名（4/4）
`pet-input`、`pet-settings`、`pet-action`、`panel-status`

### 设置字段（20 字段 + `position`）
`breed`, `handoverAnimation`, `duelVoice`, `keyboardSound`, `mouseSound`, `keyboardTone`, `mouseTone`, `keyboardVolume`, `mouseVolume`, `scale`, `bubbleScale`（新增：独立气泡缩放 `0.5`–`2.0`，默认 `1.0`）, `showKeyLabels`, `showKeyBubbles`, `privacyMode`, `paused`, `clickThrough`, `alwaysOnTop`, `reducedMotion`, `hideInFullscreen`, `fullscreenTargets` + `position { x, y }`

---

## 4. 构建与测试验证

- `npm run build`（`tsc --noEmit && vite build`）通过，产出 `dist/index.html`、`dist/settings.html` 及 `dist/assets/*`。
- `cargo test --offline` 通过（含配置读写、日志轮转、69 键码规范化、坐标变换、隐私屏蔽、全屏检测与 DPI 边界夹紧）。
- `cargo build --release` 通过，产出 `src-tauri/target/release/dorami-pet.exe`。
