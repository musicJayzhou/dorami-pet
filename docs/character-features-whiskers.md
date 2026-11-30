# CharacterSpec v1.1 增量报告：`whiskers` / `eyebrows` 特征模块与西高地角色包更新

> 日期：2026-12-01  
> 范围：契约文档与 Schema（`docs/character-spec.md`、`docs/character.schema.json`）+ 西高地角色包数据（`characters/westie/character.json`）  
> 约束遵守：未改动 `src/pet/**`、未改动 Rust 源码、未改动三个内置角色包既有参数、`schemaVersion` 保持 `1` 不变。

---

## 1. 两个新字段的定义（v1.1 增量）

| 字段 | 类型 | 合法取值 | 必填 | 默认值 | 适用家族 | 说明 |
|---|---|---|---|---|---|---|
| `features.whiskers` | `string`（向后兼容 v1.0 `integer`） | `none` \| `short` \| `long` \| `drooping`（兼容 v1.0 整数 `0..3`） | 否 | `"none"` | `canine` / `feline` | 口鼻两侧的须状毛，按长度与下垂程度分级。v1.0 旧包及三内置猫包保留整数 `0..3`（单侧根数），通过 `oneOf` 完全向后兼容，旧包无需修改即可继续通过校验。 |
| `features.eyebrows` | `string` | `none` \| `subtle` \| `bushy` \| `arched` | 否 | `"none"` | `canine` / `feline` | 眼睛上方的眉状毛簇，`bushy` 用于梗犬类（如西高地白梗蓬松眉）。 |

**向后兼容与版本策略**：
- `schemaVersion` 维持 `1`（不升大版本），仅在 `docs/character-spec.md` 头部标注 `v1.1（2026-12-01 增量：新增 whiskers/eyebrows，旧包不受影响；schemaVersion 仍为 1，未知字段忽略策略不变）`。
- `additionalProperties: true` 未知字段忽略策略保持不变。
- `huangzongzi`、`black`、`siamese` 三个内置包保持原样未改（仍保留 `"whiskers": 3` 且省略 `eyebrows`，默认 `"none"`），校验全部通过。

---

## 2. 契约 Diff

### 2.1 `docs/character.schema.json`

```diff
--- a/docs/character.schema.json
+++ b/docs/character.schema.json
@@ -2,7 +2,7 @@
   "$schema": "https://json-schema.org/draft/2020-12/schema",
   "$id": "https://dorami-pet.local/schemas/character-v1.schema.json",
   "title": "CharacterSpec v1",
-  "description": "Dorami Pet 参数化角色包契约 v1（CharacterSpec）。应用仅消费该数据，不做图像识别；不支持自定义新建骨架，仅在内置家族骨架、比例参数与可插拔特征模块库中组合。",
+  "description": "Dorami Pet 参数化角色包契约 v1（CharacterSpec；v1.1 2026-12-01 增量：新增 whiskers/eyebrows，向后兼容 v1.0 旧包）。应用仅消费该数据，不做图像识别；不支持自定义新建骨架，仅在内置家族骨架、比例参数与可插拔特征模块库中组合。",
   "type": "object",
   "additionalProperties": true,
@@ -259,11 +259,25 @@
         "whiskers": {
-          "type": "integer",
-          "minimum": 0,
-          "maximum": 3,
-          "default": 3,
-          "description": "单侧胡须根数（0~3；犬/鸟/部分通用角色可设为 0）。"
+          "oneOf": [
+            {
+              "type": "string",
+              "enum": ["none", "short", "long", "drooping"]
+            },
+            {
+              "type": "integer",
+              "minimum": 0,
+              "maximum": 3
+            }
+          ],
+          "default": "none",
+          "description": "口鼻两侧的须状毛，按长度与下垂程度分级（none | short | long | drooping，默认 none；向后兼容 v1.0 整数 0~3 表示单侧根数，旧包不受影响）。"
+        },
+        "eyebrows": {
+          "type": "string",
+          "enum": ["none", "subtle", "bushy", "arched"],
+          "default": "none",
+          "description": "眼睛上方的眉状毛簇，bushy 用于梗犬类（none | subtle | bushy | arched，默认 none）。"
         },
```

### 2.2 `docs/character-spec.md`

主要变更点：
1. 头部元数据新增：`> **增量修订**：v1.1（2026-12-01 增量：新增 whiskers/eyebrows，旧包不受影响；schemaVersion 仍为 1，未知字段忽略策略不变）`。
2. 第 3.3 节 `features` 字段表更新 `features.whiskers`（增加 v1.1 枚举与 v1.0 兼容说明）并新增 `features.eyebrows`。
3. 第 4.2 节升级为 **「特征模块库」**，完整列出耳（`ears`）、口鼻（`muzzle`）、尾（`tail`）、毛长（`coatLength`）、翼（`wings`）、眼型（`eyes`）、瞳孔（`pupil`）及新增 `whiskers`/`eyebrows`，并标明适用家族（`whiskers`/`eyebrows` 对 `canine`/`feline` 均适用）。
4. 新增第 4.2.1 节 **「`whiskers` 与 `eyebrows` 渲染器实现说明」**（见下文第 5 节）。
5. 第 8 节 `ERR_INVALID_FEATURE_ENUM` 触发条件同步补充 `whiskers` 枚举与 `eyebrows` 枚举校验口径；第 9 节重申 v1.1 不提升 `schemaVersion` 且未知字段忽略策略不变。

---

## 3. 校验输出

使用零依赖 JSON Schema Draft 2020-12 校验脚本读取 `docs/character.schema.json`（覆盖全部关键字 `$ref`/`$defs`/`type`/`const`/`enum`/`oneOf`/`required`/`additionalProperties`/`properties`/`pattern`/`minLength`/`maxLength`/`minimum`/`maximum`/`items`/`maxItems`/`uniqueItems`）并校验全部 `characters/*/character.json` 与目录名一致性：

| 角色包 | 目录 / ID | 家族 | `features.whiskers` | `features.eyebrows` | 校验结果 |
|---|---|---|---|---|---|
| `characters/black/character.json` | `black` | `feline` | `3`（v1.0 兼容） | `<omitted>`（默认 `none`） | **PASS** |
| `characters/huangzongzi/character.json` | `huangzongzi` | `feline` | `3`（v1.0 兼容） | `<omitted>`（默认 `none`） | **PASS** |
| `characters/siamese/character.json` | `siamese` | `feline` | `3`（v1.0 兼容） | `<omitted>`（默认 `none`） | **PASS** |
| `characters/westie/character.json` | `westie` | `canine` | `"long"` | `"bushy"` | **PASS** |

补充 Schema 正反单测（10/10 通过）：
- 正向：`none`/`short`/`long`/`drooping` × `none`/`subtle`/`bushy`/`arched`、v1.0 整数 `3`、双字段缺省、未知扩展字段 `futureFlag` 均 **PASS**。
- 反向：`whiskers="extra-long"`、`whiskers=4`、`eyebrows="thick"` 均被 Schema 拒绝（**PASS**）。

---

## 4. 西高地角色包更新前后对比（`characters/westie/character.json`）

除 `features.whiskers` 与 `features.eyebrows` 外，其余全部字段（顶层元数据、13 项比例参数、其余 11 项特征、17 项配色槽位、花纹与音频配置）保持原样不变：

```diff
   "features": {
     "ears": "pointed",
     "muzzle": "short-snout",
     "tail": "fluffy",
     "coatLength": "medium",
     "eyes": "round",
     "pupil": "round",
-    "whiskers": 3,
+    "whiskers": "long",
+    "eyebrows": "bushy",
     "wings": "none",
     "showNose": true,
     "showInnerEar": true,
     "eyeHighlight": true,
     "bristle": 0.9
   },
```

| 字段 | 更新前 | 更新后 | 依据 |
|---|---|---|---|
| `features.whiskers` | `3` | `"long"` | 照片中口鼻两侧白色胡须明显长而外扩 |
| `features.eyebrows` | 未定义 | `"bushy"` | 照片中眼上方梗犬式蓬松眉簇外凸显著 |
| 其余字段 | 保持原值 | 保持原值 | 仅做本次特征模块增补 |

---

## 5. 给渲染器（及后端加载器）的实现说明

### 5.1 渲染器绘制规范（`src/pet/**`，仅文档约定，本次未改代码）

1. **胡须（`features.whiskers`）**：
   - 从口鼻两侧各绘制 **2–3 条贝塞尔曲线**（`none` 不绘制）。
   - `short` / `long` 控制须线长度与外扩幅度；`drooping` 增加向下垂的弧度（控制点与端点下沉）。
   - 颜色取 **`palette.body` 压暗 15%**；描边宽度随宠物 `scale` 缩放，但**不随 `bubbleScale` 缩放**。
   - 兼容处理：若遇到 v1.0 旧包整型 `whiskers: 0..3`（内置猫包均为 `3`），`0` 视为 `none`，`1..3` 保持原猫科单侧根数与 `palette.whisker`/`outerWhisker` 绘制路径，不破坏三内置猫包视觉回归红线（IoU ≥ 0.96）。
2. **眉毛（`features.eyebrows`）**：
   - 在左右眼睛上方绘制 **2 簇毛**（每眼上方 1 簇；`none` 不绘制）。
   - `subtle` 使用轻巧单弧；`bushy` 使用 **3–5 个短弧簇**叠出蓬松外凸眉形（梗犬类专用）；`arched` 使用上扬弧。
   - 主填充色同 **`palette.body`**（可配合轻描边保持眉簇轮廓清晰）。
3. **全局状态遵守**：
   - 两者均须遵守 **`privacyMode`**（隐私模式下同步隐藏/遮蔽，不残留胡须或眉簇笔画）。
   - 两者均须遵守 **`reducedMotion`**（减弱动态下取消须/眉摆动与微颤动画，只保留静态几何形状）。

### 5.2 运行时同步跟进提示（Rust 与 TS 侧）

- 当前 `src-tauri/src/characters.rs`（L135, L661–674）按 v1.0 实现了 `whiskers: u8`（仅接受 `0..3` 整数）且尚未读取 `eyebrows`；`shared/types.ts` 与 `src/pet/character.ts` 同理。
- 因本任务约束不可修改 `src/pet/**` 与 Rust 源码，在渲染器/加载器 worker 同步 v1.1 之前，Rust 加载器读取含 `"whiskers": "long"` 的 `characters/westie/character.json` 会触发 `ERR_INVALID_FEATURE_ENUM`。后续加载器只需将 `whiskers` 反序列化为同时支持字符串枚举（`none|short|long|drooping`）与 v1.0 整数（`0..3`）的兼容类型，并读取可选 `eyebrows`（默认 `"none"`）即可无缝启用。
