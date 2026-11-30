import type { BreedKey, Point2D, Side } from "./types";

// Stage & Coordinate Constants
export const STAGE_WIDTH = 564;
export const STAGE_HEIGHT = 480;
export const ANCHOR_X = 230;
export const ANCHOR_Y = 405;
export const BASE_SCALE = 0.84;
export const MAX_DPR = 2.5;
export const MIN_USER_SCALE = 0.4;
export const MAX_USER_SCALE = 1.4;
export const MIN_BUBBLE_SCALE = 0.5;
export const MAX_BUBBLE_SCALE = 2.0;
export const DEFAULT_BREED: BreedKey = "huangzongzi";

// Desk Perspective Projection Constants
export const DESK_RECT = { x: 112, y: 331, width: 288, height: 68 } as const;
export const DESK_VANISH_X = DESK_RECT.x + DESK_RECT.width / 2; // 256
export const DESK_FRONT_Y = DESK_RECT.y + DESK_RECT.height; // 399
export const DESK_FOCAL = 520;
export const DESK_Y_SCALE = 0.68;
export const DESK_TOP_Y = 340;
export const KEYBOARD_THICKNESS = 8;

// Rest & Bounds Constants
export const PAW_REST: Record<Side, Point2D> = {
  left: { x: 211, y: 324 },
  right: { x: 249, y: 325 },
};

export const MOUSE_REST: Point2D = { x: 96, y: 344 };
export const MOUSE_BOUNDS = {
  left: 73,
  right: 106,
  top: 329,
  bottom: 361,
} as const;

export const KEY_FLASH_MS = 135;
export const KEY_DWELL_MS = 120;
export const KEY_FLASH_TTL_MS = 500;
export const KEY_READY_HOLD_MS = 440;
export const KEY_STRIKE_ARC_MS = 55;
export const MOUSE_GRIP_HOLD_MS = 450;
export const MOUSE_PULSE_HOLD_MS = 180;
export const MOUSE_GRIP_ARC_SEC = 0.12;
export const SLEEP_IDLE_MS = 25_000;
export const SCROLL_COALESCE_MS = 1000;
export const BUBBLE_WHEEL_TTL_MS = 1000;
export const BUBBLE_KEY_TTL_MS = 1150;
export const BUBBLE_MAX_COUNT = 7;

// Legacy alias normalization (accepts any custom character id; maps legacy "tangerine" -> "huangzongzi")
export function normalizeBreed(raw: string | undefined | null): BreedKey {
  if (typeof raw !== "string") return DEFAULT_BREED;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_BREED;
  if (trimmed === "tangerine") return "huangzongzi";
  return trimmed;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function lerpTuple(
  a: readonly [number, number],
  b: readonly [number, number],
  t: number,
): [number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function unitProgress(t: number, t0: number, t1: number): number {
  if (t1 <= t0) return t >= t1 ? 1 : 0;
  return clamp((t - t0) / (t1 - t0), 0, 1);
}

export function smoothstep(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c);
}

export function expAlpha(lambda: number, dt: number): number {
  return 1 - Math.exp(-lambda * dt);
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function lerpColor(hexA: string, hexB: string, t: number): string {
  const u = clamp(t, 0, 1);
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const b = Math.round(b1 + (b2 - b1) * u);
  return `rgb(${r}, ${g}, ${b})`;
}

// Midpoint cubic Bezier subdivision
export function subdivideCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
): [
  [Point2D, Point2D, Point2D],
  [Point2D, Point2D, Point2D],
] {
  const mid = (a: Point2D, b: Point2D): Point2D => ({
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
  });
  const m01 = mid(p0, p1);
  const m12 = mid(p1, p2);
  const m23 = mid(p2, p3);
  const q0 = mid(m01, m12);
  const q1 = mid(m12, m23);
  const center = mid(q0, q1);
  return [
    [m01, q0, center],
    [q1, m23, p3],
  ];
}

// Rounded polygon helper
export function buildRoundedPolygon(pts: readonly Point2D[], radius: number): Path2D {
  const path = new Path2D();
  const n = pts.length;
  if (n === 0) return path;
  const last = pts[n - 1];
  const first = pts[0];
  path.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
  for (let i = 0; i < n; i++) {
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    path.arcTo(curr.x, curr.y, (curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5, radius);
  }
  path.closePath();
  return path;
}

export function buildRoundedRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): Path2D {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  const path = new Path2D();
  path.moveTo(x + radius, y);
  path.arcTo(x + w, y, x + w, y + h, radius);
  path.arcTo(x + w, y + h, x, y + h, radius);
  path.arcTo(x, y + h, x, y, radius);
  path.arcTo(x, y, x + w, y, radius);
  path.closePath();
  return path;
}
