# 西高地白梗（`westie`）CharacterSpec v1 角色包报告

> **角色包路径（仓库）**：`characters/westie/character.json`（1,661 bytes，UTF-8 无 BOM）  
> **角色包路径（安装）**：`%APPDATA%\dev.zhenp.dorami\characters\westie\character.json`（与仓库逐字节一致）  
> **遵循契约**：`docs/character-spec.md`、`docs/character.schema.json`（`schemaVersion = 1`，含 v1.1 `whiskers` / `eyebrows` 增量，未修改任何冻结契约或内置角色包）  
> **隐私说明**：7 张宠物原图未放进仓库，仅记录视觉分析结论与参数化映射。

---

## 一、视觉分析 → CharacterSpec 字段映射表

| 视觉维度 | 照片观察结果（7 张多角度） | 映射字段 | 取值 | 说明 |
|---|---|---|---|---|
| 标识与展示名 | 西高地白梗（West Highland White Terrier） | `schemaVersion` / `id` / `name` / `builtin` / `source` | `1` / `"westie"` / `"西高地"` / `false` / `"agent"` | 目录名与 `id` 完全一致，不与内置保留 ID 冲突 |
| 物种 / 家族 | 犬，小型梗犬 | `family` | `"canine"` | 选用内置犬科家族骨架 |
| 被毛 | 纯白，粗硬刚毛，中长，头部与四肢有明显蓬松饰毛（眉毛、胡须、腿毛） | `features.coatLength`、`features.whiskers`、`features.eyebrows`、`proportions.headWidth`、`proportions.pawScale` | `"medium"` / `"long"` / `"bushy"` / `1.08` / `1.06` | `medium` 对应中长毛；v1.1 `whiskers: "long"`、`eyebrows: "bushy"` 表达长胡须与蓬松眉；`headWidth`/`pawScale` 略放大体现头与四肢饰毛轮廓 |
| 配色（6 核心槽位） | 主体 `#F7F6F2`；腹/胸 `#FFFFFF`；无花纹；鼻头 `#141210`；眼 `#2E2119`；内耳 `#C9A9A6` | `palette.body` / `belly` / `pattern` / `nose` / `eye` / `innerEar` | `#f7f6f2` / `#ffffff` / `#f7f6f2` / `#141210` / `#2e2119` / `#c9a9a6` | 严格 6 位小写 `#rrggbb`；无花纹时 `pattern` 与 `body` 同色 |
| 配色（可选精调槽位） | 浅白毛色需柔和清晰描边与白色胡须 | `palette.outline` / `pupil` / `whisker` / `outerWhisker` / `puffCheek` / `armGlow` | `#b8b2a8` / `#151518` / `#ffffff` / `#d8d4cc` / `#ffffff` / `#cfc9bf` | 柔暖灰褐描边（相对 `#f7f6f2` 的 $\|\Delta L^*\| \approx 24.2 \ge 22$），浅色壁纸下不隐身 |
| 花纹 | 无花纹（solid） | `pattern.type` / `density` / `stripeWidth` / `regions` / `patches` | `"solid"` / `0.0` / `0.5` / `[]` / `[]` | 纯白无斑块 |
| 耳朵 | 直立、尖、中等偏小，耳根宽、耳尖收窄，内侧可见粉灰色 | `features.ears` / `showInnerEar`、`proportions.earLength` / `earWidth` | `"pointed"` / `true` / `0.82` / `1.06` | 尖立耳 + 显式粉灰内耳；中等偏小长度、宽耳根 |
| 口鼻 | 中等偏短、圆钝，黑鼻头显著，白色胡须长 | `features.muzzle` / `showNose` / `whiskers` | `"short-snout"` / `true` / `"long"` | 短圆吻 + 显著近黑鼻头 + 长白胡须 |
| 眼睛 | 圆、深棕，眼距中等，黑色眼线 | `features.eyes` / `pupil` / `eyeHighlight`、`proportions.eyeScale` | `"round"` / `"round"` / `true` / `1.0` | 犬科圆瞳 + 眼神高光，避免深棕虹膜与深瞳粘连 |
| 尾巴 | 短、直立、胡萝卜状（几乎不弯），毛蓬 | `features.tail`、`proportions.tailLength` / `tailThickness` | `"fluffy"` / `0.48` / `1.25` | 蓬松渐细轮廓 + 较短尾长与粗实基部近似胡萝卜尾 |
| 体型比例 | 腿短（≈0.75–0.85）、身长短而紧凑、胸中等、头身比偏大（≈1.1）、颈短 | `proportions.*`（13 项见下表） | 全部落在 Schema 合法区间内 | 见第二节完整折算表 |
| 气质 | 警觉、活泼、耳尾常上立 | `features.ears` / `eyeHighlight` / `bristle` | `"pointed"` / `true` / `0.9` | 静态直立尖耳与高光眼 + 对峙期活跃炸毛系数 `0.9` |
| 交接音频 | 无专属音频 | `audio` | `{ "file": null, "trimStartSec": 0.0, "label": "" }` | 回退内置默认对峙音效（`3.000s`） |

---

## 二、13 个比例参数折算与钳制范围检查

| 字段 | 设定值 | 契约合法范围 | 状态 | 折算依据 |
|---|---:|---|---|---|
| `headToBodyRatio` | `1.1` | `[0.70, 1.35]` | PASS | 观察头身比 ≈ 1.1 |
| `headWidth` | `1.08` | `[0.80, 1.30]` | PASS | 头部两侧蓬松饰毛形成圆润白梗头型 |
| `headHeight` | `1.0` | `[0.80, 1.25]` | PASS | 均衡头高 |
| `bodyLength` | `0.86` | `[0.75, 1.40]` | PASS | 身长短而紧凑 |
| `chestWidth` | `1.0` | `[0.75, 1.35]` | PASS | 胸宽中等 |
| `bodyHeight` | `0.94` | `[0.80, 1.25]` | PASS | 矮壮紧凑躯干 + 短颈视觉补偿 |
| `legLength` | `0.8` | `[0.55, 1.35]` | PASS | 取观察区间 `0.75–0.85` 中值 |
| `pawScale` | `1.06` | `[0.75, 1.30]` | PASS | 四肢蓬松腿毛使脚爪轮廓略显厚实 |
| `earLength` | `0.82` | `[0.40, 1.80]` | PASS | 直立尖耳，中等偏小 |
| `earWidth` | `1.06` | `[0.65, 1.40]` | PASS | 耳根较宽、向耳尖收窄 |
| `tailLength` | `0.48` | `[0.00, 1.50]` | PASS | 短直胡萝卜尾（短于常规尾，略长于 `bob` 球尾） |
| `tailThickness` | `1.25` | `[0.50, 1.60]` | PASS | 毛蓬、基部粗实 |
| `eyeScale` | `1.0` | `[0.75, 1.30]` | PASS | 标准圆眼尺寸 |

---

## 三、生成的 JSON 摘要

```json
{
  "schemaVersion": 1,
  "id": "westie",
  "name": "西高地",
  "family": "canine",
  "builtin": false,
  "source": "agent",
  "proportions": {
    "headToBodyRatio": 1.1, "headWidth": 1.08, "headHeight": 1.0,
    "bodyLength": 0.86, "chestWidth": 1.0, "bodyHeight": 0.94,
    "legLength": 0.8, "pawScale": 1.06, "earLength": 0.82,
    "earWidth": 1.06, "tailLength": 0.48, "tailThickness": 1.25, "eyeScale": 1.0
  },
  "features": {
    "ears": "pointed", "muzzle": "short-snout", "tail": "fluffy",
    "coatLength": "medium", "eyes": "round", "pupil": "round",
    "whiskers": "long", "eyebrows": "bushy", "wings": "none",
    "showNose": true, "showInnerEar": true, "eyeHighlight": true, "bristle": 0.9
  },
  "palette": {
    "body": "#f7f6f2", "belly": "#ffffff", "pattern": "#f7f6f2",
    "eye": "#2e2119", "innerEar": "#c9a9a6", "nose": "#141210",
    "outline": "#b8b2a8", "pupil": "#151518", "whisker": "#ffffff",
    "outerWhisker": "#d8d4cc", "puffCheek": "#ffffff", "armGlow": "#cfc9bf"
  },
  "pattern": { "type": "solid", "density": 0.0, "stripeWidth": 0.5, "regions": [], "patches": [] },
  "audio": { "file": null, "trimStartSec": 0.0, "label": "" }
}
```

---

## 四、校验输出与 Rust 最小增量说明

### 1. Rust 加载器最小增量（`src-tauri/src/characters.rs`）
因 `docs/character.schema.json` 已升级至 v1.1（`features.whiskers` 支持 `"none" | "short" | "long" | "drooping"` 并兼容旧整数 `0..3`，新增 `features.eyebrows`），原 Rust 解析器对字符串 `"whiskers": "long"` 会报 `ERR_INVALID_FEATURE_ENUM`，且 `load_builtins_from_dir` 会把仓库 `characters/westie/` 误当作内置包导致与 `%APPDATA%` 产生 `ERR_DUPLICATE_ID`。在 `src-tauri/src/characters.rs` 做了最小增量：
1. 新增 `WhiskersValue`（`#[serde(untagged)]` 同时支持 v1.1 字符串枚举与 v1.0 `0..=3` 整数）与 `eyebrows` 字段校验（`none | subtle | bushy | arched`，默认 `"none"`）。
2. `load_builtins_from_dir` 仅加载 `BUILTIN_ORDER`（`huangzongzi`、`black`、`siamese`），保证仓库内非内置示例包不干扰 `%APPDATA%` 用户包加载及既有单测。

未修改 `src/pet/**`、未修改冻结契约与其他内置角色包。

### 2. Schema 校验输出（零依赖 Node Draft 2020-12 校验脚本）
```text
TARGET: D:\Workspace\Pet\clack-clack-rewrite\characters\westie\character.json
  bytes=1661, utf8_no_bom=true, dir=westie, id=westie, name=西高地, family=canine
  proportions_count=13/13
  schema_errors=0
  STATUS: PASS
TARGET: C:\Users\ZhenP\AppData\Roaming\dev.zhenp.dorami\characters\westie\character.json
  bytes=1661, utf8_no_bom=true, dir=westie, id=westie, name=西高地, family=canine
  proportions_count=13/13
  schema_errors=0
  STATUS: PASS
REPO_AND_APPDATA_IDENTICAL: true
```

### 3. Rust 单元测试与 Release 编译
- `cargo test --offline characters::tests -- --test-threads=1`：**6 passed, 0 failed**。
- `cargo build --release --offline`：**通过**（0 error, 0 warning）。

---

## 五、可渲染性检查与实测截图

启动 `src-tauri/target/release/dorami-pet.exe`，打开「设置 → 通用 → 角色」验证：
- **目录扫描**：`list_characters` 返回 `westie`（`name: "西高地"`, `family: "canine"`, `builtin: false`, `available: true`, `source: "agent"`, `whiskers: "long"`, `eyebrows: "bushy"`, `errorCode: null`）。
- **设置页可见且可选**：角色卡片列出「西高地（自定义 · Agent · 犬科）」，点击后 `aria-checked="true"` 并切换为「使用中」，主窗口 `settings.breed` 切换为 `"westie"`。
- **渲染状态**：`canine` 家族骨架已由另一 worker 接入并可正常渲染坐姿纯白犬体、直立粉灰内耳、深棕高光圆眼、短圆吻黑鼻头、白色胡须与蓬松短尾（注：v1.1 `eyebrows: "bushy"` 与长须几何细节依赖渲染器侧后续合入）。
- **设置页截图**：[`docs/character-westie-settings.png`](./character-westie-settings.png)（`D:\Workspace\Pet\clack-clack-rewrite\docs\character-westie-settings.png`）
- **主窗口渲染截图**：[`docs/character-westie-pet.png`](./character-westie-pet.png)（`D:\Workspace\Pet\clack-clack-rewrite\docs\character-westie-pet.png`）

---

## 六、契约缺口（Contract Gaps）与替代表达

CharacterSpec v1（含 v1.1 `whiskers` / `eyebrows` 增量）未覆盖但照片中明确的西高地特征如下（**均未自创 JSON 字段**）：

| # | 照片特征 | v1 契约缺口 | 当前最接近替代表达 |
|---|---|---|---|
| 1 | **粗硬刚毛质感** | `features.coatLength` 仅含 `short \| medium \| long \| curly \| feathered`，无毛发硬度/刚毛质感维度 | `features.coatLength = "medium"`（匹配中长毛长度） |
| 2 | **四肢羽状腿毛 & 吻部络腮胡** | v1.1 已补齐长胡须（`whiskers: "long"`）与蓬松眉（`eyebrows: "bushy"`），但仍无四肢独立饰毛（leg furnishings）与吻部络腮毛量字段 | 调高 `proportions.headWidth = 1.08`、`proportions.pawScale = 1.06` 体现头与四肢蓬松轮廓 |
| 3 | **短直立胡萝卜尾（形态 + 尾角）** | `features.tail` 无 `carrot` / `upright-short` 枚举，且无尾巴默认上举/弯曲角度参数 | `features.tail = "fluffy"` + `tailLength = 0.48` + `tailThickness = 1.25` |
| 4 | **黑色眼线 & 眼距比例** | 无眼眶描边/眼线开关与色槽，无 `eyeSpacing` 比例参数 | `eyes = "round"` + `eyeScale = 1.0`（默认中等眼距），以深棕虹膜 `#2e2119` + 瞳孔 `#151518` + `eyeHighlight = true` 近似深邃眼廓 |
| 5 | **短颈比例** | 13 项 `proportions` 不含 `neckLength` | 以紧凑 `bodyHeight = 0.94`、`bodyLength = 0.86` 叠加较大 `headToBodyRatio = 1.1` 组合表达短颈紧凑体型 |
| 6 | **耳根宽/耳尖收窄锥度** | 仅有 `earLength` 与 `earWidth`，无耳尖锥度（taper ratio）字段 | `features.ears = "pointed"` + `earLength = 0.82` + `earWidth = 1.06` |
| 7 | **警觉活泼气质（耳尾常上立）** | 无默认耳角/尾角/活跃度偏置字段 | `ears = "pointed"` + `eyeHighlight = true` + `bristle = 0.9` |
