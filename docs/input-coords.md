# 光标坐标约定（`input.cursor`）

## 1. 坐标系定义

- **原点 `(0, 0)`**：主桌宠窗口客户区（舞台 / inner）左上角 `win.inner_position()`。
- **单位**：**CSS 像素（逻辑像素）**，即物理像素差值除以主窗口 DPI 缩放倍率 `scale_factor`：
  ```text
  cursor.x = (screen_physical_x - window_inner_physical_x) / scale_factor
  cursor.y = (screen_physical_y - window_inner_physical_y) / scale_factor
  ```
- **负值与 `.5` 值的成因**：
  - 当鼠标指针位于主桌宠窗口左侧（`pt.x < inner.x`）或上方（`pt.y < inner.y`）时，`cursor.x` / `cursor.y` 为负值（例如 `-930.0`、`-1195.5`）。
  - 在 200% DPI 缩放（`scale_factor = 2.0`）下，物理像素差值为奇数时除以 `2.0` 自然产生 `.5` CSS px（如 `-1195.5, 105.5`）。
- **无效/隐私屏蔽哨兵值**：`{ x: -10000.0, y: -10000.0 }`（当窗口指标尚未就绪、尚未采样到光标或 `systemPrivacy == true` 时返回）。

---

## 2. 前端消费约定

1. **画布与舞台坐标**：
   - 主舞台逻辑尺寸为 `564 × 480` CSS px，缩放枢轴 `(230, 405)`。
   - 舞台 CSS 坐标 → 场景坐标转换：`x_scene = (x_stage - 230) / S + 230`。
2. **目光与头部追踪**：
   - 头部偏航/俯仰：`yaw = tanh((cx - 231 - hl.x) / 165)`，`pitch = tanh((cy - 126 - hl.y) / 165)`。
   - 眼神注视：`gx = tanh((cx - 230) / 170) * 7 ...`，`gy = tanh((cy - 172) / 170) * 5 ...`。
   - 头部位于舞台 `(231, 126)`，因此 `cx, cy` 必须为相对舞台左上角的 CSS px。
3. **抚摸检测与无效哨兵**：
   - 采样无效判定包含 `(x === -10000 && y === -10000)`。
   - 抚摸检测将 `cursor` 映射至场景坐标后与坐姿猫身 9 椭圆做命中判定。

---

## 3. 200% DPI 核验算例

环境：Windows 11 · 物理屏 `3840 × 2160` @ `200%` 缩放（`scale_factor = 2`，逻辑屏 `1920 × 1080`）。

- 窗口客户区物理原点：`inner = (3140, 1197)`，缩放因子 `sf = 2.0`。
- 当 Win32 `GetCursorPos`（Per-Monitor V2 DPI 感知）返回 `pt = (1280, 1597)`：
  - `x = (1280 - 3140) / 2.0 = -930.0`
  - `y = (1597 - 1197) / 2.0 = +200.0`
- 当物理像素差为奇数（如 `pt = (749, 1408)`）：
  - `x = (749 - 3140) / 2.0 = -1195.5`
  - `y = (1408 - 1197) / 2.0 = +105.5`

---

## 4. 代码落点

- 变换与哨兵：`src-tauri/src/input/state.rs`（`InputState::cursor_css`、`INVALID_CURSOR`）
- 窗口坐标与缩放因子刷新：`src-tauri/src/input/win.rs`（`InputHookHandle::refresh_window_metrics`），并在启动恢复位置、`WindowEvent::Moved`、`WindowEvent::ScaleFactorChanged`、`WindowEvent::Resized` 及 `reset_position` 时同步更新。
- 单元测试：`input::state::tests::cursor_transform_matches_cdp_empirical_measurements`。
