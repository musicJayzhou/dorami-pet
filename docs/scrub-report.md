# 身份清理与更名报告（Dorami Pet）

> 本报告记录仓库清理前命中项、旧→新命名映射、清理后 `git grep` 校验结果与实机编译启动验证。
> **发布提示**：本文件作为审计清单包含"旧→新"对照字面量，当前未加入版本库（`git grep` 对已跟踪文件输出为空）。若公开发布要求仓库内任何已提交文档均不含旧字面量，建议在最终推送前由主会话决定是否移除或忽略本报告。

---

## 1. 命名映射表（旧 → 新）

| 类别 | 旧值 | 新值 |
|---|---|---|
| 产品名 / 窗口标题 / 关于页品牌 | `Clack Clack` | `Dorami Pet` |
| 设置窗口标题 / `settings.html` | `Clack Clack 设置` | `Dorami Pet 设置` |
| 托盘提示文案 | `Clack Clack — 键鼠桌面伙伴` | `Dorami Pet — 键鼠桌面伙伴` |
| 托盘退出菜单项 | `退出 Clack Clack` | `退出 Dorami Pet` |
| 托盘 ID (`tray.rs`) | `mossling-tray` | `dorami-tray` |
| Tauri Bundle Identifier | `dev.zhenp.clackrewrite` | `dev.zhenp.dorami` |
| 上游配置路径常量 (`config.rs`) | `dev.mossling.companion` | 已移除（仅通过环境变量显式指定时触发只读导入） |
| 外部配置导入环境变量 (`config.rs`) | `CLACK_LEGACY_SETTINGS_PATH` | `DORAMI_LEGACY_SETTINGS_PATH` |
| npm 包名 / Rust crate / 二进制名 | `clack-clack-rewrite` / `clack-clack-rewrite.exe` | `dorami-pet` / `dorami-pet.exe` |
| Rust 库 crate 名 (`Cargo.toml` / `main.rs`) | `clack_clack_rewrite_lib` | `dorami_pet_lib` |
| Cargo 包描述 | `Clean-room desktop input companion` | `Interactive desktop pet that reacts to keyboard and mouse input` |
| 配置与日志目录（文档） | `%APPDATA%\dev.zhenp.clackrewrite` | `%APPDATA%\dev.zhenp.dorami` |
| 浏览器预览 LocalStorage Key | `clack-clack.preview.breed` | `dorami-pet.preview.breed` |
| 前端默认展示版本 (`shared/types.ts`) | `0.2.35-rewrite.1` | `0.1.0` |
| 品种 ID 与显示名 | `huangzongzi` / `黄粽子` | `tangerine` / `橘猫` |
| 后台线程名 (`input/win.rs`, `ipc.rs`) | `clack-input-windows` / `clack-input-emitter` / `clack-system-monitor` | `dorami-input-windows` / `dorami-input-emitter` / `dorami-system-monitor` |
| 单测临时目录/窗口名 | `clack-config-test-*` / `clack-diag-*` / `clack-fs-test` / `clack-hook-test-*` | `dorami-config-test-*` / `dorami-diag-*` / `dorami-fs-test` / `dorami-hook-test-*` |
| 注释与文档来源痕迹 | `spec-core.md`、`spec-ui.md`、`RUNTIME-FINDINGS.md`、`research/`、`§A.1` 等章节号、混淆符号名（`Pe`/`Hn`/`Zn`/`jn`/`ws.*` 等）、"原版/复刻/逆向/Clean-room/0.2.35" | 改写为描述 Dorami Pet 自身架构与行为的表述 |

---

## 2. 改前清单（按文件归类，文件:行号）

执行 `git grep -I -n -i -E 'clack|mossling|chingyim|gitee|老吴|黄粽子|huangzongzi|复刻|逆向|同款|clean.?room|原版|上游|取证|spec-core|spec-ui|RUNTIME-FINDINGS|research/|0\.2\.35|rewrite|@[0-9]{3,}'` 共命中 **33 个文件**（另有 `src/pet/*.ts` 注释中的 `§` 章节号与混淆符号引用已一并清理）：

- **`.gitignore`**：L13–L14（上游/逆向取证/原版安装包注释；保留忽略路径本身）
- **`README.md`**：L1, L3, L5–L7, L24, L33, L41, L50, L68, L85–L87（旧名、旧 Bundle ID、上游共存说明、绝对路径）
- **`report.md`**：L1, L3–L5, L11, L25, L27, L66, L79, L97, L99, L103（旧名、合规/原版说明、上游配置路径、旧 exe 名）
- **`docs/input-coords.md`**：L1, L3, L18, L33, L40, L56（原版运行时 CDP 反推、`research/spec/spec-core.md`、`RUNTIME-FINDINGS.md`、0.2.35）
- **`docs/m1-verify.md`**：L8, L17, L19, L48, L86（旧目录/进程/exe 名、与原版 9222 并存说明）
- **`docs/m4-audio.md`**：L3, L6, L10, L12, L18, L30, L32, L34, L36, L38, L41, L47, L49, L51, L53, L55, L67–L68, L92（Clean-Room 替代声明、原版参考测量源与并排对比行、旧目录名）
- **`docs/m5-verify.md`**：L12–L13, L59, L70, L90, L104, L126, L157, L161–L162, L173, L197, L201, L234, L238, L258, L262（旧路径/exe 名/Bundle ID/线程名/注册表值名、原版缺陷提及、`spec-ui.md`）
- **`index.html`**：L6, L10（`<title>` 与 `aria-label`）
- **`settings.html`**：L6（`<title>`）
- **`package.json`**：L2（`name`）
- **`package-lock.json`**：L2, L8（`name`）
- **`shared/ipc.ts`**：L33, L42（`PREVIEW_BREED_KEY` 与 `huangzongzi`）
- **`shared/types.ts`**：L1, L8, L166（`BreedId`、`APP_DISPLAY_VERSION`、`DEFAULT_SETTINGS.breed`）
- **`shared/settings-panel.ts`**：L103, L242, L248, L278, L285–L286, L305, L341, L390, L422, L467, L475, L643, L645, L709, L1000, L1023（版本判断、16 处品牌文案、`huangzongzi`/`黄粽子` 选项）
- **`src-tauri/Cargo.toml`**：L2, L4, L9, L13（`package.name`、`description`、`lib.name`、`bin.name`）
- **`src-tauri/Cargo.lock`**：L533（根包 `name`）
- **`src-tauri/tauri.conf.json`**：L3, L5–L6, L18（`productName`、`identifier`、`mainBinaryName`、`windows[0].title`）
- **`src-tauri/capabilities/default.json`**：L4（`description`）
- **`src-tauri/gen/schemas/capabilities.json`**：L1（由 `tauri-build` 自动重新生成）
- **`src-tauri/src/main.rs`**：L4（库入口调用名）
- **`src-tauri/src/lib.rs`**：L126, L152（启动日志里程碑后缀、`expect` 品牌名）
- **`src-tauri/src/config.rs`**：L9, L339, L361, L374, L408（`LEGACY_BUNDLE_ID`、环境变量名、单测路径与品种名）
- **`src-tauri/src/diag.rs`**：L100, L121（单测临时目录前缀）
- **`src-tauri/src/fullscreen.rs`**：L678, L713（单测名 `spec_ui_h1` 与测试窗口标题）
- **`src-tauri/src/ipc.rs`**：L240（监控线程名）
- **`src-tauri/src/tray.rs`**：L14–L15, L165, L406（`TRAY_ID`、`TRAY_TOOLTIP`、退出菜单项、设置窗口标题）
- **`src-tauri/src/input/keymap.rs`**：L1, L3, L121, L189（`spec-core.md` 注释）
- **`src-tauri/src/input/state.rs`**：L3, L12, L19, L30, L209, L457（`spec-core.md`、`0.2.35`、`RUNTIME-FINDINGS.md` 注释）
- **`src-tauri/src/input/win.rs`**：L4, L8, L88, L109, L124, L711（线程名与单测日志名）
- **`src/main.ts`**：L134, L147, L217, L246, L253, L263, L301, L340, L345, L349（`aria-label`、里程碑日志、章节号注释）
- **`src/pet/constants.ts`**：L3, L12, L14, L23, L51, L86–L87, L101, L157, L183（`huangzongzi`、章节号与混淆符号注释）
- **`src/pet/types.ts`**：L3（`BreedKey`）
- **`src/pet/demo.ts`**：L143（`huangzongzi`）
- **`src/pet/placeholder.ts`**：L28, L45（旧占位文案与注释）
- **`src/pet/{audio,draw-cat,draw-handover,draw-peripherals,handover,hit-regions,keymap,pose,projection,renderer}.ts`**：清理全部 `§` 规格章节号、混淆符号注释及 `Huangzongzi` 注释，行为逻辑零变更
- **`tools/synth_audio.py`**：L2–L6（头部 docstring 旧项目名与 clean-room 表述）

> 注：未发现 `Chingyim`、`gitee.com/chingyim`、`github.com/Chingyim`、`老吴`、`@47550` 等偏移号字面量命中。

---

## 3. 改后 `git grep` 验证输出

命令：
```powershell
git grep -n -i -E 'clack|mossling|chingyim'
```

输出（退出码 `1`，结果为空）：
```text
(empty)
```

扩展校验（`git grep -I -n -i -E 'clack|mossling|chingyim|gitee|老吴|黄粽子|huangzongzi|复刻|逆向|同款|clean.?room|原版|上游|取证|spec-core|spec-ui|RUNTIME-FINDINGS|0\.2\.35|rewrite|@[0-9]{3,}'`）同样为空（退出码 `1`）。

---

## 4. 构建、测试与实机启动验证

| 检查项 | 命令 | 结果 |
|---|---|---|
| 前端检查与打包 | `npm run build` (`tsc --noEmit && vite build`) | **PASS**（`dorami-pet@0.1.0`，30 modules，229 ms） |
| Rust 单元测试 | `cargo test --offline -- --test-threads=1` | **PASS**（20 passed, 0 failed, 0 warnings） |
| Release 编译 | `cargo build --release --offline` | **PASS**（产出 `src-tauri/target/release/dorami-pet.exe`，10,626,048 B） |
| 实机启动与出猫截图 | 启动 `dorami-pet.exe`，校验窗口标题/CDP 与截图 | **PASS**：窗口标题 `Dorami Pet`，CDP title `Dorami Pet`，200% DPI 渲染 `1128×960`（564×480 逻辑尺寸），截图保存至 `docs/scrub-verify.png`（已被 `.gitignore` 中 `docs/*.png` 忽略） |
