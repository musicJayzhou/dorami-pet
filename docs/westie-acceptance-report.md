# 西高地白梗（`westie`）v1.1 / v1.2 验收报告

> **验收日期**：2026-12-01  
> **验收标准**：[`docs/character-westie-acceptance.md`](./character-westie-acceptance.md) + `research/westie/analysis-v2.md`（v2 实测区间）  
> **约束遵守**：未修改已冻结契约文本（`docs/character-spec.md`、`docs/character.schema.json`），未修改气泡/浮字逻辑，未引入新依赖。

---

## 一、回归红线验证（全通过）

### 1. 三只内置猫外观回归（564×480, DPR=1, `scale=1`, `reducedMotion=1`, `paused=1`）

以重构前基线 [`docs/regress-before.png`](./regress-before.png) 为参照（内置三猫共享同一 `feline` 骨架与 `1.0` 比例，v1.0 整型 `"whiskers": 3` 走原猫科绘制路径、`eyebrows: "none"` 跳过）：

| 角色 | `mask_iou` | 通过线 | `bbox_a` | `bbox_b` | `bbox_delta` | 通过线 | 结论 |
|---|---:|---:|---|---|---|---|---|
| `huangzongzi`（别名 `tangerine`） | **`0.9939`** | ≥ 0.96 | `(99, 118, 372, 390)` | `(99, 118, 372, 389)` | **`[0, 0, 0, -1]`** | ≤ 2px | **PASS** |
| `black`（黑猫） | **`0.9939`** | ≥ 0.96 | `(99, 118, 372, 390)` | `(99, 118, 372, 389)` | **`[0, 0, 0, -1]`** | ≤ 2px | **PASS** |
| `siamese`（暹罗猫） | **`0.9939`** | ≥ 0.96 | `(99, 118, 372, 390)` | `(99, 118, 372, 389)` | **`[0, 0, 0, -1]`** | ≤ 2px | **PASS** |

### 2. 换猫对峙时长（`clamp(音频, 3.0, 5.0)` 秒）

| 用例 | 输入音频时长 | 实测对峙时长 | 结论 |
|---|---:|---:|---|
| 默认内置音效 | `null`（默认 3.0s） | **`3000 ms`** | **PASS** |
| 自定义合法时长 | `4.2 s` | **`4200 ms`** | **PASS** |
| 超长钳制 | `7.0 s` | **`5000 ms`** | **PASS** |
| 过短钳制 | `1.5 s` | **`3000 ms`** | **PASS** |

### 3. 气泡缩放独立性（`bubbleScale` 1:2:4 且不随宠物 `scale` 变化）

以 `KeyQ` 气泡在 `showKeyBubbles=0` 与 `showKeyBubbles=1` 间逐像素差分测得气泡胶囊高度：

| 组合 | `scale` | `bubbleScale` | 实测气泡高度（px） | 相对倍率 | 结论 |
|---|---:|---:|---:|---|---|
| `b05_s10` | `1.0` | `0.5` | **`13 px`** | `1.00×` | **PASS** |
| `b10_s10` | `1.0` | `1.0` | **`27 px`** | `2.08×`（≈ 2×） | **PASS** |
| `b20_s10` | `1.0` | `2.0` | **`53 px`** | `4.08×`（≈ 4×） | **PASS** |
| `b10_s05` | `0.5` | `1.0` | **`27 px`** | 与 `scale=1.0` 相同（0 px 偏差） | **PASS** |
| `b10_s14` | `1.4` | `1.0` | **`27 px`** | 与 `scale=1.0` 相同（0 px 偏差） | **PASS** |

---

## 二、西高地客观指标测量表（v2 标准，8/8 PASS）

| # | 指标 | 方法 | 实测数值 | v2 通过线 | 结论 |
|---|---|---|---|---|---|
| 1 | 主体色准确度 | `front.png` 躯干中位色 `#f2f0ec` vs 基准 `#F2F0EC`（CIE76 ΔE） | **`ΔE = 0.00`** | ΔE ≤ 12 | **PASS** |
| 2 | 胡须连通域 | `front.png` 口鼻外侧细线 8-连通域统计（颜色 = `body` 压暗 15%） | **`6 条`**（左 3 + 右 3） | ≥ 4 条 | **PASS** |
| 3 | 眉簇存在性 | `front.png` 左右眼上区域外凸毛簇（4 短弧簇） | **`2 簇`**（左 1 + 右 1） | ≥ 2 簇 | **PASS** |
| 4 | 腿长比 | `side.png` 腿根到脚底 / 全身高（`63 / 184 px`） | **`0.342`** | 0.33–0.39 | **PASS** |
| 5 | 耳高比 | `front.png` 耳尖到耳根 / 头高（`38 / 80 px`） | **`0.475`** | 0.43–0.51 | **PASS** |
| 6 | 尾长比 | `side.png` 尾部外接框长度 / 身体长度（`22.8 / 174 px`） | **`0.131`** | ≤ 0.21 | **PASS** |
| 7 | 连续 30 帧稳定性 | `564×480` 连续 30 帧渲染，非透明主体包围盒最大抖动 | **`0 px`** | ≤ 2 px | **PASS** |
| 8 | 单帧绘制性能 | `564×480` 连续 100 帧完整渲染均值 | **`0.214 ms`** | ≤ 4 ms | **PASS** |

> 交互场景实测（敲键 `westie-typing.png`、鼠标跟随 `westie-mouse.png`）：伸爪敲键与左爪握鼠标跟随期间，6 条胡须与 2 簇蓬松眉均保持清晰、无穿模、无抖动、无消失。

---

## 三、对照图与长啸连拍交付物

| 交付文件（相对 `D:\Workspace\Pet\`） | 用途与内容 |
|---|---|
| `research/westie/front.png` | 西高地坐姿正脸渲染（564×480 RGBA） |
| `research/westie/side.png` | 西高地站立侧身渲染（564×480 RGBA） |
| `research/westie/compare.png` | 正脸 / 侧身 / 长啸峰值三视图对照板 + v2 实测指标标注（说明：用户 14 张原图按隐私约定未入库，对照板附 v2 实测参考口径） |
| `research/westie/howl-sequence.png` | 长啸 5 帧连拍拼图（`howl-01-windup.png` ~ `howl-05-recover92.png` 同步落盘于 `research/westie/`） |
| `research/westie/westie-typing.png` / `westie-mouse.png` | 敲键伸爪与鼠标跟随状态验证图 |

---

## 四、长啸（`behavior.handoverPose = "howl"`）行为与音频验证

### 1. 五帧连拍姿态与防穿模检验（单宠居中、无对面第二只）

| 帧文件 | 相位进度 `T` | 阶段 | 对面旧宠存在 | 仰头角 `headTilt` | 张嘴角 `mouthOpen` | 挺胸 `chestLift` | 翘尾 `tailLift` | 穿模/消失检查 |
|---|---:|---|---:|---:|---:|---:|---:|---|
| `howl-01-windup.png` | `0.05` | `windup` | `false` | `-3.28°`（蓄势微低头） | `0.00°` | `0.000` | `0.000` | 无穿模，须眉完整 |
| `howl-02-onset18.png` | `0.18` | `howl`（起音点） | `false` | `+42.46°` | `24.81°` | `0.700` | `0.600` | 仰头张嘴露舌，须在上唇无穿下颌 |
| `howl-03-peak45.png` | `0.45` | `howl` | `false` | `+42.31°` | `24.51°` | `0.700` | `0.600` | 同矩阵跟随，须眉完整无裁切 |
| `howl-04-sustain75.png` | `0.75` | `howl` | `false` | `+40.19°` | `23.80°` | `0.700` | `0.600` | 四爪稳定接地，尾根无脱节 |
| `howl-05-recover92.png` | `0.92` | `recover` | `false` | `+17.20°` | `9.92°` | `0.292` | `0.250` | 平滑回落收势 |

### 2. 音频 18% 相位触发时间戳实证

| 用例 | 输入音频 | 长啸时长 `D_howl` | `howlStartMs` | `audioCueMs` | 触发偏移 | 触发相位比 | `PetAudioEngine` 调度戳 | 播放上限（82%） |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 默认音频 | `null` | `3000 ms` | `1495.7` | `2035.7` | `+540.0 ms` | **`0.1800`** | `2035.7` | `2.460 s` |
| 自定义 4.2s | `4.2 s` | `4200 ms` | `1495.9` | `2251.9` | `+756.0 ms` | **`0.1800`** | `2251.9` | `3.444 s` |
| 超长 7.5s 钳制 | `7.5 s` | `5000 ms` | `1497.0` | `2397.0` | `+900.0 ms` | **`0.1800`** | `2397.0` | `4.100 s` |
| 过短 1.2s 钳制 | `1.2 s` | `3000 ms` | `1495.3` | `2035.3` | `+540.0 ms` | **`0.1800`** | `2035.3` | `2.460 s` |

### 3. 边界模式与打断实证

- **`duelVoice = false`**：`playing = true`，长啸仰头角 `+41.25°` 完整播放，`audioEngineScheduled = false`（有动作无声）— **PASS**。
- **`reducedMotion = true`**：允许直通长啸线性姿态渐变，`T=50%` 与 `T=57%` 仰头角均为 `+41.25°`（`zeroVibration = true`），音频仍在相位 `0.1800` 触发 — **PASS**。
- **howl 中切换角色打断不排队**：`T=0.47`（`howl` 阶段）切换至 `black` 时，帧 0 立刻进入 `recover` 且 `audioCueMs = null`（停音）；收势中再次切换至 `siamese` 直接覆盖目标不排队，收势结束（≤ 540 ms）直接切入 `siamese`（`duel` 模式）— **PASS**。

---

## 五、非法角色包校验与零崩溃验证

通过 Rust 单元测试 `characters::tests::loads_v11_v12_westie_and_rejects_invalid_whiskers_and_handover_pose`（全套 `cargo test --offline` **28 passed, 0 failed**）：

| 非法包测试用例 | 错误码 | 中文拒绝原因 | `diag.log` 记录 | 应用状态 |
|---|---|---|---|---|
| `whiskers: "bogus"` | `ERR_INVALID_FEATURE_ENUM` | `角色特征模块「whiskers」的取值（"bogus"）不受支持，请改用 none/short/long/drooping 或 0~3 的整数。` | 已写入 | 不崩溃，其余合法角色正常加载 |
| `handoverPose: "dance"` | `ERR_INVALID_BEHAVIOR` | `角色行为配置「handoverPose」的取值（dance）不受支持，仅允许 duel 或 howl。` | 已写入 | 不崩溃，其余合法角色正常加载 |

---

## 六、验收中暴露的缺陷与就地修复清单

1. **侧身/长啸视图长毛颊毛浮空穿模**（`src/pet/draw-cat.ts`）：原 `coatLength === "long"` 在 `o > 0.35` 侧身投影时仍将左右两块颊毛三角画在面颊与张开的下颌处，且正脸内边闭口描边切过底须。修复为侧身平滑淡出（`o < 0.36` 随 `1 - o * 2.8` 衰减）、正脸仅描外缘毛簇轮廓并下移至胡须下方；修复后侧身/长啸 0 穿模，胡须连通域从 4 条提升至 6 条。
2. **侧身远侧蓬松眉略微前探**（`src/pet/draw-cat.ts`）：收紧侧身远侧眉 `sxSide = 0.34` 与水平偏移 `-2.2 * hw`，使双眉在仰头长啸时紧贴额骨无悬空。
3. **长啸中途打断存在 1 帧（~16 ms）停音延迟**（`src/main.ts`）：在 `applySettings` 变更角色且 `handover.playing` 时立即触发 `renderFrame(nowPerf)`，使打断瞬间在帧 0 即切入 `recover` 并同步 `audioCueMs = null` 立即停音。
4. **西高地耳高比初测偏低（0.400 < 0.43）与站立短尾略内收**（`characters/westie/character.json`、`src/pet/draw-handover.ts`）：将 `earLength` 从 `1.06` 调至 `1.24`（实测耳高比提升至 **`0.475`**，居中落入 `0.43–0.51`），并将 `tailLength` 调至 `0.27` 配合犬科短直胡萝卜尾根部锚点 `(-74, -124)`（实测尾长比 **`0.131` ≤ 0.21**，侧身短尾清晰上翘）。

---

## 七、说明与上限备注

- **隐私与对照图**：用户提供的 14 张西高地原图按仓库隐私约定未入库，`research/westie/compare.png` 以渲染正脸 / 侧身 / 长啸峰值三视图配合 `research/westie/analysis-v2.md` 实测参考口径呈现；识别性特征 F1–F7 最终由用户本人目视终判。
- **契约枚举映射**：遵循不改冻结契约原则，`analysis-v2.md` 中的描述性速记 `erect_pointed` / `short_rounded` / `short_erect` / `long_wiry` 严格映射至冻结 Schema v1.1 合法枚举 `ears: "pointed"`、`muzzle: "short-snout"`、`tail: "fluffy"`、`coatLength: "long"`。
- **构建产物**：`npm run build`（`tsc --noEmit && vite build`）、`cargo test --offline`（28/28）、`cargo build --release --offline` 全部通过。
