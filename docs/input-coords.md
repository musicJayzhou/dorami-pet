# 光标坐标约定与取证（`input.cursor`）

## 1. 结论（与规格和原版运行时 100% 一致）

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

## 2. 规格依据（`research/spec/spec-core.md`）

1. **§A.1–§A.2（画布与舞台坐标）**：
   - 主舞台逻辑尺寸为 `564 × 480` CSS px，缩放枢轴 `(230, 405)`。
   - 舞台 CSS 坐标 → 场景坐标函数 `mt(cursor, scale)`：`x_scene = (x_stage - 230) / S + 230`。
2. **§C.3（目光与头部追踪）**：
   - 头部偏航/俯仰：`T = tanh((cx - 231 - hl.x) / 165)`，`w = tanh((cy - 126 - hl.y) / 165)`。
   - 眼神注视：`gx = tanh((cx - 230) / 170) * 7 ...`，`gy = tanh((cy - 172) / 170) * 5 ...`。
   - 头部位于舞台 `(231, 126)`，说明 `cx, cy` 必须是相对舞台左上角的 CSS px。
3. **§D.3（鼠标移动、抚摸与无效哨兵）**：
   - 采样无效判定明确包含 `(x === -10000 && y === -10000)`。
   - 抚摸检测将 `cursor` 经 `mt(cursor, scale)` 映射后直接与坐姿猫身 9 椭圆 `Ce(r, pose)` 做命中判定，进一步印证 `cursor` 单位为舞台 CSS px。

---

## 3. 原版运行时 CDP 实测反推（Clack Clack 0.2.35，端口 9222）

实测环境：Windows 11 25H2 · 物理屏 `3840 × 2160` @ `200%` 缩放（`scale_factor = 2`，逻辑屏 `1920 × 1080`）。

同一时刻分别采集：
1. Per-Monitor V2 DPI 感知下 Win32 `GetCursorPos`（与 `WH_MOUSE_LL` 的 `MSLLHOOKSTRUCT.pt` 同源）：
   - `pt = (1280, 1597)`（物理像素）
2. 通过 CDP（`http://127.0.0.1:9222`）在原版主窗口内查询 Tauri 窗口 API 与 `get_state()`：
   ```json
   {
     "cursor": { "x": -930, "y": 200 },
     "seq": 16258,
     "screenX": 1570,
     "screenY": 599,
     "dpr": 2,
     "outer": { "x": 3140, "y": 1197 },
     "inner": { "x": 3140, "y": 1197 },
     "sf": 2
   }
   ```
3. 核验计算：
   - `x = (1280 - 3140) / 2.0 = -1860 / 2.0 = -930.0`（完全吻合）
   - `y = (1597 - 1197) / 2.0 = +400 / 2.0 = +200.0`（完全吻合）
   - 若物理像素差为奇数（如 `749 - 3140 = -2391`，`1408 - 1197 = +211`），则得 `(-1195.5, 105.5)`，与 `research/runtime/RUNTIME-FINDINGS.md §3` 记录的 `-1195.5, 105.5` 形态完全一致。

---

## 4. 代码落点

- 变换与哨兵：`src-tauri/src/input/state.rs`（`InputState::cursor_css`、`INVALID_CURSOR`）
- 窗口坐标与缩放因子刷新：`src-tauri/src/input/win.rs`（`InputHookHandle::refresh_window_metrics`），并在启动恢复位置、`WindowEvent::Moved`、`WindowEvent::ScaleFactorChanged`、`WindowEvent::Resized` 及 `reset_position` 时同步更新。
- 单元测试：`input::state::tests::cursor_transform_matches_cdp_empirical_measurements`。
