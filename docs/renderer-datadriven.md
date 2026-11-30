# 渲染器参数化重构验收报告（CharacterSpec 数据驱动）

> 验证日期：2026-12-01 · 构建目标：`dorami-pet.exe`（Release，离线构建）  
> 约束遵守：未修改冻结契约（`docs/character-spec.md`、`docs/character.schema.json`、`characters/*/character.json`），未引入新依赖，未改动气泡 `bubbleScale`、交接 8/9 步时序与 3–5s 音频规则。

---

## 一、加载层设计（Rust `CharacterStore`）

新增模块 [`src-tauri/src/characters.rs`](../src-tauri/src/characters.rs) 并接入 [`src-tauri/src/lib.rs`](../src-tauri/src/lib.rs) 与 [`src-tauri/src/ipc.rs`](../src-tauri/src/ipc.rs)：

1. **双来源扫描**：
   - **内置角色包**：优先读取随包分发的 `characters/<id>/character.json` 目录（按 `huangzongzi` → `black` → `siamese` 稳定排序）；若独立发布可执行文件旁无 `characters/` 目录，则回退解析编译期内嵌的同一套 `characters/{huangzongzi,black,siamese}/character.json` 原始字节流，确保内置角色始终走同一套数据校验管线且独立 `.exe` 零缺失。
   - **用户角色包**：启动与重载时扫描 `%APPDATA%\dev.zhenp.dorami\characters\<id>\character.json`（及可选 `audio.wav`）。
2. **解析、逐字段校验与防御钳制**：
   - 使用 `serde_json` + 强类型结构校验顶层 `schemaVersion == 1`、`id` 正则与 Windows 保留名、目录名一致性、内置保留 ID/别名冲突检查、跨包重复 ID/别名检查、必填区块、13 项 `proportions` 有限数与取值区间、`features` 全枚举、`palette` 6 项核心与 11 项可选 `#rrggbb` 颜色格式、`pattern` 类型/密度/条宽/区域/最多 12 项 `patches`，以及 `audio.wav` 文件存在性/体积上限（15 MB）/`RIFF..WAVE` 魔数。
   - 顶层与所有子对象均忽略未知字段，满足 v1.x 向后兼容演进要求；用户包声明 `builtin: true` 时强制归 `false`。
   - **零崩溃策略**：任何非法角色包均不中断扫描也不崩应用，返回带 `available: false`、`errorCode` 与人类可读中文 `errorMessage` 的 `CharacterEntry`，并写入 `%APPDATA%\dev.zhenp.dorami\diag.log`。
   - 同时在 Rust（`CharacterProportions::clamp_in_place`）与 TS 渲染层（`resolveCharacterSpec`）保留运行时防御钳制兜底。
3. **IPC 命令与事件**：
   - `list_characters`：返回当前 `CharacterCatalog`（含内置 + 用户可用/不可用条目、`defaultId`、`userDir`）。
   - `reload_characters`：重新扫描内置与用户目录，写入诊断日志并广播 `characters-updated` 事件至主窗口与设置窗口。
4. **旧配置兼容**：
   - `settings.breed` 接受任意角色 ID；旧值 `"tangerine"` 通过内置 `huangzongzi` 的 `aliases` 自动解析至 `huangzongzi`；`"huangzongzi"` / `"black"` / `"siamese"` 直接命中；既有 `settings.json` 不重置。

---

## 二、渲染层参数化重构与家族骨架实现程度

新增 [`src/pet/character.ts`](../src/pet/character.ts)，彻底移除 `src/pet/{constants.ts,draw-cat.ts,draw-handover.ts,renderer.ts}` 中硬编码的 `BREEDS`、`TABBY_*` 及按品种 ID 的分支，全部改为消费 `ResolvedCharacter`：

| 家族（`family`） | 实现状态 | 骨架与几何说明 |
|---|---|---|
| `feline` | **完整实现** | 基准猫科坐姿躯干、伪 3D 圆头、渐细尾、14 段站立/行走/弓背对峙骨架；与 `huangzongzi` 原版渲染几何完全对齐。 |
| `canine` | **完整实现** | 独立犬科骨架拓扑：更厚实宽阔的胸腔（坐姿胸宽基础倍率 `1.13×`、站立加深前胸龙骨）、更平直的犬科背部曲线（对峙弱化猫科弓背）、**独立 3D 突出吻部体积**（正面带投影阴影与鼻梁过渡的立体吻部 + 宽大湿润犬鼻与高光 + `ω` 嘴线；侧身轮廓带额段止点与前伸吻部）、外展厚实犬耳/垂耳支持、上移圆瞳眼位、无猫须支持及上卷/蓬松犬尾。 |
| `leporid` | 回落 `feline` 骨架 | 基础躯干/头骨暂回落 `feline`，但已完整消费其 `proportions`（如 `earLength`、`tailLength`）与 `features`（`long-upright`/`floppy` 耳、`rabbit` Y 吻、`bob` 短球尾）。 |
| `avian` | 回落 `feline` 骨架 | 基础躯干暂回落 `feline`，但已完整消费 `beak-short`/`beak-hooked` 鸟喙、`feathered` 扇形尾羽与 `folded`/`tufted` 双翼模块。 |
| `generic` | 回落 `feline` 骨架 | 基础躯干暂回落 `feline`，完整消费全部 13 项 `proportions`、`features`、`palette` 与 `pattern`。 |

- **比例参数（13/13 生效）**：`headToBodyRatio`、`headWidth`、`headHeight`、`chestWidth`、`bodyHeight`、`bodyLength`、`legLength`、`pawScale`、`earLength`、`earWidth`、`tailLength`、`tailThickness`、`eyeScale` 同步驱动坐姿绘制、交接 14 段骨架绘制及 `hit-regions.ts` 点击穿透命中区。
- **特征模块库**：覆盖 `ears`（7 种）、`muzzle`（7 种）、`tail`（6 种）、`coatLength`（5 种）、`eyes`（4 种）、`pupil`（3 种）、`whiskers`（0–3 或风格枚举）、`wings`（3 种）、`showNose`、`showInnerEar`、`eyeHighlight`、`bristle`。
- **配色与花纹**：6 项核心槽位 + 11 项可选槽位按 CIELAB $L^*$ 规则确定性派生；支持 `solid`、`tabby`、`pointed`、`bicolor`、`spotted`、`calico`、`tuxedo`、`patched` 及最多 12 个局部椭圆 `patches`。

---

## 三、回归红线验证

### 1. `huangzongzi` 数据驱动渲染回归对比（红线：IoU ≥ 0.96，包围盒偏差 ≤ 2px）

在相同条件（`564×480`, `scale=1`, `reducedMotion=1`, `paused=1`, 旧别名 `breed=tangerine`）下，使用重构前代码渲染 [`docs/regress-before.png`](./regress-before.png)，重构后由 `characters/huangzongzi/character.json` 驱动渲染 [`docs/regress-after.png`](./regress-after.png)，经 `tools/verify/pixel_diff.py` 测得：

| 指标 | 实测值 | 红线要求 | 结论 |
|---|---:|---:|---|
| `mask_iou` | **`0.9999`** | ≥ 0.96 | **通过** |
| `bbox_a`（重构前） | `(99, 118, 372, 390)` | — | — |
| `bbox_b`（重构后） | `(99, 118, 372, 390)` | — | — |
| `bbox_delta` | **`[0, 0, 0, 0]`**（0 px） | ≤ 2 px | **通过** |
| `coverage_a` / `coverage_b` | `0.1216` / `0.1216` | — | 一致 |
| `mean_rgb_err` | **`0.01`** | — | 几乎逐像素一致 |

- 基线图（重构前）：[`docs/regress-before.png`](./regress-before.png)
- 回归图（数据驱动）：[`docs/regress-after.png`](./regress-after.png)

### 2. `canine` 犬科测试包渲染效果（红线：肉眼可辨是狗，吻部突出、胸腔更厚）

使用赤色柴犬测试包（`family: "canine"`, `muzzle: "long-snout"`, `chestWidth: 1.14`, `tail: "curled"`, `pupil: "round"`, `eyeHighlight: true`, `whiskers: 0`）：

- 坐姿正面视图（突出立体吻部、湿润犬鼻与 `ω` 微笑、厚实宽胸腔、柴犬眉点与上卷尾）：[`docs/canine-shiba-seated.png`](./canine-shiba-seated.png)
- 交接对峙侧身视图（犬科前伸吻部与平直背部 vs `huangzongzi` 猫科圆脸、胡须与弓背对比）：[`docs/canine-handover.png`](./canine-handover.png)

### 3. 非法包处理与设置页实测（红线：列出但标为不可用、中文说明原因、应用不崩）

在真实 Release 构建 `dorami-pet.exe` 下向 `%APPDATA%\dev.zhenp.dorami\characters\` 投放 3 个非法包（`bad-no-family` 缺 `family`、`bad-color-red` 颜色写 `"red"`、`bad-proportion` `legLength=4.5`）及合法犬科包 `shiba-inu`，经 WebView2 CDP 实测：

- 设置页角色列表正常展示全部内置与自定义条目，3 个非法包均显示红色 `!` +「不可用」徽标与中文原因，不可点击；点击合法自定义角色立即切换生效（`settings.breed === "shiba-inu"`）；点击「重新扫描」正常重载并推送更新，全程零崩溃。
- 设置页截图：[`docs/invalid-pack-settings.png`](./invalid-pack-settings.png)
- `diag.log` 实测诊断输出：
  ```text
  characters user invalid [bad-color-red]: ERR_INVALID_COLOR - 颜色字段「body」格式不正确，必须使用 6 位十六进制颜色值（如 #d79754）。
  characters user invalid [bad-no-family]: ERR_INVALID_FAMILY - 缺少角色家族骨架（family），仅支持 feline、canine、leporid、avian 或 generic。
  characters user invalid [bad-proportion]: ERR_PROPORTION_OUT_OF_RANGE - 比例参数「legLength」（4.5）超出允许范围 [0.55, 1.35]。
  characters scan complete: total=8, available=5, unavailable=3, user_dir=C:\Users\ZhenP\AppData\Roaming\dev.zhenp.dorami\characters
  ```

---

## 四、编译与 27 项单元测试结果

- `npm run build`（`tsc --noEmit && vite build`）：**通过**（0 error，225 ms）。
- `cargo test --offline -- --test-threads=1`：**27 passed, 0 failed**（原 21 项全部通过 + 新增 6 项 `characters::tests::*` 覆盖内置加载、别名解析、自定义犬科包与未知字段忽略、非法包中文报错与 `diag.log`、保留 ID 冲突与 v2 版本拒绝、动态 `reload`、仓库内置目录直读）。
- `cargo build --release --offline`：**通过**（0 error, 0 warning）。

---

## 五、契约问题清单（未修改冻结契约，仅记录供后续版本参考）

1. **`proportions` 越界「严格拒绝 vs 软钳制」双轨语义冲突**：
   - `docs/character-spec.md` 第 5 节写明运行时加载器对越界比例执行 `clamp` 并写 `WARN_PROPORTION_CLAMPED`；但第 8 节同时定义了阻断错误 `ERR_PROPORTION_OUT_OF_RANGE`，且回归验收红线要求“比例超界 → 设置页列出但标为不可用”。当前实现采用加载期严格校验（`ERR_PROPORTION_OUT_OF_RANGE`）+ 渲染期防御性 `clamp` 的双保险策略，建议 v1.1 在契约中明确加载期默认模式（strict vs lenient）。
2. **`features.whiskers` 与 `features.eyebrows` 扩展形态**：
   - 冻结 Schema 中 `features.whiskers` 仅声明整数 `[0, 3]`，未定义犬科/特征化眉型 `eyebrows` 字段；实际用户自定义犬科包（如西高地/柴犬）容易产生 `"none"|"short"|"long"|"drooping"` 字符串胡须或 `eyebrows` 需求。当前加载层与渲染层已向下兼容整数 `0..3` 与字符串枚举，建议后续小版本在 Schema 中正式补充。
3. **坐姿与站立/交接的 `tailTip` 语义对 `bicolor` 与 `tabby` 略有分歧**：
   - 第 6 节规定 `tailTip` 为 `null` 时非 `pointed` 花纹一律回退 `body`，但双色犬（如柴犬/狐狸）常见奶油色尾尖。建议后续补充 `bicolor` 尾尖默认回退 `belly`（当 `regions` 含 `tail` 时）的说明。
4. **`tauri.conf.json` 未将 `characters/` 声明为 `bundle.resources`**：
   - 本次受限未修改 `tauri.conf.json`，因此通过 `include_str!` 内嵌三套内置 `character.json` 兜底，保证独立分发 `.exe` 可用；若后续希望支持安装包外部替换内置角色目录，建议在打包配置中将 `../characters` 加入 `bundle.resources`。
