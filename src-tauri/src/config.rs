use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SETTINGS_FILENAME: &str = "settings.json";
pub const MIN_BUBBLE_SCALE: f64 = 0.5;
pub const MAX_BUBBLE_SCALE: f64 = 2.0;
pub const DEFAULT_BUBBLE_SCALE: f64 = 1.0;

/// Normalizes `bubbleScale` to `[0.5, 2.0]`, falling back to `1.0` for non-finite values.
/// Returns `(clamped_value, Some(diag_message))` whenever clamping/fallback occurred.
pub fn sanitize_bubble_scale(raw: f64) -> (f64, Option<String>) {
    if !raw.is_finite() {
        return (
            DEFAULT_BUBBLE_SCALE,
            Some(format!(
                "bubbleScale non-finite ({raw}) -> reset to {DEFAULT_BUBBLE_SCALE}"
            )),
        );
    }
    if !(MIN_BUBBLE_SCALE..=MAX_BUBBLE_SCALE).contains(&raw) {
        let clamped = raw.clamp(MIN_BUBBLE_SCALE, MAX_BUBBLE_SCALE);
        return (
            clamped,
            Some(format!(
                "bubbleScale out of range ({raw}) -> clamped to {clamped}"
            )),
        );
    }
    (raw, None)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FullscreenTarget {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executable: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

impl Default for FullscreenTarget {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            dir: None,
            executable: None,
            extra: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub breed: String,
    pub handover_animation: bool,
    pub duel_voice: bool,
    pub keyboard_sound: bool,
    pub mouse_sound: bool,
    pub keyboard_tone: String,
    pub mouse_tone: String,
    pub keyboard_volume: u8,
    pub mouse_volume: u8,
    pub scale: f64,
    pub bubble_scale: f64,
    pub show_key_labels: bool,
    pub show_key_bubbles: bool,
    pub privacy_mode: bool,
    pub paused: bool,
    pub click_through: bool,
    pub always_on_top: bool,
    pub reduced_motion: bool,
    pub hide_in_fullscreen: bool,
    pub fullscreen_targets: Vec<FullscreenTarget>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            breed: "black".to_string(),
            handover_animation: true,
            duel_voice: true,
            keyboard_sound: false,
            mouse_sound: false,
            keyboard_tone: "mx-blue".to_string(),
            mouse_tone: "crisp".to_string(),
            keyboard_volume: 100,
            mouse_volume: 100,
            scale: 1.0,
            bubble_scale: DEFAULT_BUBBLE_SCALE,
            show_key_labels: true,
            show_key_bubbles: true,
            privacy_mode: false,
            paused: false,
            click_through: false,
            always_on_top: true,
            reduced_motion: false,
            hide_in_fullscreen: true,
            fullscreen_targets: Vec::new(),
            extra: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub breed: Option<String>,
    pub handover_animation: Option<bool>,
    pub duel_voice: Option<bool>,
    pub keyboard_sound: Option<bool>,
    pub mouse_sound: Option<bool>,
    pub keyboard_tone: Option<String>,
    pub mouse_tone: Option<String>,
    pub keyboard_volume: Option<u8>,
    pub mouse_volume: Option<u8>,
    pub scale: Option<f64>,
    pub bubble_scale: Option<f64>,
    pub show_key_labels: Option<bool>,
    pub show_key_bubbles: Option<bool>,
    pub privacy_mode: Option<bool>,
    pub paused: Option<bool>,
    pub click_through: Option<bool>,
    pub always_on_top: Option<bool>,
    pub reduced_motion: Option<bool>,
    pub hide_in_fullscreen: Option<bool>,
    pub fullscreen_targets: Option<Vec<FullscreenTarget>>,
}

impl Settings {
    pub fn apply_patch(&mut self, patch: SettingsPatch) {
        if let Some(v) = patch.breed {
            self.breed = v;
        }
        if let Some(v) = patch.handover_animation {
            self.handover_animation = v;
        }
        if let Some(v) = patch.duel_voice {
            self.duel_voice = v;
        }
        if let Some(v) = patch.keyboard_sound {
            self.keyboard_sound = v;
        }
        if let Some(v) = patch.mouse_sound {
            self.mouse_sound = v;
        }
        if let Some(v) = patch.keyboard_tone {
            self.keyboard_tone = v;
        }
        if let Some(v) = patch.mouse_tone {
            self.mouse_tone = v;
        }
        if let Some(v) = patch.keyboard_volume {
            self.keyboard_volume = v.min(100);
        }
        if let Some(v) = patch.mouse_volume {
            self.mouse_volume = v.min(100);
        }
        if let Some(v) = patch.scale {
            if v.is_finite() {
                self.scale = v.clamp(0.4, 2.0);
            }
        }
        if let Some(v) = patch.bubble_scale {
            let (clamped, _) = sanitize_bubble_scale(v);
            self.bubble_scale = clamped;
        }
        if let Some(v) = patch.show_key_labels {
            self.show_key_labels = v;
        }
        if let Some(v) = patch.show_key_bubbles {
            self.show_key_bubbles = v;
        }
        if let Some(v) = patch.privacy_mode {
            self.privacy_mode = v;
        }
        if let Some(v) = patch.paused {
            self.paused = v;
        }
        if let Some(v) = patch.click_through {
            self.click_through = v;
        }
        if let Some(v) = patch.always_on_top {
            self.always_on_top = v;
        }
        if let Some(v) = patch.reduced_motion {
            self.reduced_motion = v;
        }
        if let Some(v) = patch.hide_in_fullscreen {
            self.hide_in_fullscreen = v;
        }
        if let Some(v) = patch.fullscreen_targets {
            self.fullscreen_targets = v;
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedPosition {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct StoredSettings {
    pub settings: Settings,
    pub position: Option<SavedPosition>,
}

#[derive(Debug, Clone)]
pub struct LoadResult {
    pub stored: StoredSettings,
    pub imported_legacy: bool,
    pub import_source: Option<PathBuf>,
    pub load_error: Option<String>,
    pub save_error: Option<String>,
    pub reset_click_through: bool,
}

pub struct ConfigStore {
    primary_path: PathBuf,
    legacy_path: Option<PathBuf>,
}

impl ConfigStore {
    pub fn new(config_dir: PathBuf) -> Self {
        let primary_path = config_dir.join(SETTINGS_FILENAME);
        let legacy_path = resolve_legacy_settings_path(&config_dir);
        Self {
            primary_path,
            legacy_path,
        }
    }

    pub fn with_paths(primary_path: PathBuf, legacy_path: Option<PathBuf>) -> Self {
        Self {
            primary_path,
            legacy_path,
        }
    }

    pub fn primary_path(&self) -> &Path {
        &self.primary_path
    }

    pub fn legacy_path(&self) -> Option<&Path> {
        self.legacy_path.as_deref()
    }

    pub fn load_or_init(&self) -> LoadResult {
        let mut imported_legacy = false;
        let mut import_source: Option<PathBuf> = None;
        let mut load_error: Option<String> = None;

        let mut stored = if self.primary_path.exists() {
            match read_stored_settings(&self.primary_path) {
                Ok(parsed) => parsed,
                Err(err) => {
                    load_error = Some(err);
                    StoredSettings::default()
                }
            }
        } else if let Some(ref legacy) = self.legacy_path {
            if legacy.exists() {
                match read_stored_settings(legacy) {
                    Ok(parsed) => {
                        imported_legacy = true;
                        import_source = Some(legacy.clone());
                        parsed
                    }
                    Err(err) => {
                        load_error = Some(format!("legacy {}: {err}", legacy.display()));
                        StoredSettings::default()
                    }
                }
            } else {
                StoredSettings::default()
            }
        } else {
            StoredSettings::default()
        };

        if !stored.settings.scale.is_finite() {
            stored.settings.scale = Settings::default().scale;
        } else {
            stored.settings.scale = stored.settings.scale.clamp(0.4, 2.0);
        }

        let (sanitized_bubble, bubble_note) = sanitize_bubble_scale(stored.settings.bubble_scale);
        stored.settings.bubble_scale = sanitized_bubble;
        if let Some(note) = bubble_note {
            if let Some(parent) = self.primary_path.parent() {
                crate::diag::DiagLogger::new(parent.join("diag.log"))
                    .log(&format!("config load: {note}"));
            }
        }

        let mut reset_click_through = false;
        if stored.settings.click_through {
            stored.settings.click_through = false;
            reset_click_through = true;
        }

        let save_error = if imported_legacy || !self.primary_path.exists() || reset_click_through {
            self.save(&stored).err()
        } else {
            None
        };

        LoadResult {
            stored,
            imported_legacy,
            import_source,
            load_error,
            save_error,
            reset_click_through,
        }
    }

    pub fn save(&self, stored: &StoredSettings) -> Result<(), String> {
        let parent = self
            .primary_path
            .parent()
            .ok_or_else(|| "invalid settings path".to_string())?;
        fs::create_dir_all(parent).map_err(|e| format!("create config dir failed: {e}"))?;

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_name = format!(".settings-{}-{nanos}.tmp", std::process::id());
        let tmp_path = parent.join(tmp_name);

        let payload = serde_json::to_string_pretty(stored)
            .map_err(|e| format!("serialize settings failed: {e}"))?;

        let write_res = (|| -> std::io::Result<()> {
            let mut file = File::create(&tmp_path)?;
            file.write_all(payload.as_bytes())?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            Ok(())
        })();

        if let Err(err) = write_res {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("write temp settings failed: {err}"));
        }

        if let Err(err) = fs::rename(&tmp_path, &self.primary_path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("rename temp settings failed: {err}"));
        }

        Ok(())
    }
}

fn read_stored_settings(path: &Path) -> Result<StoredSettings, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("read settings failed: {e}"))?;
    let trimmed = raw.trim_start_matches('\u{FEFF}');
    serde_json::from_str::<StoredSettings>(trimmed)
        .map_err(|e| format!("parse settings failed: {e}"))
}

fn resolve_legacy_settings_path(_config_dir: &Path) -> Option<PathBuf> {
    if let Ok(override_path) = std::env::var("DORAMI_LEGACY_SETTINGS_PATH") {
        if !override_path.trim().is_empty() {
            return Some(PathBuf::from(override_path));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_legacy_schema_and_imports_readonly() {
        let base = std::env::temp_dir().join(format!(
            "dorami-config-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        let legacy_dir = base.join("legacy");
        let primary_dir = base.join("primary");
        fs::create_dir_all(&legacy_dir).unwrap();

        let legacy_path = legacy_dir.join("settings.json");
        let primary_path = primary_dir.join("settings.json");

        let legacy_json = r#"{
  "settings": {
    "breed": "tangerine",
    "handoverAnimation": true,
    "duelVoice": true,
    "keyboardSound": false,
    "mouseSound": false,
    "keyboardTone": "mx-blue",
    "mouseTone": "crisp",
    "keyboardVolume": 100,
    "mouseVolume": 100,
    "scale": 0.55,
    "showKeyLabels": true,
    "showKeyBubbles": true,
    "privacyMode": false,
    "paused": false,
    "clickThrough": true,
    "alwaysOnTop": true,
    "reducedMotion": false,
    "hideInFullscreen": true,
    "fullscreenTargets": []
  },
  "position": {
    "x": 3155,
    "y": 1017
  }
}"#;
        fs::write(&legacy_path, legacy_json).unwrap();

        let store = ConfigStore::with_paths(primary_path.clone(), Some(legacy_path.clone()));
        let loaded = store.load_or_init();

        assert!(loaded.imported_legacy);
        assert_eq!(loaded.import_source.as_deref(), Some(legacy_path.as_path()));
        assert!(loaded.save_error.is_none());
        assert!(loaded.reset_click_through);
        assert_eq!(loaded.stored.settings.breed, "tangerine");
        assert!((loaded.stored.settings.scale - 0.55).abs() < f64::EPSILON);
        assert!(!loaded.stored.settings.click_through);
        assert_eq!(
            loaded.stored.position,
            Some(SavedPosition { x: 3155, y: 1017 })
        );
        assert!(primary_path.exists());
        assert_eq!(fs::read_to_string(&legacy_path).unwrap(), legacy_json);

        // Persisted primary file must retain scale=0.55 on second launch.
        let reloaded = store.load_or_init();
        assert!(!reloaded.imported_legacy);
        assert!(reloaded.import_source.is_none());
        assert!((reloaded.stored.settings.scale - 0.55).abs() < f64::EPSILON);

        // Once own settings.json has scale=1.0, legacy scale=0.55 must NOT override it.
        let mut modified = reloaded.stored.clone();
        modified.settings.scale = 1.0;
        store.save(&modified).unwrap();
        let after_edit = store.load_or_init();
        assert!(!after_edit.imported_legacy);
        assert!((after_edit.stored.settings.scale - 1.0).abs() < f64::EPSILON);

        // No stray temp files
        let leftovers: Vec<_> = fs::read_dir(&primary_dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".settings-"))
            .collect();
        assert!(leftovers.is_empty());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn bubble_scale_defaults_persists_and_clamps_with_diag_log() {
        let base = std::env::temp_dir().join(format!(
            "dorami-bubble-scale-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();

        let primary_path = base.join("settings.json");
        let diag_path = base.join("diag.log");

        // 1. Old 19-field config without bubbleScale -> defaults to 1.0, preserves all other fields
        let legacy_19 = r#"{
  "settings": {
    "breed": "siamese",
    "handoverAnimation": false,
    "duelVoice": false,
    "keyboardSound": true,
    "mouseSound": true,
    "keyboardTone": "mx-clear",
    "mouseTone": "g502",
    "keyboardVolume": 77,
    "mouseVolume": 66,
    "scale": 0.75,
    "showKeyLabels": false,
    "showKeyBubbles": true,
    "privacyMode": false,
    "paused": false,
    "clickThrough": false,
    "alwaysOnTop": false,
    "reducedMotion": true,
    "hideInFullscreen": false,
    "fullscreenTargets": []
  },
  "position": { "x": 120, "y": 240 }
}"#;
        fs::write(&primary_path, legacy_19).unwrap();

        let store = ConfigStore::with_paths(primary_path.clone(), None);
        let loaded = store.load_or_init();
        assert!(loaded.load_error.is_none());
        assert!((loaded.stored.settings.bubble_scale - 1.0).abs() < f64::EPSILON);
        assert_eq!(loaded.stored.settings.breed, "siamese");
        assert_eq!(loaded.stored.settings.keyboard_volume, 77);
        assert_eq!(loaded.stored.settings.mouse_volume, 66);
        assert!((loaded.stored.settings.scale - 0.75).abs() < f64::EPSILON);
        assert!(loaded.stored.settings.reduced_motion);

        // 2. Persist 1.5 and reload
        let mut updated = loaded.stored.clone();
        updated.settings.apply_patch(SettingsPatch {
            bubble_scale: Some(1.5),
            ..Default::default()
        });
        store.save(&updated).unwrap();
        let reloaded = store.load_or_init();
        assert!((reloaded.stored.settings.bubble_scale - 1.5).abs() < f64::EPSILON);

        // 3. Out-of-range value on disk -> clamped + logged to diag.log
        let bad_json = r#"{ "settings": { "bubbleScale": 9.5 } }"#;
        fs::write(&primary_path, bad_json).unwrap();
        let clamped = store.load_or_init();
        assert!((clamped.stored.settings.bubble_scale - MAX_BUBBLE_SCALE).abs() < f64::EPSILON);
        let diag_text = fs::read_to_string(&diag_path).expect("diag.log written");
        assert!(diag_text.contains("bubbleScale out of range (9.5) -> clamped to 2"));

        // 4. Non-finite sanitizer check
        let (v_nan, note_nan) = sanitize_bubble_scale(f64::NAN);
        assert!((v_nan - DEFAULT_BUBBLE_SCALE).abs() < f64::EPSILON);
        assert!(note_nan.is_some());
        let (v_low, note_low) = sanitize_bubble_scale(0.1);
        assert!((v_low - MIN_BUBBLE_SCALE).abs() < f64::EPSILON);
        assert!(note_low.is_some());

        let _ = fs::remove_dir_all(&base);
    }
}
