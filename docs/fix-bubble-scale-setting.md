# 修复报告（续）：新增独立「气泡大小」(`bubbleScale`) 设置

> 验证环境：Windows 11（200% DPI，`devicePixelRatio=2`，舞台逻辑尺寸 `564×480`、物理画布 `1128×960`）· Release 构建 `src-tauri/target/release/dorami-pet.exe`

---

## 一、改动概要

1. **配置与校验（`src-tauri/src/config.rs`、`src-tauri/src/ipc.rs`）**
   - `Settings` / `SettingsPatch` 新增 `bubble_scale`（JSON 字段名 `bubbleScale`，默认 `1.0`，范围 `0.5`–`2.0`）。
   - `Settings` 带有 `#[serde(rename_all = "camelCase", default)]`，旧 19 字段 `settings.json` 缺少 `bubbleScale` 时自动回落 `1.0`，其余 19 字段完整保留。
   - 新增 `sanitize_bubble_scale(raw)`：非有限数回落 `1.0`，越界钳制至 `[0.5, 2.0]`；在启动加载（`ConfigStore::load_or_init`）与运行时更新（`ipc::update_settings`）两条路径均向 `diag.log` 记录一行钳制日志。
   - `get_state` / `get_settings_state` 自动回显 `settings.bubbleScale`。
2. **渲染接入（`src/pet/constants.ts`、`src/pet/renderer.ts`、`src/pet/demo.ts`）**
   - `drawBubbles` 在 `ctx.restore()` 后的逻辑舞台坐标系中，以 `sceneToStage({ x: bubble.x, y: bubble.y + 25 }, userScale)` 锚定气泡底边中心到爪子/键位上方（锚点仅取决于 `scale`，不随 `bubbleScale` 偏移），再围绕锚点执行 `ctx.scale(bubbleScale, bubbleScale)` 统一缩放气泡与 `14px` 键名文本，绝不与 `scale` 相乘。
3. **设置面板 UI（`shared/types.ts`、`shared/settings-panel.ts`）**
   - 在「通用 → 外观与动效」组紧邻「桌宠大小」下方新增同款滑杆「气泡大小」（`#bubble-scale`，`min="50" max="200" step="5"`，右侧百分比 `#bubble-scale-value` 显示 `100%`，120ms 防抖提交 + `change` 立即提交）。
4. **文档同步（`report.md`）**
   - 将设置字段说明由 19 字段更新为 20 字段，注明新增独立 `bubbleScale`。未触碰 `docs/character-spec.md`、`docs/character.schema.json` 及 `characters/**`。

---

## 二、编译与单元测试

- `npm run build`（`tsc --noEmit && vite build`）：**通过**（0 error，205ms）。
- `cargo test --offline -- --test-threads=1`：**21 passed, 0 failed**（含新增单测 `config::tests::bubble_scale_defaults_persists_and_clamps_with_diag_log`）。
- `cargo build --release --offline`：**通过**（0 error, 0 warning，18.89s）。

---

## 三、端到端实测数据

### 1. 设置窗口 UI 校验
- 窗口逻辑尺寸：`760×596`
- 「通用 → 外观与动效」行序：`["猫咪品种", "交换动画", "对峙配音", "桌宠大小", "气泡大小", "减少动态效果"]`
- 滑杆属性：`min="50"`, `max="200"`, `step="5"`, `value="100"`, 右侧输出 `"100%"`
- 截图：[fix-bubble-scale-settings.png](./fix-bubble-scale-settings.png)（`D:\Workspace\Pet\clack-clack-rewrite\docs\fix-bubble-scale-settings.png`）

### 2. 独立性测试（固定 `scale = 0.55`，`bubbleScale = 0.5 / 1.0 / 2.0`）

| `bubbleScale` | 猫身+键鼠外接框（物理 px） | 气泡主体外接框（`#fffdf6`） | 主体宽高比（基准 `0.5`） | 气泡完整外接框（含边框+阴影） | 截图路径 |
|---:|---|---|---|---:|---|
| `0.5` | **`300 × 301`** | `44 × 23` | `1.000 : 1.000` | `50 × 33` | [fix-bubble-scale-0.5.png](./fix-bubble-scale-0.5.png) |
| `1.0` | **`300 × 301`** | `88 × 46` | **`2.000 : 2.000`**（0.0%） | `96 × 62` | [fix-bubble-scale-1.0.png](./fix-bubble-scale-1.0.png) |
| `2.0` | **`300 × 301`** | `178 × 94` | **`4.045 : 4.087`**（+1.1% / +2.2%） | `190 × 119` | [fix-bubble-scale-2.0.png](./fix-bubble-scale-2.0.png) |

- 结论：三张截图猫身外接框**完全一致（`300×301 px`）**；气泡主体宽高比 `1 : 2.00 : 4.05`（宽）与 `1 : 2.00 : 4.09`（高），相对 `1 : 2 : 4` 最大误差 **2.2%（≤ 5%）**，锚点始终位于爪子上方。

### 3. 不受桌宠 `scale` 影响测试（固定 `bubbleScale = 1.0`，`scale = 0.4` vs `1.4`）

| `scale` | 猫身+键鼠外接框（物理 px） | 气泡完整外接框（物理 px） | 气泡差值 | 截图路径 |
|---:|---|---|---:|---|
| `0.4` | `219 × 220` | `96 × 60` | — | [fix-bubble-scale-pet-0.4.png](./fix-bubble-scale-pet-0.4.png) |
| `1.4` | `764 × 757`（`3.49× / 3.44×`） | `98 × 62` | **`dw = 2 px, dh = 2 px`**（≤ 2px） | [fix-bubble-scale-pet-1.4.png](./fix-bubble-scale-pet-1.4.png) |

### 4. 越界钳制与重启持久化实测
- 越界调用 `update_settings`：`bubbleScale=3.5` 返回 `2.0`，`bubbleScale=0.1` 返回 `0.5`，`diag.log` 实测写入：
  ```text
  1796059449846 update_settings: bubbleScale out of range (3.5) -> clamped to 2
  1796059449850 update_settings: bubbleScale out of range (0.1) -> clamped to 0.5
  ```
- 重启持久化：设为 `1.5` 后杀进程重启，`get_state.settings.bubbleScale === 1.5`、`get_settings_state.settings.bubbleScale === 1.5`。
- 旧 19 字段配置兼容：写入不含 `bubbleScale` 的旧配置（`breed="siamese"`, `scale=0.7`, `keyboardVolume=82`, `mouseVolume=64`, `showKeyLabels=false`, `reducedMotion=true` 等）并重启，读到 `bubbleScale === 1.0` 且其余 19 项原样保留、无报错。
