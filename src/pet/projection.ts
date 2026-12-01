import type { ResolvedCharacter } from "./character";
import {
  ANCHOR_X,
  ANCHOR_Y,
  BASE_SCALE,
  DESK_FOCAL,
  DESK_RECT,
  DESK_TOP_Y,
  DESK_VANISH_X,
  DESK_Y_SCALE,
  PAW_REST,
  clamp,
  lerp,
  lerpPoint,
} from "./constants";
import type { Point2D, PoseState, Side } from "./types";

// Stage CSS <-> Scene logical coordinate conversions
export function effectiveScale(userScale: number): number {
  return clamp(userScale || 1, 0.4, 1.4) * BASE_SCALE;
}

export function sceneToStage(p: Point2D, userScale: number): Point2D {
  const s = effectiveScale(userScale);
  return {
    x: (p.x - ANCHOR_X) * s + ANCHOR_X,
    y: (p.y - ANCHOR_Y) * s + ANCHOR_Y,
  };
}

export function stageToScene(p: Point2D, userScale: number): Point2D {
  const s = effectiveScale(userScale);
  return {
    x: (p.x - ANCHOR_X) / s + ANCHOR_X,
    y: (p.y - ANCHOR_Y) / s + ANCHOR_Y,
  };
}

// Desk perspective projection helpers
export function projectDesk(x: number, y: number, z = 0): Point2D {
  const s = DESK_FOCAL / (923 - y);
  return {
    x: DESK_VANISH_X + (x - DESK_VANISH_X) * s,
    y: DESK_TOP_Y + (y - DESK_RECT.y) * DESK_Y_SCALE * s - z * s,
  };
}

export function unprojectDesk(px: number, py: number): Point2D {
  const e = py - DESK_TOP_Y;
  const y = DESK_RECT.y + (592 * e) / (353.6 + e);
  const x = DESK_VANISH_X + ((px - DESK_VANISH_X) * (923 - y)) / DESK_FOCAL;
  return { x, y };
}

export function projectQuad(
  x: number,
  y: number,
  w: number,
  h: number,
  z = 0,
): [Point2D, Point2D, Point2D, Point2D] {
  return [
    projectDesk(x, y, z),
    projectDesk(x + w, y, z),
    projectDesk(x + w, y + h, z),
    projectDesk(x, y + h, z),
  ];
}

// Spine deformation weight, head translation, and head roll
export function spineWeight(y: number): number {
  const e = clamp((312 - y) / 186, 0, 1);
  return e * (0.8 + 0.2 * e);
}

export function headOffset(pose: Pick<PoseState, "headLean" | "turn" | "gaze">): Point2D {
  return {
    x: pose.headLean.x + pose.turn * 1.35,
    y: pose.headLean.y + pose.gaze.y * 0.65,
  };
}

export function headRoll(pose: Pick<PoseState, "turn" | "headLean">): number {
  return pose.turn * 0.008 + pose.headLean.x * 0.00035;
}

export interface HeadProjector {
  cy: number;
  sy: number;
  cp: number;
  sp: number;
  a: number;
  project(x: number, y: number, z: number): [number, number];
  contour(x: number, y: number, z: number): [number, number];
  crownControl: [number, number];
}

// Pseudo-3D head projector
export function createHeadProjector(yaw: number, pitch: number): HeadProjector {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const a = Math.hypot(cy, 0.76 * sy);

  const project = (x: number, y: number, z: number): [number, number] => [
    x * cy + z * sy,
    y * cp + (z * cy - x * sy) * sp,
  ];

  const contour = (x: number, y: number, z: number): [number, number] => [
    x * a + z * sy,
    y * cp + (z * cy - x * sy) * sp,
  ];

  return {
    cy,
    sy,
    cp,
    sp,
    a,
    project,
    contour,
    crownControl: contour(0, -38, -9),
  };
}

// Shoulder anchor (scales with character chestWidth, bodyHeight & family topology)
export function shoulderAnchor(
  pose: PoseState,
  side: Side,
  char?: ResolvedCharacter,
): Point2D {
  const isCanine = char?.skeleton === "canine";
  const chestScale = char
    ? char.proportions.chestWidth * (isCanine ? 1.12 : 1.0)
    : 1.0;
  const bodyHeight = char ? char.proportions.bodyHeight : 1.0;
  // Canine sits upright with vertical supporting forelegs & lifted chest shoulders
  const baseX = isCanine
    ? 231 + (side === "left" ? -25.5 : 26.5) * (0.7 + 0.3 * chestScale)
    : 231 + (side === "left" ? -31 : 34) * chestScale;
  const baseY = 330 - (330 - (isCanine ? 198 : 211)) * bodyHeight;
  const m = spineWeight(baseY);
  return {
    x: baseX + pose.trunk.x * m,
    y: baseY + (pose.trunk.y + pose.breath) * m,
  };
}

// Paw hover / rest target
export function pawHoverTarget(pose: PoseState, side: Side): Point2D {
  const rest = PAW_REST[side];
  const m = spineWeight(257);
  const ready: Point2D = {
    x: rest.x + (side === "left" ? 5 : 1) + pose.trunk.x * m,
    y: 258 + pose.trunk.y * m,
  };
  return lerpPoint(rest, ready, pose.keyboardReady);
}

// Elbow control point
export function elbowControl(
  pose: PoseState,
  side: Side,
  char?: ResolvedCharacter,
): {
  start: Point2D;
  ctrl: Point2D;
  paw: Point2D;
  grip: number;
} {
  const isCanine = char?.skeleton === "canine";
  const start = shoulderAnchor(pose, side, char);
  const rawPaw: Point2D = side === "left" ? pose.left : pose.right;
  const restY = PAW_REST[side].y;
  const o = pose.keyboardReady * clamp((restY - rawPaw.y) / 48, 0, 1);

  // When seated idle (not typing or gripping mouse), align canine paw vertically under shoulder
  const idleWeight = isCanine
    ? clamp(1 - Math.max(pose.keyboardReady, side === "left" ? pose.mouseReach : 0), 0, 1)
    : 0;
  const paw: Point2D =
    idleWeight > 0.001
      ? { x: lerp(rawPaw.x, start.x, idleWeight), y: rawPaw.y }
      : rawPaw;

  const baseBowX = isCanine ? lerp(4, 1.0, idleWeight) : 4;
  const baseBowY = isCanine ? lerp(9, 2.5, idleWeight) : 9;
  let ctrl: Point2D = {
    x: (start.x + paw.x) * 0.5 + (side === "left" ? -1 : 1) * (baseBowX + 20 * o),
    y: (start.y + paw.y) * 0.5 + baseBowY + 27 * o,
  };

  let grip = 0;
  if (side === "left") {
    grip =
      Math.min(1, pose.mouseReach / 0.85) *
      clamp((start.x - paw.x - 8) / 42, 0, 1);
    if (grip > 0) {
      const r = start.x - paw.x;
      const l = start.y - paw.y;
      const h = Math.hypot(r, l);
      if (h > 1e-4) {
        const u = 0.13 * Math.sqrt(Math.max(0, 98 * 98 - (h * 0.5) * (h * 0.5)));
        const bow: Point2D = {
          x: (start.x + paw.x) * 0.5 + 2 * (l / h) * u,
          y: (start.y + paw.y) * 0.5 - 2 * (r / h) * u,
        };
        ctrl = {
          x: lerp(ctrl.x, bow.x, grip),
          y: lerp(ctrl.y, bow.y, grip),
        };
      }
    }
  }

  return { start, ctrl, paw, grip };
}
