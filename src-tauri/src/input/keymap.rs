//! Win32 virtual-key / mouse normalization into W3C-style codes matching `spec-core.md` §E.2.
//!
//! All 69 core codes (64 keyboard keys + 5 mouse/wheel events) match `spec-core.md` §E.2 verbatim,
//! alongside standard fallback keys (`F1`–`F24`, navigation cluster, `Backquote`, numpad).

pub const CODE_MOUSE_LEFT: &str = "MouseLeft";
pub const CODE_MOUSE_RIGHT: &str = "MouseRight";
pub const CODE_MOUSE_MIDDLE: &str = "MouseMiddle";
pub const CODE_WHEEL_UP: &str = "WheelUp";
pub const CODE_WHEEL_DOWN: &str = "WheelDown";

/// `KBDLLHOOKSTRUCT::flags` bit 0 (`LLKHF_EXTENDED`).
pub const LLKHF_EXTENDED_BIT: u32 = 0x01;

/// Normalize a Win32 `KBDLLHOOKSTRUCT` (`vkCode`, `scanCode`, `flags`) to its canonical code string.
pub fn vk_to_code(vk: u32, scan_code: u32, flags: u32) -> Option<&'static str> {
    let extended = (flags & LLKHF_EXTENDED_BIT) != 0;

    let code = match vk {
        // Row 0: Escape, Digit1..Digit0, Minus, Equal, Backspace
        0x1B => "Escape",
        0x30 => "Digit0",
        0x31 => "Digit1",
        0x32 => "Digit2",
        0x33 => "Digit3",
        0x34 => "Digit4",
        0x35 => "Digit5",
        0x36 => "Digit6",
        0x37 => "Digit7",
        0x38 => "Digit8",
        0x39 => "Digit9",
        0xBD => "Minus",
        0xBB => "Equal",
        0x08 => "Backspace",

        // Row 1: Tab, Q..P, BracketLeft, BracketRight, Backslash
        0x09 => "Tab",
        0x51 => "KeyQ",
        0x57 => "KeyW",
        0x45 => "KeyE",
        0x52 => "KeyR",
        0x54 => "KeyT",
        0x59 => "KeyY",
        0x55 => "KeyU",
        0x49 => "KeyI",
        0x4F => "KeyO",
        0x50 => "KeyP",
        0xDB => "BracketLeft",
        0xDD => "BracketRight",
        0xDC => "Backslash",

        // Row 2: CapsLock, A..L, Semicolon, Quote, Enter
        0x14 => "CapsLock",
        0x41 => "KeyA",
        0x53 => "KeyS",
        0x44 => "KeyD",
        0x46 => "KeyF",
        0x47 => "KeyG",
        0x48 => "KeyH",
        0x4A => "KeyJ",
        0x4B => "KeyK",
        0x4C => "KeyL",
        0xBA => "Semicolon",
        0xDE => "Quote",
        0x0D => {
            if extended {
                "NumpadEnter"
            } else {
                "Enter"
            }
        }

        // Row 3: ShiftLeft, Z..M, Comma, Period, Slash, ShiftRight
        0xA0 => "ShiftLeft",
        0xA1 => "ShiftRight",
        0x10 => {
            if scan_code == 0x36 {
                "ShiftRight"
            } else {
                "ShiftLeft"
            }
        }
        0x5A => "KeyZ",
        0x58 => "KeyX",
        0x43 => "KeyC",
        0x56 => "KeyV",
        0x42 => "KeyB",
        0x4E => "KeyN",
        0x4D => "KeyM",
        0xBC => "Comma",
        0xBE => "Period",
        0xBF => "Slash",

        // Row 4: Modifiers, Space, Arrows
        0xA2 => "ControlLeft",
        0xA3 => "ControlRight",
        0x11 => {
            if extended {
                "ControlRight"
            } else {
                "ControlLeft"
            }
        }
        0xA4 => "AltLeft",
        0xA5 => "AltRight",
        0x12 => {
            if extended {
                "AltRight"
            } else {
                "AltLeft"
            }
        }
        0x5B => "MetaLeft",
        0x5C => "MetaRight",
        0x20 => "Space",
        0x25 => "ArrowLeft",
        0x26 => "ArrowUp",
        0x27 => "ArrowRight",
        0x28 => "ArrowDown",

        // Standard extra keys (spec-core §D.1 & §E.2 fallback)
        0xC0 => "Backquote",
        0x2D => "Insert",
        0x2E => "Delete",
        0x24 => "Home",
        0x23 => "End",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x2C => "PrintScreen",
        0x91 => "ScrollLock",
        0x13 => "Pause",
        0x90 => "NumLock",
        0x5D => "ContextMenu",

        // Function keys F1..F24
        0x70 => "F1",
        0x71 => "F2",
        0x72 => "F3",
        0x73 => "F4",
        0x74 => "F5",
        0x75 => "F6",
        0x76 => "F7",
        0x77 => "F8",
        0x78 => "F9",
        0x79 => "F10",
        0x7A => "F11",
        0x7B => "F12",
        0x7C => "F13",
        0x7D => "F14",
        0x7E => "F15",
        0x7F => "F16",
        0x80 => "F17",
        0x81 => "F18",
        0x82 => "F19",
        0x83 => "F20",
        0x84 => "F21",
        0x85 => "F22",
        0x86 => "F23",
        0x87 => "F24",

        // Numpad
        0x60 => "Numpad0",
        0x61 => "Numpad1",
        0x62 => "Numpad2",
        0x63 => "Numpad3",
        0x64 => "Numpad4",
        0x65 => "Numpad5",
        0x66 => "Numpad6",
        0x67 => "Numpad7",
        0x68 => "Numpad8",
        0x69 => "Numpad9",
        0x6A => "NumpadMultiply",
        0x6B => "NumpadAdd",
        0x6D => "NumpadSubtract",
        0x6E => "NumpadDecimal",
        0x6F => "NumpadDivide",

        _ => return None,
    };

    Some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    /// Complete 64 keyboard codes + 5 mouse codes = 69 spec codes from `spec-core.md` §E.2.
    const SPEC_64_KEYBOARD_CODES: [&str; 64] = [
        // Row 0 (14)
        "Escape",
        "Digit1",
        "Digit2",
        "Digit3",
        "Digit4",
        "Digit5",
        "Digit6",
        "Digit7",
        "Digit8",
        "Digit9",
        "Digit0",
        "Minus",
        "Equal",
        "Backspace",
        // Row 1 (14)
        "Tab",
        "KeyQ",
        "KeyW",
        "KeyE",
        "KeyR",
        "KeyT",
        "KeyY",
        "KeyU",
        "KeyI",
        "KeyO",
        "KeyP",
        "BracketLeft",
        "BracketRight",
        "Backslash",
        // Row 2 (13)
        "CapsLock",
        "KeyA",
        "KeyS",
        "KeyD",
        "KeyF",
        "KeyG",
        "KeyH",
        "KeyJ",
        "KeyK",
        "KeyL",
        "Semicolon",
        "Quote",
        "Enter",
        // Row 3 (12)
        "ShiftLeft",
        "KeyZ",
        "KeyX",
        "KeyC",
        "KeyV",
        "KeyB",
        "KeyN",
        "KeyM",
        "Comma",
        "Period",
        "Slash",
        "ShiftRight",
        // Row 4 (11)
        "ControlLeft",
        "AltLeft",
        "MetaLeft",
        "Space",
        "MetaRight",
        "AltRight",
        "ControlRight",
        "ArrowLeft",
        "ArrowDown",
        "ArrowUp",
        "ArrowRight",
    ];

    const SPEC_5_MOUSE_CODES: [&str; 5] = [
        CODE_MOUSE_LEFT,
        CODE_MOUSE_RIGHT,
        CODE_MOUSE_MIDDLE,
        CODE_WHEEL_UP,
        CODE_WHEEL_DOWN,
    ];

    #[test]
    fn covers_all_69_spec_codes_verbatim() {
        let mut produced: HashSet<&'static str> = HashSet::new();
        for vk in 0u32..=0xFF {
            if let Some(c) = vk_to_code(vk, 0, 0) {
                produced.insert(c);
            }
            if let Some(c) = vk_to_code(vk, 0x36, LLKHF_EXTENDED_BIT) {
                produced.insert(c);
            }
        }

        for expected in SPEC_64_KEYBOARD_CODES {
            assert!(
                produced.contains(expected),
                "missing spec keyboard code: {expected}"
            );
        }

        let mouse_set: HashSet<&str> = SPEC_5_MOUSE_CODES.into_iter().collect();
        assert_eq!(mouse_set.len(), 5);
        assert_eq!(SPEC_64_KEYBOARD_CODES.len() + SPEC_5_MOUSE_CODES.len(), 69);
    }

    #[test]
    fn disambiguates_extended_and_side_keys() {
        assert_eq!(vk_to_code(0x0D, 0x1C, 0), Some("Enter"));
        assert_eq!(vk_to_code(0x0D, 0x1C, LLKHF_EXTENDED_BIT), Some("NumpadEnter"));
        assert_eq!(vk_to_code(0x11, 0x1D, 0), Some("ControlLeft"));
        assert_eq!(vk_to_code(0x11, 0x1D, LLKHF_EXTENDED_BIT), Some("ControlRight"));
        assert_eq!(vk_to_code(0x12, 0x38, 0), Some("AltLeft"));
        assert_eq!(vk_to_code(0x12, 0x38, LLKHF_EXTENDED_BIT), Some("AltRight"));
        assert_eq!(vk_to_code(0x10, 0x2A, 0), Some("ShiftLeft"));
        assert_eq!(vk_to_code(0x10, 0x36, 0), Some("ShiftRight"));
        assert_eq!(vk_to_code(0x70, 0, 0), Some("F1"));
        assert_eq!(vk_to_code(0x7B, 0, 0), Some("F12"));
        assert_eq!(vk_to_code(0x23, 0, LLKHF_EXTENDED_BIT), Some("End"));
    }
}
