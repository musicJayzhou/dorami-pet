use crate::diag::DiagLogger;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub const MAX_SPEC_FILE_BYTES: u64 = 64 * 1024;
pub const MAX_AUDIO_FILE_BYTES: u64 = 15 * 1024 * 1024;
pub const DEFAULT_CHARACTER_ID: &str = "huangzongzi";
pub const BUILTIN_RESERVED_IDS: &[&str] = &["huangzongzi", "tangerine", "black", "siamese"];
pub const BUILTIN_ORDER: &[&str] = &["huangzongzi", "black", "siamese"];

const EMBEDDED_BUILTINS: &[(&str, &str)] = &[
    (
        "huangzongzi",
        include_str!("../../characters/huangzongzi/character.json"),
    ),
    (
        "black",
        include_str!("../../characters/black/character.json"),
    ),
    (
        "siamese",
        include_str!("../../characters/siamese/character.json"),
    ),
];

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

const VALID_FAMILIES: &[&str] = &["feline", "canine", "leporid", "avian", "generic"];
const VALID_EARS: &[&str] = &[
    "pointed",
    "rounded",
    "folded",
    "floppy",
    "long-upright",
    "tufted",
    "none",
];
const VALID_MUZZLES: &[&str] = &[
    "cat",
    "short-snout",
    "long-snout",
    "rabbit",
    "beak-short",
    "beak-hooked",
    "flat",
];
const VALID_TAILS: &[&str] = &["tapered", "fluffy", "curled", "bob", "feathered", "none"];
const VALID_COAT_LENGTHS: &[&str] = &["short", "medium", "long", "curly", "feathered"];
const VALID_EYES: &[&str] = &["round", "almond", "wide", "bead"];
const VALID_PUPILS: &[&str] = &["slit", "round", "none"];
const VALID_WHISKERS: &[&str] = &["none", "short", "long", "drooping"];
const VALID_EYEBROWS: &[&str] = &["none", "subtle", "bushy", "arched"];
const VALID_WINGS: &[&str] = &["none", "folded", "tufted"];
const VALID_SOURCES: &[&str] = &["builtin", "agent", "manual"];
const VALID_PATTERN_TYPES: &[&str] = &[
    "solid", "tabby", "pointed", "bicolor", "spotted", "calico", "tuxedo", "patched",
];
const VALID_PATTERN_REGIONS: &[&str] = &[
    "forehead", "cheeks", "muzzle", "ears", "chest", "belly", "back", "limbs", "paws", "tail",
];
const VALID_PATCH_REGIONS: &[&str] = &["head", "torso", "earLeft", "earRight", "tail"];
const VALID_PATCH_SLOTS: &[&str] = &["pattern", "belly", "secondaryBody"];
const VALID_HANDOVER_POSES: &[&str] = &["duel", "howl"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProportions {
    pub head_to_body_ratio: f64,
    pub head_width: f64,
    pub head_height: f64,
    pub body_length: f64,
    pub chest_width: f64,
    pub body_height: f64,
    pub leg_length: f64,
    pub paw_scale: f64,
    pub ear_length: f64,
    pub ear_width: f64,
    pub tail_length: f64,
    pub tail_thickness: f64,
    pub eye_scale: f64,
}

impl Default for CharacterProportions {
    fn default() -> Self {
        Self {
            head_to_body_ratio: 1.0,
            head_width: 1.0,
            head_height: 1.0,
            body_length: 1.0,
            chest_width: 1.0,
            body_height: 1.0,
            leg_length: 1.0,
            paw_scale: 1.0,
            ear_length: 1.0,
            ear_width: 1.0,
            tail_length: 1.0,
            tail_thickness: 1.0,
            eye_scale: 1.0,
        }
    }
}

impl CharacterProportions {
    /// Defensive runtime clamping so extreme proportions can never corrupt geometry.
    pub fn clamp_in_place(&mut self) {
        self.head_to_body_ratio = self.head_to_body_ratio.clamp(0.70, 1.35);
        self.head_width = self.head_width.clamp(0.80, 1.30);
        self.head_height = self.head_height.clamp(0.80, 1.25);
        self.body_length = self.body_length.clamp(0.75, 1.40);
        self.chest_width = self.chest_width.clamp(0.75, 1.35);
        self.body_height = self.body_height.clamp(0.80, 1.25);
        self.leg_length = self.leg_length.clamp(0.55, 1.35);
        self.paw_scale = self.paw_scale.clamp(0.75, 1.30);
        self.ear_length = self.ear_length.clamp(0.40, 1.80);
        self.ear_width = self.ear_width.clamp(0.65, 1.40);
        self.tail_length = self.tail_length.clamp(0.00, 1.50);
        self.tail_thickness = self.tail_thickness.clamp(0.50, 1.60);
        self.eye_scale = self.eye_scale.clamp(0.75, 1.30);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum WhiskersValue {
    Style(String),
    Count(u8),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterFeatures {
    pub ears: String,
    pub muzzle: String,
    pub tail: String,
    pub coat_length: String,
    pub eyes: String,
    pub pupil: String,
    pub whiskers: WhiskersValue,
    pub eyebrows: String,
    pub wings: String,
    pub show_nose: bool,
    pub show_inner_ear: bool,
    pub eye_highlight: bool,
    pub bristle: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterPalette {
    pub body: String,
    pub belly: String,
    pub pattern: String,
    pub eye: String,
    pub inner_ear: String,
    pub nose: String,
    pub secondary_body: Option<String>,
    pub flank_pattern: Option<String>,
    pub limb_pattern: Option<String>,
    pub tail_tip: Option<String>,
    pub outline: Option<String>,
    pub pupil: String,
    pub whisker: Option<String>,
    pub outer_whisker: Option<String>,
    pub puff_cheek: Option<String>,
    pub paw_tip_outline: Option<String>,
    pub arm_glow: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PatternPatch {
    pub region: String,
    pub u: f64,
    pub v: f64,
    pub rx: f64,
    pub ry: f64,
    pub rotation: f64,
    pub color_slot: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterPattern {
    #[serde(rename = "type")]
    pub pattern_type: String,
    pub density: f64,
    pub stripe_width: f64,
    pub regions: Vec<String>,
    pub patches: Vec<PatternPatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterAudio {
    pub file: Option<String>,
    pub trim_start_sec: f64,
    pub label: String,
}

impl Default for CharacterAudio {
    fn default() -> Self {
        Self {
            file: None,
            trim_start_sec: 0.0,
            label: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HowlBehavior {
    pub head_tilt: f64,
    pub mouth_open: f64,
    pub chest_lift: f64,
    pub tail_lift: f64,
}

impl Default for HowlBehavior {
    fn default() -> Self {
        Self {
            head_tilt: 0.9,
            mouth_open: 0.85,
            chest_lift: 0.7,
            tail_lift: 0.6,
        }
    }
}

impl HowlBehavior {
    pub fn clamp_in_place(&mut self) {
        self.head_tilt = self.head_tilt.clamp(0.6, 1.2);
        self.mouth_open = self.mouth_open.clamp(0.0, 1.0);
        self.chest_lift = self.chest_lift.clamp(0.0, 1.0);
        self.tail_lift = self.tail_lift.clamp(0.0, 1.0);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterBehavior {
    pub handover_pose: String,
    pub howl: HowlBehavior,
}

impl Default for CharacterBehavior {
    fn default() -> Self {
        Self {
            handover_pose: "duel".to_string(),
            howl: HowlBehavior::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterSpec {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub family: String,
    pub description: String,
    pub aliases: Vec<String>,
    pub builtin: bool,
    pub source: String,
    pub proportions: CharacterProportions,
    pub features: CharacterFeatures,
    pub palette: CharacterPalette,
    pub pattern: CharacterPattern,
    pub audio: CharacterAudio,
    pub behavior: CharacterBehavior,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterEntry {
    pub id: String,
    pub name: String,
    pub family: Option<String>,
    pub description: String,
    pub source: String,
    pub builtin: bool,
    pub available: bool,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub spec: Option<CharacterSpec>,
    pub dir_name: String,
    pub has_custom_audio: bool,
    pub audio_duration_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CharacterCatalog {
    pub characters: Vec<CharacterEntry>,
    pub default_id: String,
    pub user_dir: String,
}

#[derive(Debug, Clone)]
pub struct ValidationError {
    pub code: &'static str,
    pub message: String,
    pub hinted_name: Option<String>,
}

impl ValidationError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            hinted_name: None,
        }
    }

    fn with_name(mut self, name: Option<String>) -> Self {
        self.hinted_name = name;
        self
    }
}

pub fn is_valid_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return false;
    }
    for &b in &bytes[1..] {
        if !(b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
            return false;
        }
    }
    !WINDOWS_RESERVED_NAMES.contains(&id)
}

pub fn is_valid_hex_color(raw: &str) -> bool {
    let bytes = raw.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

fn check_proportion(
    obj: &serde_json::Map<String, Value>,
    field: &str,
    min: f64,
    max: f64,
) -> Result<f64, ValidationError> {
    let Some(val) = obj.get(field) else {
        return Ok(1.0);
    };
    let Some(num) = val.as_f64() else {
        return Err(ValidationError::new(
            "ERR_PROPORTION_INVALID",
            format!("比例参数「{field}」必须是有效的有限数字，无法加载该角色包。"),
        ));
    };
    if !num.is_finite() {
        return Err(ValidationError::new(
            "ERR_PROPORTION_INVALID",
            format!("比例参数「{field}」必须是有效的有限数字，无法加载该角色包。"),
        ));
    }
    if num < min || num > max {
        return Err(ValidationError::new(
            "ERR_PROPORTION_OUT_OF_RANGE",
            format!("比例参数「{field}」（{num}）超出允许范围 [{min}, {max}]。"),
        ));
    }
    Ok(num)
}

fn check_required_enum(
    obj: &serde_json::Map<String, Value>,
    field: &str,
    allowed: &[&str],
) -> Result<String, ValidationError> {
    match obj.get(field) {
        Some(Value::String(s)) if allowed.contains(&s.as_str()) => Ok(s.clone()),
        Some(other) => {
            let repr = match other {
                Value::String(s) => s.clone(),
                _ => other.to_string(),
            };
            Err(ValidationError::new(
                "ERR_INVALID_FEATURE_ENUM",
                format!("角色特征模块「{field}」的取值（{repr}）不受支持，请改用契约允许的枚举值。"),
            ))
        }
        None => Err(ValidationError::new(
            "ERR_INVALID_FEATURE_ENUM",
            format!("角色特征模块「{field}」缺失，请补充契约允许的枚举值。"),
        )),
    }
}

fn check_optional_enum(
    obj: &serde_json::Map<String, Value>,
    field: &str,
    allowed: &[&str],
    default: &str,
) -> Result<String, ValidationError> {
    match obj.get(field) {
        None => Ok(default.to_string()),
        Some(Value::String(s)) if allowed.contains(&s.as_str()) => Ok(s.clone()),
        Some(other) => {
            let repr = match other {
                Value::String(s) => s.clone(),
                _ => other.to_string(),
            };
            Err(ValidationError::new(
                "ERR_INVALID_FEATURE_ENUM",
                format!("角色特征模块「{field}」的取值（{repr}）不受支持，请改用契约允许的枚举值。"),
            ))
        }
    }
}

fn check_required_color(
    obj: &serde_json::Map<String, Value>,
    field: &str,
) -> Result<String, ValidationError> {
    match obj.get(field) {
        Some(Value::String(s)) if is_valid_hex_color(s) => Ok(s.to_ascii_lowercase()),
        _ => Err(ValidationError::new(
            "ERR_INVALID_COLOR",
            format!("颜色字段「{field}」格式不正确，必须使用 6 位十六进制颜色值（如 #d79754）。"),
        )),
    }
}

fn check_optional_color(
    obj: &serde_json::Map<String, Value>,
    field: &str,
) -> Result<Option<String>, ValidationError> {
    match obj.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if is_valid_hex_color(s) => Ok(Some(s.to_ascii_lowercase())),
        _ => Err(ValidationError::new(
            "ERR_INVALID_COLOR",
            format!("颜色字段「{field}」格式不正确，必须使用 6 位十六进制颜色值（如 #d79754）。"),
        )),
    }
}

fn check_optional_bool(
    obj: &serde_json::Map<String, Value>,
    field: &str,
    default: bool,
) -> Result<bool, ValidationError> {
    match obj.get(field) {
        None => Ok(default),
        Some(Value::Bool(b)) => Ok(*b),
        Some(other) => Err(ValidationError::new(
            "ERR_INVALID_FEATURE_ENUM",
            format!("角色特征模块「{field}」的取值（{other}）必须为布尔值。"),
        )),
    }
}

fn parse_wav_duration_sec(bytes: &[u8]) -> Option<f64> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return None;
    }
    let mut offset = 12usize;
    let mut byte_rate: Option<u32> = None;
    let mut data_size: Option<u32> = None;
    while offset + 8 <= bytes.len() {
        let chunk_id = &bytes[offset..offset + 4];
        let chunk_size = u32::from_le_bytes([
            bytes[offset + 4],
            bytes[offset + 5],
            bytes[offset + 6],
            bytes[offset + 7],
        ]);
        let body_start = offset + 8;
        if chunk_id == b"fmt " && body_start + 12 <= bytes.len() {
            byte_rate = Some(u32::from_le_bytes([
                bytes[body_start + 8],
                bytes[body_start + 9],
                bytes[body_start + 10],
                bytes[body_start + 11],
            ]));
        } else if chunk_id == b"data" {
            data_size = Some(chunk_size);
        }
        let step = (chunk_size as usize).saturating_add(chunk_size as usize & 1);
        offset = body_start.saturating_add(step);
        if byte_rate.is_some() && data_size.is_some() {
            break;
        }
    }
    match (byte_rate, data_size) {
        (Some(br), Some(ds)) if br > 0 => Some((ds as f64) / (br as f64)),
        _ => None,
    }
}

fn check_howl_param(
    obj: &serde_json::Map<String, Value>,
    field: &str,
    default: f64,
    min: f64,
    max: f64,
    warnings: &mut Vec<String>,
) -> Result<f64, ValidationError> {
    let Some(val) = obj.get(field) else {
        return Ok(default);
    };
    let Some(num) = val.as_f64() else {
        return Err(ValidationError::new(
            "ERR_INVALID_BEHAVIOR",
            format!("角色长啸参数「behavior.howl.{field}」必须是有效的有限数字。"),
        ));
    };
    if !num.is_finite() {
        return Err(ValidationError::new(
            "ERR_INVALID_BEHAVIOR",
            format!("角色长啸参数「behavior.howl.{field}」必须是有效的有限数字。"),
        ));
    }
    if num < min || num > max {
        let clamped = num.clamp(min, max);
        warnings.push(format!(
            "WARN_PROPORTION_CLAMPED: behavior.howl.{field} ({num}) 超出允许范围 [{min}, {max}]，已钳制为 {clamped}"
        ));
        return Ok(clamped);
    }
    Ok(num)
}

pub fn validate_and_parse_bytes(
    raw_bytes: &[u8],
    dir_name: &str,
    is_builtin_source: bool,
    pack_dir: Option<&Path>,
) -> Result<CharacterSpec, ValidationError> {
    validate_and_parse_bytes_detailed(raw_bytes, dir_name, is_builtin_source, pack_dir)
        .map(|(spec, _, _)| spec)
}

fn validate_and_parse_bytes_detailed(
    raw_bytes: &[u8],
    dir_name: &str,
    is_builtin_source: bool,
    pack_dir: Option<&Path>,
) -> Result<(CharacterSpec, Option<f64>, Vec<String>), ValidationError> {
    if raw_bytes.len() as u64 > MAX_SPEC_FILE_BYTES {
        return Err(ValidationError::new(
            "ERR_SPEC_FILE_TOO_LARGE",
            "角色配置文件过大（上限 64 KB），无法加载该角色包。",
        ));
    }

    // Reject UTF-8 BOM or invalid UTF-8 / invalid JSON syntax
    if raw_bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return Err(ValidationError::new(
            "ERR_JSON_SYNTAX",
            "角色配置文件包含 UTF-8 BOM，请保存为无 BOM 的 UTF-8 JSON 格式。",
        ));
    }
    let root_val: Value = serde_json::from_slice(raw_bytes).map_err(|_| {
        ValidationError::new(
            "ERR_JSON_SYNTAX",
            "角色配置文件不是有效的 JSON 格式，请检查括号、引号与逗号语法。",
        )
    })?;

    let Some(root) = root_val.as_object() else {
        return Err(ValidationError::new(
            "ERR_ROOT_NOT_OBJECT",
            "角色配置根节点必须是一个 JSON 对象。",
        ));
    };

    let hinted_name = root
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let attach = |err: ValidationError| err.with_name(hinted_name.clone());

    // 1. schemaVersion
    let schema_ver_val = root.get("schemaVersion").ok_or_else(|| {
        attach(ValidationError::new(
            "ERR_INVALID_SCHEMA_VERSION",
            "角色配置缺少有效的 schemaVersion 版本号，无法识别格式。",
        ))
    })?;
    let schema_ver = schema_ver_val.as_i64().ok_or_else(|| {
        attach(ValidationError::new(
            "ERR_INVALID_SCHEMA_VERSION",
            "角色配置缺少有效的 schemaVersion 版本号，无法识别格式。",
        ))
    })?;
    if schema_ver != 1 {
        return Err(attach(ValidationError::new(
            "ERR_UNSUPPORTED_SCHEMA_VERSION",
            format!("不支持该角色包版本（schemaVersion={schema_ver}），当前应用仅支持 v1 版本。"),
        )));
    }

    // 2. id & dir_name match
    let id = match root.get("id").and_then(|v| v.as_str()) {
        Some(s) if is_valid_id(s) => s.to_string(),
        _ => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_ID",
                "角色标识 id 格式不合法，仅允许 1~64 位小写字母、数字和连字符。",
            )));
        }
    };
    if id != dir_name {
        return Err(attach(ValidationError::new(
            "ERR_ID_DIR_MISMATCH",
            format!("角色标识 id（{id}）与所在文件夹名称（{dir_name}）不一致，请保持两者相同。"),
        )));
    }

    // 3. aliases
    let mut aliases = Vec::new();
    if let Some(val) = root.get("aliases") {
        let Some(arr) = val.as_array() else {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_ID",
                "角色别名 aliases 必须是字符串数组。",
            )));
        };
        if arr.len() > 8 {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_ID",
                "角色别名 aliases 数量超出上限（最多 8 个）。",
            )));
        }
        let mut seen = HashSet::new();
        for item in arr {
            let Some(alias) = item.as_str() else {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_ID",
                    "角色别名 aliases 中包含无效标识，仅允许小写字母、数字和连字符。",
                )));
            };
            if !is_valid_id(alias) {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_ID",
                    format!("角色别名（{alias}）格式不合法，仅允许 1~64 位小写字母、数字和连字符。"),
                )));
            }
            if seen.insert(alias.to_string()) {
                aliases.push(alias.to_string());
            }
        }
    }

    // 4. Builtin reserved ID collision check for user packs
    if !is_builtin_source {
        if BUILTIN_RESERVED_IDS.contains(&id.as_str())
            || aliases
                .iter()
                .any(|a| BUILTIN_RESERVED_IDS.contains(&a.as_str()))
        {
            return Err(attach(ValidationError::new(
                "ERR_BUILTIN_ID_CONFLICT",
                "角色标识或别名与系统内置角色冲突，请更换一个新的唯一 id。",
            )));
        }
    }

    // 5. name
    let name = match root.get("name").and_then(|v| v.as_str()) {
        Some(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 32 {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_NAME",
                    "角色名称不能为空，且长度不得超过 32 个字符。",
                )));
            }
            trimmed.to_string()
        }
        None => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_NAME",
                "角色名称不能为空，且长度不得超过 32 个字符。",
            )));
        }
    };

    // 6. family
    let family = match root.get("family").and_then(|v| v.as_str()) {
        Some(s) if VALID_FAMILIES.contains(&s) => s.to_string(),
        Some(other) => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_FAMILY",
                format!(
                    "不支持的角色家族骨架（{other}），仅支持 feline、canine、leporid、avian 或 generic。"
                ),
            )));
        }
        None => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_FAMILY",
                "缺少角色家族骨架（family），仅支持 feline、canine、leporid、avian 或 generic。",
            )));
        }
    };

    // Optional description & source
    let description = root
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(200).collect::<String>())
        .unwrap_or_default();

    let source = if is_builtin_source {
        "builtin".to_string()
    } else {
        match root.get("source").and_then(|v| v.as_str()) {
            Some(s) if VALID_SOURCES.contains(&s) && s != "builtin" => s.to_string(),
            _ => "agent".to_string(),
        }
    };
    let builtin = is_builtin_source;

    // 7. Required sections
    let prop_obj = root
        .get("proportions")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            attach(ValidationError::new(
                "ERR_MISSING_SECTION",
                "角色配置缺少必需的「proportions」配置区块，请补充完整后重试。",
            ))
        })?;
    let feat_obj = root
        .get("features")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            attach(ValidationError::new(
                "ERR_MISSING_SECTION",
                "角色配置缺少必需的「features」配置区块，请补充完整后重试。",
            ))
        })?;
    let pal_obj = root
        .get("palette")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            attach(ValidationError::new(
                "ERR_MISSING_SECTION",
                "角色配置缺少必需的「palette」配置区块，请补充完整后重试。",
            ))
        })?;
    let pat_obj = root
        .get("pattern")
        .and_then(|v| v.as_object())
        .ok_or_else(|| {
            attach(ValidationError::new(
                "ERR_MISSING_SECTION",
                "角色配置缺少必需的「pattern」配置区块，请补充完整后重试。",
            ))
        })?;

    // 8. proportions
    let mut proportions = CharacterProportions {
        head_to_body_ratio: check_proportion(prop_obj, "headToBodyRatio", 0.70, 1.35)
            .map_err(&attach)?,
        head_width: check_proportion(prop_obj, "headWidth", 0.80, 1.30).map_err(&attach)?,
        head_height: check_proportion(prop_obj, "headHeight", 0.80, 1.25).map_err(&attach)?,
        body_length: check_proportion(prop_obj, "bodyLength", 0.75, 1.40).map_err(&attach)?,
        chest_width: check_proportion(prop_obj, "chestWidth", 0.75, 1.35).map_err(&attach)?,
        body_height: check_proportion(prop_obj, "bodyHeight", 0.80, 1.25).map_err(&attach)?,
        leg_length: check_proportion(prop_obj, "legLength", 0.55, 1.35).map_err(&attach)?,
        paw_scale: check_proportion(prop_obj, "pawScale", 0.75, 1.30).map_err(&attach)?,
        ear_length: check_proportion(prop_obj, "earLength", 0.40, 1.80).map_err(&attach)?,
        ear_width: check_proportion(prop_obj, "earWidth", 0.65, 1.40).map_err(&attach)?,
        tail_length: check_proportion(prop_obj, "tailLength", 0.00, 1.50).map_err(&attach)?,
        tail_thickness: check_proportion(prop_obj, "tailThickness", 0.50, 1.60).map_err(&attach)?,
        eye_scale: check_proportion(prop_obj, "eyeScale", 0.75, 1.30).map_err(&attach)?,
    };
    proportions.clamp_in_place();

    // 9. features
    let ears = check_required_enum(feat_obj, "ears", VALID_EARS).map_err(&attach)?;
    let muzzle = check_required_enum(feat_obj, "muzzle", VALID_MUZZLES).map_err(&attach)?;
    let tail = check_required_enum(feat_obj, "tail", VALID_TAILS).map_err(&attach)?;
    let coat_length =
        check_required_enum(feat_obj, "coatLength", VALID_COAT_LENGTHS).map_err(&attach)?;
    let eyes = check_required_enum(feat_obj, "eyes", VALID_EYES).map_err(&attach)?;
    let pupil = check_optional_enum(feat_obj, "pupil", VALID_PUPILS, "slit").map_err(&attach)?;
    let wings = check_optional_enum(feat_obj, "wings", VALID_WINGS, "none").map_err(&attach)?;
    let whiskers = match feat_obj.get("whiskers") {
        None => WhiskersValue::Style("none".to_string()),
        Some(Value::String(s)) if VALID_WHISKERS.contains(&s.as_str()) => {
            WhiskersValue::Style(s.clone())
        }
        Some(v) => match v.as_u64() {
            Some(n) if n <= 3 => WhiskersValue::Count(n as u8),
            _ => {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_FEATURE_ENUM",
                    format!(
                        "角色特征模块「whiskers」的取值（{v}）不受支持，请改用 none/short/long/drooping 或 0~3 的整数。"
                    ),
                )));
            }
        },
    };
    let eyebrows =
        check_optional_enum(feat_obj, "eyebrows", VALID_EYEBROWS, "none").map_err(&attach)?;
    let show_nose = check_optional_bool(feat_obj, "showNose", true).map_err(&attach)?;
    let show_inner_ear = check_optional_bool(feat_obj, "showInnerEar", false).map_err(&attach)?;
    let eye_highlight = check_optional_bool(feat_obj, "eyeHighlight", false).map_err(&attach)?;
    let bristle = check_proportion(feat_obj, "bristle", 0.0, 1.4).map_err(&attach)?;

    let features = CharacterFeatures {
        ears,
        muzzle,
        tail,
        coat_length,
        eyes,
        pupil,
        whiskers,
        eyebrows,
        wings,
        show_nose,
        show_inner_ear,
        eye_highlight,
        bristle,
    };

    // 10. palette
    let pupil_color = match pal_obj.get("pupil") {
        None => "#151518".to_string(),
        Some(Value::String(s)) if is_valid_hex_color(s) => s.to_ascii_lowercase(),
        _ => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_COLOR",
                "颜色字段「pupil」格式不正确，必须使用 6 位十六进制颜色值（如 #151518）。",
            )));
        }
    };

    let palette = CharacterPalette {
        body: check_required_color(pal_obj, "body").map_err(&attach)?,
        belly: check_required_color(pal_obj, "belly").map_err(&attach)?,
        pattern: check_required_color(pal_obj, "pattern").map_err(&attach)?,
        eye: check_required_color(pal_obj, "eye").map_err(&attach)?,
        inner_ear: check_required_color(pal_obj, "innerEar").map_err(&attach)?,
        nose: check_required_color(pal_obj, "nose").map_err(&attach)?,
        secondary_body: check_optional_color(pal_obj, "secondaryBody").map_err(&attach)?,
        flank_pattern: check_optional_color(pal_obj, "flankPattern").map_err(&attach)?,
        limb_pattern: check_optional_color(pal_obj, "limbPattern").map_err(&attach)?,
        tail_tip: check_optional_color(pal_obj, "tailTip").map_err(&attach)?,
        outline: check_optional_color(pal_obj, "outline").map_err(&attach)?,
        pupil: pupil_color,
        whisker: check_optional_color(pal_obj, "whisker").map_err(&attach)?,
        outer_whisker: check_optional_color(pal_obj, "outerWhisker").map_err(&attach)?,
        puff_cheek: check_optional_color(pal_obj, "puffCheek").map_err(&attach)?,
        paw_tip_outline: check_optional_color(pal_obj, "pawTipOutline").map_err(&attach)?,
        arm_glow: check_optional_color(pal_obj, "armGlow").map_err(&attach)?,
    };

    // 11. pattern
    let pattern_type = match pat_obj.get("type").and_then(|v| v.as_str()) {
        Some(s) if VALID_PATTERN_TYPES.contains(&s) => s.to_string(),
        _ => {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_PATTERN",
                "花纹配置「type」取值无效，请检查花纹类型、区域枚举与数值范围。",
            )));
        }
    };
    let density = match pat_obj.get("density") {
        None => 0.5,
        Some(v) => match v.as_f64() {
            Some(n) if n.is_finite() && (0.0..=1.0).contains(&n) => n,
            _ => {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_PATTERN",
                    "花纹配置「density」取值无效，必须在 [0.0, 1.0] 范围内。",
                )));
            }
        },
    };
    let stripe_width = match pat_obj.get("stripeWidth") {
        None => 0.5,
        Some(v) => match v.as_f64() {
            Some(n) if n.is_finite() && (0.1..=1.0).contains(&n) => n,
            _ => {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_PATTERN",
                    "花纹配置「stripeWidth」取值无效，必须在 [0.1, 1.0] 范围内。",
                )));
            }
        },
    };

    let mut regions = Vec::new();
    if let Some(val) = pat_obj.get("regions") {
        let Some(arr) = val.as_array() else {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_PATTERN",
                "花纹配置「regions」必须为字符串数组。",
            )));
        };
        let mut seen = HashSet::new();
        for item in arr {
            let Some(reg) = item.as_str() else {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_PATTERN",
                    "花纹配置「regions」包含无效区域枚举。",
                )));
            };
            if !VALID_PATTERN_REGIONS.contains(&reg) {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_PATTERN",
                    format!("花纹配置「regions」包含不支持的区域（{reg}）。"),
                )));
            }
            if seen.insert(reg.to_string()) {
                regions.push(reg.to_string());
            }
        }
    }

    let mut patches = Vec::new();
    if let Some(val) = pat_obj.get("patches") {
        let Some(arr) = val.as_array() else {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_PATCHES",
                "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
            )));
        };
        if arr.len() > 12 {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_PATCHES",
                "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
            )));
        }
        for item in arr {
            let Some(po) = item.as_object() else {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_PATCHES",
                    "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                )));
            };
            let region = match po.get("region").and_then(|v| v.as_str()) {
                Some(r) if VALID_PATCH_REGIONS.contains(&r) => r.to_string(),
                _ => {
                    return Err(attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    )));
                }
            };
            let u = po
                .get("u")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && (-1.0..=1.0).contains(n))
                .ok_or_else(|| {
                    attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    ))
                })?;
            let v = po
                .get("v")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && (-1.0..=1.0).contains(n))
                .ok_or_else(|| {
                    attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    ))
                })?;
            let rx = po
                .get("rx")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && (0.05..=0.80).contains(n))
                .ok_or_else(|| {
                    attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    ))
                })?;
            let ry = po
                .get("ry")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && (0.05..=0.80).contains(n))
                .ok_or_else(|| {
                    attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    ))
                })?;
            let rotation = match po.get("rotation") {
                None => 0.0,
                Some(rv) => rv
                    .as_f64()
                    .filter(|n| n.is_finite() && (-180.0..=180.0).contains(n))
                    .ok_or_else(|| {
                        attach(ValidationError::new(
                            "ERR_INVALID_PATCHES",
                            "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                        ))
                    })?,
            };
            let color_slot = match po.get("colorSlot").and_then(|v| v.as_str()) {
                Some(cs) if VALID_PATCH_SLOTS.contains(&cs) => cs.to_string(),
                _ => {
                    return Err(attach(ValidationError::new(
                        "ERR_INVALID_PATCHES",
                        "局部斑块配置超出上限（最多 12 个）或包含无效坐标与颜色槽位。",
                    )));
                }
            };
            patches.push(PatternPatch {
                region,
                u,
                v,
                rx,
                ry,
                rotation,
                color_slot,
            });
        }
    }

    let pattern = CharacterPattern {
        pattern_type,
        density,
        stripe_width,
        regions,
        patches,
    };

    // 12. optional audio
    let mut audio = CharacterAudio::default();
    let mut audio_duration_sec: Option<f64> = None;
    let mut warnings: Vec<String> = Vec::new();
    if let Some(audio_val) = root.get("audio") {
        let Some(audio_obj) = audio_val.as_object() else {
            return Err(attach(ValidationError::new(
                "ERR_INVALID_AUDIO_FILENAME",
                "音频配置 audio 必须是一个对象。",
            )));
        };
        let file = match audio_obj.get("file") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if s == "audio.wav" => Some(s.clone()),
            _ => {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_AUDIO_FILENAME",
                    "音频文件名仅允许填写 \"audio.wav\" 或 null，不允许包含子路径。",
                )));
            }
        };
        if let (Some(ref fname), Some(dir)) = (&file, pack_dir) {
            let wav_path = dir.join(fname);
            let meta = fs::metadata(&wav_path).map_err(|_| {
                attach(ValidationError::new(
                    "ERR_AUDIO_FILE_MISSING",
                    "配置中引用了自定义音频 audio.wav，但角色目录中未找到该文件。",
                ))
            })?;
            if meta.len() > MAX_AUDIO_FILE_BYTES {
                return Err(attach(ValidationError::new(
                    "ERR_AUDIO_TOO_LARGE",
                    "自定义交接音频文件过大（上限 15 MB），请裁剪或降低码率后重试。",
                )));
            }
            let header = fs::read(&wav_path).map_err(|_| {
                attach(ValidationError::new(
                    "ERR_AUDIO_DECODE_OR_SILENT",
                    "无法读取该 WAV 音频或音频全程为静音，请检查文件是否损坏。",
                ))
            })?;
            if header.len() < 12 || &header[0..4] != b"RIFF" || &header[8..12] != b"WAVE" {
                return Err(attach(ValidationError::new(
                    "ERR_AUDIO_NOT_WAV",
                    "自定义交接音频仅支持标准 WAV 格式，请将音频转换为 WAV 后重试。",
                )));
            }
            audio_duration_sec = parse_wav_duration_sec(&header);
        }
        let trim_start_sec = match audio_obj.get("trimStartSec") {
            None => 0.0,
            Some(v) => v
                .as_f64()
                .filter(|n| n.is_finite() && (0.0..=55.0).contains(n))
                .unwrap_or(0.0)
                .clamp(0.0, 55.0),
        };
        let label = audio_obj
            .get("label")
            .and_then(|v| v.as_str())
            .map(|s| s.chars().take(64).collect::<String>())
            .unwrap_or_default();
        audio = CharacterAudio {
            file,
            trim_start_sec,
            label,
        };
    }

    // 13. optional behavior (v1.2: handoverPose & howl)
    let mut behavior = CharacterBehavior::default();
    if let Some(beh_val) = root.get("behavior") {
        if !beh_val.is_null() {
            let Some(beh_obj) = beh_val.as_object() else {
                return Err(attach(ValidationError::new(
                    "ERR_INVALID_BEHAVIOR",
                    "角色行为配置「behavior」必须是一个 JSON 对象。",
                )));
            };
            let handover_pose = match beh_obj.get("handoverPose") {
                None => "duel".to_string(),
                Some(Value::String(s)) if VALID_HANDOVER_POSES.contains(&s.as_str()) => s.clone(),
                Some(other) => {
                    let repr = match other {
                        Value::String(s) => s.clone(),
                        _ => other.to_string(),
                    };
                    return Err(attach(ValidationError::new(
                        "ERR_INVALID_BEHAVIOR",
                        format!(
                            "角色行为配置「handoverPose」的取值（{repr}）不受支持，仅允许 duel 或 howl。"
                        ),
                    )));
                }
            };

            let mut howl = HowlBehavior::default();
            if let Some(howl_val) = beh_obj.get("howl") {
                if !howl_val.is_null() {
                    let Some(howl_obj) = howl_val.as_object() else {
                        return Err(attach(ValidationError::new(
                            "ERR_INVALID_BEHAVIOR",
                            "角色行为配置「behavior.howl」必须是一个 JSON 对象。",
                        )));
                    };
                    howl = HowlBehavior {
                        head_tilt: check_howl_param(
                            howl_obj,
                            "headTilt",
                            0.9,
                            0.6,
                            1.2,
                            &mut warnings,
                        )
                        .map_err(&attach)?,
                        mouth_open: check_howl_param(
                            howl_obj,
                            "mouthOpen",
                            0.85,
                            0.0,
                            1.0,
                            &mut warnings,
                        )
                        .map_err(&attach)?,
                        chest_lift: check_howl_param(
                            howl_obj,
                            "chestLift",
                            0.7,
                            0.0,
                            1.0,
                            &mut warnings,
                        )
                        .map_err(&attach)?,
                        tail_lift: check_howl_param(
                            howl_obj,
                            "tailLift",
                            0.6,
                            0.0,
                            1.0,
                            &mut warnings,
                        )
                        .map_err(&attach)?,
                    };
                    howl.clamp_in_place();
                }
            }
            behavior = CharacterBehavior {
                handover_pose,
                howl,
            };
        }
    }

    Ok((
        CharacterSpec {
            schema_version: 1,
            id,
            name,
            family,
            description,
            aliases,
            builtin,
            source,
            proportions,
            features,
            palette,
            pattern,
            audio,
            behavior,
        },
        audio_duration_sec,
        warnings,
    ))
}

pub struct CharacterStore {
    builtin_dir: Option<PathBuf>,
    user_dir: PathBuf,
    diag: Arc<DiagLogger>,
    catalog: CharacterCatalog,
}

impl CharacterStore {
    pub fn new(builtin_dir: Option<PathBuf>, user_dir: PathBuf, diag: Arc<DiagLogger>) -> Self {
        let mut store = Self {
            builtin_dir,
            user_dir: user_dir.clone(),
            diag,
            catalog: CharacterCatalog {
                characters: Vec::new(),
                default_id: DEFAULT_CHARACTER_ID.to_string(),
                user_dir: user_dir.display().to_string(),
            },
        };
        store.reload();
        store
    }

    pub fn discover_builtin_dir(resource_dir: Option<PathBuf>) -> Option<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(res) = resource_dir {
            candidates.push(res.join("characters"));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                candidates.push(parent.join("characters"));
                // Also handle target/debug or target/release running inside repo
                if let Some(p2) = parent.parent().and_then(|p| p.parent()).and_then(|p| p.parent())
                {
                    candidates.push(p2.join("characters"));
                }
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("characters"));
            if let Some(parent) = cwd.parent() {
                candidates.push(parent.join("characters"));
            }
        }
        candidates
            .into_iter()
            .find(|p| p.is_dir() && p.join("huangzongzi").join("character.json").is_file())
    }

    pub fn catalog(&self) -> CharacterCatalog {
        self.catalog.clone()
    }

    pub fn resolve_id(&self, raw: &str) -> String {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            for entry in &self.catalog.characters {
                if !entry.available {
                    continue;
                }
                if entry.id == trimmed {
                    return entry.id.clone();
                }
                if let Some(ref spec) = entry.spec {
                    if spec.aliases.iter().any(|a| a == trimmed) {
                        return entry.id.clone();
                    }
                }
            }
        }
        DEFAULT_CHARACTER_ID.to_string()
    }

    pub fn reload(&mut self) -> CharacterCatalog {
        let mut entries: Vec<CharacterEntry> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();

        // 1. Load built-in characters (from disk directory if available, else compiled-in packs)
        let loaded_from_disk = self.load_builtins_from_dir(&mut entries, &mut seen_ids);
        if !loaded_from_disk {
            self.load_embedded_builtins(&mut entries, &mut seen_ids);
        }

        // 2. Scan user characters directory (%APPDATA%\dev.zhenp.dorami\characters\<id>\)
        self.load_user_characters(&mut entries, &mut seen_ids);

        let valid_count = entries.iter().filter(|e| e.available).count();
        let invalid_count = entries.len().saturating_sub(valid_count);
        self.diag.log(&format!(
            "characters scan complete: total={}, available={}, unavailable={}, user_dir={}",
            entries.len(),
            valid_count,
            invalid_count,
            self.user_dir.display()
        ));

        self.catalog = CharacterCatalog {
            characters: entries,
            default_id: DEFAULT_CHARACTER_ID.to_string(),
            user_dir: self.user_dir.display().to_string(),
        };
        self.catalog.clone()
    }

    fn load_builtins_from_dir(
        &self,
        entries: &mut Vec<CharacterEntry>,
        seen_ids: &mut HashSet<String>,
    ) -> bool {
        let Some(ref dir) = self.builtin_dir else {
            return false;
        };
        if !dir.is_dir() {
            return false;
        }
        let Ok(read_dir) = fs::read_dir(dir) else {
            return false;
        };

        let mut dirs: Vec<(String, PathBuf)> = read_dir
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .filter(|(name, _)| BUILTIN_ORDER.contains(&name.as_str()))
            .collect();

        dirs.sort_by(|a, b| {
            let pa = BUILTIN_ORDER
                .iter()
                .position(|&x| x == a.0)
                .unwrap_or(usize::MAX);
            let pb = BUILTIN_ORDER
                .iter()
                .position(|&x| x == b.0)
                .unwrap_or(usize::MAX);
            pa.cmp(&pb).then_with(|| a.0.cmp(&b.0))
        });

        let mut loaded_any = false;
        for (dir_name, pack_dir) in dirs {
            let spec_path = pack_dir.join("character.json");
            if !spec_path.is_file() {
                continue;
            }
            match fs::read(&spec_path) {
                Ok(bytes) => match validate_and_parse_bytes_detailed(
                    &bytes,
                    &dir_name,
                    true,
                    Some(&pack_dir),
                ) {
                    Ok((spec, audio_duration_sec, warnings)) => {
                        for w in warnings {
                            self.diag
                                .log(&format!("characters builtin warn [{}]: {}", dir_name, w));
                        }
                        seen_ids.insert(spec.id.clone());
                        for a in &spec.aliases {
                            seen_ids.insert(a.clone());
                        }
                        let has_custom_audio = spec.audio.file.is_some();
                        entries.push(CharacterEntry {
                            id: spec.id.clone(),
                            name: spec.name.clone(),
                            family: Some(spec.family.clone()),
                            description: spec.description.clone(),
                            source: "builtin".to_string(),
                            builtin: true,
                            available: true,
                            error_code: None,
                            error_message: None,
                            spec: Some(spec),
                            dir_name,
                            has_custom_audio,
                            audio_duration_sec,
                        });
                        loaded_any = true;
                    }
                    Err(err) => {
                        self.diag.log(&format!(
                            "characters builtin invalid [{}]: {} - {}",
                            dir_name, err.code, err.message
                        ));
                    }
                },
                Err(e) => {
                    self.diag.log(&format!(
                        "characters builtin read error [{}]: {}",
                        dir_name, e
                    ));
                }
            }
        }
        loaded_any
    }

    fn load_embedded_builtins(
        &self,
        entries: &mut Vec<CharacterEntry>,
        seen_ids: &mut HashSet<String>,
    ) {
        for &(dir_name, raw) in EMBEDDED_BUILTINS {
            match validate_and_parse_bytes_detailed(raw.as_bytes(), dir_name, true, None) {
                Ok((spec, audio_duration_sec, warnings)) => {
                    for w in warnings {
                        self.diag.log(&format!(
                            "characters embedded builtin warn [{}]: {}",
                            dir_name, w
                        ));
                    }
                    seen_ids.insert(spec.id.clone());
                    for a in &spec.aliases {
                        seen_ids.insert(a.clone());
                    }
                    let has_custom_audio = spec.audio.file.is_some();
                    entries.push(CharacterEntry {
                        id: spec.id.clone(),
                        name: spec.name.clone(),
                        family: Some(spec.family.clone()),
                        description: spec.description.clone(),
                        source: "builtin".to_string(),
                        builtin: true,
                        available: true,
                        error_code: None,
                        error_message: None,
                        spec: Some(spec),
                        dir_name: dir_name.to_string(),
                        has_custom_audio,
                        audio_duration_sec,
                    });
                }
                Err(err) => {
                    self.diag.log(&format!(
                        "characters embedded builtin invalid [{}]: {} - {}",
                        dir_name, err.code, err.message
                    ));
                }
            }
        }
    }

    fn load_user_characters(
        &self,
        entries: &mut Vec<CharacterEntry>,
        seen_ids: &mut HashSet<String>,
    ) {
        if !self.user_dir.is_dir() {
            return;
        }
        let Ok(read_dir) = fs::read_dir(&self.user_dir) else {
            return;
        };

        let mut dirs: Vec<(String, PathBuf)> = read_dir
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .map(|e| (e.file_name().to_string_lossy().to_string(), e.path()))
            .collect();
        dirs.sort_by(|a, b| a.0.cmp(&b.0));

        for (dir_name, pack_dir) in dirs {
            let spec_path = pack_dir.join("character.json");
            if !spec_path.is_file() {
                let msg = "角色目录中缺少 character.json 配置文件，无法加载该角色包。".to_string();
                self.diag.log(&format!(
                    "characters user invalid [{}]: ERR_MISSING_SPEC_FILE - {}",
                    dir_name, msg
                ));
                entries.push(CharacterEntry {
                    id: dir_name.clone(),
                    name: dir_name.clone(),
                    family: None,
                    description: String::new(),
                    source: "user".to_string(),
                    builtin: false,
                    available: false,
                    error_code: Some("ERR_MISSING_SPEC_FILE".to_string()),
                    error_message: Some(msg),
                    spec: None,
                    dir_name,
                    has_custom_audio: false,
                    audio_duration_sec: None,
                });
                continue;
            }

            let bytes = match fs::read(&spec_path) {
                Ok(b) => b,
                Err(e) => {
                    let msg = format!("无法读取 character.json 文件（{e}）。");
                    self.diag.log(&format!(
                        "characters user read error [{}]: {}",
                        dir_name, msg
                    ));
                    entries.push(CharacterEntry {
                        id: dir_name.clone(),
                        name: dir_name.clone(),
                        family: None,
                        description: String::new(),
                        source: "user".to_string(),
                        builtin: false,
                        available: false,
                        error_code: Some("ERR_IO_READ".to_string()),
                        error_message: Some(msg),
                        spec: None,
                        dir_name,
                        has_custom_audio: false,
                        audio_duration_sec: None,
                    });
                    continue;
                }
            };

            match validate_and_parse_bytes_detailed(&bytes, &dir_name, false, Some(&pack_dir)) {
                Ok((spec, audio_duration_sec, warnings)) => {
                    for w in warnings {
                        self.diag
                            .log(&format!("characters user warn [{}]: {}", dir_name, w));
                    }
                    // Check duplicate id or overlapping alias against previously loaded packs
                    let mut dup_key: Option<String> = None;
                    if seen_ids.contains(&spec.id) {
                        dup_key = Some(spec.id.clone());
                    } else {
                        for a in &spec.aliases {
                            if seen_ids.contains(a) {
                                dup_key = Some(a.clone());
                                break;
                            }
                        }
                    }

                    if let Some(dup) = dup_key {
                        let msg = format!(
                            "检测到重复的角色标识或别名（{dup}），已跳过后扫描到的角色包。"
                        );
                        self.diag.log(&format!(
                            "characters user invalid [{}]: ERR_DUPLICATE_ID - {}",
                            dir_name, msg
                        ));
                        entries.push(CharacterEntry {
                            id: dir_name.clone(),
                            name: spec.name,
                            family: Some(spec.family),
                            description: spec.description,
                            source: spec.source,
                            builtin: false,
                            available: false,
                            error_code: Some("ERR_DUPLICATE_ID".to_string()),
                            error_message: Some(msg),
                            spec: None,
                            dir_name,
                            has_custom_audio: false,
                            audio_duration_sec: None,
                        });
                        continue;
                    }

                    seen_ids.insert(spec.id.clone());
                    for a in &spec.aliases {
                        seen_ids.insert(a.clone());
                    }
                    let has_custom_audio = spec.audio.file.is_some();
                    entries.push(CharacterEntry {
                        id: spec.id.clone(),
                        name: spec.name.clone(),
                        family: Some(spec.family.clone()),
                        description: spec.description.clone(),
                        source: spec.source.clone(),
                        builtin: false,
                        available: true,
                        error_code: None,
                        error_message: None,
                        spec: Some(spec),
                        dir_name,
                        has_custom_audio,
                        audio_duration_sec,
                    });
                }
                Err(err) => {
                    self.diag.log(&format!(
                        "characters user invalid [{}]: {} - {}",
                        dir_name, err.code, err.message
                    ));
                    entries.push(CharacterEntry {
                        id: dir_name.clone(),
                        name: err.hinted_name.unwrap_or_else(|| dir_name.clone()),
                        family: None,
                        description: String::new(),
                        source: "user".to_string(),
                        builtin: false,
                        available: false,
                        error_code: Some(err.code.to_string()),
                        error_message: Some(err.message),
                        spec: None,
                        dir_name,
                        has_custom_audio: false,
                        audio_duration_sec: None,
                    });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "dorami-char-test-{tag}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_canine_json(id: &str) -> String {
        format!(
            r##"{{
  "schemaVersion": 1,
  "id": "{id}",
  "name": "柴犬阿柴",
  "family": "canine",
  "description": "赤色柴犬测试包",
  "source": "manual",
  "proportions": {{
    "headToBodyRatio": 1.0,
    "headWidth": 1.04,
    "chestWidth": 1.12,
    "bodyLength": 1.08,
    "legLength": 0.96,
    "tailLength": 0.9,
    "tailThickness": 1.25
  }},
  "features": {{
    "ears": "pointed",
    "muzzle": "long-snout",
    "tail": "curled",
    "coatLength": "medium",
    "eyes": "round",
    "pupil": "round",
    "whiskers": 0,
    "wings": "none",
    "showNose": true,
    "showInnerEar": true,
    "eyeHighlight": true,
    "bristle": 0.8
  }},
  "palette": {{
    "body": "#d98b3c",
    "belly": "#fdf1dc",
    "pattern": "#b56926",
    "eye": "#3a2414",
    "innerEar": "#f0c7a4",
    "nose": "#1d1a1a"
  }},
  "pattern": {{
    "type": "bicolor",
    "density": 0.5,
    "stripeWidth": 0.5,
    "regions": ["cheeks", "muzzle", "chest", "belly", "paws", "tail"],
    "patches": []
  }},
  "unknownFutureField": "ignored-in-v1"
}}"##
        )
    }

    #[test]
    fn loads_embedded_builtins_and_resolves_legacy_aliases() {
        let base = make_temp_dir("builtins");
        let diag = Arc::new(DiagLogger::new(base.join("diag.log")));
        let store = CharacterStore::new(None, base.join("user-chars"), diag);

        let cat = store.catalog();
        assert_eq!(cat.default_id, "huangzongzi");
        assert_eq!(cat.characters.len(), 3);
        assert_eq!(cat.characters[0].id, "huangzongzi");
        assert_eq!(cat.characters[1].id, "black");
        assert_eq!(cat.characters[2].id, "siamese");
        assert!(cat.characters.iter().all(|c| c.available && c.builtin));

        // Legacy alias resolution
        assert_eq!(store.resolve_id("tangerine"), "huangzongzi");
        assert_eq!(store.resolve_id("huangzongzi"), "huangzongzi");
        assert_eq!(store.resolve_id("black"), "black");
        assert_eq!(store.resolve_id("siamese"), "siamese");
        assert_eq!(store.resolve_id("deleted-custom-id"), "huangzongzi");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn loads_valid_user_canine_pack_and_ignores_unknown_fields() {
        let base = make_temp_dir("user-canine");
        let user_dir = base.join("characters");
        let shiba_dir = user_dir.join("shiba-inu");
        fs::create_dir_all(&shiba_dir).unwrap();
        fs::write(shiba_dir.join("character.json"), sample_canine_json("shiba-inu")).unwrap();

        let diag = Arc::new(DiagLogger::new(base.join("diag.log")));
        let store = CharacterStore::new(None, user_dir, diag);
        let cat = store.catalog();

        assert_eq!(cat.characters.len(), 4);
        let shiba = cat.characters.iter().find(|c| c.id == "shiba-inu").unwrap();
        assert!(shiba.available);
        assert!(!shiba.builtin);
        assert_eq!(shiba.name, "柴犬阿柴");
        assert_eq!(shiba.family.as_deref(), Some("canine"));
        assert_eq!(store.resolve_id("shiba-inu"), "shiba-inu");

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rejects_invalid_packs_without_crashing_and_logs_chinese_reasons() {
        let base = make_temp_dir("invalid-packs");
        let user_dir = base.join("characters");

        // 1. Missing family
        let no_family_dir = user_dir.join("bad-no-family");
        fs::create_dir_all(&no_family_dir).unwrap();
        fs::write(
            no_family_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "bad-no-family",
  "name": "缺家族角色",
  "proportions": {},
  "features": { "ears": "pointed", "muzzle": "cat", "tail": "tapered", "coatLength": "short", "eyes": "round" },
  "palette": { "body": "#112233", "belly": "#ffffff", "pattern": "#223344", "eye": "#44aa55", "innerEar": "#ffaaaa", "nose": "#aa5555" },
  "pattern": { "type": "solid" }
}"##,
        )
        .unwrap();

        // 2. Color written as "red"
        let bad_color_dir = user_dir.join("bad-color-red");
        fs::create_dir_all(&bad_color_dir).unwrap();
        fs::write(
            bad_color_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "bad-color-red",
  "name": "非法颜色包",
  "family": "feline",
  "proportions": {},
  "features": { "ears": "pointed", "muzzle": "cat", "tail": "tapered", "coatLength": "short", "eyes": "round" },
  "palette": { "body": "red", "belly": "#ffffff", "pattern": "#223344", "eye": "#44aa55", "innerEar": "#ffaaaa", "nose": "#aa5555" },
  "pattern": { "type": "solid" }
}"##,
        )
        .unwrap();

        // 3. Out-of-range proportion
        let bad_prop_dir = user_dir.join("bad-proportion");
        fs::create_dir_all(&bad_prop_dir).unwrap();
        fs::write(
            bad_prop_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "bad-proportion",
  "name": "比例超界包",
  "family": "canine",
  "proportions": { "legLength": 4.5 },
  "features": { "ears": "pointed", "muzzle": "short-snout", "tail": "curled", "coatLength": "short", "eyes": "round" },
  "palette": { "body": "#d98b3c", "belly": "#fdf1dc", "pattern": "#b56926", "eye": "#3a2414", "innerEar": "#f0c7a4", "nose": "#1d1a1a" },
  "pattern": { "type": "solid" }
}"##,
        )
        .unwrap();

        let diag_path = base.join("diag.log");
        let diag = Arc::new(DiagLogger::new(diag_path.clone()));
        let store = CharacterStore::new(None, user_dir, diag);
        let cat = store.catalog();

        // Builtins still load fine alongside 3 unavailable invalid packs
        assert_eq!(cat.characters.len(), 6);
        let e1 = cat.characters.iter().find(|c| c.id == "bad-no-family").unwrap();
        assert!(!e1.available);
        assert_eq!(e1.error_code.as_deref(), Some("ERR_INVALID_FAMILY"));
        assert!(e1.error_message.as_deref().unwrap().contains("家族骨架"));

        let e2 = cat.characters.iter().find(|c| c.id == "bad-color-red").unwrap();
        assert!(!e2.available);
        assert_eq!(e2.error_code.as_deref(), Some("ERR_INVALID_COLOR"));
        assert!(e2.error_message.as_deref().unwrap().contains("颜色字段"));

        let e3 = cat.characters.iter().find(|c| c.id == "bad-proportion").unwrap();
        assert!(!e3.available);
        assert_eq!(e3.error_code.as_deref(), Some("ERR_PROPORTION_OUT_OF_RANGE"));
        assert!(e3.error_message.as_deref().unwrap().contains("legLength"));

        let diag_text = fs::read_to_string(&diag_path).expect("diag log written");
        assert!(diag_text.contains("ERR_INVALID_FAMILY"));
        assert!(diag_text.contains("ERR_INVALID_COLOR"));
        assert!(diag_text.contains("ERR_PROPORTION_OUT_OF_RANGE"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn rejects_reserved_builtin_collision_and_unsupported_schema_version() {
        let base = make_temp_dir("conflicts");
        let user_dir = base.join("characters");

        // User pack trying to impersonate builtin "tangerine"
        let hijack = user_dir.join("tangerine");
        fs::create_dir_all(&hijack).unwrap();
        fs::write(hijack.join("character.json"), sample_canine_json("tangerine")).unwrap();

        // Future schemaVersion = 2
        let v2_dir = user_dir.join("future-v2");
        fs::create_dir_all(&v2_dir).unwrap();
        fs::write(
            v2_dir.join("character.json"),
            sample_canine_json("future-v2").replace("\"schemaVersion\": 1", "\"schemaVersion\": 2"),
        )
        .unwrap();

        let diag = Arc::new(DiagLogger::new(base.join("diag.log")));
        let store = CharacterStore::new(None, user_dir, diag);
        let cat = store.catalog();

        let c1 = cat.characters.iter().find(|c| c.dir_name == "tangerine").unwrap();
        assert!(!c1.available);
        assert_eq!(c1.error_code.as_deref(), Some("ERR_BUILTIN_ID_CONFLICT"));

        let c2 = cat.characters.iter().find(|c| c.dir_name == "future-v2").unwrap();
        assert!(!c2.available);
        assert_eq!(c2.error_code.as_deref(), Some("ERR_UNSUPPORTED_SCHEMA_VERSION"));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn reloads_dynamically_when_new_character_pack_is_added() {
        let base = make_temp_dir("reload");
        let user_dir = base.join("characters");
        fs::create_dir_all(&user_dir).unwrap();

        let diag = Arc::new(DiagLogger::new(base.join("diag.log")));
        let mut store = CharacterStore::new(None, user_dir.clone(), diag);
        assert_eq!(store.catalog().characters.len(), 3);

        let corgi_dir = user_dir.join("corgi");
        fs::create_dir_all(&corgi_dir).unwrap();
        fs::write(corgi_dir.join("character.json"), sample_canine_json("corgi")).unwrap();

        let updated = store.reload();
        assert_eq!(updated.characters.len(), 4);
        assert!(updated.characters.iter().any(|c| c.id == "corgi" && c.available));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn loads_repo_builtin_directory_directly_without_errors() {
        let repo_chars = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("characters");
        assert!(repo_chars.is_dir(), "expected repo characters dir");

        let base = make_temp_dir("repo-builtins");
        let diag = Arc::new(DiagLogger::new(base.join("diag.log")));
        let store = CharacterStore::new(Some(repo_chars), base.join("empty-user"), diag);
        let cat = store.catalog();
        assert_eq!(cat.characters.len(), 3);
        for c in &cat.characters {
            assert!(c.available, "builtin {} failed: {:?}", c.id, c.error_message);
            assert!(c.builtin);
        }

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn loads_v11_v12_westie_and_rejects_invalid_whiskers_and_handover_pose() {
        let base = make_temp_dir("v11-v12");
        let user_dir = base.join("characters");

        // 1. Valid v1.1 + v1.2 pack (string whiskers, eyebrows, howl behavior)
        let valid_dir = user_dir.join("westie-test");
        fs::create_dir_all(&valid_dir).unwrap();
        fs::write(
            valid_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "westie-test",
  "name": "西高地测试",
  "family": "canine",
  "proportions": { "headToBodyRatio": 1.1, "legLength": 0.9, "earLength": 1.05, "tailLength": 0.22 },
  "features": {
    "ears": "pointed",
    "muzzle": "short-snout",
    "tail": "fluffy",
    "coatLength": "long",
    "eyes": "round",
    "pupil": "round",
    "whiskers": "long",
    "eyebrows": "bushy"
  },
  "palette": {
    "body": "#f2f0ec",
    "belly": "#ffffff",
    "pattern": "#f2f0ec",
    "eye": "#2e2119",
    "innerEar": "#c9a9a6",
    "nose": "#141210"
  },
  "pattern": { "type": "solid" },
  "behavior": {
    "handoverPose": "howl",
    "howl": { "headTilt": 0.9, "mouthOpen": 0.85, "chestLift": 0.7, "tailLift": 0.6 }
  }
}"##,
        )
        .unwrap();

        // 2. Invalid whiskers: "bogus"
        let bogus_whisker_dir = user_dir.join("bad-whiskers");
        fs::create_dir_all(&bogus_whisker_dir).unwrap();
        fs::write(
            bogus_whisker_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "bad-whiskers",
  "name": "非法胡须包",
  "family": "canine",
  "proportions": {},
  "features": {
    "ears": "pointed",
    "muzzle": "short-snout",
    "tail": "fluffy",
    "coatLength": "medium",
    "eyes": "round",
    "whiskers": "bogus"
  },
  "palette": { "body": "#f2f0ec", "belly": "#ffffff", "pattern": "#f2f0ec", "eye": "#2e2119", "innerEar": "#c9a9a6", "nose": "#141210" },
  "pattern": { "type": "solid" }
}"##,
        )
        .unwrap();

        // 3. Invalid handoverPose: "dance"
        let bad_pose_dir = user_dir.join("bad-pose");
        fs::create_dir_all(&bad_pose_dir).unwrap();
        fs::write(
            bad_pose_dir.join("character.json"),
            r##"{
  "schemaVersion": 1,
  "id": "bad-pose",
  "name": "非法换猫姿态包",
  "family": "canine",
  "proportions": {},
  "features": {
    "ears": "pointed",
    "muzzle": "short-snout",
    "tail": "fluffy",
    "coatLength": "medium",
    "eyes": "round",
    "whiskers": "long",
    "eyebrows": "bushy"
  },
  "palette": { "body": "#f2f0ec", "belly": "#ffffff", "pattern": "#f2f0ec", "eye": "#2e2119", "innerEar": "#c9a9a6", "nose": "#141210" },
  "pattern": { "type": "solid" },
  "behavior": { "handoverPose": "dance" }
}"##,
        )
        .unwrap();

        let diag_path = base.join("diag.log");
        let diag = Arc::new(DiagLogger::new(diag_path.clone()));
        let store = CharacterStore::new(None, user_dir, diag);
        let cat = store.catalog();

        let w = cat.characters.iter().find(|c| c.id == "westie-test").unwrap();
        assert!(w.available, "westie-test failed: {:?}", w.error_message);
        let spec = w.spec.as_ref().unwrap();
        assert_eq!(spec.features.whiskers, WhiskersValue::Style("long".to_string()));
        assert_eq!(spec.features.eyebrows, "bushy");
        assert_eq!(spec.behavior.handover_pose, "howl");
        assert!((spec.behavior.howl.head_tilt - 0.9).abs() < 1e-6);

        let bw = cat.characters.iter().find(|c| c.id == "bad-whiskers").unwrap();
        assert!(!bw.available);
        assert_eq!(bw.error_code.as_deref(), Some("ERR_INVALID_FEATURE_ENUM"));
        assert!(bw.error_message.as_deref().unwrap().contains("whiskers"));

        let bp = cat.characters.iter().find(|c| c.id == "bad-pose").unwrap();
        assert!(!bp.available);
        assert_eq!(bp.error_code.as_deref(), Some("ERR_INVALID_BEHAVIOR"));
        assert!(bp.error_message.as_deref().unwrap().contains("handoverPose"));

        let diag_text = fs::read_to_string(&diag_path).expect("diag log written");
        assert!(diag_text.contains("ERR_INVALID_FEATURE_ENUM"));
        assert!(diag_text.contains("ERR_INVALID_BEHAVIOR"));
        assert!(diag_text.contains("不受支持"));

        let _ = fs::remove_dir_all(&base);
    }
}
