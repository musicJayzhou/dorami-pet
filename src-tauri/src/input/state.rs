//! Platform-independent input state machine, ring buffer, privacy masking, and coordinate transform.
//!
//! ## Cursor Coordinate Convention (verified against `spec-core.md` & Clack Clack 0.2.35 CDP runtime)
//! - **Origin `(0, 0)`**: Top-left corner of the main pet window's client/inner area (`inner_position()`).
//! - **Units**: CSS pixels (logical pixels), computed as:
//!   `cursor.x = (screen_physical_x - window_inner_physical_x) / scale_factor`
//!   `cursor.y = (screen_physical_y - window_inner_physical_y) / scale_factor`
//! - **Negative & `.5` values**: When the pointer is left of or above the pet window, coordinates are
//!   negative (e.g. `-930.0`, `-1195.5`). Under 200% DPI scaling (`scale_factor = 2.0`), odd physical
//!   pixel offsets divide to `.5` CSS px.
//! - **Invalid sentinel**: `(-10000.0, -10000.0)` when cursor is unavailable or masked by `systemPrivacy`
//!   (matches `spec-core.md` §D.3 invalid-sample condition).
//! - Full empirical evidence is recorded in `docs/input-coords.md`.

use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::time::{SystemTime, UNIX_EPOCH};

/// Exact Windows permission notice required by `RUNTIME-FINDINGS.md` §3.
pub const WINDOWS_PERMISSION_MESSAGE: &str =
    "Windows 使用只读全局钩子；密码检测仅尽力识别原生输入框，游戏及高权限应用兼容性尚未验证。";

/// Ring buffer capacity for recent input pulses (`pulses[]`).
pub const MAX_PULSES: usize = 32;

/// Duration after the latest key activity during which `typingActive` remains true
/// even after keys are released (enables anonymous typing animation in privacy mode).
pub const TYPING_ACTIVE_WINDOW_MS: u64 = 350;

/// Sentinel coordinate indicating no valid cursor sample (`spec-core.md` §D.3).
pub const INVALID_CURSOR: f64 = -10000.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InputCursor {
    pub x: f64,
    pub y: f64,
}

impl InputCursor {
    pub const fn invalid() -> Self {
        Self {
            x: INVALID_CURSOR,
            y: INVALID_CURSOR,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InputPulse {
    pub id: u64,
    pub code: String,
    pub at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InputPermissions {
    pub input_monitoring: bool,
    pub accessibility: bool,
    pub supported: bool,
    pub listener_running: bool,
    pub message: String,
}

/// Snapshot emitted over `pet-input` and returned inside `get_state().input`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InputFeed {
    pub seq: u64,
    pub keys: Vec<String>,
    pub buttons: Vec<String>,
    pub cursor: InputCursor,
    pub pulses: Vec<InputPulse>,
    pub privacy: bool,
    pub system_privacy: bool,
    pub typing_active: bool,
    pub paused: bool,
    pub permissions: InputPermissions,
}

pub fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug)]
pub struct InputState {
    seq: u64,
    next_pulse_id: u64,
    held_keys: Vec<String>,
    held_buttons: Vec<String>,
    raw_cursor: Option<(i32, i32)>,
    window_origin: (i32, i32),
    window_scale: f64,
    window_metrics_ready: bool,
    pulses: VecDeque<InputPulse>,
    last_key_activity_ms: u64,
    settings_privacy: bool,
    system_privacy: bool,
    paused: bool,
    listener_running: bool,
    dirty: bool,
}

impl InputState {
    pub fn new(initial_privacy: bool, initial_paused: bool) -> Self {
        Self {
            seq: 0,
            next_pulse_id: 1,
            held_keys: Vec::with_capacity(16),
            held_buttons: Vec::with_capacity(4),
            raw_cursor: None,
            window_origin: (0, 0),
            window_scale: 1.0,
            window_metrics_ready: false,
            pulses: VecDeque::with_capacity(MAX_PULSES),
            last_key_activity_ms: 0,
            settings_privacy: initial_privacy,
            system_privacy: false,
            paused: initial_paused,
            listener_running: false,
            dirty: false,
        }
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn clear_dirty(&mut self) {
        self.dirty = false;
    }

    pub fn is_listener_running(&self) -> bool {
        self.listener_running
    }

    pub fn set_listener_running(&mut self, running: bool) -> bool {
        if self.listener_running != running {
            self.listener_running = running;
            self.bump();
            true
        } else {
            false
        }
    }

    pub fn set_window_metrics(&mut self, origin_x: i32, origin_y: i32, scale_factor: f64) -> bool {
        let safe_scale = if scale_factor.is_finite() && scale_factor >= 0.25 {
            scale_factor
        } else {
            1.0
        };
        let changed = !self.window_metrics_ready
            || self.window_origin != (origin_x, origin_y)
            || (self.window_scale - safe_scale).abs() > 1e-6;
        self.window_origin = (origin_x, origin_y);
        self.window_scale = safe_scale;
        self.window_metrics_ready = true;
        if changed && self.raw_cursor.is_some() && !self.paused && !self.system_privacy {
            self.bump();
            return true;
        }
        false
    }

    pub fn set_settings(&mut self, privacy_mode: bool, paused: bool) -> bool {
        let changed = self.settings_privacy != privacy_mode || self.paused != paused;
        if !changed {
            return false;
        }
        self.settings_privacy = privacy_mode;
        self.paused = paused;
        if paused {
            self.held_keys.clear();
            self.held_buttons.clear();
            self.pulses.clear();
            self.last_key_activity_ms = 0;
        } else if privacy_mode {
            // Do not retain previous clear-text pulses when entering privacy mode.
            self.pulses.clear();
            self.held_buttons.clear();
        }
        self.bump();
        true
    }

    pub fn set_system_privacy(&mut self, active: bool) -> bool {
        if self.system_privacy == active {
            return false;
        }
        self.system_privacy = active;
        if active {
            self.held_keys.clear();
            self.held_buttons.clear();
            self.pulses.clear();
            self.last_key_activity_ms = 0;
        }
        self.bump();
        true
    }

    /// Record a keyboard key-down event.
    ///
    /// Deduplicates OS auto-repeat (`spec-core.md` §D.2): a held key remains in `keys`
    /// and does NOT emit repeated pulses while held.
    pub fn on_key_down(&mut self, code: &str, now_ms: u64) -> bool {
        if self.paused || self.system_privacy {
            return false;
        }

        let already_held = self.held_keys.iter().any(|k| k == code);
        self.last_key_activity_ms = now_ms;

        if !already_held {
            self.held_keys.push(code.to_string());
            if !self.settings_privacy {
                self.push_pulse(code, now_ms);
            }
            self.bump();
            true
        } else {
            // OS key repeat: keep key held and refresh typing window without duplicate pulse.
            false
        }
    }

    /// Record a keyboard key-up event.
    pub fn on_key_up(&mut self, code: &str) -> bool {
        let before = self.held_keys.len();
        self.held_keys.retain(|k| k != code);
        if self.held_keys.len() != before {
            self.bump();
            true
        } else {
            false
        }
    }

    /// Record a mouse button-down event (`MouseLeft`, `MouseRight`, `MouseMiddle`).
    pub fn on_mouse_button_down(&mut self, code: &str, now_ms: u64) -> bool {
        if self.paused || self.system_privacy || self.settings_privacy {
            return false;
        }
        if self.held_buttons.iter().any(|b| b == code) {
            return false;
        }
        self.held_buttons.push(code.to_string());
        self.push_pulse(code, now_ms);
        self.bump();
        true
    }

    /// Record a mouse button-up event.
    pub fn on_mouse_button_up(&mut self, code: &str) -> bool {
        let before = self.held_buttons.len();
        self.held_buttons.retain(|b| b != code);
        if self.held_buttons.len() != before {
            self.bump();
            true
        } else {
            false
        }
    }

    /// Record a scroll wheel pulse (`WheelUp`, `WheelDown`).
    pub fn on_mouse_wheel(&mut self, code: &str, now_ms: u64) -> bool {
        if self.paused || self.system_privacy || self.settings_privacy {
            return false;
        }
        self.push_pulse(code, now_ms);
        self.bump();
        true
    }

    /// Record a mouse cursor move in physical screen coordinates (`MSLLHOOKSTRUCT.pt`).
    pub fn on_mouse_move(&mut self, screen_x: i32, screen_y: i32) -> bool {
        let next = Some((screen_x, screen_y));
        if self.raw_cursor == next {
            return false;
        }
        self.raw_cursor = next;
        if self.paused || self.system_privacy {
            return false;
        }
        self.bump();
        true
    }

    /// Remaining milliseconds before `typingActive` expires when no keys are currently held.
    /// Returns `None` if `typingActive` is already false or a key is actively held.
    pub fn typing_active_remaining_ms(&self, now_ms: u64) -> Option<u64> {
        if self.paused || self.system_privacy || !self.held_keys.is_empty() {
            return None;
        }
        if self.last_key_activity_ms == 0 {
            return None;
        }
        let elapsed = now_ms.saturating_sub(self.last_key_activity_ms);
        if elapsed < TYPING_ACTIVE_WINDOW_MS {
            Some(TYPING_ACTIVE_WINDOW_MS - elapsed)
        } else {
            None
        }
    }

    /// Expire `typingActive` if the inactivity window has elapsed. Returns `true` if transitioned.
    pub fn expire_typing_if_needed(&mut self, now_ms: u64) -> bool {
        if self.last_key_activity_ms != 0
            && self.held_keys.is_empty()
            && now_ms.saturating_sub(self.last_key_activity_ms) >= TYPING_ACTIVE_WINDOW_MS
        {
            self.last_key_activity_ms = 0;
            self.bump();
            true
        } else {
            false
        }
    }

    pub fn typing_active(&self, now_ms: u64) -> bool {
        if self.paused || self.system_privacy {
            return false;
        }
        if !self.held_keys.is_empty() {
            return true;
        }
        self.last_key_activity_ms != 0
            && now_ms.saturating_sub(self.last_key_activity_ms) < TYPING_ACTIVE_WINDOW_MS
    }

    /// Convert raw physical screen cursor to stage CSS pixels relative to main window inner top-left.
    pub fn cursor_css(&self) -> InputCursor {
        if self.system_privacy || !self.window_metrics_ready {
            return InputCursor::invalid();
        }
        let Some((sx, sy)) = self.raw_cursor else {
            return InputCursor::invalid();
        };
        let scale = self.window_scale;
        InputCursor {
            x: (sx as f64 - self.window_origin.0 as f64) / scale,
            y: (sy as f64 - self.window_origin.1 as f64) / scale,
        }
    }

    pub fn snapshot(&self, now_ms: u64) -> InputFeed {
        let privacy = self.settings_privacy || self.system_privacy;
        let masked = self.paused || privacy;

        let (keys, buttons, pulses) = if masked {
            (Vec::new(), Vec::new(), Vec::new())
        } else {
            (
                self.held_keys.clone(),
                self.held_buttons.clone(),
                self.pulses.iter().cloned().collect(),
            )
        };

        InputFeed {
            seq: self.seq,
            keys,
            buttons,
            cursor: self.cursor_css(),
            pulses,
            privacy,
            system_privacy: self.system_privacy,
            typing_active: self.typing_active(now_ms),
            paused: self.paused,
            permissions: InputPermissions {
                input_monitoring: self.listener_running,
                accessibility: self.listener_running,
                supported: true,
                listener_running: self.listener_running,
                message: WINDOWS_PERMISSION_MESSAGE.to_string(),
            },
        }
    }

    fn push_pulse(&mut self, code: &str, at_ms: u64) {
        if self.pulses.len() >= MAX_PULSES {
            self.pulses.pop_front();
        }
        let id = self.next_pulse_id;
        self.next_pulse_id = self.next_pulse_id.saturating_add(1);
        self.pulses.push_back(InputPulse {
            id,
            code: code.to_string(),
            at_ms,
        });
    }

    fn bump(&mut self) {
        self.seq = self.seq.saturating_add(1);
        self.dirty = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monotonic_seq_hold_dedup_and_ring_buffer() {
        let mut st = InputState::new(false, false);
        st.set_listener_running(true);
        let s0 = st.snapshot(1000).seq;

        assert!(st.on_key_down("KeyA", 1000));
        let snap1 = st.snapshot(1000);
        assert!(snap1.seq > s0);
        assert_eq!(snap1.keys, vec!["KeyA"]);
        assert_eq!(snap1.pulses.len(), 1);
        assert_eq!(snap1.pulses[0].id, 1);
        assert_eq!(snap1.pulses[0].code, "KeyA");
        assert_eq!(snap1.pulses[0].at_ms, 1000);

        // Auto-repeat while held must NOT duplicate pulse.
        assert!(!st.on_key_down("KeyA", 1050));
        let snap2 = st.snapshot(1050);
        assert_eq!(snap2.pulses.len(), 1);
        assert_eq!(snap2.keys, vec!["KeyA"]);

        // Key up clears held keys and bumps seq.
        assert!(st.on_key_up("KeyA"));
        let snap3 = st.snapshot(1060);
        assert!(snap3.keys.is_empty());
        assert!(snap3.seq > snap2.seq);

        // Ring buffer caps at MAX_PULSES.
        for i in 0..(MAX_PULSES + 10) {
            st.on_mouse_wheel("WheelUp", 2000 + i as u64);
        }
        let snap4 = st.snapshot(3000);
        assert_eq!(snap4.pulses.len(), MAX_PULSES);
        assert_eq!(snap4.pulses.last().unwrap().id, (1 + MAX_PULSES + 10) as u64);
        assert_eq!(
            snap4.pulses.first().unwrap().id,
            (1 + MAX_PULSES + 10 - MAX_PULSES + 1) as u64
        );
    }

    #[test]
    fn cursor_transform_matches_cdp_empirical_measurements() {
        let mut st = InputState::new(false, false);
        // Measured on 3840x2160 @ 200% DPI: window inner=(3140, 1197), scale=2.0
        st.set_window_metrics(3140, 1197, 2.0);
        st.on_mouse_move(1280, 1597);
        let c = st.cursor_css();
        assert_eq!(c, InputCursor { x: -930.0, y: 200.0 });

        // Odd physical delta produces exact .5 CSS px (matches RUNTIME-FINDINGS.md §3).
        st.on_mouse_move(749, 1408);
        let c2 = st.cursor_css();
        assert_eq!(c2, InputCursor { x: -1195.5, y: 105.5 });
    }

    #[test]
    fn privacy_and_system_privacy_masking() {
        let mut st = InputState::new(true, false);
        st.set_window_metrics(100, 100, 1.0);
        st.on_mouse_move(150, 180);
        assert!(st.on_key_down("KeyS", 5000));

        let snap = st.snapshot(5010);
        assert!(snap.privacy);
        assert!(!snap.system_privacy);
        assert!(snap.typing_active);
        assert!(snap.keys.is_empty());
        assert!(snap.pulses.is_empty());
        assert_eq!(snap.cursor, InputCursor { x: 50.0, y: 80.0 });

        // System privacy masks everything including typingActive and cursor.
        assert!(st.set_system_privacy(true));
        let sys = st.snapshot(5020);
        assert!(sys.privacy);
        assert!(sys.system_privacy);
        assert!(!sys.typing_active);
        assert!(sys.keys.is_empty());
        assert!(sys.buttons.is_empty());
        assert!(sys.pulses.is_empty());
        assert_eq!(sys.cursor, InputCursor::invalid());
    }

    #[test]
    fn permissions_message_matches_spec_verbatim() {
        let mut st = InputState::new(false, false);
        st.set_listener_running(true);
        let snap = st.snapshot(1000);
        assert!(snap.permissions.listener_running);
        assert!(snap.permissions.supported);
        assert_eq!(
            snap.permissions.message,
            "Windows 使用只读全局钩子；密码检测仅尽力识别原生输入框，游戏及高权限应用兼容性尚未验证。"
        );
    }
}
