import { DESK_RECT } from "./constants";
import { projectDesk } from "./projection";
import type { KeyDef, ProjectedKeyPos, Side } from "./types";

interface RowSpecItem {
  code: string;
  label: string;
  units: number;
  split?: [
    { code: string; label: string; yOffset: number; height: number },
    { code: string; label: string; yOffset: number; height: number },
  ];
}

// §E.2 Full 64-key physical layout (rows 0..4 from y=384 up to y=338)
const KEYBOARD_ROWS: Array<{ y: number; items: RowSpecItem[] }> = [
  {
    y: 384,
    items: [
      { code: "Escape", label: "esc", units: 1.0 },
      { code: "Digit1", label: "1", units: 1.0 },
      { code: "Digit2", label: "2", units: 1.0 },
      { code: "Digit3", label: "3", units: 1.0 },
      { code: "Digit4", label: "4", units: 1.0 },
      { code: "Digit5", label: "5", units: 1.0 },
      { code: "Digit6", label: "6", units: 1.0 },
      { code: "Digit7", label: "7", units: 1.0 },
      { code: "Digit8", label: "8", units: 1.0 },
      { code: "Digit9", label: "9", units: 1.0 },
      { code: "Digit0", label: "0", units: 1.0 },
      { code: "Minus", label: "\u2212", units: 1.0 },
      { code: "Equal", label: "+", units: 1.0 },
      { code: "Backspace", label: "\u232B", units: 1.8 },
    ],
  },
  {
    y: 372.5,
    items: [
      { code: "Tab", label: "\u21E5", units: 1.35 },
      { code: "KeyQ", label: "Q", units: 1.0 },
      { code: "KeyW", label: "W", units: 1.0 },
      { code: "KeyE", label: "E", units: 1.0 },
      { code: "KeyR", label: "R", units: 1.0 },
      { code: "KeyT", label: "T", units: 1.0 },
      { code: "KeyY", label: "Y", units: 1.0 },
      { code: "KeyU", label: "U", units: 1.0 },
      { code: "KeyI", label: "I", units: 1.0 },
      { code: "KeyO", label: "O", units: 1.0 },
      { code: "KeyP", label: "P", units: 1.0 },
      { code: "BracketLeft", label: "[", units: 1.0 },
      { code: "BracketRight", label: "]", units: 1.0 },
      { code: "Backslash", label: "\\", units: 1.45 },
    ],
  },
  {
    y: 361,
    items: [
      { code: "CapsLock", label: "\u21EA", units: 1.7 },
      { code: "KeyA", label: "A", units: 1.0 },
      { code: "KeyS", label: "S", units: 1.0 },
      { code: "KeyD", label: "D", units: 1.0 },
      { code: "KeyF", label: "F", units: 1.0 },
      { code: "KeyG", label: "G", units: 1.0 },
      { code: "KeyH", label: "H", units: 1.0 },
      { code: "KeyJ", label: "J", units: 1.0 },
      { code: "KeyK", label: "K", units: 1.0 },
      { code: "KeyL", label: "L", units: 1.0 },
      { code: "Semicolon", label: ";", units: 1.0 },
      { code: "Quote", label: "'", units: 1.0 },
      { code: "Enter", label: "\u21B5", units: 2.1 },
    ],
  },
  {
    y: 349.5,
    items: [
      { code: "ShiftLeft", label: "\u21E7", units: 2.15 },
      { code: "KeyZ", label: "Z", units: 1.0 },
      { code: "KeyX", label: "X", units: 1.0 },
      { code: "KeyC", label: "C", units: 1.0 },
      { code: "KeyV", label: "V", units: 1.0 },
      { code: "KeyB", label: "B", units: 1.0 },
      { code: "KeyN", label: "N", units: 1.0 },
      { code: "KeyM", label: "M", units: 1.0 },
      { code: "Comma", label: ",", units: 1.0 },
      { code: "Period", label: ".", units: 1.0 },
      { code: "Slash", label: "/", units: 1.0 },
      { code: "ShiftRight", label: "\u21E7", units: 2.65 },
    ],
  },
  {
    y: 338,
    items: [
      { code: "ControlLeft", label: "ctrl", units: 1.35 },
      { code: "AltLeft", label: "\u2325", units: 1.2 },
      { code: "MetaLeft", label: "\u2318", units: 1.35 },
      { code: "Space", label: "", units: 5.5 },
      { code: "MetaRight", label: "\u2318", units: 1.3 },
      { code: "AltRight", label: "\u2325", units: 1.2 },
      { code: "ControlRight", label: "ctrl", units: 1.0 },
      { code: "ArrowLeft", label: "\u2190", units: 1.0 },
      {
        code: "ArrowDown",
        label: "\u2193",
        units: 1.0,
        split: [
          { code: "ArrowDown", label: "\u2193", yOffset: 0, height: 4.3 },
          { code: "ArrowUp", label: "\u2191", yOffset: 5.3, height: 4.3 },
        ],
      },
      { code: "ArrowRight", label: "\u2192", units: 1.0 },
    ],
  },
];

function buildKeys(): KeyDef[] {
  const out: KeyDef[] = [];
  const innerWidth = DESK_RECT.width - 10; // 278
  const rightEdge = DESK_RECT.x + DESK_RECT.width - 5; // 395

  KEYBOARD_ROWS.forEach((rowDef, rowIndex) => {
    const totalUnits = rowDef.items.reduce((acc, item) => acc + item.units, 0);
    const unitW = innerWidth / totalUnits;
    let cursorUnits = 0;

    for (const item of rowDef.items) {
      const w = item.units * unitW - 1.5;
      const x = rightEdge - cursorUnits * unitW - w;
      const side: Side = cursorUnits + item.units * 0.5 < totalUnits * 0.5 ? "right" : "left";

      if (item.split) {
        for (const sub of item.split) {
          out.push({
            code: sub.code,
            label: sub.label,
            row: rowIndex,
            units: item.units,
            side,
            x,
            y: rowDef.y + sub.yOffset,
            width: w,
            height: sub.height,
          });
        }
      } else {
        out.push({
          code: item.code,
          label: item.label,
          row: rowIndex,
          units: item.units,
          side,
          x,
          y: rowDef.y,
          width: w,
          height: 9.6,
        });
      }

      cursorUnits += item.units;
    }
  });

  // Sort by y ascending so distant rows paint before closer rows (§B.7)
  out.sort((a, b) => a.y - b.y || a.x - b.x);
  return out;
}

export const KEYCAPS: readonly KeyDef[] = buildKeys();

export const KEYCAP_MAP: ReadonlyMap<string, KeyDef> = new Map(
  KEYCAPS.map((k) => [k.code, k]),
);

const PROJECTED_KEY_POSITIONS: ReadonlyMap<string, ProjectedKeyPos> = new Map(
  KEYCAPS.map((k) => {
    const pos = projectDesk(k.x + k.width * 0.5, k.y + k.height * 0.5, 11.8);
    return [k.code, { x: pos.x, y: pos.y, side: k.side }];
  }),
);

// §D.1 Projected key position lookup (`_t`)
export function getKeyPosition(code: string): ProjectedKeyPos | undefined {
  return PROJECTED_KEY_POSITIONS.get(code);
}

export const MOUSE_BUTTON_CODES = [
  "MouseLeft",
  "MouseRight",
  "MouseMiddle",
] as const;

export const MOUSE_ALL_CODES = [
  "MouseLeft",
  "MouseRight",
  "MouseMiddle",
  "WheelUp",
  "WheelDown",
] as const;

export function isMouseCode(code: string): boolean {
  return code.startsWith("Mouse");
}

export function isWheelCode(code: string): boolean {
  return code.startsWith("Wheel");
}

export function isPointerCode(code: string): boolean {
  return isMouseCode(code) || isWheelCode(code);
}

const BUBBLE_SPECIALS: Record<string, string> = {
  Space: "\u7A7A\u683C",
  MouseLeft: "\u5DE6\u952E",
  MouseRight: "\u53F3\u952E",
  MouseMiddle: "\u4E2D\u952E",
  WheelUp: "\u2191 \u6EDA\u52A8",
  WheelDown: "\u2193 \u6EDA\u52A8",
};

// §E.2 Bubble text mapping (`Hn`)
export function getBubbleText(code: string): string {
  if (code in BUBBLE_SPECIALS) {
    return BUBBLE_SPECIALS[code];
  }
  const key = KEYCAP_MAP.get(code);
  if (key && key.label) {
    return key.label;
  }
  const stripped = code.replace(/^(Key|Digit)/, "").replace(/Left|Right/g, "");
  return stripped || code;
}
