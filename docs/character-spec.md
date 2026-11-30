# CharacterSpec v1 角色包契约规格书（冻结版）

> **状态**：v1 冻结（Frozen）  
> **对应机器 Schema**：[`docs/character.schema.json`](./character.schema.json)（JSON Schema Draft 2020-12）  
> **适用应用**：Dorami Pet（`identifier = "dev.zhenp.dorami"`，纯矢量 Canvas 2D 渲染器 `src/pet/`）

---

## 1. 设计边界与已定决策

1. **应用不做图像识别**：宠物照片识别、主体风格化与参数提取完全由外部 agent 或人工完成；应用只消费合乎本契约的数据包，不内置 CV/ML 推理管线。
2. **骨架策略（严禁新建骨架）**：角色形态由「**内置家族骨架**（`feline` / `canine` / `leporid` / `avian` / `generic`）+ **比例参数** + **可插拔特征模块库**」三者组合而成。角色包中只能声明选用哪个家族、哪些模块、参数是多少，**禁止**声明自定义骨骼、SVG 路径或脚本代码。
3. **目录包导入通道**：应用在启动及角色切换时自动扫描 `%APPDATA%\<identifier>\characters\<角色id>\` 目录，加载 `character.json` 与可选的 `audio.wav`。
4. **交接音频与动画解耦**：仅接受 WAV；加载/规整为 48 kHz 立体声且峰值 ≤ `-1 dBFS`；对峙时长按 `clamp(音频时长, 3.0s, 5.0s)` 决定，交接动画仅对**对决阶段**做时间归一化，入场与离场/落座阶段保持固定时长。
5. **内置角色同构与旧配置兼容**：内置三品种（`huangzongzi`、`black`、`siamese`）以与自定义角色完全同构的角色包形式存放于仓库 `characters/` 目录；旧 ID（`huangzongzi`、`tangerine`、`black`、`siamese`）保留别名映射，既有 `settings.json` 无需迁移即可继续生效。

---

## 2. 目录结构与文件规范

### 2.1 运行时用户角色目录

Windows 下完整根路径（`<identifier>` 当前为 `dev.zhenp.dorami`）：

```text
%APPDATA%\dev.zhenp.dorami\characters\
└── <角色id>\                  # 仅允许小写字母、数字、连字符，且与 character.json 内 id 完全一致
    ├── character.json         # [必填] UTF-8（无 BOM），大小 ≤ 64 KB
    ├── audio.wav              # [可选] 角色专属交接对峙音频，仅 WAV，大小 ≤ 15 MB
    └── preview.png            # [可选] 缩略图等辅助文件，Schema 校验器忽略
```

### 2.2 仓库内置角色包目录

```text
characters/
├── huangzongzi/
│   └── character.json         # 黄粽子（橘猫），aliases: ["tangerine"]，builtin: true
├── black/
│   └── character.json         # 黑猫，builtin: true
└── siamese/
    └── character.json         # 暹罗猫，builtin: true
```

### 2.3 文件与标识约束

| 约束项 | 规则 |
|---|---|
| 目录名与 `id` | 必须完全一致，匹配 `^[a-z0-9][a-z0-9-]{0,63}$`（1~64 字符），禁止路径分隔符、空格、大写字母与 Windows 保留设备名（`con`/`prn`/`aux`/`nul`/`com1`..`com9`/`lpt1`..`lpt9`）。 |
| 内置保留 ID 与别名 | `huangzongzi`、`tangerine`、`black`、`siamese` 均为内置保留标识。用户角色包的 `id` 与 `aliases` 均不得与上述标识冲突。 |
| 旧 `settings.json` 别名解析 | 当 `settings.breed` 为 `"tangerine"` 时，按内置角色 `huangzongzi` 的 `aliases` 自动解析至 `huangzongzi`；`"huangzongzi"`、`"black"`、`"siamese"` 直接命中对应内置角色；若命中已删除/不存在的自定义 ID，则回退至默认内置角色并写入 `diag.log`。 |
| `builtin` 标记隔离 | 仅应用随包分发的内置角色允许 `builtin: true`。位于 `%APPDATA%\<identifier>\characters\` 下的用户包若声明 `builtin: true`，加载器强制视为 `false`（若同时碰撞保留 ID 则拒绝加载）。 |
| 编码与体积 | `character.json` 必须为 UTF-8 编码（不含 BOM），文件体积 ≤ `64 KB`；`audio.wav` 体积 ≤ `15 MB`。 |

---

## 3. 字段总表

> 下表与 [`docs/character.schema.json`](./character.schema.json) 严格一一对应。所有对象节点均允许未知字段（见第 9 节版本策略）。

### 3.1 顶层字段

| 字段名 | 类型 | 取值域 / 枚举 | 必填 | 缺省值 | 说明 |
|---|---|---|---|---|---|
| `schemaVersion` | `integer` | 常量 `1` | 是 | — | 契约主版本号，v1 固定为 `1`。 |
| `id` | `string` | `^[a-z0-9][a-z0-9-]{0,63}$` | 是 | — | 角色唯一 slug，必须与目录名完全一致，且不可为 Windows 保留名。 |
| `name` | `string` | 长度 `1..32`，含非空白字符 | 是 | — | UI 展示的角色名称。 |
| `family` | `string` | `feline` \| `canine` \| `leporid` \| `avian` \| `generic` | 是 | — | 选用的内置家族骨架。 |
| `description` | `string` | 长度 `0..200` | 否 | `""` | 可选角色外观说明或备注。 |
| `aliases` | `string[]` | 最多 8 项，去重，每项同 `id` 格式 | 否 | `[]` | 历史兼容别名（内置 `huangzongzi` 为 `["tangerine"]`）。 |
| `builtin` | `boolean` | `true` \| `false` | 否 | `false` | 是否为内置角色包；用户包请省略或设为 `false`。 |
| `source` | `string` | `builtin` \| `agent` \| `manual` | 否 | `"agent"` | 角色包生成来源标记。 |
| `proportions` | `object` | 见 3.2 | 是 | — | 身体各部位缩放比例参数（可为空对象 `{}`，缺省项均取 `1.0`）。 |
| `features` | `object` | 见 3.3 | 是 | — | 可插拔特征模块选择与细节开关。 |
| `palette` | `object` | 见 3.4 | 是 | — | 配色槽位表（6 项核心槽位必填）。 |
| `pattern` | `object` | 见 3.5 | 是 | — | 花纹类型、密度、条宽、区域及可选斑块。 |
| `audio` | `object` | 见 3.6 | 否 | `{ file: null, trimStartSec: 0, label: "" }` | 角色专属交接对峙音频配置。 |

### 3.2 `proportions` 比例参数字段

| 字段名 | 类型 | 取值域 | 必填 | 缺省值 | 说明 |
|---|---|---|---|---|---|
| `proportions.headToBodyRatio` | `number` | `[0.70, 1.35]` | 否 | `1.0` | 头身比：头部整体相对躯干的缩放倍率。 |
| `proportions.headWidth` | `number` | `[0.80, 1.30]` | 否 | `1.0` | 头宽比：控制圆脸（>1）或瓜子/瘦长脸（<1）。 |
| `proportions.headHeight` | `number` | `[0.80, 1.25]` | 否 | `1.0` | 头高比：控制头部纵向高度。 |
| `proportions.bodyLength` | `number` | `[0.75, 1.40]` | 否 | `1.0` | 身长比：站立/行走侧身躯干前后长度（如柯基偏长，鸟/圆团偏短）。 |
| `proportions.chestWidth` | `number` | `[0.75, 1.35]` | 否 | `1.0` | 胸宽比：坐姿/正面躯干胖瘦宽度。 |
| `proportions.bodyHeight` | `number` | `[0.80, 1.25]` | 否 | `1.0` | 躯干高度比：坐姿躯干纵向高度。 |
| `proportions.legLength` | `number` | `[0.55, 1.35]` | 否 | `1.0` | 腿长比：站立/行走四肢高度（矮脚猫/柯基 `0.60~0.75`）。 |
| `proportions.pawScale` | `number` | `[0.75, 1.30]` | 否 | `1.0` | 爪/脚掌尺寸倍率。 |
| `proportions.earLength` | `number` | `[0.40, 1.80]` | 否 | `1.0` | 耳长倍率（兔形长耳可达 `1.5~1.8`，圆短耳 `0.55~0.8`）。 |
| `proportions.earWidth` | `number` | `[0.65, 1.40]` | 否 | `1.0` | 耳宽倍率。 |
| `proportions.tailLength` | `number` | `[0.00, 1.50]` | 否 | `1.0` | 尾长倍率（无尾设 `0.0`，短球尾 `0.25~0.5`）。 |
| `proportions.tailThickness` | `number` | `[0.50, 1.60]` | 否 | `1.0` | 尾粗/蓬松度倍率（细尾 `0.6~0.8`，大毛尾 `1.25~1.5`）。 |
| `proportions.eyeScale` | `number` | `[0.75, 1.30]` | 否 | `1.0` | 眼睛整体尺寸倍率。 |

### 3.3 `features` 特征模块字段

| 字段名 | 类型 | 取值域 / 枚举 | 必填 | 缺省值 | 说明 |
|---|---|---|---|---|---|
| `features.ears` | `string` | `pointed` \| `rounded` \| `folded` \| `floppy` \| `long-upright` \| `tufted` \| `none` | 是 | — | 耳朵特征模块。 |
| `features.muzzle` | `string` | `cat` \| `short-snout` \| `long-snout` \| `rabbit` \| `beak-short` \| `beak-hooked` \| `flat` | 是 | — | 口鼻/喙部特征模块。 |
| `features.tail` | `string` | `tapered` \| `fluffy` \| `curled` \| `bob` \| `feathered` \| `none` | 是 | — | 尾巴特征模块。 |
| `features.coatLength` | `string` | `short` \| `medium` \| `long` \| `curly` \| `feathered` | 是 | — | 毛长与外轮廓质感模块。 |
| `features.eyes` | `string` | `round` \| `almond` \| `wide` \| `bead` | 是 | — | 眼型模块。 |
| `features.pupil` | `string` | `slit` \| `round` \| `none` | 否 | `"slit"` | 瞳孔形态（猫科常用 `slit`，犬/兔常用 `round`，豆豆眼可用 `none`）。 |
| `features.whiskers` | `integer` | `[0, 3]` | 否 | `3` | 单侧胡须根数（犬/鸟可设 `0`）。 |
| `features.wings` | `string` | `none` \| `folded` \| `tufted` | 否 | `"none"` | 翼部特征模块（主要用于 `avian` 家族）。 |
| `features.showNose` | `boolean` | `true` \| `false` | 否 | `true` | 是否独立绘制鼻头/喙部填充（纯黑猫为 `false`）。 |
| `features.showInnerEar` | `boolean` | `true` \| `false` | 否 | `false` | 是否绘制内耳三角填充（黄粽子为 `true`，黑猫/暹罗为 `false`）。 |
| `features.eyeHighlight` | `boolean` | `true` \| `false` | 否 | `false` | 是否绘制眼中白色高光点（原三内置品种均为 `false`）。 |
| `features.bristle` | `number` | `[0.0, 1.4]` | 否 | `1.0` | 交接对峙时脊背炸毛簇幅度系数（`0.0` 关闭）。 |

### 3.4 `palette` 配色槽位字段

| 字段名 | 类型 | 取值域 / 格式 | 必填 | 缺省值 / 回退规则 | 说明 |
|---|---|---|---|---|---|
| `palette.body` | `string` | `#rrggbb` | 是 | — | 身体主毛色/羽色。 |
| `palette.belly` | `string` | `#rrggbb` | 是 | — | 胸腹围兜、浅色嘴套与爪袜色。 |
| `palette.pattern` | `string` | `#rrggbb` | 是 | — | 主花纹色（额纹/颊纹/尾环/重点色/主斑块）。 |
| `palette.eye` | `string` | `#rrggbb` | 是 | — | 眼睛虹膜色。 |
| `palette.innerEar` | `string` | `#rrggbb` | 是 | — | 内耳色（即使不绘制也需填合法 `#rrggbb`）。 |
| `palette.nose` | `string` | `#rrggbb` | 是 | — | 鼻头色或鸟喙主色。 |
| `palette.secondaryBody` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` | 次主体色（三花第二色、重点色渐变中间色等）。 |
| `palette.flankPattern` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `pattern` | 侧腹/背部条纹色。 |
| `palette.limbPattern` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `pattern` | 四肢环纹色。 |
| `palette.tailTip` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `pattern` 或 `body` | 尾尖色。 |
| `palette.outline` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 按 `body` 明度自动派生 | 外轮廓描边色。 |
| `palette.pupil` | `string` | `#rrggbb` | 否 | `"#151518"` | 瞳孔色。 |
| `palette.whisker` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 按 `body` 反差派生 | 内胡须色（裁剪于头部轮廓内）。 |
| `palette.outerWhisker` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 自动派生 | 外胡须色（伸出头部轮廓外）。 |
| `palette.puffCheek` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `belly` | 交接对峙鼓腮色。 |
| `palette.pawTipOutline` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `outline` | 坐姿爪尖末端描边色（黑猫为 `#eeece6`）。 |
| `palette.armGlow` | `string \| null` | `#rrggbb` 或 `null` | 否 | `null` → 回退 `outline` | 坐姿手臂边缘柔和发光色。 |

### 3.5 `pattern` 花纹参数字段

| 字段名 | 类型 | 取值域 / 枚举 | 必填 | 缺省值 | 说明 |
|---|---|---|---|---|---|
| `pattern.type` | `string` | `solid` \| `tabby` \| `pointed` \| `bicolor` \| `spotted` \| `calico` \| `tuxedo` \| `patched` | 是 | — | 花纹大类。 |
| `pattern.density` | `number` | `[0.0, 1.0]` | 否 | `0.5` | 花纹密度（条纹/斑点疏密，或重点色面罩扩散度）。 |
| `pattern.stripeWidth` | `number` | `[0.1, 1.0]` | 否 | `0.5` | 条纹宽度或斑点尺度系数（`0.5` 为标准宽度）。 |
| `pattern.regions` | `string[]` | 见 4.3 区域枚举（去重） | 否 | `[]` | 花纹/副色生效的身体区域集合。 |
| `pattern.patches` | `object[]` | 最多 12 项，见下表 | 否 | `[]` | 显式局部椭圆斑块，供 `bicolor`/`calico`/`spotted`/`patched` 精确定位。 |
| `pattern.patches[].region` | `string` | `head` \| `torso` \| `earLeft` \| `earRight` \| `tail` | 是 | — | 斑块附着部件。 |
| `pattern.patches[].u` | `number` | `[-1.0, 1.0]` | 是 | — | 部件局部水平归一化坐标（`-1` 左、`0` 中、`1` 右）。 |
| `pattern.patches[].v` | `number` | `[-1.0, 1.0]` | 是 | — | 部件局部垂直归一化坐标（`-1` 上、`0` 中、`1` 下）。 |
| `pattern.patches[].rx` | `number` | `[0.05, 0.80]` | 是 | — | 局部水平归一化半径。 |
| `pattern.patches[].ry` | `number` | `[0.05, 0.80]` | 是 | — | 局部垂直归一化半径。 |
| `pattern.patches[].rotation` | `number` | `[-180.0, 180.0]` | 否 | `0.0` | 旋转角度（度，顺时针为正）。 |
| `pattern.patches[].colorSlot` | `string` | `pattern` \| `belly` \| `secondaryBody` | 是 | — | 引用的 `palette` 槽位名。 |

### 3.6 `audio` 交接音频字段

| 字段名 | 类型 | 取值域 / 枚举 | 必填 | 缺省值 | 说明 |
|---|---|---|---|---|---|
| `audio.file` | `string \| null` | 常量 `"audio.wav"` 或 `null` | 否 | `null` | 同目录下交接音频文件名；`null` 表示使用内置默认对峙音效。 |
| `audio.trimStartSec` | `number` | `[0.0, 55.0]` | 否 | `0.0` | 当 `audio.wav` 原始时长 > `5.0s` 时的裁切起点（秒）。 |
| `audio.label` | `string` | 长度 `0..64` | 否 | `""` | 展示用音效标签。 |

---

## 4. 枚举全集

### 4.1 家族骨架（`family`）

| 枚举值 | 中文 | 适用动物与默认骨架特征 |
|---|---|---|
| `feline` | 猫科 | 坐姿优雅、伪 3D 圆头、柔韧弓背对峙（猫、狮、虎、豹等） |
| `canine` | 犬科 | 较厚实胸腔、明显吻部投影、四肢支撑感更强（柴犬、柯基、金毛、哈士奇、狐狸等） |
| `leporid` | 兔形 | 圆润梨形坐姿躯干、长耳或垂耳锚点、紧凑后肢与球尾（垂耳兔、侏儒兔、安哥拉兔等） |
| `avian` | 鸟 | 蛋形/水滴形躯干、收拢双翼锚点、喙部替代口鼻、跳跃式步态（文鸟、鹦鹉、猫头鹰、小鸡等） |
| `generic` | 通用 | 中性圆润四足/桌面萌宠骨架（仓鼠、豚鼠、熊、水豚、熊猫、原创团子等） |

### 4.2 可插拔特征模块（`features`）

| 模块 | 合法枚举值与含义 |
|---|---|
| `ears` | `pointed`（尖立耳）、`rounded`（圆立耳）、`folded`（折耳）、`floppy`（垂耳）、`long-upright`（长立耳）、`tufted`（簇毛尖耳）、`none`（无外耳） |
| `muzzle` | `cat`（猫吻）、`short-snout`（短圆吻）、`long-snout`（长吻）、`rabbit`（兔 Y 吻）、`beak-short`（短圆喙）、`beak-hooked`（弯钩喙）、`flat`（扁平简约） |
| `tail` | `tapered`（渐细长尾）、`fluffy`（蓬松大尾）、`curled`（上卷尾）、`bob`（短圆球尾）、`feathered`（扇形尾羽）、`none`（无尾） |
| `coatLength` | `short`（短毛光滑）、`medium`（中长毛微蓬）、`long`（长毛蓬松腮毛与胸毛）、`curly`（卷毛柔波轮廓）、`feathered`（羽面光滑与头羽质感） |
| `eyes` | `round`（标准圆眼）、`almond`（杏仁眼）、`wide`（大圆眼）、`bead`（豆豆眼） |
| `pupil` | `slit`（竖瞳）、`round`（圆瞳）、`none`（无独立瞳孔） |
| `wings` | `none`（无翼）、`folded`（收拢双翼）、`tufted`（蓬松小翼） |

### 4.3 花纹类型与生效区域（`pattern`）

| 字段 | 合法枚举值与含义 |
|---|---|
| `pattern.type` | `solid`（纯色）、`tabby`（虎斑条纹）、`pointed`（重点色渐变）、`bicolor`（双色/奶牛开脸）、`spotted`（斑点）、`calico`（三花/玳瑁）、`tuxedo`（燕尾服白胸白袜）、`patched`（局部定型色块） |
| `pattern.regions` | `forehead`（额头）、`cheeks`（脸颊）、`muzzle`（吻部与下巴）、`ears`（耳部）、`chest`（胸前围兜）、`belly`（腹部）、`back`（背部与侧腹）、`limbs`（四肢）、`paws`（爪袜/手套）、`tail`（尾巴） |
| `pattern.patches[].region` | `head`（头部）、`torso`（躯干）、`earLeft`（左耳）、`earRight`（右耳）、`tail`（尾巴） |
| `pattern.patches[].colorSlot` | `pattern`（主花纹色）、`belly`（腹毛色）、`secondaryBody`（次主体色） |

---

## 5. 比例参数与钳制策略

1. **基准定义**：所有比例参数以内置标准猫科几何为 `1.0` 基准，渲染器在坐姿、伪 3D 头部投影、14 段行走/对峙关键帧与点击穿透 `hit-regions` 中同步应用同一套缩放因子，防止穿帮或命中区错位。
2. **两层保护机制（硬校验 + 防御性钳制）**：
   - **生产与 Schema 校验层（硬约束）**：[`docs/character.schema.json`](./character.schema.json) 对全部 13 个比例参数及 `features.bristle`、`pattern.density`、`pattern.stripeWidth` 均声明了精确 `minimum` / `maximum`。外部 agent 产出的角色包**必须**落在表中合法区间内。
   - **运行时渲染防御层（钳制兜底）**：应用在构建几何与读取手工微调文件时，对任何有限浮点数执行 `clamp(value, min, max)`，并向 `diag.log` 写入一条 `WARN_PROPORTION_CLAMPED` 诊断记录（含字段名、原值与钳制后值），绝不因极端数值导致 Bezier 飞出画布或 `hit-regions` 出现 `NaN`。
   - **不可钳制情形（直接拒绝）**：参数值为非数字类型（字符串、布尔、`null` 等）或非有限数（`NaN`/`Infinity`）时，直接拒绝加载该角色包（见第 8 节错误码 `ERR_PROPORTION_INVALID`）。

---

## 6. 配色槽位与格式规则

1. **统一颜色格式**：全契约内所有非空颜色字段**统一采用 6 位十六进制 sRGB 字符串 `#rrggbb`**（正则 `^#[0-9a-fA-F]{6}$`，推荐全部使用小写十六进制，如 `#d79754`）。不接受 3 位简写（`#fff`）、8 位带透明度（`#rrggbbaa`）、`rgb(...)` 或 CSS 颜色名。
2. **6 个核心必填槽位**：`body`（身体）、`belly`（腹部）、`pattern`（花纹）、`eye`（眼睛）、`innerEar`（内耳）、`nose`（鼻/喙）。外部 agent 只需准确提取这 6 个槽位即可产出完整可用的高质量角色。
3. **可选精调槽位与自动推导**：其余 11 个槽位可省略或置为 `null`，由渲染器按以下确定性规则派生：
   - `flankPattern` / `limbPattern` → 回退 `palette.pattern`
   - `tailTip` → `pointed` 花纹回退 `palette.pattern`，其余回退 `palette.body`
   - `outline` → 若 `body` 的 CIELAB 明度 $L^* < 25$（极深毛色），向浅色偏移使 $|\Delta L^*| \ge 18$；否则向深色偏移使 $|\Delta L^*| \ge 22$（保证矢量描边清晰不糊成一团）
   - `whisker` / `outerWhisker` → 按 `body` 明度自动选择浅色或深色高对比胡须
   - `puffCheek` → 回退 `palette.belly`
   - `pawTipOutline` / `armGlow` → 回退最终 `outline`
   - `pupil` → 默认 `#151518`

---

## 7. 交接音频与动画时间归一化规则

### 7.1 音频格式与规范化管线

| 维度 | 规范要求 |
|---|---|
| 封装与编码 | **仅支持 WAV**（`RIFF....WAVE` 魔数，8/16/24/32-bit PCM 或 32-bit IEEE Float）；拒绝 MP3、OGG、M4A、FLAC 或改后缀伪装文件。 |
| 文件名与上限 | 固定命名为 `audio.wav`（与 `character.json` 同目录）；体积 ≤ `15 MB`；原始有效时长需在 `[0.1s, 60.0s]` 内且峰值 ≥ `-60 dBFS`。 |
| 重采样与声道 | 统一规整为 **`48,000 Hz` / 立体声（2 ch） / `16-bit signed PCM`**（单声道复制为 `L=R`，多声道标准下混至立体声）。 |
| 响度与峰值归一化 | 峰值归一化至 **≤ `-1.0 dBFS`**（线性幅值上限 `0.89125`，0 削波样本；建议以有效发声段 RMS `-17 dBFS` 为基准并受 `-1.0 dBFS` 峰值天花板限幅，与内置 `duel.wav` 听感一致）。 |
| 时长对齐公式 | 对峙时长 $D_{\text{duel}} = \text{clamp}(D_{\text{raw}}, 3.0\text{ s}, 5.0\text{ s})$（即 `3000 ms .. 5000 ms`）。 |
| `D_raw > 5.0s` | 自 `clamp(trimStartSec, 0, D_raw - 5.0)` 处裁切 **`5.000 s`**，并在末尾施加 **`50 ms` 淡出**（推荐半余弦淡出以消除咔哒声）。 |
| `0.1s ≤ D_raw < 3.0s` | **不变速**保留原音，头部对齐 `0 ms`，尾部补零静音至精确 **`3.000 s`**（原音末尾可加 5~10 ms 防咔哒微斜坡）。 |
| `3.0s ≤ D_raw ≤ 5.0s` | 保留精确原时长 $D_{\text{duel}} = D_{\text{raw}}$。 |
| 未提供音频 | 目录无 `audio.wav` 或 `audio.file` 为 `null` 时，使用应用内置默认对峙音效，对峙时长固定为 **`3.000 s`**（`3000 ms`）。 |

### 7.2 交接动画时间归一化（`src/pet/handover.ts` 对齐）

现有 9 阶段交接动画总时长为 `10,580 ms`（其中对峙固定 `3,000 ms`）。引入可变对峙时长 $D_{\text{duel}} \in [3000, 5000]\text{ ms}$ 后，令增量 $\Delta = D_{\text{duel}} - 3000\text{ ms}$：

| 动画段 | 包含阶段 | 时长规则 | 起止时间（ms） |
|---|---|---|---|
| **入场段（固定）** | `approach`（1550）+ `brace`（870） | **保持固定 `2420 ms`** | `0 .. 2420` |
| **对决段（归一化）** | `duel` | **按 $D_{\text{duel}}$ 时间归一化**，归一化进度 $T = \frac{t - 2420}{D_{\text{duel}}} \in [0, 1]$ | `2420 .. (2420 + D_duel)` |
| **离场与落座段（固定）** | `turn`（580）+ `exit`（1920）+ `watch`（230）+ `walk`（1100）+ `sit`（950）+ `work`（380） | **保持固定 `5160 ms`**（整体后移 $\Delta$） | `(2420 + D_duel) .. (7580 + D_duel)` |
| **交接总时长** | 全 9 阶段 | `7580 ms + D_duel`（范围 `10,580 .. 12,580 ms`） | 默认 3s 时精确等于 `10,580 ms` |

---

## 8. 校验规则与人类可读错误信息清单

加载器在扫描目录包时按以下顺序校验；任一阻断项失败时跳过该角色包（不影响其他角色加载），写入 `diag.log` 并将对应的中文文案呈现给用户：

| 错误码 | 触发条件 | 人类可读中文错误信息 |
|---|---|---|
| `ERR_SPEC_FILE_TOO_LARGE` | `character.json` 体积 > `64 KB` | 角色配置文件过大（上限 64 KB），无法加载该角色包。 |
| `ERR_JSON_SYNTAX` | `character.json` 不是合法 UTF-8 JSON | 角色配置文件不是有效的 JSON 格式，请检查括号、引号与逗号语法。 |
| `ERR_ROOT_NOT_OBJECT` | JSON 根节点不是对象（如数组/标量） | 角色配置根节点必须是一个 JSON 对象。 |
| `ERR_INVALID_SCHEMA_VERSION` | 缺少 `schemaVersion` 或不是整数 | 角色配置缺少有效的 schemaVersion 版本号，无法识别格式。 |
| `ERR_UNSUPPORTED_SCHEMA_VERSION` | `schemaVersion < 1` 或 `schemaVersion > 1` | 不支持该角色包版本（schemaVersion={v}），当前应用仅支持 v1 版本。 |
| `ERR_INVALID_ID` | 缺少 `id`、不匹配 `^[a-z0-9][a-z0-9-]{0,63}$` 或为 Windows 保留名 | 角色标识 id 格式不合法，仅允许 1~64 位小写字母、数字和连字符。 |
| `ERR_ID_DIR_MISMATCH` | `character.json` 中的 `id` 与所在文件夹名不一致 | 角色标识 id（{id}）与所在文件夹名称（{dir}）不一致，请保持两者相同。 |
| `ERR_BUILTIN_ID_CONFLICT` | 用户包的 `id` 或 `aliases` 与内置保留标识冲突 | 角色标识或别名与系统内置角色冲突，请更换一个新的唯一 id。 |
| `ERR_DUPLICATE_ID` | 扫描到两个用户角色包声明了相同 `id` 或重叠 `aliases` | 检测到重复的角色标识或别名（{id}），已跳过后扫描到的角色包。 |
| `ERR_INVALID_NAME` | 缺少 `name`、空白或超过 32 字符 | 角色名称不能为空，且长度不得超过 32 个字符。 |
| `ERR_INVALID_FAMILY` | 缺少 `family` 或不在 5 个内置家族枚举内 | 不支持的角色家族骨架（{family}），仅支持 feline、canine、leporid、avian 或 generic。 |
| `ERR_MISSING_SECTION` | 缺少 `proportions`、`features`、`palette` 或 `pattern` 对象 | 角色配置缺少必需的「{section}」配置区块，请补充完整后重试。 |
| `ERR_INVALID_FEATURE_ENUM` | `features` 内必填模块缺失或枚举值非法（含 `whiskers` 非 `0..3` 整数） | 角色特征模块「{field}」的取值（{value}）不受支持，请改用契约允许的枚举值。 |
| `ERR_PROPORTION_INVALID` | 比例参数（或 `bristle`）为非数字或 `NaN`/`Infinity` | 比例参数「{field}」必须是有效的有限数字，无法加载该角色包。 |
| `ERR_PROPORTION_OUT_OF_RANGE` | 严格校验模式下比例参数超出 `[min, max]` | 比例参数「{field}」（{value}）超出允许范围 [{min}, {max}]。 |
| `WARN_PROPORTION_CLAMPED` | 运行时软加载时比例参数超出 `[min, max]`（非阻断告警） | 比例参数「{field}」（{value}）超出建议范围，已自动钳制为 {clamped}。 |
| `ERR_INVALID_COLOR` | 6 个核心颜色槽位缺失，或任意非空颜色不符合 `#rrggbb` | 颜色字段「{field}」格式不正确，必须使用 6 位十六进制颜色值（如 #d79754）。 |
| `ERR_INVALID_PATTERN` | `pattern.type`、`regions` 枚举非法，或 `density`/`stripeWidth` 越界 | 花纹配置「{field}」取值无效，请检查花纹类型、区域枚举与数值范围。 |
| `ERR_INVALID_PATCHES` | `pattern.patches` 超过 12 项或单项坐标/半径/槽位越界 | 局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。 |
| `ERR_INVALID_AUDIO_FILENAME` | `audio.file` 非 `"audio.wav"`/`null` 或包含路径分隔符/`..` | 音频文件名仅允许填写 "audio.wav" 或 null，不允许包含子路径。 |
| `ERR_AUDIO_FILE_MISSING` | `audio.file` 为 `"audio.wav"` 但目录内找不到该文件 | 配置中引用了自定义音频 audio.wav，但角色目录中未找到该文件。 |
| `ERR_AUDIO_NOT_WAV` | `audio.wav` 魔数或容器不是标准 WAV | 自定义交接音频仅支持标准 WAV 格式，请将音频转换为 WAV 后重试。 |
| `ERR_AUDIO_TOO_LARGE` | `audio.wav` 文件体积 > `15 MB` | 自定义交接音频文件过大（上限 15 MB），请裁剪或降低码率后重试。 |
| `ERR_AUDIO_INVALID_DURATION` | 音频原始时长 `< 0.1s` 或 `> 60.0s` | 自定义交接音频时长需在 0.1 秒至 60 秒之间，当前音频无法使用。 |
| `ERR_AUDIO_DECODE_OR_SILENT` | WAV 解码失败、声道/采样率异常或峰值 < `-60 dBFS` | 无法读取该 WAV 音频或音频全程为静音，请检查文件是否损坏。 |

---

## 9. 版本演进策略

1. **`schemaVersion` 语义**：正整数主版本号，标识破坏性契约变更。本冻结规格为 `schemaVersion = 1`。
2. **向后兼容扩展（未知字段忽略）**：未来在 v1.x 周期内新增可选字段时，不提升 `schemaVersion`。所有 v1 解析器（Rust `serde` / TypeScript）**必须忽略**顶层及任意子对象中的未知字段（对应 JSON Schema 的 `"additionalProperties": true`），确保新字段不会破坏旧版应用。
3. **不兼容拒绝策略**：
   - 若 `schemaVersion` 缺失、非整数或 `< 1`：判定为非法配置，直接拒绝（`ERR_INVALID_SCHEMA_VERSION` / `ERR_UNSUPPORTED_SCHEMA_VERSION`）。
   - 若 `schemaVersion > 1`（例如未来的 v2 破坏性格式）：v1 应用**必须拒绝加载该角色包**，记录错误并提示用户升级应用；不得强行猜测字段，也不得影响其他合法角色或内置角色的正常使用。

---

## 10. 完整可用示例 JSON（黄粽子参数化版本）

以下为内置角色「黄粽子」（原代码库中 `tangerine` / 规划文档 `huangzongzi` 橘猫）的完整 `CharacterSpec v1` 参数化版本，数值与配色精确对应 `src/pet/constants.ts` 与 `src/pet/draw-cat.ts`，可直接通过 [`docs/character.schema.json`](./character.schema.json) 校验：

```json
{
  "schemaVersion": 1,
  "id": "huangzongzi",
  "name": "黄粽子",
  "family": "feline",
  "description": "经典橘白虎斑猫（内置角色包），带额头四道虎斑、颊纹、奶油胸腹围兜、白袜与环纹尾。",
  "aliases": ["tangerine"],
  "builtin": true,
  "source": "builtin",
  "proportions": {
    "headToBodyRatio": 1.0,
    "headWidth": 1.0,
    "headHeight": 1.0,
    "bodyLength": 1.0,
    "chestWidth": 1.0,
    "bodyHeight": 1.0,
    "legLength": 1.0,
    "pawScale": 1.0,
    "earLength": 1.0,
    "earWidth": 1.0,
    "tailLength": 1.0,
    "tailThickness": 1.0,
    "eyeScale": 1.0
  },
  "features": {
    "ears": "pointed",
    "muzzle": "cat",
    "tail": "tapered",
    "coatLength": "short",
    "eyes": "round",
    "pupil": "slit",
    "whiskers": 3,
    "wings": "none",
    "showNose": true,
    "showInnerEar": true,
    "eyeHighlight": false,
    "bristle": 1.0
  },
  "palette": {
    "body": "#d79754",
    "belly": "#fff4df",
    "pattern": "#aa632f",
    "eye": "#b7be73",
    "innerEar": "#e9ac83",
    "nose": "#af6d57",
    "secondaryBody": null,
    "flankPattern": "#bf8046",
    "limbPattern": "#bf7c40",
    "tailTip": "#efc394",
    "outline": "#8c603d",
    "pupil": "#151518",
    "whisker": "#fff5df",
    "outerWhisker": "#f2e4cd",
    "puffCheek": "#ded4c4",
    "pawTipOutline": "#8c603d",
    "armGlow": "#8e603e"
  },
  "pattern": {
    "type": "tabby",
    "density": 0.6,
    "stripeWidth": 0.5,
    "regions": [
      "forehead",
      "cheeks",
      "muzzle",
      "chest",
      "belly",
      "back",
      "limbs",
      "paws",
      "tail"
    ],
    "patches": []
  },
  "audio": {
    "file": null,
    "trimStartSec": 0.0,
    "label": "内置默认对峙音"
  }
}
```
