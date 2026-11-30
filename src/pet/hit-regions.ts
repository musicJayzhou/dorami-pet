import type { HitRegion } from "../../shared/types";
import { DESK_RECT, clamp, lerp } from "./constants";
import {
  createHeadProjector,
  effectiveScale,
  headOffset,
  headRoll,
  projectDesk,
  sceneToStage,
  spineWeight,
} from "./projection";
import type {
  HandoverCatState,
  HandoverFrame,
  HitEllipse,
  HitRect,
  Point2D,
  PoseState,
  SceneHitShape,
} from "./types";

export interface EarGeometry {
  temple: [number, number];
  outer: [number, number];
  outerBase: [number, number];
  outerTip: [number, number];
  tip: [number, number];
  innerTip: [number, number];
  innerBase: [number, number];
  inner: [number, number];
  point: (r: number, l: number, h?: number) => [number, number];
}

// §B.6.1 Ear geometry helper (`Qt`) — shared between head renderer and hit regions
export function computeEarGeometry(
  project: (x: number, y: number, z: number) => [number, number],
  side: -1 | 1,
  earTwitch: number,
  sideBlend = 0,
): EarGeometry {
  const point = (r: number, l: number, h = 0): [number, number] => {
    const u = Math.max(0, (-36 - l) / 23) * earTwitch;
    const d = -5 - (r - 34) * 0.5 + (l + 28) * 0.22 + h;
    return project(side * r + 0.38 * u, l, d - side * 0.4 * u);
  };

  const frontTemple = project(side * 53.5, 2, -3);
  const frontOuter = point(47.5, -14);
  const frontOuterBase: [number, number] = [
    frontOuter[0] + 0.56 * (frontOuter[0] - frontTemple[0]),
    frontOuter[1] + 0.56 * (frontOuter[1] - frontTemple[1]),
  ];
  const frontOuterTip = point(43.5, -60.5);
  const frontTip = point(40.5, -63.5);
  const frontInnerTip = point(37.5, -61.5);
  const frontInnerBase = point(21.5, -36.5);
  const frontInner = point(16.5, -34);

  if (sideBlend <= 0) {
    return {
      temple: frontTemple,
      outer: frontOuter,
      outerBase: frontOuterBase,
      outerTip: frontOuterTip,
      tip: frontTip,
      innerTip: frontInnerTip,
      innerBase: frontInnerBase,
      inner: frontInner,
      point,
    };
  }

  const s = clamp(sideBlend, 0, 1);
  const mix = (
    a: readonly [number, number],
    b: readonly [number, number],
  ): [number, number] => [lerp(a[0], b[0], s), lerp(a[1], b[1], s)];

  const isLeft = side < 0;
  return {
    temple: mix(frontTemple, isLeft ? [-46, 9] : [44, -22]),
    outer: mix(frontOuter, isLeft ? [-35, -7] : [30, -32]),
    outerBase: mix(frontOuterBase, isLeft ? [-37, -17] : [27, -42]),
    outerTip: mix(frontOuterTip, isLeft ? [-40, -51] : [15, -60]),
    tip: mix(frontTip, isLeft ? [-34, -55] : [9, -62]),
    innerTip: mix(frontInnerTip, isLeft ? [-29, -59] : [1, -66]),
    innerBase: mix(frontInnerBase, isLeft ? [-10, -43] : [-4, -52]),
    inner: mix(frontInner, isLeft ? [1, -32] : [-7, -42]),
    point,
  };
}

function rotatePoint(pt: readonly [number, number], angle: number): Point2D {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: pt[0] * c - pt[1] * s,
    y: pt[0] * s + pt[1] * c,
  };
}

// §G.1 Ear bounding ellipses (`Ht`)
function buildEarEllipses(pose: PoseState): [HitEllipse, HitEllipse] {
  const off = headOffset(pose);
  const roll = headRoll(pose);
  const proj = createHeadProjector(pose.headYaw, pose.headPitch);
  const pivotX = 231 + off.x;
  const pivotY = 126 + off.y + pose.breath;

  const makeEar = (side: -1 | 1, twitch: number): HitEllipse => {
    const ear = computeEarGeometry(proj.project, side, twitch, 0);
    const tip = rotatePoint(ear.tip, roll);
    const outer = rotatePoint(ear.outer, roll);
    const inner = rotatePoint(ear.inner, roll);
    const w = Math.abs(outer.x - inner.x) + 2;
    const h = Math.max(12, outer.y - tip.y + 5);
    const cx = (tip.x + (outer.x + inner.x) * 0.5) * 0.5;
    return {
      kind: "ellipse",
      x: pivotX + cx - w * 0.5,
      y: pivotY + tip.y - 1,
      width: w,
      height: h,
    };
  };

  return [makeEar(-1, pose.earLeft), makeEar(1, pose.earRight)];
}

// §G.1 Seated cat 9 ellipses (`re`)
export function buildSeatedCatEllipses(pose: PoseState): HitEllipse[] {
  const off = headOffset(pose);
  const head: HitEllipse = {
    kind: "ellipse",
    x: 173 + off.x,
    y: 84 + off.y + pose.breath,
    width: 116,
    height: 100,
  };

  const trunkBase: Array<[number, number, number, number]> = [
    [175, 154, 111, 100],
    [163, 193, 135, 108],
    [162, 239, 138, 93],
  ];
  const trunkEllipses: HitEllipse[] = trunkBase.map(([x, y, w, h]) => {
    const m = spineWeight(y + h * 0.5);
    return {
      kind: "ellipse",
      x: x + pose.trunk.x * m,
      y: y + (pose.trunk.y + pose.breath) * m,
      width: w,
      height: h,
    };
  });

  const [earL, earR] = buildEarEllipses(pose);

  const tailEllipses: HitEllipse[] = [
    { kind: "ellipse", x: 277, y: 279, width: 46, height: 18 },
    { kind: "ellipse", x: 311, y: 260 + pose.tail * 0.28, width: 30, height: 31 },
    { kind: "ellipse", x: 330, y: 243 + pose.tailTip * 0.38, width: 43, height: 26 },
  ];

  return [head, ...trunkEllipses, earL, earR, ...tailEllipses];
}

// §G.2 Petting normalized ellipse hit test (`Ce` / `Kn`)
export function isPointOnCat(pt: Point2D, pose: PoseState): boolean {
  const ellipses = buildSeatedCatEllipses(pose);
  for (const e of ellipses) {
    if (e.width <= 0 || e.height <= 0) continue;
    const nx = ((pt.x - e.x) / e.width) * 2 - 1;
    const ny = ((pt.y - e.y) / e.height) * 2 - 1;
    if (nx * nx + ny * ny <= 1) {
      return true;
    }
  }
  return false;
}

// §G.1 Keyboard 6 perspective strip rects (`_n`)
const KEYBOARD_HIT_RECTS: readonly HitRect[] = (() => {
  const strips = 6;
  const bandH = DESK_RECT.height / strips;
  const rects: HitRect[] = [];
  for (let i = 0; i < strips; i++) {
    const y0 = DESK_RECT.y + i * bandH;
    const y1 = y0 + bandH;
    const corners = [
      projectDesk(DESK_RECT.x, y0, 0),
      projectDesk(DESK_RECT.x + DESK_RECT.width, y0, 0),
      projectDesk(DESK_RECT.x + DESK_RECT.width, y1, 0),
      projectDesk(DESK_RECT.x, y1, 0),
      projectDesk(DESK_RECT.x, y0, 11.8),
      projectDesk(DESK_RECT.x + DESK_RECT.width, y0, 11.8),
      projectDesk(DESK_RECT.x + DESK_RECT.width, y1, 11.8),
      projectDesk(DESK_RECT.x, y1, 11.8),
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of corners) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    rects.push({
      kind: "rect",
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    });
  }
  return rects;
})();

function clipEllipseHorizontally(
  e: HitEllipse,
  leftEdge: number,
  rightEdge: number,
): HitEllipse | null {
  const x0 = Math.max(e.x, leftEdge);
  const x1 = Math.min(e.x + e.width, rightEdge);
  if (x1 - x0 < 2) return null;
  return {
    kind: "ellipse",
    x: x0,
    y: e.y,
    width: x1 - x0,
    height: e.height,
  };
}

// §G.1 Dynamic standing/walking cat ellipses during handover (`vs`)
function buildStandingCatEllipses(
  cat: HandoverCatState,
  leftEdge: number,
  rightEdge: number,
): HitEllipse[] {
  const dir = cat.heading < 0 ? -1 : 1;
  const toScene = (lx: number, ly: number): Point2D => ({
    x: cat.x + lx * dir,
    y: cat.y + ly,
  });

  const makeCentered = (lx: number, ly: number, rx: number, ry: number): HitEllipse | null => {
    const c = toScene(lx, ly);
    return clipEllipseHorizontally(
      { kind: "ellipse", x: c.x - rx, y: c.y - ry, width: rx * 2, height: ry * 2 },
      leftEdge,
      rightEdge,
    );
  };

  const headX = lerp(0, 60, Math.abs(cat.heading)) + cat.lean * 6;
  const headY = cat.headHeightOffset + cat.crouch * 12;

  const raw: Array<HitEllipse | null> = [
    makeCentered(headX, headY, 48, 44),
    makeCentered(headX - 24, headY - 40, 12, 17),
    makeCentered(headX + 16, headY - 42, 12, 17),
    makeCentered(-12, -110 + cat.crouch * 10, 68, 46),
    makeCentered(24, -104 + cat.crouch * 10, 50, 42),
    makeCentered(-68, -48, 22, 46),
    makeCentered(-76, -8, 18, 12),
    makeCentered(36, -48, 22, 46),
    makeCentered(40, -8, 18, 12),
    makeCentered(-46, -12, 16, 12),
    makeCentered(56, -12, 16, 12),
  ];

  // Tail sample points (2 segments × 4 samples = 8 circles rx=10, ry=10)
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const tx = lerp(-67, -86, t);
    const ty = lerp(-112, -234, t) + (1 - cat.tension) * 21 * t;
    raw.push(makeCentered(tx, ty, 10, 10));
  }

  return raw.filter((item): item is HitEllipse => item !== null);
}

export function buildSceneHitShapes(
  pose: PoseState,
  handover: HandoverFrame | null,
): SceneHitShape[] {
  const shapes: SceneHitShape[] = [];

  if (handover && handover.playing) {
    const cats = [handover.resident, handover.visitor].filter(
      (c): c is HandoverCatState => c !== null,
    );
    for (const cat of cats) {
      if (cat.stand <= 0.01) {
        for (const e of buildSeatedCatEllipses(pose)) {
          const clipped = clipEllipseHorizontally(e, handover.leftEdge, handover.rightEdge);
          if (clipped) shapes.push(clipped);
        }
      } else {
        shapes.push(...buildStandingCatEllipses(cat, handover.leftEdge, handover.rightEdge));
      }
    }
  } else {
    shapes.push(...buildSeatedCatEllipses(pose));
  }

  shapes.push(...KEYBOARD_HIT_RECTS);
  shapes.push({
    kind: "ellipse",
    x: pose.mouse.x - 20,
    y: pose.mouse.y - 16,
    width: 40,
    height: 41,
  });

  return shapes;
}

export function projectHitRegionsToStage(
  shapes: readonly SceneHitShape[],
  userScale: number,
): HitRegion[] {
  const s = effectiveScale(userScale);
  return shapes.map((shape) => {
    const topLeft = sceneToStage({ x: shape.x, y: shape.y }, userScale);
    return {
      kind: shape.kind,
      x: Math.round(topLeft.x * 10) / 10,
      y: Math.round(topLeft.y * 10) / 10,
      width: Math.round(shape.width * s * 10) / 10,
      height: Math.round(shape.height * s * 10) / 10,
    };
  });
}

// §G.2 14-dimensional quantized pose signature (`mn`)
function q3(v: number): number {
  return Math.round(v / 3) * 3;
}

export function computePoseSignature(pose: PoseState): string {
  const off = headOffset(pose);
  const roll = headRoll(pose);
  return [
    Math.round(pose.mouse.x),
    Math.round(pose.mouse.y),
    q3(pose.tail),
    q3(pose.tailTip),
    q3(off.x),
    q3(off.y),
    q3(pose.trunk.x),
    q3(pose.trunk.y),
    Math.round(pose.headYaw * 16),
    Math.round(pose.headPitch * 20),
    Math.round(roll * 45),
    q3(pose.earLeft),
    q3(pose.earRight),
    Math.round(pose.breath),
  ].join(",");
}

// §G.2 Single-slot coalescing + JSON diff dedup pusher (`wn`)
export class HitRegionSyncer {
  private lastSig = "";
  private lastJson = "";
  private lastHandoverPushMs = 0;
  private wasHandover = false;
  private inFlight = false;
  private pending: HitRegion[] | null = null;
  private forceNext = true;

  constructor(private readonly pushFn: (regions: HitRegion[]) => Promise<void>) {}

  invalidate(): void {
    this.forceNext = true;
  }

  update(
    nowMs: number,
    pose: PoseState,
    handover: HandoverFrame | null,
    userScale: number,
  ): void {
    const inHandover = Boolean(handover && handover.playing);
    let shouldPush = this.forceNext;

    if (inHandover) {
      if (nowMs - this.lastHandoverPushMs >= 33) {
        shouldPush = true;
        this.lastHandoverPushMs = nowMs;
      }
    } else {
      if (this.wasHandover) {
        shouldPush = true;
      } else {
        const sig = computePoseSignature(pose);
        if (sig !== this.lastSig) {
          this.lastSig = sig;
          shouldPush = true;
        }
      }
    }

    this.wasHandover = inHandover;
    if (!shouldPush) return;
    this.forceNext = false;

    const shapes = buildSceneHitShapes(pose, handover);
    const regions = projectHitRegionsToStage(shapes, userScale);
    const json = JSON.stringify(regions);
    if (json === this.lastJson) return;

    this.enqueue(regions, json);
  }

  private enqueue(regions: HitRegion[], json: string): void {
    if (this.inFlight) {
      this.pending = regions;
      return;
    }
    this.send(regions, json);
  }

  private send(regions: HitRegion[], json: string): void {
    this.inFlight = true;
    this.pushFn(regions)
      .then(() => {
        this.lastJson = json;
      })
      .catch(() => {
        // Ignore transient IPC errors
      })
      .finally(() => {
        this.inFlight = false;
        if (this.pending) {
          const next = this.pending;
          this.pending = null;
          const nextJson = JSON.stringify(next);
          if (nextJson !== this.lastJson) {
            this.send(next, nextJson);
          }
        }
      });
  }
}
