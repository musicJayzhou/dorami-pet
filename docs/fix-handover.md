# 换猫落座异常修复与关键帧回归验收报告（`fix-handover`）

> **日期**：2026-12-01  
> **诊断依据**：`docs/diag-handover-regression.md`  
> **修改范围**：仅改动 `src/pet/draw-handover.ts` 及新增验证脚本 `tools/verify/verify_handover.mjs`（零修改 `characters/*.json`、冻结契约 v1.1/v1.2、`handover.ts` 时序与 feline 专属绘制）  
> **视觉证据**（不进仓库）：`research/handover-after/before-after-sit.png`、基线 `research/handover-baseline/*.png`

---

## 一、修复清单（改前表现 → 改后表现）

### 1. P0-1：落座躯干倒 V 型空洞（影响猫 + 犬）
- **位置**：`src/pet/draw-handover.ts` (`SETTLE_BODY[8..11]`、`buildFarLegPath(..., isFore = true)`)
- **改前表现**：`SETTLE_BODY[8..11]` 误填远前肢 `FORE_LIMB_SETTLE[0..3]`，路径从底边 `(-33, -7)` 斜穿拉升至胸口 `(19, -119)` 再折返 `(9, -7)`，在猫与犬的 `sit` 阶段挖出 112px 高倒 V 型透明空洞（躯干中心覆盖率跌至 `74.16% ~ 75.93%`），切至 `work` 瞬间闭合。
- **改后表现**：`SETTLE_BODY[8..11]` 修正为 `KF_SEATED[8..11]` 保持底边平滑闭合；同时在 `buildFarLegPath(..., isFore = true)` 中按 `settleBlend * (1 - cat.stand)` 将远侧前肢平滑插值至 `FORE_LIMB_SETTLE[0..4]`（落爪中心 `x=+19`，与坐姿右爪位对齐）。
- **逐帧实心度验收（阈值 ≥ 98%）**：
  - 猫 duel `sit` (`9500..10100ms`, 100ms 步进)：躯干扫线实心率 **`99.84% ~ 100.00%`**，核心框覆盖率 **`99.62% ~ 100.00%`**（`9600..10100ms` 全为 `100.00%`，`maxRowGap = 0px`）。
  - 西高地 howl `sit` (`4400..4800ms`, 100ms 步进)：躯干扫线实心率 **`99.31% ~ 100.00%`**，核心框覆盖率 **`99.79% ~ 100.00%`**（`4500..4800ms` 全为 `100.00%`，`maxRowGap = 0px`）。

### 2. P0-2（犬科专属回归 + 诊断报告全量项逐条修复）

| 诊断编号 | 影响范围 | 改前表现 | 修复方式 (`src/pet/draw-handover.ts`) | 改后表现 |
|---|---|---|---|---|
| **P0-4**（犬科专属） | 犬科 / 短尾角色 (`westie`) | `drawStandingTail` 的 `seatPt` 硬编码猫科 7 点 `TAIL_SEATED_PTS`，在 howl `sit` (`4500..4850ms`) 及 duel `brace`/`turn` (`1600ms`, `5780ms`) 凭空长出 **85px 弯曲长猫尾**，切至 `work` 时瞬时消失 | 新增 `buildSeatedTailPoints(char)` 与 `drawSeatedTail` 对齐：短直胡萝卜犬尾采用紧凑直立锚点，`curled`/`bob`/常规尾均按 `effectiveChestWidth(char)` 与 `tailLength` 缩放；内置三猫 (`chestW=1, tailLen=1`) 保持位级一致 | 西高地全换猫阶段保持短直胡萝卜尾，无幻影长猫尾；`sit` 阶段尾部右延相对坐姿边缘 **`+11 / +1 / 0 px`**（远低于 `≤ 35px` 门禁） |
| **P1-6**（犬科专属） | 犬科及 `bodyHeight ≠ 1` 角色 | `drawHandoverCat` 坐姿头高写死 `-204`，与 `drawSeatedHead`（`-203 * bodyHeight - 6 = -196.82`）相差 **`7.2px`**；躯干/尾巴/头部三处比例系数分散易漂移；侧身躯干整形在回转正面时未衰减 | 坐姿头/颈高对齐 `drawSeatedHead` 公式；复用 `effectiveChestWidth(char)` 并抽共享函数 `effectiveStandingBodyLength` / `effectiveStandingLegLength`；`turningToExit`/`settlingAtKeys` 期间犬科侧身整形按 `cat.stand * \|heading\|` 平滑衰减 | 西高地 `sit→work` (`4830ms` vs `4870ms`) 切帧零跳变：**`mask_iou = 0.9284`**，四边 **`bbox_delta = [0, 0, 0, 0]`**；猫 `sit→work` **`mask_iou = 0.9672`**，**`bbox_delta = [0, 0, -2, 0]`** |
| **P0-2**（猫 + 犬） | duel `sit` (`9250..9530ms`) & howl `sit` | `handover.ts` 落座时向 `headHeightOffset` 写入 `-211..-204`，导致 `t=9250ms` 头部向上瞬移 **`-64px`** 脱离躯干（howl 出现二次 lerp 提前抬升） | `drawHandoverCat` 在 `cat.settlingAtKeys` 时将站立端头高锁定为常规站姿 `-147`（不改 `handover.ts` 时序契约），随 `cat.stand: 1→0` 单调平滑升至 `seatedHeadY` | 全 `9100..10200ms` 序列相邻 100ms 帧头顶最大位移 **`16px`**（原 `64px`，门禁 `≤ 18px`），无断头空白 |
| **P0-3**（猫 + 犬） | 落座回转 (`walk→sit`) | 头已回正（`x=0`），躯干在 `stand=1` 时仍 100% 保持侧身 `KF_WALKING`（右胸凸出至 `x=+106`），形成怪异右胸鼓包 | `buildBodyFrame` 在 `settleBlend > 0` 时将 `standing` 按 `settleBlend * 0.85` 收窄至 `KF_TURN`，使躯干与头部同步转向正面 | 落座回转躯干对称收窄，正面头与正面站姿无缝衔接，右胸鼓包完全消除 |
| **P1-5**（猫 + 犬） | duel `turn` (`5700..5850ms`) | `KF_TURN` 右缘收至 `x=+46`，`seatPt[0].x = +51` 落在躯干外侧，尾根悬空外溢至颊侧 | `drawStandingTail` 在 `turningToExit` / `settlingAtKeys` 期间按 `turnPull = lerp(1, 0.72, bodyNarrow)` 内收坐姿尾根至 `x≈36.7`，落座 `stand→0` 时平滑恢复 `1.0` | 猫与犬转身中态尾根稳固贴合于躯干内部，悬空外溢消除 |

---

## 二、落座与转身帧对比图（改前 vs 改后）

总览并排对比图位于本地取证目录：`research/handover-after/before-after-sit.png`（5 行 × 2 列，红标 `BEFORE` 取自 `research/diag/`，绿标 `AFTER` 取自修复后同时间戳渲染）：

1. **Row 1 — Cat `sit` early (`9400ms`)**：改前断头 `-64px` + 右胸鼓包 → 改后颈部连贯 + 正面窄身站姿
2. **Row 2 — Cat `sit` peak (`10000ms`)**：改前 112px 倒 V 躯干空洞 → 改后 `100.00%` 实心落座躯干
3. **Row 3 — Cat `turn` (`5780ms`)**：改前尾根悬空外溢 → 改后尾根贴合躯干内侧
4. **Row 4 — Westie howl `sit` (`4650-4700ms`)**：改前倒 V 空洞 + 85px 弯曲长猫尾 → 改后 `100.00%` 实心躯干 + 紧凑短尾
5. **Row 5 — Westie duel `turn` (`5780ms`)**：改前颊侧幻影长猫尾 → 改后洁净犬科转身

---

## 三、新增换猫关键帧回归测试

- **脚本**：`tools/verify/verify_handover.mjs`（独立零三方依赖，一条命令启动本地静态服务 + 无头 Edge CDP + 确定性时间冻结 + 纯 Node PNG 解码与像素比对）
- **基线目录**：`research/handover-baseline/`（已被 `.gitignore` 忽略，不进仓库），覆盖 10 帧关键帧：`01-entry` / `02-approach` / `03-duel` / `04-turn` / `05-departure` / `06-settle-early` / `07-settle` / `08-westie-howl` / `09-westie-settle` / `10-westie-turn`
- **门禁阈值**：
  - 关键帧基线：`mask_iou ≥ 0.98`、`max(|bbox_delta|) ≤ 3px`
  - 落座躯干实心度（猫 7 帧 + 西高地 5 帧）：扫线覆盖率 & 核心框覆盖率均 `≥ 98%`
  - 头部连续性（`9100..10200ms` 每 100ms）：`|ΔminY| ≤ 18px`
  - 落座交接平滑度（猫 & 西高地 `sit→work`）：`mask_iou ≥ 0.92`、`|Δbbox| ≤ 6px`
  - 短尾犬外延门禁：相对坐姿右缘 `≤ 35px`

### 1. 正常通过输出（`node tools/verify/verify_handover.mjs`，exit 0）

```json
{
  "status": "PASS",
  "mode": "verify",
  "results": {
    "baselines": [
      { "name": "01-entry",         "role": "entry",         "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "02-approach",      "role": "approach",      "iou": 0.99998, "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "03-duel",          "role": "duel",          "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "04-turn",          "role": "turn",          "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "05-departure",     "role": "departure",     "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "06-settle-early",  "role": "settle",        "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "07-settle",        "role": "settle",        "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "08-westie-howl",   "role": "canine-howl",   "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "09-westie-settle", "role": "canine-settle", "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true },
      { "name": "10-westie-turn",   "role": "canine-turn",   "iou": 1,       "bboxDelta": [0,0,0,0], "pass": true }
    ],
    "torsoSolidity": "cat-sit-9500..10100: 99.84%~100.00% (core 99.62%~100.00%); westie-sit-4400..4800: 99.31%~100.00% (core 99.79%~100.00%)",
    "headContinuity": { "maxHeadJump": 16, "maxHeadJumpAt": "9300->9400ms", "pass": true },
    "seamSmoothness": [
      { "label": "cat-sit-to-work",    "iou": 0.9672, "bboxDelta": [0,0,-2,0], "pass": true },
      { "label": "westie-sit-to-work", "iou": 0.9284, "bboxDelta": [0,0,0,0],  "pass": true }
    ],
    "shortTailGuard": [
      { "label": "westie-howl-sit-4450", "extentPx": 11, "pass": true },
      { "label": "westie-howl-sit-4650", "extentPx": 1,  "pass": true },
      { "label": "westie-howl-sit-4800", "extentPx": 0,  "pass": true }
    ]
  },
  "failures": []
}
```

### 2. "故意破坏 → 测试变红"证明（跑完已还原并重跑全绿）

临时将 `SETTLE_BODY[8..11]` 还原回缺陷态 `FORE_LIMB_SETTLE[0..3]` 并重新 `npm run build`，执行 `node tools/verify/verify_handover.mjs` 立即返回 **exit code 1 (`"status": "FAIL"`)**，捕获 9 项红灯失败：

```text
Command exited with code 1.
"failures": [
  "Baseline 09-westie-settle (huangzongzi->westie @4550ms): mask_iou=0.9783 (min 0.98), bbox_delta=[0,0,0,0] (max 3px)",
  "Torso hole in cat-sit-9900: spanCoverage=97.21%, coreCoverage=93.45%, maxRowGap=15px (min 98%)",
  "Torso hole in cat-sit-10000: spanCoverage=91.98%, coreCoverage=81.17%, maxRowGap=18px (min 98%)",
  "Torso hole in cat-sit-10100: spanCoverage=89.75%, coreCoverage=75.93%, maxRowGap=21px (min 98%)",
  "Torso hole in westie-sit-4500: spanCoverage=97.39%, coreCoverage=93.92%, maxRowGap=15px (min 98%)",
  "Torso hole in westie-sit-4600: spanCoverage=95.61%, coreCoverage=89.70%, maxRowGap=15px (min 98%)",
  "Torso hole in westie-sit-4700: spanCoverage=92.32%, coreCoverage=81.97%, maxRowGap=18px (min 98%)",
  "Torso hole in westie-sit-4800: spanCoverage=88.99%, coreCoverage=74.16%, maxRowGap=22px (min 98%)",
  "Seam westie-sit-to-work (4830ms vs 4870ms): mask_iou=0.8835 (min 0.92), bbox_delta=[0,0,0,0] (max 6px)"
]
```

还原 `SETTLE_BODY[8..11] = KF_SEATED[8..11]` 并重新构建后，`node tools/verify/verify_handover.mjs` 恢复 **exit code 0 (`PASS`, `failures: []`)**。

---

## 四、回归与三绿验证汇总

| 检查项 | 实测结果 | 门槛 | 状态 |
|---|---|---|---|
| 内置三猫 idle 回归 (`huangzongzi` / `black` / `siamese` vs `docs/regress-before.png`) | `mask_iou = 0.9995 / 0.9989 / 0.9985`，`bbox_delta = [0,0,0,0]` | `≥ 0.96` | **PASS** |
| 对峙时长 `clamp(audio, 3.0, 5.0)`s | `1.5s→3000ms` / `4.2s→4200ms` / `8.0s→5000ms` / `null→3000ms` | `[3000, 5000]ms` | **PASS** |
| 气泡缩放 1:2:4 | `renderer.ts` / `config.rs` 零改动；`bubble_scale_defaults_persists_and_clamps_with_diag_log` 通过 | 未退步 | **PASS** |
| `characters/*.json` & 冻结契约 | `git diff` 零改动 | 禁止修改 | **PASS** |
| 换猫回归脚本 `node tools/verify/verify_handover.mjs` | 10/10 基线 + 12/12 躯干实心 + 头部连续 + 交接平滑 + 短尾门禁全绿 | 全 PASS | **PASS** |
| 前端构建 `npm run build` (`tsc --noEmit && vite build`) | 0 error，246ms | 绿 | **PASS** |
| Rust 单元测试 `cargo test` | 28 passed, 0 failed | 绿 | **PASS** |
| Rust 发布构建 `cargo build --release` | 编译通过 | 绿 | **PASS** |
