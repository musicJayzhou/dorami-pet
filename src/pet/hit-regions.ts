import type { CharacterEarFeature, HitRegion } from "../../shared/types";
import type { ResolvedCharacter, SkeletonTopology } from "./character";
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

export interface EarGeomOptions {
  ears?: CharacterEarFeature;
  earLength?: number;
  earWidth?: number;
  skeleton?: SkeletonTopology;
  headWidth?: number;
  headHeight?: number;
}

// Ear geometry helper — shared between head renderer and hit regions
export function computeEarGeometry(
  project: (x: number, y: number, z: number) => [number, number],
  side: -1 | 1,
  earTwitch: number,
  sideBlend = 0,
  opts: EarGeomOptions = {},
): EarGeometry {
  const earType: CharacterEarFeature = opts.ears ?? "pointed";
  const earLen = clamp(opts.earLength ?? 1.0, 0.4, 1.8);
  const earWid = clamp(opts.earWidth ?? 1.0, 0.65, 1.4);
  const isCanine = opts.skeleton === "canine";
  const hw = opts.headWidth ?? 1.0;
  const hh = opts.headHeight ?? 1.0;

  const point = (r: number, l: number, h = 0): [number, number] => {
    const u = Math.max(0, (-36 - l) / 23) * earTwitch;
    const d = -5 - (r - 34) * 0.5 + (l + 28) * 0.22 + h;
    return project((side * r + 0.38 * u) * hw, l * hh, d - side * 0.4 * u);
  };

  // Scale ear height above base line y = -28 and width around ear center r = 32
  const earPt = (rBase: number, lBase: number, h = 0): [number, number] => {
    const r = 32 + (rBase - 32) * earWid;
    const l = -28 + (lBase - -28) * earLen;
    return point(r, l, h);
  };

  const frontTemple = project(side * 53.5 * hw, 2 * hh, -3);

  // Choose ear shape control points based on `features.ears` + `family`
  let frontOuter: [number, number];
  let frontOuterBase: [number, number];
  let frontOuterTip: [number, number];
  let frontTip: [number, number];
  let frontInnerTip: [number, number];
  let frontInnerBase: [number, number];
  let frontInner: [number, number];

  if (earType === "none") {
    frontOuter = point(47.5, -14);
    frontInner = point(16.5, -34);
    const mid: [number, number] = [
      lerp(frontOuter[0], frontInner[0], 0.5),
      lerp(frontOuter[1], frontInner[1], 0.5) - 2,
    ];
    frontOuterBase = lerpPt2(frontOuter, mid, 0.35);
    frontOuterTip = lerpPt2(frontOuter, mid, 0.7);
    frontTip = mid;
    frontInnerTip = lerpPt2(mid, frontInner, 0.3);
    frontInnerBase = lerpPt2(mid, frontInner, 0.65);
  } else if (earType === "rounded") {
    frontOuter = earPt(47, -14);
    frontOuterBase = earPt(52, -34);
    frontOuterTip = earPt(46, -50);
    frontTip = earPt(35, -54);
    frontInnerTip = earPt(24, -50);
    frontInnerBase = earPt(19, -37);
    frontInner = earPt(17, -34);
  } else if (earType === "long-upright") {
    frontOuter = earPt(46, -15);
    frontOuterBase = earPt(50, -40);
    frontOuterTip = earPt(47, -76);
    frontTip = earPt(37, -82);
    frontInnerTip = earPt(28, -75);
    frontInnerBase = earPt(21, -44);
    frontInner = earPt(17, -34);
  } else if (earType === "folded") {
    frontOuter = earPt(48, -14);
    frontOuterBase = earPt(53, -31);
    frontOuterTip = earPt(55, -43);
    frontTip = earPt(48, -45);
    frontInnerTip = earPt(33, -44);
    frontInnerBase = earPt(22, -39);
    frontInner = earPt(16.5, -34);
  } else if (earType === "floppy") {
    // Drooping soft ears hanging outward beside cheeks (canine / lop rabbit)
    frontOuter = earPt(48, -14);
    frontOuterBase = earPt(58, -16);
    frontOuterTip = earPt(64, 8);
    frontTip = earPt(57, 24);
    frontInnerTip = earPt(47, 16);
    frontInnerBase = earPt(41, -18);
    frontInner = earPt(22, -33);
  } else if (earType === "tufted") {
    frontOuter = earPt(47.5, -14);
    frontOuterBase = [
      frontOuter[0] + 0.56 * (frontOuter[0] - frontTemple[0]),
      frontOuter[1] + 0.56 * (frontOuter[1] - frontTemple[1]),
    ];
    frontOuterTip = earPt(44.5, -66);
    frontTip = earPt(41, -72);
    frontInnerTip = earPt(36.5, -65);
    frontInnerBase = earPt(21.5, -36.5);
    frontInner = earPt(16.5, -34);
  } else {
    // "pointed" — exact original feline geometry when earLen=1, earWid=1, feline;
    // slightly broader, fuller, outward-canted triangular dog ear for canine
    if (isCanine) {
      // Outward-canted, softly rounded-tip fluffy terrier ears (matching 01-front-hero.jpg)
      frontOuter = earPt(47.5, -16);
      frontOuterBase = earPt(57.0, -33);
      frontOuterTip = earPt(56.5, -58.5);
      frontTip = earPt(49.5, -63.5);
      frontInnerTip = earPt(39.0, -61.5);
      frontInnerBase = earPt(25.5, -41);
      frontInner = earPt(17.5, -34);
    } else if (earLen === 1 && earWid === 1 && hw === 1 && hh === 1) {
      frontOuter = point(47.5, -14);
      frontOuterBase = [
        frontOuter[0] + 0.56 * (frontOuter[0] - frontTemple[0]),
        frontOuter[1] + 0.56 * (frontOuter[1] - frontTemple[1]),
      ];
      frontOuterTip = point(43.5, -60.5);
      frontTip = point(40.5, -63.5);
      frontInnerTip = point(37.5, -61.5);
      frontInnerBase = point(21.5, -36.5);
      frontInner = point(16.5, -34);
    } else {
      frontOuter = earPt(47.5, -14);
      frontOuterBase = [
        frontOuter[0] + 0.56 * (frontOuter[0] - frontTemple[0]),
        frontOuter[1] + 0.56 * (frontOuter[1] - frontTemple[1]),
      ];
      frontOuterTip = earPt(43.5, -60.5);
      frontTip = earPt(40.5, -63.5);
      frontInnerTip = earPt(37.5, -61.5);
      frontInnerBase = earPt(21.5, -36.5);
      frontInner = earPt(16.5, -34);
    }
  }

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
  const sideScaleY = earType === "floppy" ? -0.45 : earLen;
  const scaleSide = (x: number, y: number): [number, number] => {
    const cy = -32;
    const ny = cy + (y - cy) * sideScaleY * hh;
    const nx = x * hw;
    return [nx, ny];
  };

  if (earType === "none") {
    return {
      temple: mix(frontTemple, isLeft ? [-46 * hw, 9 * hh] : [44 * hw, -22 * hh]),
      outer: mix(frontOuter, isLeft ? [-35 * hw, -7 * hh] : [30 * hw, -32 * hh]),
      outerBase: mix(frontOuterBase, isLeft ? [-26 * hw, -18 * hh] : [18 * hw, -35 * hh]),
      outerTip: mix(frontOuterTip, isLeft ? [-16 * hw, -26 * hh] : [8 * hw, -38 * hh]),
      tip: mix(frontTip, isLeft ? [-12 * hw, -28 * hh] : [4 * hw, -39 * hh]),
      innerTip: mix(frontInnerTip, isLeft ? [-8 * hw, -30 * hh] : [0, -40 * hh]),
      innerBase: mix(frontInnerBase, isLeft ? [-4 * hw, -31 * hh] : [-4 * hw, -41 * hh]),
      inner: mix(frontInner, isLeft ? [1 * hw, -32 * hh] : [-7 * hw, -42 * hh]),
      point,
    };
  }

  return {
    temple: mix(frontTemple, isLeft ? [-46 * hw, 9 * hh] : [44 * hw, -22 * hh]),
    outer: mix(frontOuter, isLeft ? [-35 * hw, -7 * hh] : [30 * hw, -32 * hh]),
    outerBase: mix(frontOuterBase, scaleSide(isLeft ? -37 : 27, isLeft ? -17 : -42)),
    outerTip: mix(frontOuterTip, scaleSide(isLeft ? -40 : 15, isLeft ? -51 : -60)),
    tip: mix(frontTip, scaleSide(isLeft ? -34 : 9, isLeft ? -55 : -62)),
    innerTip: mix(frontInnerTip, scaleSide(isLeft ? -29 : 1, isLeft ? -59 : -66)),
    innerBase: mix(frontInnerBase, scaleSide(isLeft ? -10 : -4, isLeft ? -43 : -52)),
    inner: mix(frontInner, isLeft ? [1 * hw, -32 * hh] : [-7 * hw, -42 * hh]),
    point,
  };
}

function lerpPt2(a: readonly [number, number], b: readonly [number, number], t: number): [number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

function rotatePoint(pt: readonly [number, number], angle: number): Point2D {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: pt[0] * c - pt[1] * s,
    y: pt[0] * s + pt[1] * c,
  };
}

// Ear bounding ellipses
function buildEarEllipses(pose: PoseState, char?: ResolvedCharacter): HitEllipse[] {
  if (char && char.features.ears === "none") return [];
  const off = headOffset(pose);
  const roll = headRoll(pose);
  const proj = createHeadProjector(pose.headYaw, pose.headPitch);
  const bodyH = char ? char.proportions.bodyHeight : 1.0;
  const headScale = char ? char.proportions.headToBodyRatio : 1.0;
  const pivotX = 231 + off.x;
  const pivotY = 330 - (330 - 126) * bodyH + off.y + pose.breath;

  const opts: EarGeomOptions = char
    ? {
        ears: char.features.ears,
        earLength: char.proportions.earLength,
        earWidth: char.proportions.earWidth,
        skeleton: char.skeleton,
        headWidth: char.proportions.headWidth,
        headHeight: char.proportions.headHeight,
      }
    : {};

  const makeEar = (side: -1 | 1, twitch: number): HitEllipse => {
    const ear = computeEarGeometry(proj.project, side, twitch, 0, opts);
    const tip = rotatePoint([ear.tip[0] * headScale, ear.tip[1] * headScale], roll);
    const outer = rotatePoint([ear.outer[0] * headScale, ear.outer[1] * headScale], roll);
    const inner = rotatePoint([ear.inner[0] * headScale, ear.inner[1] * headScale], roll);
    const minY = Math.min(tip.y, outer.y, inner.y);
    const maxY = Math.max(tip.y, outer.y, inner.y);
    const w = Math.max(14, Math.abs(outer.x - inner.x) + 4);
    const h = Math.max(12, maxY - minY + 5);
    const cx = (tip.x + (outer.x + inner.x) * 0.5) * 0.5;
    return {
      kind: "ellipse",
      x: pivotX + cx - w * 0.5,
      y: pivotY + minY - 1,
      width: w,
      height: h,
    };
  };

  return [makeEar(-1, pose.earLeft), makeEar(1, pose.earRight)];
}

// Seated character bounding ellipses (proportion-aware)
export function buildSeatedCatEllipses(pose: PoseState, char?: ResolvedCharacter): HitEllipse[] {
  const off = headOffset(pose);
  const headScale = char ? char.proportions.headToBodyRatio : 1.0;
  const hw = (char ? char.proportions.headWidth : 1.0) * headScale;
  const hh = (char ? char.proportions.headHeight : 1.0) * headScale;
  const chestW =
    (char ? char.proportions.chestWidth : 1.0) * (char?.skeleton === "canine" ? 1.13 : 1.0);
  const bodyH = char ? char.proportions.bodyHeight : 1.0;
  const tailLen = char ? (char.features.tail === "none" ? 0 : char.proportions.tailLength) : 1.0;
  const tailThick = char ? char.proportions.tailThickness : 1.0;

  const headPivotY = 330 - (330 - 127) * bodyH + off.y + pose.breath;
  const headW = 116 * hw;
  const headH = 100 * hh;
  const head: HitEllipse = {
    kind: "ellipse",
    x: 231 + off.x - headW * 0.5,
    y: headPivotY - 43 * hh,
    width: headW,
    height: headH,
  };

  const trunkBase: Array<[number, number, number, number]> = [
    [175, 154, 111, 100],
    [163, 193, 135, 108],
    [162, 239, 138, 93],
  ];
  const trunkEllipses: HitEllipse[] = trunkBase.map(([x, y, w, h]) => {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const scaledW = w * chestW;
    const scaledH = h * bodyH;
    const scaledCx = 231 + (cx - 231) * chestW;
    const scaledCy = 330 - (330 - cy) * bodyH;
    const m = spineWeight(scaledCy);
    return {
      kind: "ellipse",
      x: scaledCx - scaledW * 0.5 + pose.trunk.x * m,
      y: scaledCy - scaledH * 0.5 + (pose.trunk.y + pose.breath) * m,
      width: scaledW,
      height: scaledH,
    };
  });

  const ears = buildEarEllipses(pose, char);

  const tailEllipses: HitEllipse[] =
    tailLen <= 0.02
      ? []
      : [
          {
            kind: "ellipse",
            x: 231 + 46 * chestW,
            y: 279,
            width: 46 * tailLen,
            height: 18 * tailThick,
          },
          {
            kind: "ellipse",
            x: 231 + 46 * chestW + 34 * tailLen,
            y: 260 + pose.tail * 0.28,
            width: 30 * tailThick,
            height: 31 * tailThick,
          },
          {
            kind: "ellipse",
            x: 231 + 46 * chestW + 53 * tailLen,
            y: 243 + pose.tailTip * 0.38,
            width: 43 * tailLen,
            height: 26 * tailThick,
          },
        ];

  return [head, ...trunkEllipses, ...ears, ...tailEllipses];
}

// Petting normalized ellipse hit test
export function isPointOnCat(pt: Point2D, pose: PoseState, char?: ResolvedCharacter): boolean {
  const ellipses = buildSeatedCatEllipses(pose, char);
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

// Keyboard 6 perspective strip rects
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

// Dynamic standing/walking cat ellipses during handover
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
  char?: ResolvedCharacter,
): SceneHitShape[] {
  const shapes: SceneHitShape[] = [];

  if (handover && handover.playing) {
    const cats = [handover.resident, handover.visitor].filter(
      (c): c is HandoverCatState => c !== null,
    );
    for (const cat of cats) {
      if (cat.stand <= 0.01) {
        for (const e of buildSeatedCatEllipses(pose, char)) {
          const clipped = clipEllipseHorizontally(e, handover.leftEdge, handover.rightEdge);
          if (clipped) shapes.push(clipped);
        }
      } else {
        shapes.push(...buildStandingCatEllipses(cat, handover.leftEdge, handover.rightEdge));
      }
    }
  } else {
    shapes.push(...buildSeatedCatEllipses(pose, char));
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

// 14-dimensional quantized pose signature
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

// Single-slot coalescing + JSON diff dedup pusher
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
    char?: ResolvedCharacter,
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
        const sig = `${char?.id ?? ""}|${computePoseSignature(pose)}`;
        if (sig !== this.lastSig) {
          this.lastSig = sig;
          shouldPush = true;
        }
      }
    }

    this.wasHandover = inHandover;
    if (!shouldPush) return;
    this.forceNext = false;

    const shapes = buildSceneHitShapes(pose, handover, char);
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
