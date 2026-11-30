# Dorami Pet 角色包生产说明书（供外部 Agent 使用）

> **受众**：没有任何项目上下文的多模态/代码 Agent。  
> **目标**：根据用户提供的宠物照片（及可选音频），独立产出一个可直接被 Dorami Pet 扫描并加载的 **CharacterSpec v1** 合规角色包。  
> **机器校验 Schema**：[`docs/character.schema.json`](./character.schema.json)  
> **完整契约规格**：[`docs/character-spec.md`](./character-spec.md)

---

## 1. 你需要做什么 & 绝对不要做什么

- **你需要做**：观察用户提供的宠物照片，提炼宠物的**家族骨架、特征模块、身体比例、矢量配色、花纹分布**，并写入合规的 `character.json`（可选附带 `audio.wav`）。
- **你绝对不要做**：
  - 不要试图“新建骨架”、不要输出 SVG 路径/代码/贴图位图。应用只消费预定义枚举与数值参数。
  - 不要把原图复制进角色目录作为渲染素材（渲染器是纯矢量 Canvas 2D）。
  - 不要把 MP3/M4A/OGG 改后缀名为 `audio.wav` 糊弄格式校验。
  - 不要修改或覆盖内置角色保留 ID：`huangzongzi`、`tangerine`、`black`、`siamese`。

---

## 2. 输入与输出规范

### 2.1 输入
- **必选**：1~5 张宠物照片（正面照最重要；若有侧面全身照，可更准确判断身长、腿长、背纹与尾巴）。
- **可选**：用户指定的角色名称（如 `"麻薯"`）、宠物叫声或自定义对峙音频。

### 2.2 输出目录与文件（必须严格一致）

将角色包写入以下目录（Windows）：

```text
%APPDATA%\dev.zhenp.dorami\characters\<角色id>\
├── character.json    # [必填] UTF-8（无 BOM），体积 ≤ 64 KB
└── audio.wav         # [可选] 仅标准 WAV，体积 ≤ 15 MB
```

> **目录名硬性规则**：
> 1. `<角色id>` 必须与 `character.json` 中的 `"id"` 字段**逐字符完全一致**。
> 2. 仅允许小写英文字母、数字和连字符：正则 `^[a-z0-9][a-z0-9-]{0,63}$`（如 `corgi-momo`、`silver-nuomi-01`）。
> 3. 禁止使用中文、空格、下划线、大写字母、斜杠、Windows 设备保留名（`con`/`prn`/`aux`/`nul`/`com1`..`com9`/`lpt1`..`lpt9`）以及内置保留 ID（`huangzongzi`/`tangerine`/`black`/`siamese`）。

---

## 3. 五步填写指南（从照片到 `character.json`）

### 第一步：填写元数据
```json
{
  "schemaVersion": 1,
  "id": "你的角色slug",
  "name": "展示名（1~32字符）",
  "family": "从 5 个家族中选 1 个",
  "description": "一句话外观总结（可选，≤200字符）",
  "aliases": [],
  "builtin": false,
  "source": "agent"
}
```
- `schemaVersion` 必须固定为整数 `1`。
- `builtin` 必须省略或设为 `false`；`source` 填 `"agent"`。

### 第二步：选定家族骨架 `family` 与特征模块 `features`

先选 **1 个家族骨架**：
- `feline`（猫科）| `canine`（犬科）| `leporid`（兔形）| `avian`（鸟）| `generic`（通用：仓鼠/熊/水豚/原创团子）

再从**可插拔特征模块库**为每个槽位选定枚举（**严禁自造枚举值**）：

| 字段 | 必填 | 允许枚举值 |
|---|---|---|
| `ears` | 是 | `pointed`（尖立耳）\| `rounded`（圆立耳）\| `folded`（折耳）\| `floppy`（垂耳）\| `long-upright`（长立耳）\| `tufted`（簇毛尖耳）\| `none`（无外耳） |
| `muzzle` | 是 | `cat`（猫吻）\| `short-snout`（短圆吻）\| `long-snout`（长吻）\| `rabbit`（兔吻）\| `beak-short`（短圆喙）\| `beak-hooked`（弯钩喙）\| `flat`（扁平简约） |
| `tail` | 是 | `tapered`（渐细长尾）\| `fluffy`（蓬松大尾）\| `curled`（上卷尾）\| `bob`（短圆球尾）\| `feathered`（扇形尾羽）\| `none`（无尾） |
| `coatLength` | 是 | `short`（短毛）\| `medium`（中长毛）\| `long`（长毛）\| `curly`（卷毛）\| `feathered`（羽毛） |
| `eyes` | 是 | `round`（圆眼）\| `almond`（杏仁眼）\| `wide`（大圆眼）\| `bead`（豆豆眼） |
| `pupil` | 否（默认 `slit`） | `slit`（竖瞳）\| `round`（圆瞳）\| `none`（无独立瞳孔） |
| `whiskers` | 否（默认 `3`） | 整数 `0..3`（猫/兔常设 `3` 或 `2`，犬/鸟常设 `0`） |
| `wings` | 否（默认 `none`） | `none` \| `folded` \| `tufted`（鸟类常用 `folded`） |
| `showNose` | 否（默认 `true`） | `true` \| `false`（极深纯黑毛想保留简约剪影时可设 `false`） |
| `showInnerEar` | 否（默认 `false`） | `true` \| `false`（照片中耳内粉色/浅色明显时设 `true`） |
| `eyeHighlight` | 否（默认 `false`） | `true` \| `false`（想要更萌的眼部高光可设 `true`） |
| `bristle` | 否（默认 `1.0`） | `0.0..1.4`（对峙时脊背炸毛程度；鸟类/圆润团子建议 `0.0`） |

**常见宠物速配参考**：
- **英短折耳猫**：`family: "feline"`, `ears: "folded"`, `muzzle: "cat"`, `tail: "fluffy"`, `coatLength: "medium"`, `eyes: "wide"`, `pupil: "slit"`, `whiskers: 3`
- **柴犬**：`family: "canine"`, `ears: "pointed"`, `muzzle: "long-snout"`, `tail: "curled"`, `coatLength: "medium"`, `eyes: "almond"`, `pupil: "round"`, `whiskers: 0`
- **柯基犬**：`family: "canine"`, `ears: "pointed"`, `muzzle: "long-snout"`, `tail: "bob"`, `coatLength: "medium"`, `eyes: "round"`, `pupil: "round"`, `whiskers: 0`
- **垂耳兔**：`family: "leporid"`, `ears: "floppy"`, `muzzle: "rabbit"`, `tail: "bob"`, `coatLength: "medium"`, `eyes: "wide"`, `pupil: "round"`, `whiskers: 2`
- **玄凤/虎皮鹦鹉**：`family: "avian"`, `ears: "none"`, `muzzle: "beak-hooked"`, `tail: "feathered"`, `coatLength: "feathered"`, `eyes: "bead"`, `pupil: "none"`, `whiskers: 0`, `wings: "folded"`, `bristle: 0.0`

### 第三步：估算比例参数 `proportions`

基准值全部为 `1.0`（对应标准中等体型家猫）。根据照片微调，**严禁超出合法范围**：

| 参数 | 合法范围 | 调参提示 |
|---|---|---|
| `headToBodyRatio` | `0.70 .. 1.35` | 幼宠/萌系大头 `1.08~1.20`；大体型犬 `0.85~0.95` |
| `headWidth` | `0.80 .. 1.30` | 英短/仓鼠圆脸 `1.10~1.22`；东方短毛/瘦犬 `0.86~0.94` |
| `headHeight` | `0.80 .. 1.25` | 扁圆脸 `0.90~0.96`；长脸 `1.05~1.15` |
| `bodyLength` | `0.75 .. 1.40` | 柯基/腊肠 `1.18~1.35`；小鸟/团子 `0.80~0.90` |
| `chestWidth` | `0.75 .. 1.35` | 胖猫/萨摩耶 `1.10~1.25`；修长体型 `0.85~0.95` |
| `bodyHeight` | `0.80 .. 1.25` | 矮胖 `0.90~0.96`；挺拔 `1.05~1.12` |
| `legLength` | `0.55 .. 1.35` | 柯基/曼基康短腿 `0.60~0.72`；修长犬 `1.10~1.25` |
| `pawScale` | `0.75 .. 1.30` | 大爪幼犬/缅因 `1.10~1.20`；小巧爪 `0.85~0.92` |
| `earLength` | `0.40 .. 1.80` | 兔耳 `1.45~1.75`；柯基大立耳 `1.20~1.35`；折耳/小圆耳 `0.60~0.78` |
| `earWidth` | `0.65 .. 1.40` | 宽大耳 `1.10~1.25`；尖细耳 `0.80~0.90` |
| `tailLength` | `0.00 .. 1.50` | 无尾 `0.0`；兔/柯基球尾 `0.25~0.40`；长尾 `1.10~1.30` |
| `tailThickness` | `0.50 .. 1.60` | 蓬松大尾 `1.25~1.50`；细长鞭尾 `0.65~0.85` |
| `eyeScale` | `0.75 .. 1.30` | 大眼萌宠 `1.08~1.18`；豆豆眼/小眼 `0.80~0.92` |

### 第四步：提取配色 `palette`（严格 `#rrggbb`）

6 个**必填**核心槽位（必须是 6 位十六进制 `#rrggbb`）：
1. `body`：身体最大面积的主毛色/羽色。
2. `belly`：胸口、腹部、嘴套或爪袜的浅色（若全身纯色则与 `body` 相同或略浅）。
3. `pattern`：花纹主色（虎斑深条纹、重点色深棕、奶牛大块黑斑、三花主斑等；纯色可与 `body` 相同）。
4. `eye`：眼睛虹膜色（避免选纯黑 `#000000`，深棕眼推荐 `#4a3222`~`#6b4a33` 以区分瞳孔）。
5. `innerEar`：耳内肤色/浅毛色（即使 `showInnerEar: false` 或 `ears: "none"` 也必须填合法 `#rrggbb`）。
6. `nose`：鼻头色（粉鼻 `#d48a82`、黑鼻 `#262328`、褐鼻 `#6e4c3e`）或鸟喙主色（如 `#e8a848`）。

**可选精调槽位**（不确定可全部省略或填 `null`，应用会自动推导）：
`secondaryBody`、`flankPattern`、`limbPattern`、`tailTip`、`outline`、`pupil`（默认 `#151518`）、`whisker`、`outerWhisker`、`puffCheek`、`pawTipOutline`、`armGlow`。

> **矢量取色技巧**：
> - 照片常带室内暖黄灯偏色或高光过曝，提取颜色后应向真实毛色做轻度白平衡校正。
> - 避免极端死黑 `#000000`（黑毛推荐 `#19171b`~`#242228`，并将 `outline` 设偏浅如 `#3a3740` 以看清轮廓）。
> - 避免纯白 `#ffffff` 做 `body`（白毛推荐 `#f3f1ec`~`#f7f5f0`，并给 `outline` 设柔和灰褐 `#b8b2a8`，防止在浅色桌面壁纸上隐身）。

### 第五步：描述花纹 `pattern` 与可选音频 `audio`

- `pattern.type`（必填，8 选 1）：`solid`（纯色）、`tabby`（虎斑）、`pointed`（重点色）、`bicolor`（双色/开脸）、`spotted`（斑点）、`calico`（三花/玳瑁）、`tuxedo`（燕尾服白胸白袜）、`patched`（局部色块）。
- `pattern.density`（`0.0..1.0`，默认 `0.5`）：纯色填 `0.0`，浅淡条纹 `0.3~0.45`，浓密花纹 `0.6~0.85`。
- `pattern.stripeWidth`（`0.1..1.0`，默认 `0.5`）：细纹 `0.25~0.4`，标准 `0.5`，粗条/大斑 `0.65~0.85`。
- `pattern.regions`（数组，去重）：从 `forehead`、`cheeks`、`muzzle`、`ears`、`chest`、`belly`、`back`、`limbs`、`paws`、`tail` 中勾选照片中确实有花纹或浅腹色/白袜的区域；`solid` 填 `[]`。
- `pattern.patches`（可选数组，最多 12 项）：当宠物有明显**不对称局部斑块**（如单侧眼罩、头顶爱心斑、柴犬豆眉、玄凤腮红）时使用：
  - `region`：`head` | `torso` | `earLeft` | `earRight` | `tail`
  - `u` ∈ `[-1.0, 1.0]`（`-1` 最左，`0` 居中，`1` 最右）
  - `v` ∈ `[-1.0, 1.0]`（`-1` 最顶，`0` 居中，`1` 最底）
  - `rx`, `ry` ∈ `[0.05, 0.80]`（斑块水平/垂直半径）
  - `rotation` ∈ `[-180, 180]`（角度）
  - `colorSlot`：`pattern` | `belly` | `secondaryBody`（引用的颜色必须在 `palette` 中非空）

- `audio`（可选）：
  - **无自定义音频**：省略整个 `audio` 字段，或写 `{ "file": null, "trimStartSec": 0.0, "label": "" }`（应用使用内置音效，对峙 `3.000s`）。
  - **有自定义音频**：将**标准 WAV** 文件保存为同目录下的 `audio.wav`（体积 ≤ 15 MB，有效时长 `0.1s..60.0s`），并在 JSON 中写 `"audio": { "file": "audio.wav", "trimStartSec": 0.0, "label": "自定义叫声" }`。
  - 应用加载时会自动将其重采样为 48 kHz 立体声、峰值归一化至 ≤ `-1 dBFS`；对峙时长自动设为 `clamp(音频时长, 3.0s, 5.0s)`（超过 5s 自动裁切并末尾 50 ms 淡出，不足 3s 原速尾补静音至 3.0s）。

---

## 4. 常见错误与避坑清单

| # | 常见错误 | 正确做法 |
|---|---|---|
| 1 | `id` 与文件夹名不一致（如文件夹叫 `MyCat`，`id` 写 `my-cat`） | 文件夹名和 `id` 必须完全一致，且全小写 `my-cat`。 |
| 2 | 自造枚举值（如 `family: "dog"`、`ears: "cat-ears"`、`pattern.type: "stripe"`） | 严格查第 3 节枚举表，分别应为 `"canine"`、`"pointed"`、`"tabby"`。 |
| 3 | 颜色写成 `#fff`、`rgb(215,151,84)` 或带透明度的 `#d79754ff` | 一律转为 6 位 `#rrggbb`（如 `"#ffffff"`、`"#d79754"`）。 |
| 4 | 漏填 `innerEar` 或 `nose`（以为鸟类没外耳、黑猫不画鼻子就可以不填） | 6 个核心配色槽位均为必填，必须给合法 `#rrggbb`。 |
| 5 | 比例参数越界（如给兔耳写 `earLength: 2.5`，给柯基写 `legLength: 0.3`） | 严格落在范围表内（`earLength ≤ 1.80`，`legLength ≥ 0.55`）。 |
| 6 | 在 `pattern.patches` 里引用 `"secondaryBody"` 但 `palette.secondaryBody` 却是 `null` | 用到 `secondaryBody` 斑块时，务必在 `palette.secondaryBody` 填入 `#rrggbb`。 |
| 7 | 把 MP3 重命名为 `audio.wav`，或在 `audio.file` 中填绝对路径 `C:\...\meow.wav` | `audio.file` 仅允许 `"audio.wav"` 或 `null`，且文件必须是真 WAV。 |
| 8 | 试图在 JSON 里添加 `"customSkeleton"`、`"svgPath"` 等自定义骨架字段 | 未知字段会被应用直接忽略；只用内置家族 + 模块 + 比例表达外观。 |
| 9 | 忘记关闭犬/鸟类的猫科默认项（给柯基留了 3 根猫胡须和竖瞳 `slit`） | 犬/兔/通用请显式设置 `pupil: "round"`，犬/鸟设 `whiskers: 0`。 |
| 10 | 写 JSON 时保留注释或尾逗号，或保存成带 BOM 的 UTF-8 | 必须输出标准无注释、无尾逗号、无 BOM 的 UTF-8 JSON。 |

---

## 5. 完整范例（外部 Agent 产出的柯基犬角色包）

假设用户上传了两张双色柯基犬照片（昵称「摩摩」，并附带一段 3.8 秒的汪汪 WAV 音频）。Agent 应输出到 `%APPDATA%\dev.zhenp.dorami\characters\corgi-momo\`：
- `character.json`（如下）
- `audio.wav`（用户提供的标准 WAV）

```json
{
  "schemaVersion": 1,
  "id": "corgi-momo",
  "name": "摩摩",
  "family": "canine",
  "description": "黄白双色短腿彭布罗克柯基，大立耳、短圆球尾、白围脖与额头白通筋。",
  "aliases": [],
  "builtin": false,
  "source": "agent",
  "proportions": {
    "headToBodyRatio": 1.05,
    "headWidth": 1.04,
    "headHeight": 0.98,
    "bodyLength": 1.26,
    "chestWidth": 1.12,
    "bodyHeight": 0.94,
    "legLength": 0.64,
    "pawScale": 1.02,
    "earLength": 1.32,
    "earWidth": 1.18,
    "tailLength": 0.28,
    "tailThickness": 1.15,
    "eyeScale": 1.02
  },
  "features": {
    "ears": "pointed",
    "muzzle": "long-snout",
    "tail": "bob",
    "coatLength": "medium",
    "eyes": "round",
    "pupil": "round",
    "whiskers": 0,
    "wings": "none",
    "showNose": true,
    "showInnerEar": true,
    "eyeHighlight": true,
    "bristle": 0.4
  },
  "palette": {
    "body": "#d99248",
    "belly": "#faf6ef",
    "pattern": "#b86f2c",
    "eye": "#4f3624",
    "innerEar": "#ebb9a4",
    "nose": "#262226",
    "secondaryBody": "#faf6ef",
    "flankPattern": null,
    "limbPattern": null,
    "tailTip": "#faf6ef",
    "outline": "#7d4f28",
    "pupil": "#151518",
    "whisker": null,
    "outerWhisker": null,
    "puffCheek": "#faf6ef",
    "pawTipOutline": null,
    "armGlow": "#9c6b3d"
  },
  "pattern": {
    "type": "bicolor",
    "density": 0.45,
    "stripeWidth": 0.5,
    "regions": [
      "forehead",
      "muzzle",
      "chest",
      "belly",
      "paws"
    ],
    "patches": [
      {
        "region": "head",
        "u": 0.0,
        "v": -0.25,
        "rx": 0.14,
        "ry": 0.42,
        "rotation": 0.0,
        "colorSlot": "belly"
      }
    ]
  },
  "audio": {
    "file": "audio.wav",
    "trimStartSec": 0.0,
    "label": "摩摩汪汪"
  }
}
```

---

## 6. 交付前自检清单

在把角色包交给用户前，请逐项确认：
- [ ] 文件位于 `%APPDATA%\dev.zhenp.dorami\characters\<id>\character.json`，文件夹名与 `id` 完全相同。
- [ ] `schemaVersion` 为 `1`，`builtin` 为 `false`，`id` 未与内置保留 ID 冲突。
- [ ] `family`、`features.*`、`pattern.type`、`pattern.regions` 全部使用本文档枚举，无自创值。
- [ ] 所有比例数值均在合法 `[min, max]` 区间内。
- [ ] 6 个核心颜色槽位（`body`/`belly`/`pattern`/`eye`/`innerEar`/`nose`）齐备，且所有非空颜色均为 `#rrggbb`。
- [ ] 若填写了 `audio.file: "audio.wav"`，同目录确实存在合法 WAV 文件（≤ 15 MB、0.1~60s）；否则填 `null`。
- [ ] 已使用 [`docs/character.schema.json`](./character.schema.json) 对 `character.json` 完成 Schema 校验并全部通过。
