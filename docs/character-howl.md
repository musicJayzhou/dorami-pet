# CharacterSpec v1.2 增量报告：换猫姿态与仰天长啸（`behavior.howl`）

> **版本增量**：CharacterSpec v1.2（加法扩展，`schemaVersion` 仍为 `1`，完全向后兼容 v1.0 / v1.1 角色包）  
> **适用范围**：角色级可选换猫行为；仅声明 `behavior.handoverPose = "howl"` 的角色（如西高地白梗）启用仰天长啸，其余角色与缺省旧包均保持默认双宠对峙（`"duel"`）。  
> **文档性质**：契约规格、数据包变更与渲染器（`src/pet/**`）完整实现说明（本次**不修改** `src/pet/**` 与 `src-tauri/**` 代码，由后续渲染器实现者按本规范直接落地）。

---

## 1. 契约 Diff（v1.2 增量）

### 1.1 `docs/character.schema.json` Diff

```diff
--- a/docs/character.schema.json
+++ b/docs/character.schema.json
@@ -2,7 +2,7 @@
   "$schema": "https://json-schema.org/draft/2020-12/schema",
   "$id": "https://dorami-pet.local/schemas/character-v1.schema.json",
   "title": "CharacterSpec v1",
-  "description": "Dorami Pet 参数化角色包契约 v1（CharacterSpec；v1.1 2026-12-01 增量：新增 whiskers/eyebrows，向后兼容 v1.0 旧包）。...",
+  "description": "Dorami Pet 参数化角色包契约 v1（CharacterSpec；v1.1 2026-12-01 增量：新增 whiskers/eyebrows；v1.2 增量：新增 behavior.handoverPose / behavior.howl，向后兼容 v1.0/v1.1 旧包）。...",
@@ -81,7 +81,10 @@
     "audio": {
       "$ref": "#/$defs/audio"
+    },
+    "behavior": {
+      "$ref": "#/$defs/behavior"
     }
   },
@@ -536,5 +539,63 @@
         "label": { ... }
       }
+    },
+    "howlBehavior": {
+      "type": "object",
+      "additionalProperties": true,
+      "properties": {
+        "headTilt":  { "type": "number", "minimum": 0.6, "maximum": 1.2, "default": 0.9 },
+        "mouthOpen": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.85 },
+        "chestLift": { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.7 },
+        "tailLift":  { "type": "number", "minimum": 0.0, "maximum": 1.0, "default": 0.6 }
+      }
+    },
+    "behavior": {
+      "type": "object",
+      "additionalProperties": true,
+      "properties": {
+        "handoverPose": {
+          "type": "string",
+          "enum": ["duel", "howl"],
+          "default": "duel"
+        },
+        "howl": {
+          "$ref": "#/$defs/howlBehavior",
+          "default": { "headTilt": 0.9, "mouthOpen": 0.85, "chestLift": 0.7, "tailLift": 0.6 }
+        }
+      }
     }
   }
 }
```

### 1.2 `docs/character-spec.md` Diff 摘要

- 头部增量修订行追加 `v1.2 增量：新增 behavior.handoverPose / behavior.howl`。
- 第 3.1 节顶层字段表新增可选字段 `behavior`（缺省 `{ handoverPose: "duel" }`）。
- 新增第 3.7 节 `behavior` 字段总表与第 4.4 节 `behavior` 枚举/钳制速查表。
- 第 5 节两层保护策略纳入 `behavior.howl.*` 范围校验与运行时防御性钳制。
- 第 7.2 节交接动画时间归一化增补 `howl` 三段相位与相位 18% 音频触发说明。
- 第 8 节校验错误码清单新增 `ERR_INVALID_BEHAVIOR`；第 9 节版本演进策略补充 v1.2 说明；第 10 节示例 JSON 显式补充 `"behavior": { "handoverPose": "duel" }`。

---

## 2. `behavior.howl` 参数含义、默认值与钳制范围

| 参数 | 类型 | 合法/钳制范围 | 默认值 | 西高地取值 | 物理映射与视觉语义 |
|---|---|---|---|---|---|
| `behavior.handoverPose` | `enum` | `"duel" \| "howl"` | `"duel"` | `"howl"` | 角色级换猫对峙相位行为开关；缺省或旧包一律视为 `"duel"`。 |
| `behavior.howl.headTilt` | `number` | `[0.6, 1.2]` | `0.9` | `0.9` | 仰头程度倍率：映射峰值仰角 $\theta_{\text{peak}} = 55^\circ \times (\text{headTilt} / 1.2)$（`0.6→27.5°`、`0.9→41.25°`、`1.2→55.0°`），相对坐姿/静态基准为 `+0°`。 |
| `behavior.howl.mouthOpen` | `number` | `[0.0, 1.0]` | `0.85` | `0.85` | 下颌张开幅度：映射峰值下颌开合角 $\alpha_{\text{peak}} = 28^\circ \times \text{mouthOpen}$（西高地 `0.85→23.8°`）。 |
| `behavior.howl.chestLift` | `number` | `[0.0, 1.0]` | `0.7` | `0.7` | 胸腔上提幅度：控制前胸沿 `-Y` 上挺（最高 `-14 px`）与前缘外扩（最高 `+6 px`）。 |
| `behavior.howl.tailLift` | `number` | `[0.0, 1.0]` | `0.6` | `0.6` | 尾巴上扬幅度：控制尾中段至尾尖沿 `-Y` 上扬（最高 `-28 px`）及根部后扬倾角。 |

**运行时解析兜底规则**：
- 若角色包省略 `behavior`，等效 `{ handoverPose: "duel" }`。
- 若 `handoverPose === "howl"` 且省略 `howl` 或省略其中任意子键，按上表默认值补全。
- 数值为非有限数或错误类型时触发 `ERR_INVALID_BEHAVIOR`；有限数越界时在 Schema 层拒绝、在运行时加载层 `clamp(v, min, max)` 并记入 `diag.log`。

---

## 3. 三段时序图（文本）

设有效长啸时长 $D_{\text{howl}} = \text{clamp}(D_{\text{audio}}, 3.0\text{ s}, 5.0\text{ s})$（单位 ms：`3000 .. 5000`；无自定义 `audio.wav` 时取默认 `3000 ms`）。令归一化相位 $T = \frac{t - t_{\text{howlStart}}}{D_{\text{howl}}} \in [0, 1]$：

```text
整场换猫流程（当 incoming.behavior.handoverPose === "howl"）
================================================================================
[旧宠 resident] : 坐姿 --(淡出 0..600ms alpha 1→0)--> [彻底消失，不进入对峙]
[新宠 visitor ] : 入场走到居中位 x=231 (approach) --> [ === howl 对峙相位 === ] --> 落座 sit --> 恢复 work
                  |<------ 固定入场段 ------>|        |<-- D_howl = 3.0~5.0s -->|   |<- 固定落座 ->|

howl 对峙相位内部三段分解（T ∈ [0.00, 1.00]）
================================================================================
T:      0.00          0.18                                        0.82          1.00
        |------(1)-----|--------------------(2)--------------------|------(3)-----|
阶段:    蓄势 (0-18%)              仰头长啸 (18-82%)                 收势 (82-100%)
时长@3s: 0 .. 540 ms               540 .. 2460 ms (1920 ms)          2460 .. 3000 ms
时长@5s: 0 .. 900 ms               900 .. 4100 ms (3200 ms)          4100 .. 5000 ms

头仰角θ: 0° ──微低头(-4°)──► 急扬至 θ_peak ═══ 维持 θ_peak (±1.5°颤) ═══► 平滑回落至 0°
下颌角α: 0° ──闭口微蓄──────► 张开至 α_peak ═══ 维持 α_peak (±1.2°颤) ═══► 闭合回 0°
胸/尾  : 0  ──微沉蓄力──────► 抬升至 1.0    ═══ 维持 1.0 (+呼吸起伏)   ═══► 回落至 0

音频触发:               ▲ T = 0.18 触发播放（audioCueMs = howlStartMs + 0.18 * D_howl）
                        |===================== 啸叫发声 =====================|\ 50ms 淡出
                                                                              T = 1.00 结束

打断切换（任意时刻 T_int < 0.82 收到新角色切换，不排队）:
        ... ──► T_int ──[冻结当前姿态值，停止音频，映射至收势]──► (82%→100% 收势) ──► 立即切新流程
```

---

## 4. 给渲染器的详细实现说明（`src/pet/**`）

> 本节直接对齐现有 `src/pet/handover.ts`、`src/pet/draw-handover.ts`、`src/pet/draw-cat.ts`、`src/pet/projection.ts`、`src/pet/audio.ts` 与 `src/main.ts` 的坐标系和架构，实现者无需再做二次设计。

### 4.1 姿态几何与变换公式（防穿模硬约束）

Canvas 2D 为右手屏幕坐标系（`+X` 向右、`+Y` 向下）。在 `drawHandoverCat` 内通过 `ctx.scale(dir, 1)` 将角色规范为面向 `+X`（`dir = +1`）：

1. **三段包络函数（归一化相位 $T \in [0, 1]$）**：
   - **蓄势段 $T \in [0, 0.18)$**，令 $u_1 = T / 0.18 \in [0, 1]$：
     - 标准模式：前 $40\%$（$u_1 \in [0, 0.4)$）轻微下压蓄力 `dip = sin(π * (u_1 / 0.4))`，产生 `-4°` 预备低头与 `+5 px` 轻蹲；后 $60\%$（$u_1 \in [0.4, 1]$）经 `smoothstep((u_1 - 0.4) / 0.6)` 快速抬升至峰值：
       - 仰头权重 $e_{\text{tilt}} = \text{smoothstep}((u_1 - 0.4) / 0.6)$，总仰角 $\theta = \theta_{\text{peak}} \cdot e_{\text{tilt}} - 4^\circ \cdot \text{dip}$。
       - 张嘴权重 $e_{\text{mouth}} = \text{smoothstep}((u_1 - 0.55) / 0.45)$（略晚于抬头，在 $T=0.18$ 恰好完全张开迎接音频起音）。
       - 胸腔与尾巴权重 $e_{\text{body}} = \text{smoothstep}((u_1 - 0.35) / 0.65)$。
   - **仰头长啸段 $T \in [0.18, 0.82)$**，令 $u_2 = (T - 0.18) / 0.64 \in [0, 1]$：
     - $e_{\text{tilt}} = 1.0$、$e_{\text{mouth}} = 1.0$、$e_{\text{body}} = 1.0$。
     - 叠加细微长啸共振（`reducedMotion = true` 时全部置 `0`）：
       - 仰头共振：$\Delta\theta_{\text{vib}} = 1.5^\circ \cdot \sin(2\pi \cdot 2.5 \cdot t_{\text{sec}})$
       - 下颌共振：$\Delta\alpha_{\text{vib}} = 1.2^\circ \cdot \sin(2\pi \cdot 4.0 \cdot t_{\text{sec}})$
       - 胸腔呼吸起伏：$\Delta y_{\text{breath}} = -2.0 \cdot \sin(2\pi \cdot 2.0 \cdot t_{\text{sec}})$ px
   - **收势段 $T \in [0.82, 1.00]$**，令 $u_3 = (T - 0.82) / 0.18 \in [0, 1]$：
     - 标准模式：$r = 1 - \text{smoothstep}(u_3)$；所有权重乘以 $r$（若因打断进入收势，则以打断瞬间快照值 `snapTilt / snapMouth / snapBody` 乘以 $r$，保证零跳变）。

2. **头部绕颈部枢轴上仰（`headTilt`）**：
   - 峰值仰角：$\theta_{\text{peak}} = \text{clamp}(55^\circ \times (\text{headTilt} / 1.2), 0^\circ, 55^\circ)$，弧度 $\text{tiltRad} = \theta \cdot \pi / 180$。
   - **颈部枢轴（Neck Pivot）坐标**：
     - 侧身/站立视图（`sideBlend` 近 `1`）：颈枢轴取躯干颈口中心 `neckX = lerp(0, 42 * bodyLen, sideBlend)`、`neckY = lerp(-168, -148, cat.stand) + bob + legShiftY`；原头部中心 `(headX, headY)` 位于枢轴上方偏前。
     - 变换顺序（**强制在 `drawHead` 外层或入口同一矩阵栈执行**）：
       ```ts
       ctx.save();
       ctx.translate(neckX, neckY);
       ctx.rotate(-tiltRad); // 面朝 +X 时逆时针（负弧度）使鼻尖向 -Y 天空上仰
       ctx.translate(headX - neckX, headY - neckY);
       // ... 在此矩阵下绘制整颗头（轮廓、耳朵、眼睛、眉毛、口鼻、下颌、胡须）
       ctx.restore();
       ```
     - 若处于前视/3/4 视（`sideBlend < 1`），`createHeadProjector(yaw, pitch)` 同步叠加负向 `pitchOffset = -tiltRad * 0.45 * (1 - sideBlend)`（在 `projection.ts` 中 `y * cp + z * cy * sp` 当 `sp < 0` 时鼻尖上移），同时保持颈枢轴旋转主导轮廓仰角，避免极端俯仰导致伪 3D 椭圆翻转。
     - **舞台顶边界防裁切**：当 `headTilt > 1.0` 且仰角接近 `55°` 时，头顶耳尖可能逼近画布上沿；对 `neckY` 施加微量下沉补偿 `clamp((θ - 35°) / 20°, 0, 1) * 8` px，确保耳尖不超出舞台顶部。

3. **下颌张开（`mouthOpen`）**：
   - 峰值张角：$\alpha_{\text{peak}} = 28^\circ \times \text{mouthOpen}$，当前张角 $\alpha = \alpha_{\text{peak}} \cdot e_{\text{mouth}} + \Delta\alpha_{\text{vib}}$（钳制于 `[0°, 28°]`）。
   - **下颌铰链点（Jaw Pivot）**：定义在**头部局部坐标系**内（即已处于 `rotate(-tiltRad)` 矩阵下）：
     - 侧身/半侧吻部（`short-snout` / `long-snout` / `cat`）：`jawPivot = (26 * hw, 24 * hh)`（口角后端），下颌长度 `jawLen = (isLongSnout ? 32 : 24) * hw`。
   - **绘制顺序（位于头部轮廓之后、胡须之前）**：
     1. 当 $\alpha > 1.5^\circ$ 时，先以 `jawPivot` 为顶点绘制深色口腔楔形/椭圆（颜色 `#3a1c1e`），并在下颌内缘绘制柔和舌形高光（`#d97b82`，透明度随 `e_mouth` 渐显）。
     2. 再将下颌轮廓（下巴与下唇弧线）绕 `jawPivot` 顺时针旋转 `+(α * π / 180)`（在面向 `+X` 侧视图中正弧度使下颌向下张开，与上颌形成清晰的“O/V”形狼啸口型），用 `palette.body` / `muzzleFill` 填充并以 `palette.outline` 描边。
     3. 当 `mouthOpen = 0` 或 $\alpha \le 1.5^\circ$ 时，跳过口腔与分离下颌绘制，完全回退既有闭合口型。

4. **胸腔上提（`chestLift`）与躯干约束**：
   - 仅作用于躯干上半部顶点（`deformPoint` 中 `y < -82` 区域），令脊柱权重 $w_{\text{chest}} = \text{clamp}((-82 - y) / 90, 0, 1)$：
     - 垂直上提：$\Delta y_{\text{chest}} = (-14 \cdot \text{chestLift} \cdot e_{\text{body}} + \Delta y_{\text{breath}}) \cdot w_{\text{chest}}$。
     - 前胸外扩（仅 `x > 0` 前胸控制点）：$\Delta x_{\text{chest}} = +6 \cdot \text{chestLift} \cdot e_{\text{body}} \cdot w_{\text{chest}}$。
   - **接地硬约束**：四肢落地段（`y ≥ -82` 过渡至脚底 `y = 0`）不叠加 `chestLift` 位移，确保四爪稳稳踩在地面 `y = 0` 不悬空。
   - **禁用对峙态形变**：`howl` 全程强制 `tension = 0`（不触发 `KF_BRACED` 猫科弓背、不绘制 `drawBristleTuft` 脊背炸毛、不绘制 `puffCheek` 鼓腮与怒眉）。

5. **尾巴上扬（`tailLift`）**：
   - 在 `drawStandingTail` 中，当处于 `howl` 状态时：
     - 取消站立下垂项 `droopY`（乘以 `1 - e_body`）。
     - 尾根 `idx = 0` 严格锁定在臀部锚点（`baseStandX, baseStandY`）不偏移，防止与躯干脱节。
     - 对 `idx = 1..6`（`frac = idx / 6`）施加向后上方抬升：
       - $\Delta y_{\text{tail}} = -28 \cdot \text{tailLift} \cdot e_{\text{body}} \cdot \text{frac}^{0.85}$
       - $\Delta x_{\text{tail}} = +10 \cdot \text{tailLift} \cdot e_{\text{body}} \cdot \text{frac}$
       - 长啸段（`18–82%`）叠加轻微尾尖兴奋颤动：`+2.5 * frac * sin(2π * 3.5 * t_sec)`（`reducedMotion` 置 `0`）。

6. **胡须与眉毛跟随防穿模硬约束**：
   - **同矩阵绑定**：`features.whiskers` 与 `features.eyebrows` 必须在上述头部颈枢轴变换栈内绘制，自动继承 `neckPivot` 的 `translate + rotate(-tiltRad)` 与 `headScale`，严禁在躯干或舞台坐标系下独立计算位置。
   - **胡须防穿下颌**：胡须根部锚点固定在**上颌/上唇吻侧**（`jawPivot` 上方 `≥ 4 * hh` px），不跟随下颌张开向下旋转；外扩贝塞尔曲线末端方向略向上/水平偏转（对 `drooping` 在 `e_mouth > 0.3` 时按 `1 - 0.35 * e_mouth` 适度收敛下垂弧度），保证下颌张开到 `28°` 时胡须与张开的口腔/下颌轮廓 **0 交叉、0 穿模**。
   - **眉毛防穿眼与耳基**：眉毛锚点通过头部局部 `mapFace` 固定在眼眶上缘外侧 `≥ 2 * hh` px 处；长啸时眼睛可微闭/半眯（`closed = lerp(0, 0.65, e_tilt)` 呈现陶醉长啸神态，亦避免眉簇压住虹膜），同时眉毛绘制顺序位于头部填充之后、轮廓内/外清晰分层，不得与耳基重叠或被 `headPath` 错误裁断。

---

### 4.2 与旧动画（`duel`）和旧宠离场的关系

| 维度 | `handoverPose = "duel"`（现有默认） | `handoverPose = "howl"`（v1.2 新增） |
|---|---|---|
| **判定依据** | 新切换角色（`play.to`）缺省或为 `"duel"` | 新切换角色（`play.to`）为 `"howl"` |
| **旧宠（`resident`）行为** | 站起后退至右侧 `x = 344 + b`，与新宠顶额头对峙，对峙结束后转身向右跑离 | **不进入对峙，不出现在对面**；旧宠直接在交接开始时按既有离场位置以 `alpha: 1 → 0`（`0 .. 600 ms` 平滑淡出）退场，之后 `resident = null` |
| **新宠（`visitor`）站位** | 停在左侧 `visitorDuelX = 115 + b` 面向右侧旧宠 | 入场 `approach` 直接走到舞台中央长啸位 `x = 231, y = 324`（`heading = 1` 侧身或微 3/4 朝向），独自完成仰天长啸；收势后直接衔接 `sit → work` 落座，无需额外 `watch`/`walk` 横移 |
| **对峙特效件** | 启用 `tension = 1`、鼓腮 `puffCheek`、怒眉、脊背炸毛 | **全部禁用**（`tension = 0`），改用仰头、张颌、挺胸、翘尾长啸姿态 |

---

### 4.3 与音频对齐规则

1. **触发时刻在相位 18%（不是相位 0%）**：
   - 计算公式：`audioCueMs = howlStartMs + 0.18 * D_howl`。
   - 例：`D_howl = 3000 ms` 时，在进入 howl 相位后 `+540 ms` 处起音；`D_howl = 5000 ms` 时，在 `+900 ms` 处起音。
   - 目的：前 `0–18%` 完成蓄势与抬头张嘴动作，音频在仰头到位瞬间准确发声，实现「先抬头、再出声」的自然视听同步。
2. **音频来源与时长**：
   - 若角色目录提供合法 `audio.wav`（`audio.file = "audio.wav"`），按契约第 7.1 节规整为 48 kHz 立体声、峰值 ≤ `-1 dBFS`，取 $D_{\text{howl}} = \text{clamp}(D_{\text{raw}}, 3.0\text{ s}, 5.0\text{ s})$。
   - 若 `audio.file = null`（如西高地当前未配专属音频文件），回退内置默认交接音效，$D_{\text{howl}} = 3.0\text{ s}$。
3. **收尾防爆音**：
   - 音频自相位 `18%` 起播，最长播放至相位 `100%`（即播放上限 `0.82 * D_howl`，并在末尾最后 `50 ms` 施加线性/半余弦淡出至 `0`），确保收势闭口时声音干净收束，不与落座阶段重叠。
4. **渲染器透传接口**：
   - `HandoverFrame` 新增 `audioCueMs: number | null`（`duel` 模式下等于 `duelStartMs`，`howl` 模式下等于 `howlStartMs + 0.18 * D_howl`），`src/main.ts` 将 `handoverFrame.audioCueMs` 传入 `this.audio.syncDuel(audioCueMs, nowPerf)`。

---

### 4.4 静音（`duelVoice = false`）与减少动效（`reducedMotion = true`）

| 设置组合 | 动作表现 | 音频表现 |
|---|---|---|
| `duelVoice = false`, `reducedMotion = false` | **完整播放**三段长啸动作（蓄势 → 仰头长啸 → 收势），时长仍为 `clamp(D_audio, 3.0, 5.0)` 秒 | 不出声（`PetAudioEngine.syncDuel` 检测到 `!settings.duelVoice` 传 `null` 并停止声道） |
| `duelVoice = true`, `reducedMotion = true` | **取消蓄势下压与收势弹性缓动、取消长啸段高频微颤与入场奔跑位移**；新宠直接在中心坐姿/静态位做平滑线性姿态渐变：`0–18%` 线性渐变至目标仰头/张嘴/挺胸/翘尾姿态 → `18–82%` 静止保持 → `82–100%` 线性渐变回静息坐姿；旧宠直接快速淡出（`150 ms`） | 仍在相位 `18%` 正常触发音频播放 |
| `duelVoice = false`, `reducedMotion = true` | 同上，仅执行无缓动/无颤动的线性姿态渐变 | 不出声 |

> **实现提醒**：现有 `HandoverController.setBreed` 与 `update` 在 `options.reducedMotion === true` 时会直接中断整个交接动画（`enableAnim = ... && !options.reducedMotion`）。实现 `howl` 时需对 `handoverPose === "howl"` 放行 `reducedMotion` 分支（前提仍需 `handoverAnimation && visible && !paused`），并向 `HandoverFrame` 透传 `reducedMotion: true` 供 `evaluate` 与 `drawHandoverCat` 切换至静态线性渐变曲线。

---

### 4.5 打断规则（立即收势，不排队）

区别于默认 `duel` 在播完后串行排队的行为，`howl` 采用**立即收势 + 覆盖切换（不排队）**策略：

1. **蓄势/长啸期间打断（$T \in [0, 0.82)$）**：
   - 用户再次切换角色至 `nextBreed`（且 `nextBreed !== active.to`）时：
     - 立即保存当前瞬时姿态权重快照 `{ snapTilt, snapMouth, snapBody }` 与当前角色位置。
     - 写入 `interruptTarget = nextBreed`（若此前已有 `interruptTarget`，直接覆盖为最新目标，**绝不排队**）。
     - 立即将内部状态切换为收势段 `T = 0.82 → 1.00`（收势耗时取 `min(0.18 * D_howl, 540)` ms，从快照姿态平滑插值回中立姿态 `0`）。
     - 立即停止 howl 音频（`50 ms` 快速淡出或调用 `duelChannel.stop()`）。
2. **收势期间（$T \in [0.82, 1.00]$）再次切换**：
   - 仅更新 `interruptTarget = newestBreed`，不重置收势进度；等当前收势走完到达 `T = 1.00` 后直接切换到 `newestBreed`。
3. **收势完成瞬间（$T = 1.00$ 且存在 `interruptTarget`）**：
   - 跳过当前角色的 `sit / work` 落座段，立刻以 `{ from: active.to, to: interruptTarget, startMs: nowMs }` 启动新流程（若 `interruptTarget` 仍是 `howl` 则走新 `howl`，若是 `duel` 则走标准 `duel`）。
4. **入场前打断（`approach` 阶段尚未进入 howl）**：
   - 同样不排队：直接将新目标写入 `interruptTarget` 并快速切入新流程。
5. **非切换类硬中断**（窗口隐藏、暂停、`handoverAnimation = false`）：
   - 立即执行 `handover.interrupt()` + `audio.stopAll()`，直接落地为 `chosenBreed` 静息坐姿。

---

### 4.6 后续渲染器改动接口清单（供实现 worker 直接施工）

本次任务按约束**未修改**任何 `src/` 或 `src-tauri/` 文件。后续实现者建议仅触达以下模块：

1. `shared/types.ts` & `src/pet/character.ts`：补充 `CharacterBehavior` / `HowlBehavior` 类型定义与 `resolveBehavior()`（默认值填充 + 区间钳制 + `WARN_PROPORTION_CLAMPED` 日志）。
2. `src/pet/types.ts`：`HandoverFrame` 增补 `mode: "duel" | "howl"`、`audioCueMs: number | null`、`howlState?: { phase: "windup" | "howl" | "recover"; progress: number; headTiltRad: number; mouthOpenRad: number; chestLift: number; tailLift: number; reducedMotion: boolean }`、`residentFadeAlpha?: number`。
3. `src/pet/handover.ts`：在 `HandoverController` 中接入目标角色 `handoverPose` 与 `audioDurationSec`，实现 `howl` 时序分支、`reducedMotion` 线性渐变分支、相位 `18%` `audioCueMs` 计算、以及「立即跳至 82% 收势、不排队」的打断状态机。
4. `src/pet/draw-handover.ts` & `src/pet/draw-cat.ts`：实现颈部枢轴上仰变换、下颌开合绘制、`chestLift`/`tailLift` 变形、胡须/眉毛同矩阵绑定防穿模，以及旧宠淡出渲染。
5. `src/pet/audio.ts` & `src/main.ts`：`syncDuel` 改为消费 `handoverFrame.audioCueMs` 并支持 `D_howl` 可变播放时长与末尾 `50 ms` 淡出。

---

## 5. 角色包更新对照

### 5.1 西高地角色包（`characters/westie/character.json`）更新前 JSON

```json
{
  "schemaVersion": 1,
  "id": "westie",
  "name": "西高地",
  "family": "canine",
  "description": "纯白粗硬中长毛西高地白梗，直立尖耳内侧粉灰、短圆钝吻部配黑鼻头与长白胡须、深棕圆眼、短直蓬松胡萝卜尾，短腿紧凑且头身比偏大。",
  "aliases": [],
  "builtin": false,
  "source": "agent",
  "proportions": {
    "headToBodyRatio": 1.1,
    "headWidth": 1.08,
    "headHeight": 1.0,
    "bodyLength": 0.86,
    "chestWidth": 1.0,
    "bodyHeight": 0.94,
    "legLength": 0.8,
    "pawScale": 1.06,
    "earLength": 0.82,
    "earWidth": 1.06,
    "tailLength": 0.48,
    "tailThickness": 1.25,
    "eyeScale": 1.0
  },
  "features": {
    "ears": "pointed",
    "muzzle": "short-snout",
    "tail": "fluffy",
    "coatLength": "medium",
    "eyes": "round",
    "pupil": "round",
    "whiskers": "long",
    "eyebrows": "bushy",
    "wings": "none",
    "showNose": true,
    "showInnerEar": true,
    "eyeHighlight": true,
    "bristle": 0.9
  },
  "palette": {
    "body": "#f7f6f2",
    "belly": "#ffffff",
    "pattern": "#f7f6f2",
    "eye": "#2e2119",
    "innerEar": "#c9a9a6",
    "nose": "#141210",
    "secondaryBody": null,
    "flankPattern": null,
    "limbPattern": null,
    "tailTip": null,
    "outline": "#b8b2a8",
    "pupil": "#151518",
    "whisker": "#ffffff",
    "outerWhisker": "#d8d4cc",
    "puffCheek": "#ffffff",
    "pawTipOutline": null,
    "armGlow": "#cfc9bf"
  },
  "pattern": {
    "type": "solid",
    "density": 0.0,
    "stripeWidth": 0.5,
    "regions": [],
    "patches": []
  },
  "audio": {
    "file": null,
    "trimStartSec": 0.0,
    "label": ""
  }
}
```

### 5.2 西高地角色包（`characters/westie/character.json`）更新后 JSON

```json
{
  "schemaVersion": 1,
  "id": "westie",
  "name": "西高地",
  "family": "canine",
  "description": "纯白粗硬中长毛西高地白梗，直立尖耳内侧粉灰、短圆钝吻部配黑鼻头与长白胡须、深棕圆眼、短直蓬松胡萝卜尾，短腿紧凑且头身比偏大。",
  "aliases": [],
  "builtin": false,
  "source": "agent",
  "proportions": {
    "headToBodyRatio": 1.1,
    "headWidth": 1.08,
    "headHeight": 1.0,
    "bodyLength": 0.86,
    "chestWidth": 1.0,
    "bodyHeight": 0.94,
    "legLength": 0.8,
    "pawScale": 1.06,
    "earLength": 0.82,
    "earWidth": 1.06,
    "tailLength": 0.48,
    "tailThickness": 1.25,
    "eyeScale": 1.0
  },
  "features": {
    "ears": "pointed",
    "muzzle": "short-snout",
    "tail": "fluffy",
    "coatLength": "medium",
    "eyes": "round",
    "pupil": "round",
    "whiskers": "long",
    "eyebrows": "bushy",
    "wings": "none",
    "showNose": true,
    "showInnerEar": true,
    "eyeHighlight": true,
    "bristle": 0.9
  },
  "palette": {
    "body": "#f7f6f2",
    "belly": "#ffffff",
    "pattern": "#f7f6f2",
    "eye": "#2e2119",
    "innerEar": "#c9a9a6",
    "nose": "#141210",
    "secondaryBody": null,
    "flankPattern": null,
    "limbPattern": null,
    "tailTip": null,
    "outline": "#b8b2a8",
    "pupil": "#151518",
    "whisker": "#ffffff",
    "outerWhisker": "#d8d4cc",
    "puffCheek": "#ffffff",
    "pawTipOutline": null,
    "armGlow": "#cfc9bf"
  },
  "pattern": {
    "type": "solid",
    "density": 0.0,
    "stripeWidth": 0.5,
    "regions": [],
    "patches": []
  },
  "audio": {
    "file": null,
    "trimStartSec": 0.0,
    "label": ""
  },
  "behavior": {
    "handoverPose": "howl",
    "howl": {
      "headTilt": 0.9,
      "mouthOpen": 0.85,
      "chestLift": 0.7,
      "tailLift": 0.6
    }
  }
}
```

### 5.3 内置三猫包显式默认

以下三个内置角色包均已显式追加 `"behavior": { "handoverPose": "duel" }`，保持原有双宠对峙行为不变：
- `characters/huangzongzi/character.json`
- `characters/black/character.json`
- `characters/siamese/character.json`
