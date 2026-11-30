import {
  DESK_RECT,
  KEYBOARD_THICKNESS,
  KEY_FLASH_MS,
  buildRoundedPolygon,
  buildRoundedRect,
} from "./constants";
import { KEYCAPS } from "./keymap";
import { projectDesk, projectQuad, unprojectDesk } from "./projection";
import type { Point2D, PoseState } from "./types";

// Precomputed static keyboard chassis paths (§B.7.1)
const KB_TOP_PTS = projectQuad(
  DESK_RECT.x,
  DESK_RECT.y,
  DESK_RECT.width,
  DESK_RECT.height,
  KEYBOARD_THICKNESS,
);
const KB_BOT_PTS = projectQuad(
  DESK_RECT.x,
  DESK_RECT.y,
  DESK_RECT.width,
  DESK_RECT.height,
  0,
);
const KB_SKIRT_PATH = buildRoundedPolygon(
  [
    KB_TOP_PTS[0],
    KB_TOP_PTS[1],
    KB_TOP_PTS[2],
    KB_BOT_PTS[2],
    KB_BOT_PTS[3],
    KB_TOP_PTS[3],
  ],
  3.1,
);
const KB_TOP_PATH = buildRoundedPolygon(KB_TOP_PTS, 3.1);
const KB_PLATE_PATH = buildRoundedPolygon(
  projectQuad(
    DESK_RECT.x + 5,
    DESK_RECT.y + 4,
    DESK_RECT.width - 10,
    DESK_RECT.height - 9,
    KEYBOARD_THICKNESS,
  ),
  2.0,
);

interface KeycapGeometryCache {
  code: string;
  label: string;
  height: number;
  accent: boolean;
  upSkirt: Path2D;
  upFront: Path2D;
  upTop: Path2D;
  upCenter: Point2D;
  upU: Point2D;
  upD: Point2D;
  dnSkirt: Path2D;
  dnFront: Path2D;
  dnTop: Path2D;
  dnCenter: Point2D;
  dnU: Point2D;
  dnD: Point2D;
}

function buildKeycapPaths(
  x: number,
  y: number,
  w: number,
  h: number,
  zTop: number,
): {
  skirt: Path2D;
  front: Path2D;
  top: Path2D;
  center: Point2D;
  u: Point2D;
  d: Point2D;
} {
  const s = 1.15;
  const o = Math.min(1.05, h * 0.12);
  const b = projectQuad(x, y, w, h, KEYBOARD_THICKNESS);
  const t = projectQuad(x + s, y + o, w - 2 * s, h - 2 * o, zTop);

  const skirt = buildRoundedPolygon([t[0], t[1], b[1], b[2], b[3], b[0]], 0.75);
  const front = buildRoundedPolygon([t[3], t[2], b[2], b[3]], 0.55);
  const top = buildRoundedPolygon(t, 0.85);

  const cx = x + w * 0.5;
  const cy = y + h * 0.5;
  return {
    skirt,
    front,
    top,
    center: projectDesk(cx, cy, zTop),
    u: projectDesk(cx + 1, cy, zTop),
    d: projectDesk(cx, cy + 1, zTop),
  };
}

// Precompute both up (z=11.8) and down (z=9.9) Path2Ds for all 64 keys for near-zero idle CPU
const KEYCAP_CACHE: readonly KeycapGeometryCache[] = KEYCAPS.map((k) => {
  const up = buildKeycapPaths(k.x, k.y, k.width, k.height, 11.8);
  const dn = buildKeycapPaths(k.x, k.y, k.width, k.height, 9.9);
  return {
    code: k.code,
    label: k.label,
    height: k.height,
    accent: k.code === "Escape" || k.code === "Enter",
    upSkirt: up.skirt,
    upFront: up.front,
    upTop: up.top,
    upCenter: up.center,
    upU: up.u,
    upD: up.d,
    dnSkirt: dn.skirt,
    dnFront: dn.front,
    dnTop: dn.top,
    dnCenter: dn.center,
    dnU: dn.u,
    dnD: dn.d,
  };
});

// §B.7.1 Keyboard & 64 keycaps renderer (`Zn`)
export function drawKeyboard(
  ctx: CanvasRenderingContext2D,
  pose: PoseState,
  showKeyLabels: boolean,
  nowMs: number,
): void {
  // Chassis skirt & top
  ctx.fillStyle = "#232226";
  ctx.fill(KB_SKIRT_PATH);
  ctx.fillStyle = "#39373b";
  ctx.fill(KB_TOP_PATH);

  // Switch plate
  ctx.fillStyle = "#aba69d";
  ctx.fill(KB_PLATE_PATH);

  const allowHighlight = !pose.privacy && !pose.paused;

  for (const key of KEYCAP_CACHE) {
    const flashAt = pose.flashes.get(key.code);
    const active =
      allowHighlight &&
      (pose.pressed.has(key.code) ||
        (flashAt !== undefined && nowMs - flashAt < KEY_FLASH_MS));

    let skirtColor: string;
    let frontColor: string;
    let topColor: string;
    if (active) {
      skirtColor = "#b6c36b";
      frontColor = "#98a454";
      topColor = "#d8ea82";
    } else if (key.accent) {
      skirtColor = "#d8a358";
      frontColor = "#b88948";
      topColor = "#f6bf60";
    } else {
      skirtColor = "#d3cdbf";
      frontColor = "#b7b0a4";
      topColor = "#faf8f1";
    }

    ctx.fillStyle = skirtColor;
    ctx.fill(active ? key.dnSkirt : key.upSkirt);

    ctx.fillStyle = frontColor;
    ctx.fill(active ? key.dnFront : key.upFront);

    ctx.fillStyle = topColor;
    ctx.fill(active ? key.dnTop : key.upTop);

    // §E.1 Keycap surface legends (`showKeyLabels`) — rendered even in privacy/paused
    if (showKeyLabels && key.label) {
      const h = active ? key.dnCenter : key.upCenter;
      const u = active ? key.dnU : key.upU;
      const d = active ? key.dnD : key.upD;
      ctx.save();
      ctx.transform(h.x - u.x, h.y - u.y, h.x - d.x, h.y - d.y, h.x, h.y);
      ctx.fillStyle = "#5c5752";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font =
        key.height < 6
          ? "4px -apple-system, sans-serif"
          : "6px -apple-system, sans-serif";
      ctx.fillText(key.label, 0, 0);
      ctx.restore();
    }
  }
}

// §B.7.2 Mouse peripheral renderer (`jn`)
export function drawMouse(
  ctx: CanvasRenderingContext2D,
  pose: PoseState,
  nowMs: number,
): void {
  const s = unprojectDesk(pose.mouse.x, pose.mouse.y + 7);
  const o = (dx: number, dy: number, dz = 0): Point2D =>
    projectDesk(s.x + dx, s.y + dy, dz);

  const r = o(0, -23, 10);
  const l = o(0, 27, 3);

  // Outer symmetric 6-cubic shell path `a`
  const shell = new Path2D();
  shell.moveTo(r.x, r.y);
  const r1a = o(12, -23, 11);
  const r1b = o(21, -14, 11);
  const r1c = o(21, -1, 8);
  shell.bezierCurveTo(r1a.x, r1a.y, r1b.x, r1b.y, r1c.x, r1c.y);
  const r2a = o(21, 6, 7);
  const r2b = o(19, 13, 5);
  const r2c = o(17, 17, 4);
  shell.bezierCurveTo(r2a.x, r2a.y, r2b.x, r2b.y, r2c.x, r2c.y);
  const r3a = o(14, 24, 3);
  const r3b = o(7, 27, 3);
  shell.bezierCurveTo(r3a.x, r3a.y, r3b.x, r3b.y, l.x, l.y);

  const l1a = o(-7, 27, 3);
  const l1b = o(-14, 24, 3);
  const l1c = o(-17, 17, 4);
  shell.bezierCurveTo(l1a.x, l1a.y, l1b.x, l1b.y, l1c.x, l1c.y);
  const l2a = o(-19, 13, 5);
  const l2b = o(-21, 6, 7);
  const l2c = o(-21, -1, 8);
  shell.bezierCurveTo(l2a.x, l2a.y, l2b.x, l2b.y, l2c.x, l2c.y);
  const l3a = o(-21, -14, 11);
  const l3b = o(-12, -23, 11);
  shell.bezierCurveTo(l3a.x, l3a.y, l3b.x, l3b.y, r.x, r.y);
  shell.closePath();

  // 1. Base thickness offset (0, +2.7)
  ctx.save();
  ctx.translate(0, 2.7);
  ctx.fillStyle = "#a69e96";
  ctx.fill(shell);
  ctx.strokeStyle = "#625d5b";
  ctx.lineWidth = 1.1;
  ctx.stroke(shell);
  ctx.restore();

  // 2. Shell main radial gradient
  const h = o(-8, -12, 12);
  const gradRadius = Math.max(2, l.y - r.y);
  const shellGrad = ctx.createRadialGradient(h.x, h.y, 1, h.x, h.y, gradRadius);
  shellGrad.addColorStop(0, "#fffdf6");
  shellGrad.addColorStop(0.55, "#f5f1e8");
  shellGrad.addColorStop(1, "#dad4ca");
  ctx.fillStyle = shellGrad;
  ctx.fill(shell);

  // 3. Clipped buttons, seams & scroll wheel
  const allowHighlight = !pose.privacy && !pose.paused;
  const isButtonActive = (code: string): boolean => {
    if (!allowHighlight) return false;
    const flash = pose.flashes.get(code);
    return pose.buttons.has(code) || (flash !== undefined && nowMs - flash < KEY_FLASH_MS);
  };

  ctx.save();
  ctx.clip(shell);

  const c = o(0, 0, 10);
  const mid1 = o(0, 8, 10);
  const mid2 = o(0, 20, 5);

  // MouseLeft is on b = +1 side, MouseRight on b = -1 side (facing the cat)
  const buttonSpecs: Array<{ b: 1 | -1; code: string }> = [
    { b: 1, code: "MouseLeft" },
    { b: -1, code: "MouseRight" },
  ];

  for (const { b, code } of buttonSpecs) {
    const s1 = o(b * 6, 0, 10);
    const s2 = o(b * 13, 3, 8);
    const s3 = o(b * 24, 4, 6);
    const edgeA = o(b * 26, 32, 0);
    const edgeB = o(0, 32, 0);

    const btnPath = new Path2D();
    btnPath.moveTo(c.x, c.y);
    btnPath.bezierCurveTo(s1.x, s1.y, s2.x, s2.y, s3.x, s3.y);
    btnPath.lineTo(edgeA.x, edgeA.y);
    btnPath.lineTo(edgeB.x, edgeB.y);
    btnPath.lineTo(l.x, l.y);
    btnPath.bezierCurveTo(mid2.x, mid2.y, mid1.x, mid1.y, c.x, c.y);
    btnPath.closePath();

    ctx.fillStyle = isButtonActive(code)
      ? "#d8e58e"
      : "rgba(255, 253, 247, 0.38)";
    ctx.fill(btnPath);

    // Horizontal button seam
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.bezierCurveTo(s1.x, s1.y, s2.x, s2.y, s3.x, s3.y);
    ctx.strokeStyle = "#cec7bb";
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // Center button divider seam
  ctx.beginPath();
  ctx.moveTo(c.x, c.y);
  ctx.bezierCurveTo(mid1.x, mid1.y, mid2.x, mid2.y, l.x, l.y);
  ctx.strokeStyle = "#b6aea3";
  ctx.lineWidth = 1.05;
  ctx.stroke();

  // 4. Scroll wheel
  const p = o(0, 15, 7.5);
  const g = o(0, 18, 6.5);
  const wheelAngle = Math.atan2(p.x - g.x, g.y - p.y);
  const wheelScale = Math.max(0.2, o(1, 15, 7.5).x - p.x);
  const wheelActive =
    isButtonActive("MouseMiddle") ||
    isButtonActive("WheelUp") ||
    isButtonActive("WheelDown");

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(wheelAngle);
  ctx.scale(wheelScale, wheelScale);

  ctx.fillStyle = "#756b60";
  ctx.fill(buildRoundedRect(-3, -5.2, 6, 10.4, 3));

  ctx.fillStyle = wheelActive ? "#b58a3d" : "#e0b56b";
  ctx.fill(buildRoundedRect(-2.05, -4.45, 4.1, 8.4, 2.05));

  ctx.beginPath();
  ctx.moveTo(-1.2, -0.7);
  ctx.lineTo(1.2, -0.7);
  ctx.strokeStyle = "#a17e4f";
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.restore();
  ctx.restore();

  // 5. Outer shell contour stroke
  ctx.strokeStyle = "#7d766e";
  ctx.lineWidth = 0.95;
  ctx.stroke(shell);
}
