# M0 骨架搭建报告（`clack-clack-rewrite`）

- 目标路径：`D:\Workspace\Pet\clack-clack-rewrite`
- Bundle ID：`dev.zhenp.clackrewrite` / 产品名：`Clack Clack` / 二进制：`clack-clack-rewrite.exe`
- 合规声明：Clean-room 重写，未复制原版任何 JS/CSS/WAV/图标，未触碰原版安装目录、`settings.json`、`research/`、`.agy/` 与 `CLACK-PLAN.md`。

---

## 1. 文件清单

| 路径（相对 `clack-clack-rewrite/`） | 用途 |
|---|---|
| `.gitignore` | 忽略 `node_modules/`、`dist/`、`src-tauri/target/` 等 |
| `package.json` / `package-lock.json` | 无框架前端脚本与锁定依赖 |
| `tsconfig.json` | TypeScript 严格模式配置 |
| `vite.config.ts` | Vite 双入口构建（`index.html` + `settings.html`），dev 端口 `127.0.0.1:1420` |
| `index.html` | 桌宠透明窗口入口 |
| `settings.html` | 独立设置窗口入口 |
| `src/main.ts` / `src/style.css` / `src/pet/placeholder.ts` | 透明背景 + Canvas 2D 占位矩形、拖动/右键菜单、事件订阅与 `diag_note` |
| `settings/main.ts` / `settings/style.css` | 设置窗口入口与基础暗色样式 |
| `shared/types.ts` / `shared/ipc.ts` / `shared/settings-panel.ts` | 契约类型、16 命令 + 4 事件 IPC 封装、最小设置面板 |
| `src-tauri/Cargo.toml` / `Cargo.lock` / `build.rs` | Rust 工程清单、锁定表与 `tauri-build` |
| `src-tauri/tauri.conf.json` | 主窗口（360×260、transparent/alwaysOnTop/decorations=false/skipTaskbar/resizable=false）、CSP、NSIS |
| `src-tauri/capabilities/default.json` | `main` 与 `settings` 窗口权限（`core:default` + `autostart`） |
| `src-tauri/icons/{32x32.png,128x128.png,icon.png,icon.ico}` | Clean-room 程序化生成的几何图标 |
| `src-tauri/src/main.rs` / `src/lib.rs` | 入口、单实例插件、自启插件、启动恢复位置与托盘装配 |
| `src-tauri/src/config.rs` | `StoredSettings{settings,position}` 原子写（`.settings-*.tmp` → rename）+ 原版 `dev.mossling.companion\settings.json` 只读导入 |
| `src-tauri/src/diag.rs` | `diag.log` 追加写入（`<unix_ms> <msg>`） |
| `src-tauri/src/tray.rs` | 系统托盘（显示/隐藏桌宠、设置、重置位置、退出）与窗口/位置管理 |
| `src-tauri/src/ipc.rs` | 16 个 Tauri 命令实现、4 事件常量、窗口移动/关闭拦截 |
| `src-tauri/src/input/{mod.rs,win.rs}` | M1 全局低级钩子骨架与 `PetInputEvent` 类型 |
| `src-tauri/src/fullscreen.rs` | M5 全屏检测与运行中应用列表骨架 |
| `README.md` | 开发、构建、目录说明与配置路径 |

---

## 2. 依赖版本（已锁定实测）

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

### 工具链
- `rustc` / `cargo`: `1.100.1` (`stable-x86_64-pc-windows-msvc`)
- `node`: `v26.13.1` / `npm`: `11.20.0`
- MSVC Build Tools: `14.44.35207` + Windows SDK `10.0.26100.0`（构建时需显式设置 `PATH`/`LIB`/`INCLUDE` 或加载 `vcvars64.bat`）

---

## 3. 命令与契约注册表

### 已注册 Tauri Commands（16/16，逐字一致）
| # | 命令名 | 状态（M0） | 说明 |
|---|---|---|---|
| 1 | `get_state` | 已实现 | 返回设置、位置、隐藏状态、自启状态、是否导入原版配置、版本 |
| 2 | `get_settings_state` | 已实现 | 在 `get_state` 基础上附带 `configPath`、`diagLogPath` |
| 3 | `update_settings` | 已实现 | 合并 19 项设置补丁、原子落盘、更新 `alwaysOnTop`/`clickThrough`、广播 `pet-settings` |
| 4 | `set_hit_regions` | 骨架已接 | 缓存前端上报命中区域（M5 接入穿透轮询） |
| 5 | `begin_drag` | 已实现 | 调用主窗 `start_dragging()` |
| 6 | `reset_position` | 已实现 | 重置主窗至主屏右下安全区并落盘，广播 `pet-action` |
| 7 | `reset_window_bounds` | 已实现 | 恢复 360×260 逻辑尺寸并重置位置 |
| 8 | `set_pet_hidden` | 已实现 | 隐藏/显示主窗、刷新托盘文案、广播 `panel-status` + `pet-action` |
| 9 | `set_autostart` | 已实现 | 调用 `tauri-plugin-autostart` 启停并写 `diag.log` |
| 10 | `open_link` | 已实现 | 校验 `http(s)://` 后唤起系统默认浏览器 |
| 11 | `open_privacy_settings` | 已实现 | Windows 唤起 `ms-settings:privacy` |
| 12 | `list_running_apps` | 骨架占位 | 返回空数组（M5 实现） |
| 13 | `pick_fullscreen_app` | 骨架占位 | 返回 `None`（M5 实现） |
| 14 | `show_pet_menu` | 已实现 | 在主窗弹出托盘同款上下文菜单 |
| 15 | `quit_app` | 已实现 | 记 `diag.log` 并 `app.exit(0)` |
| 16 | `diag_note` | 已实现 | 追加 `frontend <msg>` 至 `diag.log` |

### 事件名（4/4）
`pet-input`、`pet-settings`、`pet-action`、`panel-status`

### 设置字段（19 字段 + `position`，逐字一致）
`breed`, `handoverAnimation`, `duelVoice`, `keyboardSound`, `mouseSound`, `keyboardTone`, `mouseTone`, `keyboardVolume`, `mouseVolume`, `scale`, `showKeyLabels`, `showKeyBubbles`, `privacyMode`, `paused`, `clickThrough`, `alwaysOnTop`, `reducedMotion`, `hideInFullscreen`, `fullscreenTargets` + `position { x, y }`

---

## 4. 已验证与未验证项

### 已验证
- `npm install` 成功（20 packages installed，生成 `package-lock.json`）。
- `npm run build`（`tsc --noEmit && vite build`）通过，产出 `dist/index.html`、`dist/settings.html` 及 `dist/assets/*`。
- `cargo fetch` 成功（通过 `127.0.0.1:7897` 代理），生成 `src-tauri/Cargo.lock`。
- `cargo build --offline` 编译链接通过（0 error / 0 warning），产出 `src-tauri/target/debug/clack-clack-rewrite.exe`（14,967,296 B）。
- `cargo test --offline` 通过（2/2）：
  - `config::tests::parses_legacy_schema_and_imports_readonly`：验证原版 19 字段 + `position` JSON 无损解析、只读导入不修改源文件、启动重置 `clickThrough`、原子写无 `.settings-*.tmp` 残留。
  - `diag::tests::appends_timestamped_line`：验证 `<unix_ms> <msg>` 日志格式与换行净化。

### 未验证（待人工桌面交互验证）
- 实际启动 `clack-clack-rewrite.exe` 检查透明无边框置顶渲染（WebView2 透明背景）、托盘右键菜单交互、单实例重复启动拦截、以及 `npm run tauri build` 生成 NSIS 安装包。
- 在不手动注入 `PATH`/`LIB`/`INCLUDE` 的普通 shell 中 `rustc` 自动定位 `link.exe`（待确认 VS Build Tools 安装器完全结束并刷新注册表/环境）。
