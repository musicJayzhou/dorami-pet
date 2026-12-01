import type { PatternPatch } from "../../shared/types";
import { blendHex, type ResolvedCharacter } from "./character";
import {
  clamp,
  lerp,
  lerpColor,
  lerpPoint,
  smoothstep,
  subdivideCubic,
} from "./constants";
import { computeEarGeometry, type EarGeomOptions, type EarGeometry } from "./hit-regions";
import {
  createHeadProjector,
  elbowControl,
  headOffset,
  headRoll,
  spineWeight,
} from "./projection";
import type { HowlRenderState, Point2D, PoseState, Side } from "./types";

// Cubic Bezier point sampler for tail rings
function evalCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

export function strokeCubicBand(
  ctx: CanvasRenderingContext2D,
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  tStart: number,
  tEnd: number,
  color: string,
  lineWidth: number,
): void {
  const steps = 8;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = lerp(tStart, tEnd, i / steps);
    const pt = evalCubic(p0, p1, p2, p3, t);
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  }
  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.restore();
}

function evalCubicTangent(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  const dx =
    3 * mt * mt * (p1.x - p0.x) +
    6 * mt * t * (p2.x - p1.x) +
    3 * t * t * (p3.x - p2.x);
  const dy =
    3 * mt * mt * (p1.y - p0.y) +
    6 * mt * t * (p2.y - p1.y) +
    3 * t * t * (p3.y - p2.y);
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function buildTaperedTailPath(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  q1: Point2D,
  q2: Point2D,
  q3: Point2D,
  baseRadius: number,
  tipRadius: number,
  fluffyWave = 0,
): Path2D {
  const segSteps = 14;
  const samples: Array<{ pt: Point2D; nx: number; ny: number; r: number }> = [];

  for (let seg = 0; seg < 2; seg++) {
    const a = seg === 0 ? p0 : p3;
    const b = seg === 0 ? p1 : q1;
    const c = seg === 0 ? p2 : q2;
    const d = seg === 0 ? p3 : q3;
    const startIdx = seg === 0 ? 0 : 1;
    for (let i = startIdx; i <= segSteps; i++) {
      const localT = i / segSteps;
      const u = (seg * segSteps + i) / (2 * segSteps);
      const pt = evalCubic(a, b, c, d, localT);
      const tan = evalCubicTangent(a, b, c, d, localT);
      let r = lerp(baseRadius, tipRadius, smoothstep(u));
      if (fluffyWave > 0) {
        r *= 1 + fluffyWave * Math.sin(u * Math.PI) * (0.28 + 0.14 * Math.sin(u * Math.PI * 5));
      }
      samples.push({ pt, nx: -tan.y, ny: tan.x, r });
    }
  }

  const path = new Path2D();
  const first = samples[0];
  const last = samples[samples.length - 1];
  path.moveTo(first.pt.x + first.nx * first.r, first.pt.y + first.ny * first.r);
  for (let i = 1; i < samples.length; i++) {
    const s = samples[i];
    path.lineTo(s.pt.x + s.nx * s.r, s.pt.y + s.ny * s.r);
  }
  const tipAngle = Math.atan2(last.ny, last.nx);
  path.arc(last.pt.x, last.pt.y, last.r, tipAngle, tipAngle + Math.PI, true);
  for (let i = samples.length - 2; i >= 0; i--) {
    const s = samples[i];
    path.lineTo(s.pt.x - s.nx * s.r, s.pt.y - s.ny * s.r);
  }
  path.closePath();
  return path;
}

function resolvePatchColor(char: ResolvedCharacter, slot: PatternPatch["colorSlot"]): string {
  if (slot === "belly") return char.palette.belly;
  if (slot === "secondaryBody") return char.palette.secondaryBody;
  return char.palette.pattern;
}

// Effective torso width factor (canine has lean athletic terrier torso with clear waist taper)
export function effectiveChestWidth(char: ResolvedCharacter): number {
  return char.proportions.chestWidth * (char.skeleton === "canine" ? 0.88 : 1.0);
}

// Seated tail — driven by features.tail, proportions.tailLength/tailThickness, palette & pattern
export function drawSeatedTail(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  pose: PoseState,
): void {
  const { features, proportions, palette, pattern } = char;
  const tailLen = proportions.tailLength;
  if (features.tail === "none" || tailLen <= 0.01) return;

  const s = pose.tail * 0.28;
  const o = pose.tailTip * 0.38;
  const chestW = effectiveChestWidth(char);
  const rootX = 231 + (282 - 231) * chestW;
  const rootY = 288;
  const thick = proportions.tailThickness;

  const baseFill =
    pattern.type === "pointed" && pattern.regions.has("tail")
      ? palette.pattern
      : palette.body;

  // Short rounded bob tail (Corgi / rabbit / bobtail cat)
  if (features.tail === "bob") {
    const rx = (16 + 10 * tailLen) * thick * 0.72;
    const ry = (14 + 8 * tailLen) * thick * 0.72;
    const cx = rootX + rx * 0.55;
    const cy = rootY - 6 + s * 0.45;
    const bobPath = new Path2D();
    bobPath.ellipse(cx, cy, rx, ry, -0.25, 0, Math.PI * 2);
    ctx.save();
    ctx.fillStyle = baseFill;
    ctx.fill(bobPath);
    if (pattern.regions.has("tail") && palette.tailTip !== palette.body) {
      ctx.save();
      ctx.clip(bobPath);
      ctx.fillStyle = palette.tailTip;
      ctx.beginPath();
      ctx.arc(cx + rx * 0.35, cy - ry * 0.15, rx * 0.58, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.1;
    ctx.stroke(bobPath);
    ctx.restore();
    return;
  }

  // Compute tail spine control points according to tail feature module
  let p0: Point2D;
  let p1: Point2D;
  let p2: Point2D;
  let p3: Point2D;
  let q1: Point2D;
  let q2: Point2D;
  let q3: Point2D;
  let baseR = 9.2 * thick;
  let tipR = 7.0 * thick;
  let fluffyWave = 0;

  if (features.tail === "curled") {
    // Classic canine sickle / Shiba Inu curled plush tail curving up and back over the hip
    const lx = tailLen;
    p0 = { x: rootX - 2, y: rootY - 6 };
    p1 = { x: rootX + 26 * lx, y: rootY - 6 + s * 0.4 };
    p2 = { x: rootX + 46 * lx, y: rootY - 26 * lx + s * 0.7 };
    p3 = { x: rootX + 42 * lx, y: rootY - 56 * lx + s };
    q1 = { x: rootX + 38 * lx, y: rootY - 82 * lx + o * 0.7 };
    q2 = { x: rootX + 16 * lx, y: rootY - 94 * lx + o };
    q3 = { x: rootX + 4 * lx, y: rootY - 78 * lx + o };
    baseR = 11.2 * thick;
    tipR = 9.0 * thick;
    fluffyWave = 0.55;
  } else if (features.tail === "fluffy") {
    if (char.skeleton === "canine" && tailLen <= 0.45) {
      // Short upright, slightly forward-canted carrot tail tucked neatly behind lean seated hip (06-back-view.jpg)
      const lx = tailLen;
      const rx0 = rootX - 9;
      p0 = { x: rx0, y: rootY - 6 };
      p1 = { x: rx0 + 11 * lx, y: rootY - 14 * lx + s * 0.2 };
      p2 = { x: rx0 + 18 * lx, y: rootY - 36 * lx + s * 0.35 };
      p3 = { x: rx0 + 19 * lx, y: rootY - 60 * lx + s * 0.45 };
      q1 = { x: rx0 + 18 * lx, y: rootY - 84 * lx + o * 0.4 };
      q2 = { x: rx0 + 14 * lx, y: rootY - 104 * lx + o * 0.5 };
      q3 = { x: rx0 + 10 * lx, y: rootY - 118 * lx + o * 0.55 };
      baseR = 9.0 * thick;
      tipR = 4.2 * thick;
      fluffyWave = 0.3;
    } else {
      const scalePt = (x: number, y: number, dy: number): Point2D => ({
        x: rootX + (x - 282) * tailLen,
        y: rootY + (y - 288) * tailLen + dy,
      });
      p0 = { x: rootX, y: rootY };
      p1 = scalePt(305, 290, 0);
      p2 = scalePt(320, 294, s * 0.4);
      p3 = scalePt(334, 272, s);
      q1 = scalePt(345, 250, s);
      q2 = scalePt(355, 238, o);
      q3 = scalePt(370, 232, o);
      baseR = 11.0 * thick;
      tipR = 12.2 * thick;
      fluffyWave = 0.85;
    }
  } else if (features.tail === "feathered") {
    const scalePt = (x: number, y: number, dy: number): Point2D => ({
      x: rootX + (x - 282) * tailLen,
      y: rootY + (y - 288) * tailLen + dy,
    });
    p0 = { x: rootX, y: rootY };
    p1 = scalePt(304, 291, 0);
    p2 = scalePt(322, 293, s * 0.3);
    p3 = scalePt(336, 281, s * 0.7);
    q1 = scalePt(348, 272, s);
    q2 = scalePt(358, 265, o);
    q3 = scalePt(370, 260, o);
    baseR = 7.5 * thick;
    tipR = 14.5 * thick;
  } else {
    // "tapered" — exact original coordinates when chestW=1, tailLen=1, thick=1
    const scalePt = (x: number, y: number, dy: number): Point2D => ({
      x: rootX + (x - 282) * tailLen,
      y: rootY + (y - 288) * tailLen + dy,
    });
    p0 = { x: rootX, y: rootY };
    p1 = scalePt(304, 290, 0);
    p2 = scalePt(315, 296, 0);
    p3 = scalePt(326, 279, s);
    q1 = scalePt(336, 261, s);
    q2 = scalePt(344, 253, o);
    q3 = scalePt(362, 248, o);
  }

  const tailPath = buildTaperedTailPath(p0, p1, p2, p3, q1, q2, q3, baseR, tipR, fluffyWave);

  ctx.save();
  ctx.fillStyle = baseFill;
  ctx.fill(tailPath);

  ctx.save();
  ctx.clip(tailPath);
  const bandW = Math.max(20, (baseR + tipR) * 1.35);

  if (pattern.type === "tabby" && pattern.regions.has("tail")) {
    const sw = clamp(pattern.stripeWidth / 0.5, 0.4, 1.8);
    const halfSpan = 0.08 * sw;
    strokeCubicBand(
      ctx,
      p3,
      q1,
      q2,
      q3,
      Math.max(0, 0.16 - halfSpan),
      Math.min(1, 0.16 + halfSpan),
      palette.pattern,
      bandW,
    );
    strokeCubicBand(
      ctx,
      p3,
      q1,
      q2,
      q3,
      Math.max(0, 0.55 - halfSpan * 1.125),
      Math.min(1, 0.55 + halfSpan * 1.125),
      palette.pattern,
      bandW,
    );
    strokeCubicBand(ctx, p3, q1, q2, q3, 0.80, 1.0, palette.tailTip, bandW);
    ctx.beginPath();
    ctx.arc(q3.x, q3.y, Math.max(9.0, tipR * 1.28), 0, Math.PI * 2);
    ctx.fillStyle = palette.tailTip;
    ctx.fill();
  } else if (
    (pattern.type === "bicolor" || pattern.type === "tuxedo" || pattern.type === "calico") &&
    pattern.regions.has("tail")
  ) {
    // Soft underside / tip light accent (e.g. Shiba / Fox cream tail underside & tip)
    const tipColor = palette.tailTip !== palette.body ? palette.tailTip : palette.belly;
    strokeCubicBand(ctx, p3, q1, q2, q3, 0.58, 1.0, tipColor, bandW);
    ctx.beginPath();
    ctx.arc(q3.x, q3.y, Math.max(9.0, tipR * 1.3), 0, Math.PI * 2);
    ctx.fillStyle = tipColor;
    ctx.fill();
  }

  // Explicit tail patches
  for (const patch of pattern.patches) {
    if (patch.region !== "tail") continue;
    const t = clamp((patch.u + 1) * 0.5, 0, 1);
    const pt = t < 0.5 ? evalCubic(p0, p1, p2, p3, t * 2) : evalCubic(p3, q1, q2, q3, (t - 0.5) * 2);
    ctx.save();
    ctx.translate(pt.x, pt.y + patch.v * 12);
    ctx.rotate(((patch.rotation ?? 0) * Math.PI) / 180);
    ctx.fillStyle = resolvePatchColor(char, patch.colorSlot);
    ctx.beginPath();
    ctx.ellipse(0, 0, patch.rx * 32, patch.ry * 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = 1.0;
  ctx.stroke(tailPath);
  ctx.restore();
}

// Hind paw cubic segments
interface HindPawSpec {
  start: Point2D;
  p1: Point2D;
  p2: Point2D;
  toe: Point2D;
  ctrl: Point2D;
  end: Point2D;
  marking: Point2D;
}

export const HIND_PAWS: Record<Side, HindPawSpec> = {
  left: {
    start: { x: 175, y: 314 },
    p1: { x: 169, y: 325 },
    p2: { x: 178, y: 333 },
    toe: { x: 188, y: 330 },
    ctrl: { x: 195, y: 329 },
    end: { x: 194, y: 322 },
    marking: { x: 183, y: 325 },
  },
  right: {
    start: { x: 265, y: 322 },
    p1: { x: 264, y: 332 },
    p2: { x: 276, y: 334 },
    toe: { x: 283, y: 327 },
    ctrl: { x: 288, y: 323 },
    end: { x: 284, y: 315 },
    marking: { x: 277, y: 325 },
  },
};

function scaleHindPaw(base: HindPawSpec, chestW: number, pawScale: number): HindPawSpec {
  if (chestW === 1 && pawScale === 1) return base;
  const anchorX = 231 + (base.marking.x - 231) * chestW;
  const anchorY = base.marking.y;
  const tx = (p: Point2D): Point2D => ({
    x: anchorX + (p.x - base.marking.x) * pawScale,
    y: anchorY + (p.y - base.marking.y) * pawScale,
  });
  return {
    start: tx(base.start),
    p1: tx(base.p1),
    p2: tx(base.p2),
    toe: tx(base.toe),
    ctrl: tx(base.ctrl),
    end: tx(base.end),
    marking: { x: anchorX, y: anchorY },
  };
}

export function hindPawCubics(paw: HindPawSpec): Array<[Point2D, Point2D, Point2D]> {
  const [c1, c2] = subdivideCubic(paw.start, paw.p1, paw.p2, paw.toe);
  const c3: [Point2D, Point2D, Point2D] = [
    lerpPoint(paw.toe, paw.ctrl, 2 / 3),
    lerpPoint(paw.end, paw.ctrl, 2 / 3),
    paw.end,
  ];
  return [c1, c2, c3];
}

// Torso bib & flank markings — shared by seated (tSide=0) and handover (tSide∈[0,1])
export function drawTorsoMarkings(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  tSide: number,
  mapPoint: (u: number, d: number) => Point2D,
): void {
  const { palette, pattern } = char;
  const mp = (
    front: readonly [number, number],
    side: readonly [number, number],
  ): Point2D => mapPoint(lerp(front[0], side[0], tSide), lerp(front[1], side[1], tSide));

  const hasBib =
    pattern.type === "tabby"
      ? pattern.regions.has("chest") || pattern.regions.has("belly")
      : (pattern.type === "bicolor" ||
          pattern.type === "tuxedo" ||
          pattern.type === "calico" ||
          pattern.type === "patched") &&
        (pattern.regions.has("chest") || pattern.regions.has("belly"));

  let bib: Path2D | null = null;
  if (hasBib) {
    bib = new Path2D();
    const bibScaleX = char.skeleton === "canine" ? 1.15 : 1.0;
    const b0 = mp([-46 * bibScaleX, -190], [64, -141]);
    const b1a = mp([-32 * bibScaleX, -155], [67, -122]);
    const b1b = mp([-16 * bibScaleX, -145], [62, -107]);
    const b1c = mp([-13 * bibScaleX, -109], [60, -98]);
    const b2a = mp([-12 * bibScaleX, -41], [58, -92]);
    const b2b = mp([-26 * bibScaleX, -18], [57, -83]);
    const b2c = mp([-38 * bibScaleX, 3], [58, -75]);
    const b3 = mp([37 * bibScaleX, 3], [80, -73]);
    const b4 = mp([13 * bibScaleX, -109], [97, -79]);
    const b5a = mp([16 * bibScaleX, -144], [106, -98]);
    const b5b = mp([48 * bibScaleX, -190], [86, -143]);

    bib.moveTo(b0.x, b0.y);
    bib.bezierCurveTo(b1a.x, b1a.y, b1b.x, b1b.y, b1c.x, b1c.y);
    bib.bezierCurveTo(b2a.x, b2a.y, b2b.x, b2b.y, b2c.x, b2c.y);
    bib.lineTo(b3.x, b3.y);
    bib.lineTo(b4.x, b4.y);
    bib.quadraticCurveTo(b5a.x, b5a.y, b5b.x, b5b.y);
    bib.closePath();

    ctx.fillStyle = palette.belly;
    ctx.fill(bib);
  }

  // Tabby flank stripes (outside bib)
  if (pattern.type === "tabby" && pattern.regions.has("back") && pattern.density > 0.05) {
    ctx.save();
    if (bib) {
      const invClip = new Path2D();
      invClip.rect(-2048, -2048, 4096, 4096);
      invClip.addPath(bib);
      ctx.clip(invClip, "evenodd");
    }

    const stripeCount = clamp(Math.round(pattern.density * 5), 1, 5);
    const widthBoost = (pattern.stripeWidth - 0.5) * 8;
    ctx.fillStyle = palette.flankPattern;
    for (const side of [-1, 1] as const) {
      for (let k = 0; k < stripeCount; k++) {
        const a = -130 + 23 * k;
        const r = -65 + 27 * k + (side + 1) * 7;
        const s0 = mp([side * 72, a], [r, -192]);
        const s1a = mp([side * 53, a + 15], [r - 6, -148]);
        const s1b = mp([side * 38, a + 12], [r + 7, -124 + (k % 2) * 11]);
        const s2a = mp([side * 55, a + 24 + widthBoost], [r + 10 + widthBoost, -152]);
        const s2b = mp([side * 73, a + 9 + widthBoost], [r + 13 + widthBoost, -192]);

        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y);
        ctx.quadraticCurveTo(s1a.x, s1a.y, s1b.x, s1b.y);
        ctx.quadraticCurveTo(s2a.x, s2a.y, s2b.x, s2b.y);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Spotted torso spots
  if (pattern.type === "spotted" && pattern.regions.has("back") && pattern.density > 0.05) {
    const spots: Array<[number, number, number]> = [
      [-48, -128, 12],
      [48, -122, 11],
      [-55, -82, 14],
      [54, -76, 13],
      [-34, -48, 11],
      [38, -42, 12],
      [0, -96, 10],
    ];
    const count = clamp(Math.round(pattern.density * spots.length), 2, spots.length);
    const radScale = 0.65 + pattern.stripeWidth * 0.7;
    ctx.fillStyle = palette.flankPattern;
    for (let i = 0; i < count; i++) {
      const [u, d, r] = spots[i];
      const c = mp([u, d], [u * 0.9, d - 12]);
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, r * radScale, r * 0.82 * radScale, 0.2 * i, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Calico broad organic torso patches
  if (pattern.type === "calico") {
    const p1 = mp([-48, -110], [-36, -135]);
    ctx.fillStyle = palette.pattern;
    ctx.beginPath();
    ctx.ellipse(p1.x, p1.y, 32, 42, -0.25, 0, Math.PI * 2);
    ctx.fill();

    const p2 = mp([46, -82], [28, -112]);
    ctx.fillStyle = palette.secondaryBody;
    ctx.beginPath();
    ctx.ellipse(p2.x, p2.y, 28, 36, 0.3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Explicit torso patches from spec.pattern.patches
  for (const patch of pattern.patches) {
    if (patch.region !== "torso") continue;
    const c = mapPoint(patch.u * 68, -92 + patch.v * 82);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(((patch.rotation ?? 0) * Math.PI) / 180);
    ctx.fillStyle = resolvePatchColor(char, patch.colorSlot);
    ctx.beginPath();
    ctx.ellipse(0, 0, patch.rx * 68, patch.ry * 82, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// Optional folded/tufted wings on torso flanks (avian / winged characters)
function drawTorsoWings(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  o: (x: number, y: number) => Point2D,
): void {
  if (char.features.wings === "none") return;
  const { palette, features } = char;
  const wingFill = blendHex(palette.body, palette.pattern, 0.25);

  for (const side of [-1, 1] as const) {
    const top = o(231 + side * 56, 188);
    const outer = o(231 + side * (features.wings === "tufted" ? 84 : 78), 232);
    const tip = o(231 + side * 66, features.wings === "tufted" ? 268 : 284);
    const inner = o(231 + side * 48, 250);

    const wp = new Path2D();
    wp.moveTo(top.x, top.y);
    wp.quadraticCurveTo(outer.x, outer.y, tip.x, tip.y);
    wp.quadraticCurveTo(inner.x, inner.y, top.x, top.y);
    wp.closePath();

    ctx.save();
    ctx.fillStyle = wingFill;
    ctx.fill(wp);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.1;
    ctx.stroke(wp);
    ctx.restore();
  }
}

// Seated torso & hind paws
export function drawSeatedTorso(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  pose: PoseState,
): void {
  const { proportions, palette, pattern, features, skeleton } = char;
  const chestW = effectiveChestWidth(char);
  const bodyH = proportions.bodyHeight;
  const pawScale = proportions.pawScale * (skeleton === "canine" ? 1.07 : 1.0);
  const isCanine = skeleton === "canine";

  const o = (x: number, y: number): Point2D => {
    const sx = 231 + (x - 231) * chestW;
    const baseSy = 330 - (330 - y) * bodyH;
    const m = spineWeight(baseSy);
    // Canine upright lifted chest posture ("正襟危坐")
    const canineLift = isCanine ? -9 * m : 0;
    const sy = baseSy + canineLift;
    return {
      x: sx + m * pose.trunk.x,
      y: sy + m * (pose.trunk.y + pose.breath),
    };
  };
  const i = headOffset(pose);
  const neckY = 330 - (330 - (isCanine ? 139 : 148)) * bodyH + i.y + pose.breath;
  const neckHalfW = (isCanine ? 36.0 : 40.5) * chestW;

  const leftHind = scaleHindPaw(HIND_PAWS.left, chestW, pawScale);
  const rightHind = scaleHindPaw(HIND_PAWS.right, chestW, pawScale);

  const torso = new Path2D();
  torso.moveTo(231 - neckHalfW + i.x, neckY);

  // Canine has lean athletic shoulders with clear inward waist taper (~0.86) & compact seated haunches; feline keeps exact original Bezier points
  const l1a = o(isCanine ? 172 : 185, isCanine ? 168 : 183);
  const l1b = o(isCanine ? 148 : 169, isCanine ? 204 : 216);
  const l1c = o(isCanine ? 175 : 163, isCanine ? 256 : 254);
  torso.bezierCurveTo(l1a.x, l1a.y, l1b.x, l1b.y, l1c.x, l1c.y);

  const l2a = o(isCanine ? 179 : 158, isCanine ? 280 : 277);
  const l2b = o(isCanine ? 174 : 161, 302);
  torso.bezierCurveTo(l2a.x, l2a.y, l2b.x, l2b.y, leftHind.start.x, leftHind.start.y);

  for (const [c1, c2, end] of hindPawCubics(leftHind)) {
    torso.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  }

  // Belly bridge
  torso.bezierCurveTo(
    231 - 22 * chestW,
    326,
    231 + 18 * chestW,
    326,
    rightHind.start.x,
    rightHind.start.y,
  );

  for (const [c1, c2, end] of hindPawCubics(rightHind)) {
    torso.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  }

  const r1a = o(isCanine ? 288 : 304, isCanine ? 300 : 295);
  const r1b = o(isCanine ? 283 : 304, isCanine ? 278 : 260);
  const r1c = o(isCanine ? 287 : 294, isCanine ? 256 : 229);
  torso.bezierCurveTo(r1a.x, r1a.y, r1b.x, r1b.y, r1c.x, r1c.y);

  const r2a = o(isCanine ? 314 : 288, isCanine ? 204 : 209);
  const r2b = o(isCanine ? 290 : 277, isCanine ? 168 : 176);
  torso.bezierCurveTo(r2a.x, r2a.y, r2b.x, r2b.y, 231 + (neckHalfW - 0.5) + i.x, neckY);
  torso.closePath();

  ctx.fillStyle = palette.body;
  ctx.fill(torso);

  // Clipped torso markings
  ctx.save();
  ctx.clip(torso);

  if (pattern.type === "pointed") {
    if (pattern.regions.has("paws")) {
      const midStop = blendHex(palette.body, palette.pattern, 0.65);
      for (const paw of [leftHind, rightHind]) {
        const m = paw.marking;
        const grad = ctx.createLinearGradient(0, m.y - 12 * pawScale, 0, m.y + 2 * pawScale);
        grad.addColorStop(0, palette.body);
        grad.addColorStop(0.6, midStop);
        grad.addColorStop(1, palette.pattern);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(m.x, m.y, 12 * pawScale, 10 * pawScale, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    drawTorsoMarkings(ctx, char, 0, (u, d) => o(231 + u, 330 + d));
    if (
      pattern.regions.has("paws") &&
      (pattern.type === "tabby" ||
        pattern.type === "bicolor" ||
        pattern.type === "tuxedo" ||
        pattern.type === "calico")
    ) {
      ctx.fillStyle = palette.belly;
      for (const paw of [leftHind, rightHind]) {
        ctx.beginPath();
        ctx.ellipse(paw.marking.x, paw.marking.y, 14 * pawScale, 14 * pawScale, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Soft lifted chest ruff highlight for medium/long coat canines & fluffy pets
  if (isCanine && (features.coatLength === "medium" || features.coatLength === "long")) {
    const ruffCenter = o(231, 192);
    const ruffW = features.coatLength === "long" ? 30 : 25;
    const ruffH = features.coatLength === "long" ? 22 : 17;
    ctx.fillStyle = blendHex(palette.body, palette.belly, 0.55);
    ctx.beginPath();
    ctx.moveTo(ruffCenter.x - ruffW, ruffCenter.y - 14);
    ctx.quadraticCurveTo(ruffCenter.x - ruffW * 0.55, ruffCenter.y + ruffH, ruffCenter.x - 10, ruffCenter.y + ruffH * 0.55);
    ctx.quadraticCurveTo(ruffCenter.x, ruffCenter.y + ruffH * 1.15, ruffCenter.x + 10, ruffCenter.y + ruffH * 0.55);
    ctx.quadraticCurveTo(ruffCenter.x + ruffW * 0.55, ruffCenter.y + ruffH, ruffCenter.x + ruffW, ruffCenter.y - 14);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();

  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = 1;
  ctx.stroke(torso);

  drawTorsoWings(ctx, char, o);
}

// Striped/socked limb gradient — shared by seated arms & standing legs
export function createTabbyLimbGradient(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  isRight: boolean,
  farDarken = 0,
): CanvasGradient {
  const { palette } = char;
  const furDark = blendHex(palette.body, "#000000", 0.14);
  const ringDark = blendHex(palette.limbPattern, "#000000", 0.14);
  const sockDark = blendHex(palette.belly, "#000000", 0.08);
  const fur = farDarken > 0 ? lerpColor(palette.body, furDark, farDarken) : palette.body;
  const ring = farDarken > 0 ? lerpColor(palette.limbPattern, ringDark, farDarken) : palette.limbPattern;
  const sock = farDarken > 0 ? lerpColor(palette.belly, sockDark, farDarken) : palette.belly;
  const l = isRight ? 0.71 : 0.8;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0.0, fur);
  if (char.pattern.regions.has("limbs")) {
    grad.addColorStop(0.31, fur);
    grad.addColorStop(0.33, ring);
    grad.addColorStop(0.38, ring);
    grad.addColorStop(0.4, fur);
    grad.addColorStop(0.52, fur);
    grad.addColorStop(0.54, ring);
    grad.addColorStop(0.58, ring);
    grad.addColorStop(0.6, fur);
  }
  if (char.pattern.regions.has("paws")) {
    grad.addColorStop(l, fur);
    grad.addColorStop(Math.min(1, l + 0.018), sock);
    grad.addColorStop(1.0, sock);
  } else {
    grad.addColorStop(1.0, fur);
  }
  return grad;
}

// Seated forelimb & paw
export function drawArm(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  pose: PoseState,
  side: Side,
): void {
  const { palette, pattern, proportions, skeleton } = char;
  const { start, ctrl, paw, grip } = elbowControl(pose, side, char);
  const pawScale = proportions.pawScale * (skeleton === "canine" ? 1.08 : 1.0);

  const normalize = (dx: number, dy: number): Point2D => {
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };
  const perp = (v: Point2D): Point2D => ({ x: v.y, y: -v.x });

  const r = normalize(ctrl.x - start.x, ctrl.y - start.y);
  const l = normalize(paw.x - ctrl.x, paw.y - ctrl.y);
  const pr = perp(r);
  const pl = perp(l);

  // Canine sturdy terrier forelimbs (scaled cleanly for lean chest with clear inner leg gap)
  const canineBulk = skeleton === "canine" ? 1.06 : 1.0;
  const h = 10.2 * pawScale * canineBulk;
  const u = (15 + 7 * grip) * (skeleton === "canine" ? 1.1 * canineBulk : 1.0);
  const d = (6.5 + 1.2 * grip) * (0.85 + 0.15 * pawScale) * canineBulk;

  const leftPt: Point2D = { x: start.x - pr.x * u, y: start.y - pr.y * u };
  const rightPt: Point2D = { x: start.x + pr.x * u, y: start.y + pr.y * u };
  const curveLeft: Point2D = {
    x: ctrl.x - (pr.x + pl.x) * d,
    y: ctrl.y - (pr.y + pl.y) * d,
  };
  const curveRight: Point2D = {
    x: ctrl.x + (pr.x + pl.x) * d,
    y: ctrl.y + (pr.y + pl.y) * d,
  };
  const wristLeft: Point2D = { x: paw.x - pl.x * h, y: paw.y - pl.y * h };
  const wristRight: Point2D = { x: paw.x + pl.x * h, y: paw.y + pl.y * h };
  const tipLen = 14 * pawScale;
  const tipLeft: Point2D = { x: wristLeft.x + tipLen * l.x, y: wristLeft.y + tipLen * l.y };
  const tipRight: Point2D = { x: wristRight.x + tipLen * l.x, y: wristRight.y + tipLen * l.y };

  const armPath = new Path2D();
  armPath.moveTo(leftPt.x, leftPt.y);
  armPath.quadraticCurveTo(curveLeft.x, curveLeft.y, wristLeft.x, wristLeft.y);
  armPath.bezierCurveTo(
    tipLeft.x,
    tipLeft.y,
    tipRight.x,
    tipRight.y,
    wristRight.x,
    wristRight.y,
  );
  armPath.quadraticCurveTo(curveRight.x, curveRight.y, rightPt.x, rightPt.y);
  armPath.closePath();

  // Optional grip paw cup subpath
  if (grip > 0) {
    const m = h + 2 * grip;
    const cup = new Path2D();
    cup.moveTo(-31, 8);
    cup.bezierCurveTo(-18, 8, -13, m, -5, m);
    cup.lineTo(0, m);
    cup.bezierCurveTo(14, m, 14, -m, 0, -m);
    cup.lineTo(-5, -m);
    cup.bezierCurveTo(-13, -m, -18, -8, -31, -8);
    cup.closePath();
    armPath.addPath(cup, new DOMMatrix([l.x, l.y, -l.y, l.x, paw.x, paw.y]));
  }

  const bonePath = new Path2D();
  bonePath.moveTo(start.x, start.y);
  bonePath.quadraticCurveTo(ctrl.x, ctrl.y, paw.x, paw.y);

  // 1. Edge glow stroke along start -> paw
  const [gr, gg, gb] = palette.armGlowRgb;
  const glow = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  glow.addColorStop(0.28, `rgba(${gr}, ${gg}, ${gb}, 0)`);
  glow.addColorStop(0.55, `rgba(${gr}, ${gg}, ${gb}, 0.65)`);
  glow.addColorStop(1.0, palette.pawTipOutline);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = glow;
  ctx.lineWidth = 3.6;
  ctx.stroke(armPath);
  ctx.lineWidth = 2 * h + 3.6;
  ctx.stroke(bonePath);

  // 2. Main fill & matching bone stroke driven strictly by pattern & palette
  let fillStyle: string | CanvasGradient;
  if (pattern.type === "pointed" && (pattern.regions.has("limbs") || pattern.regions.has("paws"))) {
    const g = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
    g.addColorStop(0.0, palette.body);
    g.addColorStop(0.22, palette.body);
    g.addColorStop(0.49, blendHex(palette.body, palette.secondaryBody, 0.25));
    g.addColorStop(0.76, palette.secondaryBody);
    g.addColorStop(0.98, palette.pattern);
    fillStyle = g;
  } else if (
    pattern.type === "tabby" &&
    (pattern.regions.has("limbs") || pattern.regions.has("paws"))
  ) {
    fillStyle = createTabbyLimbGradient(
      ctx,
      char,
      start.x,
      start.y,
      paw.x,
      paw.y,
      side === "right",
      0,
    );
  } else if (
    (pattern.type === "bicolor" ||
      pattern.type === "tuxedo" ||
      pattern.type === "calico" ||
      pattern.type === "patched") &&
    pattern.regions.has("paws")
  ) {
    const g = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
    g.addColorStop(0.0, palette.body);
    g.addColorStop(0.7, palette.body);
    g.addColorStop(0.75, palette.belly);
    g.addColorStop(1.0, palette.belly);
    fillStyle = g;
  } else {
    fillStyle = palette.body;
  }

  ctx.fillStyle = fillStyle;
  ctx.fill(armPath);
  ctx.strokeStyle = fillStyle;
  ctx.lineWidth = 2 * h;
  ctx.stroke(bonePath);
  ctx.restore();
}

function traceEarCurve(path: Path2D, ear: EarGeometry, outerFirst: boolean): void {
  if (outerFirst) {
    path.bezierCurveTo(
      ear.outerBase[0],
      ear.outerBase[1],
      ear.outerTip[0],
      ear.outerTip[1],
      ear.tip[0],
      ear.tip[1],
    );
    path.bezierCurveTo(
      ear.innerTip[0],
      ear.innerTip[1],
      ear.innerBase[0],
      ear.innerBase[1],
      ear.inner[0],
      ear.inner[1],
    );
  } else {
    path.bezierCurveTo(
      ear.innerBase[0],
      ear.innerBase[1],
      ear.innerTip[0],
      ear.innerTip[1],
      ear.tip[0],
      ear.tip[1],
    );
    path.bezierCurveTo(
      ear.outerTip[0],
      ear.outerTip[1],
      ear.outerBase[0],
      ear.outerBase[1],
      ear.outer[0],
      ear.outer[1],
    );
  }
}

export interface HeadRenderParams {
  yaw: number;
  pitch: number;
  roll: number;
  pivotX: number;
  pivotY: number;
  gaze: Point2D;
  turn: number;
  closed: number;
  keyboardReady: number;
  earLeft: number;
  earRight: number;
  sideBlend?: number; // `o` ∈ [0, 1] (0 = seated front, 1 = full side profile)
  tension?: number; // duel tension ∈ [0, 1]
  bodyMask?: Path2D | null;
  reducedMotion?: boolean;
  timeSec?: number;
  neckPivotX?: number;
  neckPivotY?: number;
  howl?: HowlRenderState | null;
}

// Sculpted canine snout / muzzle volume (front/3/4 and side profile)
function drawCanineSnout(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  project: (x: number, y: number, z: number) => [number, number],
  mix2: (a: readonly [number, number], b: readonly [number, number]) => [number, number],
  o: number,
  P: number,
  cy: number,
  cp: number,
  tension: number,
): void {
  const { palette, features, proportions } = char;
  const isLong = features.muzzle === "long-snout";
  const hw = proportions.headWidth;
  const hh = proportions.headHeight;
  // Forward snout protrusion matching 05-side-profile.jpg blocky terrier muzzle
  const snoutOutX = isLong ? 38 : 30;
  const snoutW = (isLong ? 24 : 26.5) * hw;
  const snoutH = (isLong ? 17.5 : 16.8) * hh;
  const projZ = isLong ? 44 : 38;

  // Front snout center projects forward (+z) and sits below the eyes
  const snoutCenter = mix2(
    project(0, P + 21.5 * hh, projZ),
    [(35 + snoutOutX * 0.65) * hw, 23 * hh],
  );
  const bridgeTop = mix2(
    project(0, P + 2.5 * hh, projZ - 4),
    [34 * hw, 10 * hh],
  );

  // 1. Subtle muzzle bridge shading & protruding 3D blocky snout volume
  ctx.save();
  const muzzleFill =
    char.pattern.regions.has("muzzle") || char.pattern.type === "bicolor" || char.pattern.type === "tuxedo"
      ? palette.belly
      : blendHex(palette.body, palette.belly, 0.35);

  const mound = new Path2D();
  if (o < 0.65) {
    const rx = snoutW * Math.max(0.5, cy);
    const ry = snoutH * Math.max(0.65, cp);
    const cx = snoutCenter[0];
    const cyPt = snoutCenter[1];
    // Squared/blunt terrier muzzle-pad contour (broader bridge flaring into sturdy jowls)
    mound.moveTo(cx - rx * 0.62, bridgeTop[1] + 5);
    mound.bezierCurveTo(
      cx - rx * 1.18,
      cyPt - ry * 0.15,
      cx - rx * 1.12,
      cyPt + ry * 0.96,
      cx,
      cyPt + ry * 1.0,
    );
    mound.bezierCurveTo(
      cx + rx * 1.12,
      cyPt + ry * 0.96,
      cx + rx * 1.18,
      cyPt - ry * 0.15,
      cx + rx * 0.62,
      bridgeTop[1] + 5,
    );
    mound.quadraticCurveTo(cx, bridgeTop[1] - 1.5, cx - rx * 0.62, bridgeTop[1] + 5);
    mound.closePath();

    // Deeper drop shadow underneath protruding snout so forward projection reads clearly
    ctx.save();
    ctx.translate(0, 3.4);
    ctx.fillStyle = "rgba(40, 26, 16, 0.18)";
    ctx.fill(mound);
    ctx.restore();

    ctx.fillStyle = muzzleFill;
    ctx.fill(mound);

    // Snout nasal bridge ridge (body tone tapering forward toward nose)
    const bridge = new Path2D();
    bridge.moveTo(cx - rx * 0.42, bridgeTop[1] + 1);
    bridge.quadraticCurveTo(cx, cyPt - ry * 0.08, cx + rx * 0.42, bridgeTop[1] + 1);
    bridge.lineTo(cx + rx * 0.28, cyPt - ry * 0.34);
    bridge.quadraticCurveTo(cx, cyPt - ry * 0.06, cx - rx * 0.28, cyPt - ry * 0.34);
    bridge.closePath();
    ctx.fillStyle = blendHex(palette.body, muzzleFill, 0.3);
    ctx.fill(bridge);

    // Soft muzzle edge stroke (subtle for bearded long-coat terriers so nose blends into fluffy white beard)
    const isBeardedCanine =
      char.skeleton === "canine" &&
      features.coatLength === "long" &&
      (features.whiskerStyle === "long" || features.whiskerStyle === "drooping");
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = isBeardedCanine ? 0.95 : 1.35;
    ctx.globalAlpha = (isBeardedCanine ? 0.16 : 0.78) * (1 - o);
    ctx.stroke(mound);
    ctx.globalAlpha = 1;
  }

  // 2. Prominent sculpted dog nose (+20% diameter, anchored on blocky blunt snout tip)
  if (features.showNose) {
    const nosePos = mix2(
      project(0, P + 16.5 * hh, projZ + 6),
      [(39.5 + snoutOutX) * hw, 16.8 * hh],
    );
    const nx = nosePos[0];
    const ny = nosePos[1];
    const nrw = (isLong ? 9.5 : 8.5) * 1.2 * Math.max(0.55, lerp(cy, 0.72, o));
    const nrh = (isLong ? 6.6 : 6.0) * 1.2 * Math.max(0.7, cp);

    const nosePath = new Path2D();
    nosePath.moveTo(nx - nrw, ny - nrh * 0.35);
    nosePath.bezierCurveTo(
      nx - nrw * 0.95,
      ny - nrh * 1.15,
      nx + nrw * 0.95,
      ny - nrh * 1.15,
      nx + nrw,
      ny - nrh * 0.35,
    );
    nosePath.bezierCurveTo(
      nx + nrw * 1.05,
      ny + nrh * 0.55,
      nx + nrw * 0.38,
      ny + nrh * 1.15,
      nx,
      ny + nrh * 1.05,
    );
    nosePath.bezierCurveTo(
      nx - nrw * 0.38,
      ny + nrh * 1.15,
      nx - nrw * 1.05,
      ny + nrh * 0.55,
      nx - nrw,
      ny - nrh * 0.35,
    );
    nosePath.closePath();

    ctx.fillStyle = palette.nose;
    ctx.fill(nosePath);

    // Subtle wet-nose sheen highlight
    ctx.fillStyle = "rgba(255, 255, 255, 0.34)";
    ctx.beginPath();
    ctx.ellipse(nx - nrw * 0.25, ny - nrh * 0.35, nrw * 0.34, nrh * 0.22, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Dog philtrum & cheerful `ω` mouth curve beneath nose (hidden when growling/puffing in duel)
    if (tension < 0.35 && o < 0.8) {
      const mouthY = ny + nrh * 1.02;
      const mouthSpread = nrw * 1.45;
      ctx.strokeStyle = palette.outline;
      ctx.lineWidth = 1.65;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(nx, mouthY);
      ctx.lineTo(nx, mouthY + 4.8);
      ctx.moveTo(nx - mouthSpread, mouthY + 5.2);
      ctx.quadraticCurveTo(nx - mouthSpread * 0.45, mouthY + 9.2, nx, mouthY + 4.8);
      ctx.quadraticCurveTo(nx + mouthSpread * 0.45, mouthY + 9.2, nx + mouthSpread, mouthY + 5.2);
      ctx.stroke();
    }
  }

  ctx.restore();
}

// Head, ears, markings, eyes, muzzle, whiskers & duel cheek puff
export function drawHead(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  p: HeadRenderParams,
): void {
  const { proportions, features, palette, pattern, skeleton } = char;
  const o = clamp(p.sideBlend ?? 0, 0, 1);
  const tension = clamp(p.tension ?? 0, 0, 1);
  const howl = p.howl ?? null;
  const howlTiltRad = howl ? howl.headTiltRad : 0;
  const howlMouthOpenRad = howl ? clamp(howl.mouthOpenRad, 0, (28 * Math.PI) / 180) : 0;
  const jawOpenFactor = clamp((howlMouthOpenRad - (1.5 * Math.PI) / 180) / ((26.5 * Math.PI) / 180), 0, 1);
  const effectivePitch =
    howlTiltRad !== 0 ? p.pitch - howlTiltRad * 0.45 * (1 - o) : p.pitch;
  const proj = createHeadProjector(p.yaw, effectivePitch);
  const { cy, sy, cp, project, contour } = proj;

  const isCanine = skeleton === "canine";
  const hasSnout =
    features.muzzle === "short-snout" || features.muzzle === "long-snout" || isCanine;
  const isLongSnout = features.muzzle === "long-snout";
  const hw = proportions.headWidth;
  const hh = proportions.headHeight;
  const headScale = proportions.headToBodyRatio;

  const sc = (pt: readonly [number, number]): [number, number] => [pt[0] * hw, pt[1] * hh];
  const mix2 = (
    a: readonly [number, number],
    b: readonly [number, number],
  ): [number, number] => [lerp(a[0], b[0], o), lerp(a[1], b[1], o)];

  const earOpts: EarGeomOptions = {
    ears: features.ears,
    earLength: proportions.earLength,
    earWidth: proportions.earWidth,
    skeleton,
    headWidth: hw,
    headHeight: hh,
  };
  const leftEar = computeEarGeometry(project, -1, p.earLeft, o, earOpts);
  const rightEar = computeEarGeometry(project, 1, p.earRight, o, earOpts);

  // Side profile snout projection for canine / snouted characters (matching 05-side-profile.jpg)
  const snoutOutX = hasSnout ? (isLongSnout ? 38 : 30) : 0;

  // Canine face shape: -12% narrower cheek/jaw, lowered cheek peak (less round cat puff),
  // -10% flatter squared crown
  const jawW = isCanine ? 0.88 : 1.0;
  const startX = mix2(
    sc(contour(-46.5 * jawW, isCanine ? 43.5 : 41.5, 5)),
    [-34 * hw, 47 * hh],
  );
  const leftCheekCtrl = mix2(
    sc(contour((isCanine ? -60 : -58) * jawW, isCanine ? 33 : 25, 0)),
    [-52 * hw, 37 * hh],
  );
  const crownCtrl = mix2(
    sc(isCanine ? contour(0, -34.2, -9) : proj.crownControl),
    [-2 * hw, (isCanine ? -34.2 : -38) * hh],
  );
  const rightCheekCtrl = mix2(
    sc(contour((isCanine ? 59 : 57) * jawW, isCanine ? 31.5 : 23, 0)),
    [(46 + snoutOutX * 0.45) * hw, (hasSnout ? 4 : -4) * hh],
  );
  const rightCheekEnd = mix2(
    sc(contour(46.5 * jawW, isCanine ? 42.5 : 40, 5)),
    [
      (39 + snoutOutX) * hw,
      (hasSnout ? lerp(28.5, 23.5, jawOpenFactor) : 24) * hh,
    ],
  );
  const chinCtrl1 = mix2(
    sc(contour(isCanine ? 29 : 34, isCanine ? 56 : 55, 12)),
    [
      lerp(33 + snoutOutX * 0.65, 24, jawOpenFactor) * hw,
      lerp(46, 35, jawOpenFactor) * hh,
    ],
  );
  const chinCtrl2 = mix2(
    sc(contour(isCanine ? -28 : -32, isCanine ? 57 : 57, 12)),
    [-13 * hw, 51 * hh],
  );

  ctx.save();
  if (howlTiltRad !== 0 && p.neckPivotX !== undefined && p.neckPivotY !== undefined) {
    ctx.translate(p.neckPivotX, p.neckPivotY);
    ctx.rotate(-howlTiltRad);
    ctx.translate(p.pivotX - p.neckPivotX, p.pivotY - p.neckPivotY);
  } else {
    ctx.translate(p.pivotX, p.pivotY);
  }
  ctx.rotate(p.roll);
  if (headScale !== 1) {
    ctx.scale(headScale, headScale);
  }

  // Upper contour path (before chin closure)
  const upperPath = new Path2D();
  upperPath.moveTo(startX[0], startX[1]);
  upperPath.bezierCurveTo(
    leftCheekCtrl[0],
    leftCheekCtrl[1],
    leftEar.temple[0],
    leftEar.temple[1],
    leftEar.outer[0],
    leftEar.outer[1],
  );
  traceEarCurve(upperPath, leftEar, true);
  upperPath.quadraticCurveTo(
    crownCtrl[0],
    crownCtrl[1],
    rightEar.inner[0],
    rightEar.inner[1],
  );
  traceEarCurve(upperPath, rightEar, false);

  if (hasSnout && o > 0.05) {
    // Distinct canine forehead stop + straight nasal bridge + blocky blunt protruding snout
    const stopPt = mix2(rightEar.temple, [34 * hw, 9.5 * hh]);
    const bridgeStart = mix2(rightCheekCtrl, [42 * hw, 12.5 * hh]);
    const snoutTopTip = mix2(rightCheekEnd, [(38 + snoutOutX) * hw, 13.8 * hh]);
    const snoutFrontCtrl = mix2(rightCheekEnd, [(42.5 + snoutOutX) * hw, 20.5 * hh]);
    upperPath.quadraticCurveTo(
      rightEar.temple[0],
      rightEar.temple[1],
      stopPt[0],
      stopPt[1],
    );
    upperPath.quadraticCurveTo(
      bridgeStart[0],
      bridgeStart[1],
      snoutTopTip[0],
      snoutTopTip[1],
    );
    upperPath.quadraticCurveTo(
      snoutFrontCtrl[0],
      snoutFrontCtrl[1],
      rightCheekEnd[0],
      rightCheekEnd[1],
    );
  } else {
    upperPath.bezierCurveTo(
      rightEar.temple[0],
      rightEar.temple[1],
      rightCheekCtrl[0],
      rightCheekCtrl[1],
      rightCheekEnd[0],
      rightCheekEnd[1],
    );
  }

  // Full closed contour
  const headPath = new Path2D(upperPath);
  headPath.bezierCurveTo(
    chinCtrl1[0],
    chinCtrl1[1],
    chinCtrl2[0],
    chinCtrl2[1],
    startX[0],
    startX[1],
  );
  headPath.closePath();

  // Pre-stroke upper contour when front-ish (`o < 1`)
  if (o < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - o;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.85;
    ctx.stroke(upperPath);
    ctx.restore();
  }

  // Base head fill
  ctx.fillStyle = palette.body;
  ctx.fill(headPath);

  // Coat length cheek fluff accents (non-canine front/3-4 view only; canines use drooping beard fluff)
  if (!isCanine && (features.coatLength === "long" || features.coatLength === "curly") && o < 0.36) {
    ctx.save();
    ctx.globalAlpha *= clamp(1 - o * 2.8, 0, 1);
    ctx.fillStyle = palette.body;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 0.95;
    for (const side of [-1, 1] as const) {
      const cx = side * 50 * hw * (1 - 0.5 * o);
      const cyPt = 33 * hh;
      const tuft = new Path2D();
      const outerStroke = new Path2D();
      if (features.coatLength === "curly") {
        tuft.arc(cx, cyPt - 6, 8, 0, Math.PI * 2);
        tuft.arc(cx + side * 2, cyPt + 4, 9, 0, Math.PI * 2);
        outerStroke.addPath(tuft);
      } else {
        tuft.moveTo(cx - side * 5, cyPt - 7);
        tuft.quadraticCurveTo(cx + side * 8, cyPt - 1, cx + side * 6, cyPt + 5);
        tuft.quadraticCurveTo(cx + side * 9, cyPt + 10, cx - side * 4, cyPt + 14);
        tuft.closePath();
        outerStroke.moveTo(cx + side * 2, cyPt - 4);
        outerStroke.quadraticCurveTo(cx + side * 8, cyPt - 1, cx + side * 6, cyPt + 5);
        outerStroke.quadraticCurveTo(cx + side * 9, cyPt + 10, cx - side * 2, cyPt + 13);
      }
      ctx.fill(tuft);
      ctx.stroke(outerStroke);
    }
    ctx.restore();
  }

  // 3) Clipped facial & ear markings
  const P = p.gaze.y * 0.55 + 6 * p.keyboardReady;
  const S = sy;

  const mapFace = (v: number, E: number, R: number): [number, number] =>
    mix2(sc(project(v, E, R)), [(17 + v * 0.65 + R * 0.45) * hw, (E * 0.91 + 7) * hh]);

  ctx.save();
  ctx.clip(headPath);

  if (pattern.type === "pointed") {
    // Radial gradient point mask (modulated by pattern.density; exact at 0.7)
    const densityFactor = 0.6 + pattern.density * (0.4 / 0.7);
    const maskCenter = mix2(sc(project(0, P + 6, 17)), [31 * hw, 18 * hh]);
    const rx = (54 * cy + (47 - 54 * cy) * o) * hw * densityFactor;
    const ry = 38 * cp * hh * densityFactor;
    ctx.save();
    ctx.translate(maskCenter[0], maskCenter[1]);
    ctx.scale(Math.max(1, rx), Math.max(1, ry));
    const maskGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    maskGrad.addColorStop(0, palette.pattern);
    maskGrad.addColorStop(0.48, blendHex(palette.pattern, palette.secondaryBody, 0.12));
    maskGrad.addColorStop(0.72, palette.secondaryBody);
    maskGrad.addColorStop(1, "rgba(238, 226, 207, 0)");
    ctx.fillStyle = maskGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Pointed ears
    if (pattern.regions.has("ears") && features.ears !== "none") {
      ctx.fillStyle = palette.pattern;
      for (const [side, ear] of [
        [-1, leftEar],
        [1, rightEar],
      ] as const) {
        const earFill = new Path2D();
        if (o <= 0.001) {
          const gt = Math.max(0, side * S) * (9 - 12 * p.pitch);
          const p24 = ear.point(24, -33);
          const p40 = ear.point(40, -25 - gt);
          const p50 = ear.point(50, -14 - gt);
          const p74a = ear.point(74, -10 - gt);
          const p74b = ear.point(74, -76);
          const p41 = ear.point(41, -76);
          earFill.moveTo(ear.tip[0], ear.tip[1]);
          earFill.bezierCurveTo(
            ear.innerTip[0],
            ear.innerTip[1],
            ear.innerBase[0],
            ear.innerBase[1],
            ear.inner[0],
            ear.inner[1],
          );
          earFill.bezierCurveTo(p24[0], p24[1], p40[0], p40[1], p50[0], p50[1]);
          earFill.lineTo(p74a[0], p74a[1]);
          earFill.lineTo(p74b[0], p74b[1]);
          earFill.lineTo(p41[0], p41[1]);
          earFill.closePath();
        } else {
          const isLeft = side < 0;
          const c1 = mix2(ear.point(24, -33), [isLeft ? -25 * hw : 0, (isLeft ? -40 : -42) * hh]);
          const c2 = mix2(ear.point(40, -25), [isLeft ? -43 * hw : 13 * hw, (isLeft ? -25 : -40) * hh]);
          earFill.moveTo(ear.outer[0], ear.outer[1]);
          traceEarCurve(earFill, ear, true);
          earFill.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], ear.outer[0], ear.outer[1]);
          earFill.closePath();
        }
        ctx.fill(earFill);
      }
    }
  } else if (pattern.type === "tabby") {
    // 1. Cream muzzle & chin
    if (pattern.regions.has("muzzle")) {
      const m0 = mapFace(-52, 42, 3);
      const m1a = mapFace(-35, 36, 12);
      const m1b = mapFace(-15, 37, 24);
      const m1c = mapFace(0, 31, 28);
      const m2a = mapFace(14, 37, 24);
      const m2b = mapFace(36, 36, 12);
      const m2c = mapFace(52, 42, 3);
      const m3 = mapFace(65, 73, 0);
      const m4 = mapFace(-65, 73, 0);
      ctx.fillStyle = palette.belly;
      ctx.beginPath();
      ctx.moveTo(m0[0], m0[1]);
      ctx.bezierCurveTo(m1a[0], m1a[1], m1b[0], m1b[1], m1c[0], m1c[1]);
      ctx.bezierCurveTo(m2a[0], m2a[1], m2b[0], m2b[1], m2c[0], m2c[1]);
      ctx.lineTo(m3[0], m3[1]);
      ctx.lineTo(m4[0], m4[1]);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Forehead stripes (exact 4 stripes at density=0.6, stripeWidth=0.5)
    if (pattern.regions.has("forehead") && pattern.density > 0.05) {
      const swDelta = (pattern.stripeWidth - 0.5) * 4;
      const offsets =
        pattern.density < 0.35
          ? [-9, 9]
          : pattern.density > 0.85
            ? [-20, -10, 0, 10, 20]
            : [-15, -5, 5, 15];
      ctx.fillStyle = palette.pattern;
      for (const n of offsets) {
        const yEnd = Math.abs(n) < 10 ? -11 : -18;
        const f0 = mapFace(n, -41, 2);
        const f1a = mapFace(n - 5 - swDelta * 0.5, -24, 16);
        const f1b = mapFace(n * 0.85, yEnd, 21);
        const f2a = mapFace(n + 4 + swDelta * 0.5, -23, 16);
        const f2b = mapFace(n + 3 + swDelta, -41, 2);
        ctx.beginPath();
        ctx.moveTo(f0[0], f0[1]);
        ctx.quadraticCurveTo(f1a[0], f1a[1], f1b[0], f1b[1]);
        ctx.quadraticCurveTo(f2a[0], f2a[1], f2b[0], f2b[1]);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 3. Cheek stripes
    if (pattern.regions.has("cheeks") && pattern.density > 0.05) {
      const swDelta = (pattern.stripeWidth - 0.5) * 4;
      ctx.fillStyle = palette.pattern;
      for (const side of [-1, 1] as const) {
        for (const sVal of [8, 18]) {
          const c0 = mapFace(side * 57, sVal - 8, 0);
          const c1a = mapFace(side * 44, sVal + 3, 10);
          const c1b = mapFace(side * 32, sVal + 4, 21);
          const c2a = mapFace(side * 42, sVal + 10 + swDelta, 12);
          const c2b = mapFace(side * 57, sVal + swDelta, 0);
          ctx.beginPath();
          ctx.moveTo(c0[0], c0[1]);
          ctx.quadraticCurveTo(c1a[0], c1a[1], c1b[0], c1b[1]);
          ctx.quadraticCurveTo(c2a[0], c2a[1], c2b[0], c2b[1]);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  } else if (
    pattern.type === "bicolor" ||
    pattern.type === "tuxedo" ||
    pattern.type === "calico" ||
    pattern.type === "patched"
  ) {
    // Light lower cheeks / urajiro / muzzle mask (classic Shiba Inu / Tuxedo / Bicolor look)
    if (pattern.regions.has("muzzle") || pattern.regions.has("cheeks")) {
      const liftY = pattern.regions.has("cheeks") ? 18 : 31;
      const m0 = mapFace(-58, liftY + 12, 2);
      const m1a = mapFace(-38, liftY, 14);
      const m1b = mapFace(-16, liftY + 4, 24);
      const m1c = mapFace(0, liftY - 2, 28);
      const m2a = mapFace(16, liftY + 4, 24);
      const m2b = mapFace(38, liftY, 14);
      const m2c = mapFace(58, liftY + 12, 2);
      const m3 = mapFace(68, 76, 0);
      const m4 = mapFace(-68, 76, 0);
      ctx.fillStyle = palette.belly;
      ctx.beginPath();
      ctx.moveTo(m0[0], m0[1]);
      ctx.bezierCurveTo(m1a[0], m1a[1], m1b[0], m1b[1], m1c[0], m1c[1]);
      ctx.bezierCurveTo(m2a[0], m2a[1], m2b[0], m2b[1], m2c[0], m2c[1]);
      ctx.lineTo(m3[0], m3[1]);
      ctx.lineTo(m4[0], m4[1]);
      ctx.closePath();
      ctx.fill();

      // Cute canine eyebrow pips ("maro" Shiba/Corgi spots) when bicolor + canine
      if (isCanine && pattern.type === "bicolor") {
        ctx.fillStyle = palette.belly;
        for (const side of [-1, 1] as const) {
          const pip = mapFace(side * 19, -18, 22);
          ctx.beginPath();
          ctx.ellipse(pip[0], pip[1], 5.2 * Math.max(0.4, cy), 3.6 * cp, side * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    if (pattern.type === "calico") {
      const cp1 = mapFace(-28, -20, 14);
      ctx.fillStyle = palette.pattern;
      ctx.beginPath();
      ctx.ellipse(cp1[0], cp1[1], 24, 20, -0.3, 0, Math.PI * 2);
      ctx.fill();
      const cp2 = mapFace(26, -12, 14);
      ctx.fillStyle = palette.secondaryBody;
      ctx.beginPath();
      ctx.ellipse(cp2[0], cp2[1], 20, 18, 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern.type === "spotted") {
    const headSpots: Array<[number, number, number]> = [
      [-18, -24, 7],
      [16, -22, 6.5],
      [0, -28, 6],
      [-34, 6, 7.5],
      [34, 8, 7],
    ];
    const count = clamp(Math.round(pattern.density * headSpots.length), 1, headSpots.length);
    const radScale = 0.65 + pattern.stripeWidth * 0.7;
    ctx.fillStyle = palette.pattern;
    for (let i = 0; i < count; i++) {
      const [u, v, r] = headSpots[i];
      const pt = mapFace(u, v, 18);
      ctx.beginPath();
      ctx.ellipse(pt[0], pt[1], r * radScale, r * 0.85 * radScale, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Explicit head & ear patches from spec.pattern.patches
  for (const patch of pattern.patches) {
    if (patch.region === "head") {
      const pt = mapFace(patch.u * 48, patch.v * 44, 16);
      ctx.save();
      ctx.translate(pt[0], pt[1]);
      ctx.rotate(((patch.rotation ?? 0) * Math.PI) / 180);
      ctx.fillStyle = resolvePatchColor(char, patch.colorSlot);
      ctx.beginPath();
      ctx.ellipse(0, 0, patch.rx * 48 * hw, patch.ry * 44 * hh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (patch.region === "earLeft" || patch.region === "earRight") {
      const ear = patch.region === "earLeft" ? leftEar : rightEar;
      const cx = (ear.tip[0] + ear.outer[0] + ear.inner[0]) / 3;
      const cyPt = (ear.tip[1] + ear.outer[1] + ear.inner[1]) / 3;
      ctx.save();
      ctx.translate(cx + patch.u * 12, cyPt + patch.v * 14);
      ctx.rotate(((patch.rotation ?? 0) * Math.PI) / 180);
      ctx.fillStyle = resolvePatchColor(char, patch.colorSlot);
      ctx.beginPath();
      ctx.ellipse(0, 0, patch.rx * 24, patch.ry * 26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Inner ear triangles (feline) or narrower soft almond ear hollow with thick fur rim (canine)
  if (features.showInnerEar && features.ears !== "none" && features.ears !== "floppy") {
    ctx.fillStyle = palette.innerEar;
    for (const ear of [leftEar, rightEar]) {
      if (isCanine) {
        const baseMid: [number, number] = [
          lerp(ear.outer[0], ear.inner[0], 0.5),
          lerp(ear.outer[1], ear.inner[1], 0.5),
        ];
        const apex: [number, number] = [
          lerp(ear.tip[0], baseMid[0], 0.30),
          lerp(ear.tip[1], baseMid[1], 0.30),
        ];
        const leftMid: [number, number] = [
          lerp(ear.outerBase[0], baseMid[0], 0.44),
          lerp(ear.outerBase[1], baseMid[1], 0.44),
        ];
        const rightMid: [number, number] = [
          lerp(ear.innerBase[0], baseMid[0], 0.44),
          lerp(ear.innerBase[1], baseMid[1], 0.44),
        ];
        const botPt: [number, number] = [
          lerp(ear.tip[0], baseMid[0], 0.86),
          lerp(ear.tip[1], baseMid[1], 0.86),
        ];
        ctx.beginPath();
        ctx.moveTo(apex[0], apex[1]);
        ctx.quadraticCurveTo(leftMid[0], leftMid[1], botPt[0], botPt[1]);
        ctx.quadraticCurveTo(rightMid[0], rightMid[1], apex[0], apex[1]);
        ctx.closePath();
        ctx.fill();
      } else {
        const R: [number, number] = [
          lerp(ear.tip[0], ear.outer[0], 0.7),
          lerp(ear.tip[1], ear.outer[1], 0.7),
        ];
        const Y: [number, number] = [
          lerp(ear.tip[0], ear.inner[0], 0.7),
          lerp(ear.tip[1], ear.inner[1], 0.7),
        ];
        const apex: [number, number] = [
          lerp(ear.tip[0], R[0], 0.2),
          lerp(ear.tip[1], R[1], 0.2),
        ];
        ctx.beginPath();
        ctx.moveTo(apex[0], apex[1]);
        ctx.lineTo(R[0], R[1]);
        ctx.lineTo(Y[0], Y[1]);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // In-clip noses for feline / rabbit / flat (canine snout & beaks are drawn outside clip so they protrude!)
  if (features.showNose && !hasSnout && features.muzzle !== "beak-short" && features.muzzle !== "beak-hooked") {
    if (features.muzzle === "rabbit") {
      const [nx, ny] = mapFace(0, 16, 27);
      ctx.fillStyle = palette.nose;
      ctx.beginPath();
      ctx.ellipse(nx, ny, 4.2 * cy, 3.0 * cp, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.outline;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(nx, ny + 3);
      ctx.lineTo(nx, ny + 8);
      ctx.moveTo(nx - 5, ny + 10);
      ctx.quadraticCurveTo(nx, ny + 7, nx + 5, ny + 10);
      ctx.stroke();
    } else if (pattern.type === "pointed") {
      // Siamese / pointed nose geometry
      const [E, R] = mix2(sc(project(0, P + 14, 24)), [38 * hw, 26 * hh]);
      ctx.fillStyle = palette.nose;
      ctx.beginPath();
      ctx.moveTo(E - 3.1 * cy, R);
      ctx.quadraticCurveTo(E, R - 2, E + 3.1 * cy, R);
      ctx.quadraticCurveTo(E, R + 5, E - 3.1 * cy, R);
      ctx.fill();
    } else if (features.muzzle !== "flat") {
      // Standard cat nose triangle (exact huangzongzi geometry)
      const n0 = mapFace(-4, 17, 26);
      const n1 = mapFace(0, 15, 27);
      const n2 = mapFace(4, 17, 26);
      const n3 = mapFace(0, 25, 28);
      ctx.fillStyle = palette.nose;
      ctx.beginPath();
      ctx.moveTo(n0[0], n0[1]);
      ctx.quadraticCurveTo(n1[0], n1[1], n2[0], n2[1]);
      ctx.quadraticCurveTo(n3[0], n3[1], n0[0], n0[1]);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore(); // end headPath clip

  // Floppy ear overlay stroke/crease so hanging dog ears read cleanly over cheek edge
  if (features.ears === "floppy") {
    ctx.save();
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.15;
    for (const ear of [leftEar, rightEar]) {
      const ep = new Path2D();
      ep.moveTo(ear.inner[0], ear.inner[1]);
      ep.bezierCurveTo(
        ear.innerBase[0],
        ear.innerBase[1],
        ear.innerTip[0],
        ear.innerTip[1],
        ear.tip[0],
        ear.tip[1],
      );
      ctx.stroke(ep);
    }
    ctx.restore();
  }

  // Side-view profile strokes (`o > 0`)
  if (o > 0) {
    ctx.save();
    ctx.globalAlpha *= o;
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.9;
    ctx.stroke(upperPath);

    const chinPath = new Path2D();
    chinPath.moveTo(rightCheekEnd[0], rightCheekEnd[1]);
    chinPath.bezierCurveTo(
      chinCtrl1[0],
      chinCtrl1[1],
      chinCtrl2[0],
      chinCtrl2[1],
      startX[0],
      startX[1],
    );
    if (p.bodyMask) {
      ctx.save();
      const inv = new Path2D();
      inv.rect(-2048, -2048, 4096, 4096);
      inv.addPath(p.bodyMask);
      ctx.clip(inv, "evenodd");
      ctx.stroke(chinPath);
      ctx.restore();
    } else {
      ctx.stroke(chinPath);
    }
    ctx.restore();
  }

  // 4) Eyes (driven by features.eyes, features.pupil, features.eyeHighlight, proportions.eyeScale)
  const openRatio = clamp(1 - p.closed, 0, 1);
  const mat = ctx.getTransform();
  const tiltComp =
    tension * 22 * (Math.abs(mat.d) > 1e-4 ? mat.b / mat.d : 0);

  // Canine eyes: -30% smaller diameter, -15% closer horizontally, lowered to sit along snout top (+4.5)
  const eyeScale = proportions.eyeScale * (isCanine ? 0.574 : 1.0);
  const eyeYShift = isCanine ? 4.5 : 0;
  const eyeFrontX = isCanine ? 18.7 : 23;
  let irisRx = 16.4;
  let irisRy = 14.7;
  if (features.eyes === "almond") {
    irisRx = 16.8;
    irisRy = 12.2;
  } else if (features.eyes === "wide") {
    irisRx = 18.0;
    irisRy = 16.5;
  } else if (features.eyes === "bead") {
    irisRx = 8.6;
    irisRy = 8.6;
  }
  irisRx *= eyeScale;
  irisRy *= eyeScale;

  for (const side of [-1, 1] as const) {
    const E = Math.max(0, side * S);
    const isNear = side < 0;
    const frontCenter = sc(
      project(side * eyeFrontX + p.turn * 0.35, P + eyeYShift, 16 - 24 * E),
    );
    const sideCenter: [number, number] = isNear
      ? [(isCanine ? 21 : 14) * hw, (8 + eyeYShift + 8 * tension) * hh]
      : [(isCanine ? 39 : 36) * hw, (8 + eyeYShift + 8 * tension) * hh - tiltComp];
    const center = mix2(frontCenter, sideCenter);

    const sxFront =
      (Math.cos(p.yaw + side * 0.29) / Math.cos(0.29)) * (1 - 0.12 * E);
    const sxSide = isNear ? 1.02 + 0.1 * tension : 0.32;
    const sx = Math.max(0.05, lerp(sxFront, sxSide, o));
    const syScale = Math.max(0.1, cp);
    const eyeRot = (isNear ? 0.12 : -0.1) * (1 - o);

    ctx.save();
    ctx.translate(center[0], center[1]);
    ctx.rotate(eyeRot);
    ctx.scale(sx, syScale);

    if (openRatio < 0.08) {
      // Closed / squint eye arc (canine: thicker dark-brown pigmented terrier eyelid crease matching 11-squint.jpg)
      ctx.beginPath();
      if (isCanine) {
        ctx.moveTo(-12.5 * eyeScale, 1.8);
        ctx.quadraticCurveTo(0, 5.2 * eyeScale, 12.5 * eyeScale, 0.8);
        ctx.strokeStyle = "#2b211b";
        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";
        ctx.stroke();
      } else {
        ctx.moveTo(-13 * eyeScale, 2);
        ctx.quadraticCurveTo(0, 7.5 * eyeScale, 13 * eyeScale, 1);
        ctx.strokeStyle = palette.eye;
        ctx.lineWidth = 1.35;
        ctx.stroke();
      }
    } else {
      ctx.scale(1, openRatio);

      const u = -23 + 20 * tension;
      const d = side * (11 + 4 * o) * tension;

      ctx.save();
      if (tension > 0.001) {
        ctx.beginPath();
        ctx.moveTo(-21, u + d);
        ctx.lineTo(21, u - d);
        ctx.lineTo(26, 30);
        ctx.lineTo(-26, 30);
        ctx.closePath();
        ctx.clip();
      }

      // Iris
      const irisPath = new Path2D();
      irisPath.ellipse(0, 0, irisRx, irisRy, 0, 0, Math.PI * 2);
      ctx.fillStyle = palette.eye;
      ctx.fill(irisPath);

      // Pupil clipped to iris
      if (features.pupil !== "none") {
        ctx.save();
        ctx.clip(irisPath);
        const prx = (features.pupil === "round" ? 7.6 : 5.3) * eyeScale;
        const pry = (features.pupil === "round" ? 7.6 : 10.1) * eyeScale;
        ctx.beginPath();
        ctx.ellipse(p.gaze.x * 1.05, p.gaze.y * 1.05, prx, pry, 0, 0, Math.PI * 2);
        ctx.fillStyle = palette.pupil;
        ctx.fill();
        ctx.restore();
      }

      // Optional crisp eye highlight catchlight
      if (features.eyeHighlight) {
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(-irisRx * 0.28 + p.gaze.x * 0.35, -irisRy * 0.28 + p.gaze.y * 0.35, Math.max(2.1, irisRx * 0.22), 0, Math.PI * 2);
        ctx.fill();
      }

      // Dark pigmented canine eyelid rim (11-squint.jpg / 02-front-closeup.jpg)
      if (isCanine) {
        ctx.strokeStyle = "#1c1512";
        ctx.lineWidth = 1.45;
        ctx.stroke(irisPath);
        // Subtle thicker upper lash hood
        ctx.beginPath();
        ctx.ellipse(0, -0.35, irisRx * 1.02, irisRy * 1.02, 0, Math.PI * 1.12, Math.PI * 1.88);
        ctx.lineWidth = 2.0;
        ctx.lineCap = "round";
        ctx.stroke();
      }

      ctx.restore(); // end brow clip

      // Angry brow line during duel tension
      if (tension > 0.001) {
        ctx.beginPath();
        ctx.moveTo(-21, u + d);
        ctx.lineTo(21, u - d);
        ctx.strokeStyle = "#2e2422";
        ctx.lineWidth = 3 * tension;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  // 4b) Eyebrows (v1.1: subtle / bushy / arched, inside head transform stack)
  // Canine bushy brows: 4 short-arc stroke-only tufts (body darkened 8%, no solid fill blob)
  // angling outward & upward past brow silhouette, with faint 12%-darkened alpha=0.25 bottom shadow.
  if (features.eyebrows !== "none") {
    const timeSec = p.timeSec ?? 0;
    const reduced = Boolean(p.reducedMotion);
    const browStrokeColor = isCanine ? blendHex(palette.body, "#000000", 0.08) : palette.body;
    const browShadowColor = blendHex(palette.body, "#000000", 0.12);
    const browContourColor = isCanine ? blendHex(palette.body, "#000000", 0.24) : palette.outline;
    for (const side of [-1, 1] as const) {
      const E = Math.max(0, side * S);
      const isNear = side < 0;
      const frontCenter = sc(
        project(side * eyeFrontX + p.turn * 0.35, P + eyeYShift, 16 - 24 * E),
      );
      const sideCenter: [number, number] = isNear
        ? [(isCanine ? 21 : 14) * hw, (8 + eyeYShift + 8 * tension) * hh]
        : [(isCanine ? 39 : 36) * hw, (8 + eyeYShift + 8 * tension) * hh - tiltComp];
      const center = mix2(frontCenter, sideCenter);

      const sxFront =
        Math.max(0.45, (Math.cos(p.yaw + side * 0.29) / Math.cos(0.29)) * (1 - 0.1 * E));
      const sxSide = isNear ? 0.92 : 0.28;
      const sx = lerp(sxFront, sxSide, o);
      const browAlpha = side === 1 ? lerp(1, 0.72, o) : 1;
      const bobY = reduced ? 0 : Math.sin(timeSec * 1.9 + side * 0.7) * 0.55;

      const bx = center[0] + lerp(side * (isCanine ? 3.5 : 3.0) * hw, (isNear ? 2.5 : -2.5) * hw, o);
      const by = center[1] - (irisRy + (isCanine ? 6.2 : 3.8) * hh) + bobY;
      const dirX = o > 0.5 ? 1 : side;

      ctx.save();
      ctx.globalAlpha *= browAlpha;
      ctx.translate(bx, by);
      const tiltAngle =
        features.eyebrows === "arched"
          ? -dirX * 0.22
          : features.eyebrows === "bushy"
            ? -dirX * (isCanine ? 0.14 : 0.08) * (1 - o)
            : -dirX * 0.06;
      ctx.rotate(tiltAngle);

      if (features.eyebrows === "bushy" && isCanine) {
        // Stroke-only 4-arc terrier brow hair cluster (no filled patch/blob)
        const bw = 20.5 * hw * sx;
        const bh = 8.6 * hh;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // 1. Faint underside fluff shadow (body -12%, alpha 0.25)
        ctx.save();
        ctx.globalAlpha *= 0.25;
        ctx.strokeStyle = browShadowColor;
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(-dirX * bw * 0.52, bh * 0.28);
        ctx.quadraticCurveTo(dirX * bw * 0.18, bh * 0.02, dirX * bw * 0.98, bh * 0.22);
        ctx.stroke();
        ctx.restore();

        // 4 short arcs curving obliquely outward-and-upward (protruding past brow contour)
        const arcs: readonly (readonly [number, number, number, number, number, number, number])[] = [
          // [x0, y0, cx, cy, x1, y1, lw]
          [-0.56, 0.25, -0.34, -0.52, -0.02, -0.68, 2.3],
          [-0.24, 0.16, 0.08, -0.78, 0.44, -0.82, 2.5],
          [0.08, 0.12, 0.52, -0.76, 0.96, -0.48, 2.4],
          [0.36, 0.18, 0.88, -0.34, 1.24, -0.04, 2.1],
        ];

        // 2. Delicate contour backing (soft fur separation without gray-bar look)
        ctx.save();
        ctx.globalAlpha *= 0.36;
        ctx.strokeStyle = browContourColor;
        for (const [x0, y0, cx, cy, x1, y1, lw] of arcs) {
          ctx.lineWidth = lw + 0.95;
          ctx.beginPath();
          ctx.moveTo(dirX * bw * x0, bh * y0);
          ctx.quadraticCurveTo(dirX * bw * cx, bh * cy, dirX * bw * x1, bh * y1);
          ctx.stroke();
        }
        ctx.restore();

        // 3. Main brow hair strokes (body darkened 8%, stroke only — no fill)
        ctx.strokeStyle = browStrokeColor;
        for (const [x0, y0, cx, cy, x1, y1, lw] of arcs) {
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(dirX * bw * x0, bh * y0);
          ctx.quadraticCurveTo(dirX * bw * cx, bh * cy, dirX * bw * x1, bh * y1);
          ctx.stroke();
        }
      } else if (features.eyebrows === "bushy") {
        // Non-canine bushy brow
        const bw = 20.5 * hw * sx;
        const bh = 9.8 * hh;
        const tuft = new Path2D();
        tuft.moveTo(-dirX * bw * 0.66, bh * 0.28);
        tuft.quadraticCurveTo(-dirX * bw * 0.56, -bh * 0.76, -dirX * bw * 0.22, -bh * 0.88);
        tuft.quadraticCurveTo(dirX * bw * 0.04, -bh * 1.24, dirX * bw * 0.26, -bh * 0.92);
        tuft.quadraticCurveTo(dirX * bw * 0.62, -bh * 1.02, dirX * bw * 0.76, -bh * 0.44);
        tuft.quadraticCurveTo(dirX * bw * 1.12, -bh * 0.14, dirX * bw * 0.96, bh * 0.24);
        tuft.quadraticCurveTo(dirX * bw * 0.52, bh * 0.56, dirX * bw * 0.12, bh * 0.44);
        tuft.quadraticCurveTo(-dirX * bw * 0.3, bh * 0.52, -dirX * bw * 0.66, bh * 0.28);
        tuft.closePath();
        ctx.fillStyle = palette.body;
        ctx.fill(tuft);
        ctx.strokeStyle = palette.outline;
        ctx.lineWidth = 1.25;
        ctx.stroke(tuft);
      } else if (features.eyebrows === "arched") {
        const bw = 16.5 * hw * sx;
        const bh = 7.2 * hh;
        const arch = new Path2D();
        arch.moveTo(-dirX * bw * 0.65, bh * 0.35);
        arch.quadraticCurveTo(0, -bh * 1.15, dirX * bw * 0.78, -bh * 0.25);
        arch.quadraticCurveTo(dirX * bw * 0.85, bh * 0.12, dirX * bw * 0.58, bh * 0.22);
        arch.quadraticCurveTo(0, -bh * 0.45, -dirX * bw * 0.55, bh * 0.55);
        arch.closePath();
        ctx.fillStyle = browStrokeColor;
        ctx.fill(arch);
        ctx.strokeStyle = browContourColor;
        ctx.lineWidth = 1.25;
        ctx.stroke(arch);
      } else {
        // "subtle"
        const bw = 13.5 * hw * sx;
        const bh = 4.5 * hh;
        const sub = new Path2D();
        sub.moveTo(-dirX * bw * 0.6, bh * 0.25);
        sub.quadraticCurveTo(0, -bh * 0.75, dirX * bw * 0.65, bh * 0.15);
        sub.quadraticCurveTo(0, -bh * 0.15, -dirX * bw * 0.6, bh * 0.25);
        sub.closePath();
        ctx.fillStyle = browStrokeColor;
        ctx.fill(sub);
        ctx.strokeStyle = browContourColor;
        ctx.lineWidth = 1.05;
        ctx.stroke(sub);
      }
      ctx.restore();
    }
  }

  // Protruding canine snout or avian beak (drawn outside headPath clip so it projects!)
  if (hasSnout) {
    drawCanineSnout(ctx, char, project, mix2, o, P, cy, cp, tension);
  } else if (
    features.showNose &&
    (features.muzzle === "beak-short" || features.muzzle === "beak-hooked")
  ) {
    const [bx, by] = mix2(sc(project(0, P + 14, 28)), [44 * hw, 22 * hh]);
    const beak = new Path2D();
    beak.moveTo(bx - 7 * cy, by - 2);
    beak.quadraticCurveTo(bx, by - 6, bx + 7 * cy, by - 2);
    beak.lineTo(bx, by + (features.muzzle === "beak-hooked" ? 13 : 8));
    beak.closePath();
    ctx.fillStyle = palette.nose;
    ctx.fill(beak);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.1;
    ctx.stroke(beak);
  }

  // 4c) Howl open mouth & articulated lower jaw (v1.2, inside head transform stack, before whiskers)
  if (jawOpenFactor > 0.001) {
    const jawPivotX = (isCanine ? 29 : 26) * hw;
    const jawPivotY = 24 * hh;
    const jawLen = (isLongSnout ? 44 : isCanine ? 38 : 24) * hw;
    const upperTipX = jawPivotX + jawLen;
    const upperTipY = jawPivotY - 1.5 * hh;
    const lowerTipX = jawPivotX + jawLen * Math.cos(howlMouthOpenRad);
    const lowerTipY = jawPivotY + jawLen * Math.sin(howlMouthOpenRad);

    ctx.save();
    // 1. Dark oral cavity wedge
    const cavity = new Path2D();
    cavity.moveTo(jawPivotX - 3 * hw, jawPivotY - 1 * hh);
    cavity.quadraticCurveTo(
      jawPivotX + jawLen * 0.55,
      jawPivotY - 2.5 * hh,
      upperTipX,
      upperTipY,
    );
    cavity.quadraticCurveTo(
      (upperTipX + lowerTipX) * 0.5 + 2.5 * hw,
      (upperTipY + lowerTipY) * 0.5,
      lowerTipX,
      lowerTipY,
    );
    cavity.quadraticCurveTo(
      jawPivotX + jawLen * 0.4,
      jawPivotY + jawLen * Math.sin(howlMouthOpenRad) * 0.62,
      jawPivotX - 3 * hw,
      jawPivotY + 3.5 * hh,
    );
    cavity.closePath();
    ctx.fillStyle = "#3a1c1e";
    ctx.fill(cavity);

    // 2. Soft tongue highlight clipped to oral cavity
    ctx.save();
    ctx.clip(cavity);
    ctx.globalAlpha *= clamp(jawOpenFactor * 1.15, 0, 0.92);
    ctx.fillStyle = "#d97b82";
    const tAngle = howlMouthOpenRad * 0.65;
    ctx.beginPath();
    ctx.ellipse(
      jawPivotX + jawLen * 0.48 * Math.cos(tAngle),
      jawPivotY + jawLen * 0.48 * Math.sin(tAngle) + 2.0 * hh,
      jawLen * 0.36,
      5.4 * hh * clamp(jawOpenFactor + 0.2, 0.3, 1),
      tAngle,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    // Dark canine upper lip line (10-open-mouth.jpg)
    if (isCanine) {
      ctx.save();
      ctx.strokeStyle = "#261c1a";
      ctx.lineWidth = 1.6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(jawPivotX - 2 * hw, jawPivotY - 0.8 * hh);
      ctx.quadraticCurveTo(jawPivotX + jawLen * 0.55, jawPivotY - 2.4 * hh, upperTipX, upperTipY);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Articulated lower jaw rotated clockwise by +mouthOpenRad around jawPivot
    ctx.save();
    ctx.translate(jawPivotX, jawPivotY);
    ctx.rotate(howlMouthOpenRad);

    const jawPath = new Path2D();
    jawPath.moveTo(-5 * hw, 0);
    jawPath.lineTo(jawLen * 0.95, 0.5 * hh);
    jawPath.quadraticCurveTo(jawLen * 1.03, 6.0 * hh, jawLen * 0.64, 10.0 * hh);
    jawPath.quadraticCurveTo(jawLen * 0.1, 12.6 * hh, -8 * hw, 9.2 * hh);
    jawPath.closePath();

    const jawFill =
      char.pattern.regions.has("muzzle") ||
      char.pattern.type === "bicolor" ||
      char.pattern.type === "tuxedo"
        ? palette.belly
        : palette.body;
    ctx.fillStyle = jawFill;
    ctx.fill(jawPath);

    // Stroke only the outer/bottom jaw contour so hinge blends naturally into cheek
    const jawStroke = new Path2D();
    jawStroke.moveTo(0, 0.5 * hh);
    jawStroke.lineTo(jawLen * 0.95, 0.5 * hh);
    jawStroke.quadraticCurveTo(jawLen * 1.03, 6.0 * hh, jawLen * 0.64, 10.0 * hh);
    jawStroke.quadraticCurveTo(jawLen * 0.1, 12.6 * hh, -6 * hw, 9.2 * hh);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.65;
    ctx.stroke(jawStroke);

    // Dark lower lip edge along top of open canine lower jaw
    if (isCanine) {
      ctx.strokeStyle = "#261c1a";
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, 0.4 * hh);
      ctx.lineTo(jawLen * 0.92, 0.5 * hh);
      ctx.stroke();
    }
    ctx.restore();

    ctx.restore();
  }

  // 5) Duel cheek puff (`tension > 0`)
  let puffAnchor: [number, number] | null = null;
  if (tension > 0.001) {
    const G = mix2(sc(project(0, P + 20, 26)), [(26 + snoutOutX * 0.4) * hw, 38 * hh]);
    puffAnchor = G;
    const scaleX = tension * (cy + (1.12 - cy) * o);
    const scaleY = tension * cp;
    const F = (x: number, y: number): [number, number] => [
      x * (1 + (x < 0 ? 0.07 : -0.46) * o),
      y * (x > 0 ? 1 - 0.18 * o : 1) - 0.14 * x * o,
    ];

    const puff = new Path2D();
    const p0 = F(-14, -2);
    const q1a = F(-10, -9);
    const q1b = F(0, -4);
    const q2a = F(11, -9);
    const q2b = F(14, -1);
    const c1a = F(15, 8);
    const c1b = F(6, 11);
    const c1c = F(0, 4);
    const c2a = F(-7, 12);
    const c2b = F(-17, 8);

    puff.moveTo(p0[0], p0[1]);
    puff.quadraticCurveTo(q1a[0], q1a[1], q1b[0], q1b[1]);
    puff.quadraticCurveTo(q2a[0], q2a[1], q2b[0], q2b[1]);
    puff.bezierCurveTo(c1a[0], c1a[1], c1b[0], c1b[1], c1c[0], c1c[1]);
    puff.bezierCurveTo(c2a[0], c2a[1], c2b[0], c2b[1], p0[0], p0[1]);
    puff.closePath();

    ctx.save();
    ctx.translate(G[0], G[1]);
    ctx.scale(scaleX, scaleY);
    ctx.fillStyle = palette.puffCheek;
    ctx.fill(puff);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.8;
    ctx.stroke(puff);
    ctx.restore();
  }

  // 6) Whiskers: v1.0 legacy numeric path (exact pixel parity for builtins) vs v1.1 styled path
  if (features.whiskerStyle === "legacy" && features.whiskers > 0) {
    const puffSnap = tension > 0 ? smoothstep(Math.min(1, tension * 8)) : 0;
    const whiskerCount = features.whiskers;

    const drawWhiskerPass = (color: string, clipped: boolean): void => {
      ctx.save();
      if (clipped) ctx.clip(headPath);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.35;

      for (const side of [-1, 1] as const) {
        if (side === 1 && o >= 0.999) continue;
        const sideAlpha = side === 1 ? 1 - o * o : 1;
        if (sideAlpha <= 0.005) continue;

        ctx.save();
        ctx.globalAlpha *= sideAlpha;

        for (let idx = 0; idx < whiskerCount; idx++) {
          const Ft = 25 + idx * 5 + 6 * p.keyboardReady;
          const be = -0.6 + idx * 3.4;

          let w0 = mix2(
            sc(project(side * (29 + idx * 0.5), Ft, 31)),
            side < 0 ? [0, (26 + idx * 5) * hh] : [38 * hw, (26 + idx * 5) * hh],
          );
          const w1 = mix2(
            sc(project(side * 38, Ft + be * 0.5 - 0.45, 40)),
            side < 0 ? [-11 * hw, (26 + idx * 5) * hh] : [38 * hw, (26 + idx * 5) * hh],
          );
          const w2 = mix2(
            sc(project(side * (idx === 1 ? 48 : 46.5), Ft + be, 50)),
            side < 0 ? [-24 * hw, (22 + idx * 8) * hh] : [38 * hw, (26 + idx * 5) * hh],
          );

          if (puffAnchor && puffSnap > 0) {
            w0 = [
              lerp(w0[0], puffAnchor[0] + side * 6 * (1 - o * 0.5), puffSnap),
              lerp(w0[1], puffAnchor[1] + (idx - 1) * 3, puffSnap),
            ];
          }

          ctx.beginPath();
          ctx.moveTo(w0[0], w0[1]);
          ctx.quadraticCurveTo(w1[0], w1[1], w2[0], w2[1]);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    };

    drawWhiskerPass(palette.outerWhisker, false);
    drawWhiskerPass(palette.whisker, true);
  } else if (
    features.whiskerStyle === "short" ||
    features.whiskerStyle === "long" ||
    features.whiskerStyle === "drooping"
  ) {
    // v1.1 styled whiskers:
    // - Canine uses 3-layer fan-shaped terrier whisker tufts (3 + 4 + 4 = 11 strands/side)
    //   with natural arcs, staggered lengths, and clean exterior fan spacing (>=4 connected comps).
    // - Non-canine keeps 2-3 clean Bezier curves per side.
    // Color = body darkened 15% (slight per-layer depth), stroke scales with `scale` not `bubbleScale`,
    // sway disabled under `reducedMotion`, upper-muzzle anchor prevents jaw overlap during howl.
    const style = features.whiskerStyle;
    const lenMult = style === "short" ? 0.62 : style === "long" ? 1.05 : 0.96;
    const timeSec = p.timeSec ?? 0;
    const reduced = Boolean(p.reducedMotion);
    const droopScale = style === "drooping" ? 1 - 0.35 * jawOpenFactor : 1;
    const howlLift = jawOpenFactor * 9.0 * hh;
    const puffSnap = tension > 0 ? smoothstep(Math.min(1, tension * 8)) : 0;

    const useCanineDroopingBeard =
      isCanine &&
      (style === "drooping" || (style === "long" && features.coatLength === "long"));

    if (useCanineDroopingBeard) {
      // Lush fluffy white downward-draping 3-layer terrier beard ("络腮胡", matching 02-front-closeup.jpg):
      // - 2 inner white filled scalloped beard cushion arcs per side + 1px ultra-soft outer contour (body -10%, alpha 0.18)
      // - 3 layers of cubic Bezier strands (14 strands/side: Layer 0 short upper 4, Layer 1 mid 5, Layer 2 longest lower 5)
      // - Steep ~68 deg downward droop hanging well below jawline with 15-25 deg outward feathery tip flare,
      //   root darkened 6% for fluffy depth, pure #FFFFFF body, sweeping cleanly clear of open jaw during howl.
      const droopBoost = style === "drooping" ? 1.08 : 1.0;
      const howlPull = jawOpenFactor;
      const beardWhite = "#ffffff";
      const beardRootColor = blendHex("#ffffff", "#000000", 0.06); // #f0f0f0 root depth
      const beardOutline = blendHex(palette.body, "#000000", 0.10);
      const beardFurShadow = blendHex(palette.body, "#000000", 0.12);

      // Cubic Bezier strand descriptors:
      // [layer, x0, y0, x1, y1, x2, y2, x3, y3, lw]
      // Layer 2 (bottom/longest, 5 strands), Layer 1 (mid, 5 strands), Layer 0 (upper, 4 strands) = 14/side
      const beardStrands: readonly (readonly [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ])[] = [
        // Layer 2: longest lower drooping beard curtain (hanging deep below chin to y=66..73)
        [2, 7.5, 31.0, 9.0, 47.0, 12.0, 59.0, 18.0, 69.5, 2.3],
        [2, 14.0, 30.0, 16.5, 48.0, 21.0, 61.0, 29.0, 72.0, 2.45],
        [2, 21.0, 28.5, 25.0, 46.5, 30.5, 60.0, 40.5, 70.0, 2.45],
        [2, 28.5, 27.0, 33.5, 44.5, 40.0, 56.5, 51.5, 65.0, 2.3],
        [2, 35.5, 25.5, 42.0, 40.5, 49.0, 51.0, 60.5, 58.0, 2.15],
        // Layer 1: mid fluffy cheek-to-beard drape (5 strands, curving down & flaring out)
        [1, 11.5, 27.5, 13.5, 41.5, 17.5, 52.0, 24.5, 61.5, 2.2],
        [1, 18.5, 26.5, 22.0, 40.5, 27.0, 51.0, 36.0, 59.5, 2.35],
        [1, 25.5, 25.0, 30.5, 38.5, 37.0, 48.0, 47.5, 55.0, 2.3],
        [1, 32.5, 23.5, 39.0, 35.5, 46.5, 44.0, 58.0, 49.5, 2.15],
        [1, 38.5, 22.0, 46.0, 32.5, 54.0, 39.5, 64.5, 44.0, 1.95],
        // Layer 0: shorter upper muzzle-side fluffy cascade (4 strands)
        [0, 15.0, 23.5, 18.0, 34.0, 22.0, 41.5, 28.5, 48.5, 2.05],
        [0, 22.0, 22.5, 26.5, 32.5, 32.0, 39.5, 40.5, 45.0, 2.1],
        [0, 29.0, 21.5, 35.0, 30.0, 41.5, 36.0, 51.0, 40.0, 2.0],
        [0, 35.5, 20.5, 43.0, 27.5, 50.5, 32.0, 60.5, 35.0, 1.85],
      ];

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (const side of [-1, 1] as const) {
        const sideAlpha = side === 1 ? lerp(1, 0.38, o) : 1;
        if (sideAlpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha *= sideAlpha;

        const mapFront = (lx: number, ly: number, z: number): [number, number] =>
          sc(project(side * lx, ly + 2.5 * p.keyboardReady, z));

        // 1. Two inner white filled fluffy beard cushion arcs (gives cohesive lush "络腮胡" volume)
        // Side profile: lush vertical waterfall beard hanging clearly below jawline along full snout (05-side-profile.jpg),
        // sweeping cleanly back behind mouth hinge during howl so open mouth & dark lips stay 100% clear (10-open-mouth.jpg)
        const sLift = howlPull * 13.5;
        const sDropScale = (1 - 0.72 * howlPull) * droopBoost;
        const sideOriginX = (30 + snoutOutX * (side < 0 ? 0.84 : 0.92) - 12.5 * howlPull) * hw;
        const sideOriginY = (18.5 - 3.8 * howlPull) * hh;
        const sideDir = side < 0 ? -1 : 0.18;

        const mapBeardPt = (
          fx: number,
          fy: number,
          sxOff: number,
          syOff: number,
          fz = 38,
        ): [number, number] =>
          mix2(
            mapFront(fx, fy, fz),
            [
              sideOriginX + (sxOff * sideDir - 7.5 * howlPull) * hw,
              sideOriginY + (syOff * sDropScale - sLift * 0.68) * hh,
            ],
          );

        // Cushion A (outer/lower full fluffy U-beard volume bridging chin & hanging below jawline)
        const cA = new Path2D();
        const a0 = mapBeardPt(0, 31, -3, 1, 35);
        const a1 = mapBeardPt(40, 21, 22, 1, 36);
        const a2 = mapBeardPt(61, 41, 30, 22, 39);
        const a3 = mapBeardPt(57, 57, 22, 42, 40);
        const a4 = mapBeardPt(40, 68, 8, 49, 40);
        const a5 = mapBeardPt(18, 70, -6, 44, 39);
        const a6 = mapBeardPt(0, 65, -10, 22, 38);
        cA.moveTo(a0[0], a0[1]);
        cA.quadraticCurveTo(a1[0], a1[1], a2[0], a2[1]);
        cA.quadraticCurveTo(a3[0], a3[1], a4[0], a4[1]);
        cA.quadraticCurveTo(a5[0], a5[1], a6[0], a6[1]);
        cA.closePath();

        // Outer-only contour (omits vertical chin centerline seam a6->a0 so front U-beard is seamless!)
        const cAOuter = new Path2D();
        cAOuter.moveTo(a1[0], a1[1]);
        cAOuter.quadraticCurveTo(a2[0], a2[1], a3[0], a3[1]);
        cAOuter.quadraticCurveTo(a4[0], a4[1], a5[0], a5[1]);
        cAOuter.quadraticCurveTo(
          lerp(a5[0], a6[0], 0.5),
          lerp(a5[1], a6[1], 0.5) + 1.2,
          a6[0],
          a6[1],
        );

        // Cushion B (inner/upper cascading cheek-beard arc for layered puffiness)
        const cB = new Path2D();
        const b0 = mapBeardPt(0, 26, -1, 0, 35);
        const b1 = mapBeardPt(38, 20, 18, 0, 36);
        const b2 = mapBeardPt(55, 35, 24, 16, 39);
        const b3 = mapBeardPt(45, 53, 14, 32, 40);
        const b4 = mapBeardPt(22, 58, 0, 34, 39);
        const b5 = mapBeardPt(0, 52, -8, 17, 38);
        cB.moveTo(b0[0], b0[1]);
        cB.quadraticCurveTo(b1[0], b1[1], b2[0], b2[1]);
        cB.quadraticCurveTo(b3[0], b3[1], b4[0], b4[1]);
        cB.quadraticCurveTo(b5[0], b5[1], b0[0], b0[1]);
        cB.closePath();

        // Root-to-tip gradient on cushions (6% darkened at root for natural thickness -> pure #FFFFFF tips)
        const gradA = ctx.createLinearGradient(a0[0], a0[1], a4[0], a4[1]);
        gradA.addColorStop(0.0, beardRootColor);
        gradA.addColorStop(0.32, beardWhite);
        gradA.addColorStop(1.0, beardWhite);

        // Soft drop shadow beneath beard cushion onto neck/chest
        ctx.save();
        ctx.translate(0, 2.2);
        ctx.globalAlpha *= 0.16;
        ctx.fillStyle = beardFurShadow;
        ctx.fill(cA);
        ctx.restore();

        ctx.fillStyle = gradA;
        ctx.fill(cA);
        ctx.fillStyle = beardWhite;
        ctx.fill(cB);

        // Delicate 1px outer-only contour around beard volume (seamless center, crisp in front & side views)
        ctx.save();
        ctx.globalAlpha *= lerp(0.22, 0.42, o);
        ctx.strokeStyle = o > 0.5 ? palette.outline : beardOutline;
        ctx.lineWidth = 1.05;
        ctx.stroke(o > 0.5 ? cA : cAOuter);
        ctx.restore();

        // 2. Compute all 14 cubic Bezier strands per side (3 layers, lower layer longest)
        const computed = beardStrands.map((st, idx) => {
          const [layer, x0, y0, x1, y1, x2, y2, x3, y3, lw] = st;
          const sway = reduced
            ? 0
            : Math.sin(timeSec * 1.85 + side * 0.8 + idx * 0.72) * (0.55 + layer * 0.22);

          const f0 = mapFront(x0, y0, 35);
          const f1 = mapFront(x1, y0 + (y1 - y0) * droopBoost, 37);
          const f2 = mapFront(x2, y0 + (y2 - y0) * droopBoost, 39);
          const f3 = mapFront(x3, y0 + (y3 - y0) * droopBoost + sway, 40);

          // Side-view hanging beard strands (full waterfall along muzzle extending clearly past lower jaw;
          // sweeps cleanly back/up in howl so open mouth & jaw stay 100% clear)
          const rowFrac = (idx % 5) / 4;
          const sBaseX =
            (31 + snoutOutX * (side < 0 ? 0.86 : 0.94) - layer * 4.2 - rowFrac * 15.0 - 13.0 * howlPull) *
            hw;
          const sBaseY = (18.0 + layer * 1.4 + rowFrac * 1.8 - 4.0 * howlPull) * hh;
          const sDrop = (20.0 + layer * 9.0 + rowFrac * 5.5) * sDropScale;
          const sBack = sideDir * (3.5 + layer * 2.8 + rowFrac * 4.5 + 16.0 * howlPull);

          const s0: [number, number] = [sBaseX, sBaseY];
          const s1: [number, number] = [
            sBaseX + sBack * 0.22 * hw,
            sBaseY + (sDrop * 0.44 - sLift * 0.35) * hh,
          ];
          const s2: [number, number] = [
            sBaseX + sBack * 0.58 * hw,
            sBaseY + (sDrop * 0.80 - sLift * 0.68) * hh,
          ];
          const s3: [number, number] = [
            sBaseX + (sBack + sideDir * 4.2) * hw,
            sBaseY + (sDrop - sLift) * hh + sway,
          ];

          let w0 = mix2(f0, s0);
          const w1 = mix2(f1, s1);
          const w2 = mix2(f2, s2);
          const w3 = mix2(f3, s3);

          if (puffAnchor && puffSnap > 0) {
            w0 = [
              lerp(w0[0], puffAnchor[0] + side * 6 * (1 - o * 0.5), puffSnap),
              lerp(w0[1], puffAnchor[1] + (layer - 1) * 3, puffSnap),
            ];
          }
          return { w0, w1, w2, w3, lw, layer };
        });

        // Pass 2a: Soft fur-separation shadow grooves between locks (gives fluffy layered depth)
        ctx.save();
        ctx.globalAlpha *= 0.22;
        ctx.strokeStyle = beardFurShadow;
        for (const { w0, w1, w2, w3, lw } of computed) {
          ctx.lineWidth = lw + 0.9;
          ctx.beginPath();
          ctx.moveTo(w0[0] + side * 0.6, w0[1] + 1.3);
          ctx.bezierCurveTo(
            w1[0] + side * 0.8,
            w1[1] + 1.5,
            w2[0] + side * 1.0,
            w2[1] + 1.6,
            w3[0] + side * 1.0,
            w3[1] + 1.6,
          );
          ctx.stroke();
        }
        ctx.restore();

        // Pass 2b: Layered white strands with 6%-darkened root -> pure #FFFFFF feathery tips
        for (const { w0, w1, w2, w3, lw } of computed) {
          const sGrad = ctx.createLinearGradient(w0[0], w0[1], w3[0], w3[1]);
          sGrad.addColorStop(0.0, beardRootColor);
          sGrad.addColorStop(0.28, beardWhite);
          sGrad.addColorStop(1.0, beardWhite);
          ctx.strokeStyle = sGrad;
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(w0[0], w0[1]);
          ctx.bezierCurveTo(w1[0], w1[1], w2[0], w2[1], w3[0], w3[1]);
          ctx.stroke();
        }

        ctx.restore();
      }
      ctx.restore();
    } else if (isCanine) {
      // Lighter outward canine whiskers for `short` or non-long-coat `long`
      const fanStrands: readonly (readonly [number, number, number, number, number, number])[] =
        style === "short"
          ? [
              [0, 14.5, -8.5, 0.78, -3.5, 1.35],
              [0, 16.0, -3.5, 0.56, -2.0, 1.2],
              [1, 19.5, 1.5, 0.95, -1.5, 1.55],
              [1, 21.0, 5.5, 0.62, 0.5, 1.25],
              [2, 24.5, 10.5, 0.88, 2.5, 1.45],
              [2, 26.0, 15.0, 0.58, 3.5, 1.2],
            ]
          : [
              [0, 13.5, -10.0, 0.92, -4.5, 1.4],
              [0, 14.8, -6.5, 0.56, -3.2, 1.2],
              [0, 16.0, -3.5, 0.44, -2.0, 1.15],
              [1, 18.2, -1.0, 1.06, -2.2, 1.6],
              [1, 19.5, 2.0, 0.54, -0.8, 1.25],
              [1, 21.0, 5.5, 1.02, 0.8, 1.55],
              [1, 22.2, 8.2, 0.52, 1.6, 1.2],
              [2, 24.5, 12.2, 0.96, 3.2, 1.5],
              [2, 25.8, 15.5, 0.5, 4.0, 1.2],
              [2, 27.2, 19.2, 0.86, 5.0, 1.4],
              [2, 28.4, 21.5, 0.46, 5.4, 1.15],
            ];

      const layerColors = [
        blendHex(palette.body, "#000000", 0.14),
        blendHex(palette.body, "#000000", 0.16),
        blendHex(palette.body, "#000000", 0.18),
      ];

      ctx.save();
      ctx.lineCap = "round";

      for (const side of [-1, 1] as const) {
        const sideAlpha = side === 1 ? lerp(1, 0.76, o) : 1;
        if (sideAlpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha *= sideAlpha;

        for (let idx = 0; idx < fanStrands.length; idx++) {
          const [layer, yBase, dY, lRat, arch, lw] = fanStrands[idx];
          const sway = reduced
            ? 0
            : Math.sin(timeSec * 2.1 + side * 0.8 + idx * 0.9) * (0.65 + 0.85 * lRat);

          const effDroop =
            style === "drooping" ? (dY + 7.5) * droopScale : dY;
          const yFront = yBase + 3.5 * p.keyboardReady;
          const startXFront = 22.5 + layer * 1.6;
          const tipSpanX = startXFront + 56 * lenMult * lRat;

          const f0 = sc(project(side * startXFront, yFront, 34));
          const f1 = sc(
            project(
              side * (startXFront + (tipSpanX - startXFront) * 0.52),
              yFront + effDroop * 0.42 + arch,
              38,
            ),
          );
          const f2 = sc(
            project(side * tipSpanX, yFront + effDroop + sway, 42),
          );

          // Side-view fan: anchored strictly on upper blocky snout behind nose & >= 3.5*hh above jawPivot (y=24*hh)
          const sideY0 = (16.5 + layer * 1.7 + (idx % 3) * 0.45) * hh;
          const s0: [number, number] =
            side < 0
              ? [(34 + snoutOutX * 0.42 + layer * 1.0) * hw, sideY0]
              : [(34 + snoutOutX * 0.78) * hw, (18.5 + layer * 1.2) * hh];
          const sideSpread = (effDroop * 0.38 - howlLift) * hh;
          const sideLen = 34 * lenMult * lRat;
          const s1: [number, number] =
            side < 0
              ? [s0[0] - sideLen * 0.52 * hw, sideY0 + sideSpread * 0.45 + arch * 0.35 * hh]
              : [s0[0] + sideLen * 0.34 * hw, s0[1] + sideSpread * 0.35 + arch * 0.3 * hh];
          const s2: [number, number] =
            side < 0
              ? [s0[0] - sideLen * hw, sideY0 + sideSpread + sway]
              : [s0[0] + sideLen * 0.56 * hw, s0[1] + sideSpread * 0.78 + sway];

          let w0 = mix2(f0, s0);
          const w1 = mix2(f1, s1);
          const w2 = mix2(f2, s2);

          if (puffAnchor && puffSnap > 0) {
            w0 = [
              lerp(w0[0], puffAnchor[0] + side * 6 * (1 - o * 0.5), puffSnap),
              lerp(w0[1], puffAnchor[1] + (layer - 1) * 3, puffSnap),
            ];
          }

          ctx.strokeStyle = layerColors[layer];
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.moveTo(w0[0], w0[1]);
          ctx.quadraticCurveTo(w1[0], w1[1], w2[0], w2[1]);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    } else {
      const strandCount = style === "short" ? 2 : 3;
      const whiskerColor = blendHex(palette.body, "#000000", 0.15);

      ctx.save();
      ctx.strokeStyle = whiskerColor;
      ctx.lineWidth = style === "short" ? 1.65 : 1.85;
      ctx.lineCap = "round";

      for (const side of [-1, 1] as const) {
        const sideAlpha = side === 1 ? lerp(1, 0.72, o) : 1;
        if (sideAlpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha *= sideAlpha;

        for (let idx = 0; idx < strandCount; idx++) {
          const sway = reduced
            ? 0
            : Math.sin(timeSec * 2.1 + side * 0.8 + idx * 1.15) * (style === "short" ? 0.9 : 1.5);

          const yFront = 18 + idx * 5.6 + 4 * p.keyboardReady;
          const droopFront =
            style === "drooping"
              ? (7.5 + idx * 10.5) * droopScale
              : style === "long"
                ? -2.5 + idx * 9.5
                : -2.0 + idx * 7.2;
          const tipSpanX = 24 + 54 * lenMult - (idx === 2 ? 3 : 0);

          const f0 = sc(project(side * (23 + idx * 1.1), yFront, 30));
          const f1 = sc(
            project(
              side * (23 + (tipSpanX - 23) * 0.48),
              yFront + (style === "drooping" ? droopFront * 0.32 : droopFront * 0.42 - 2.0),
              34,
            ),
          );
          const f2 = sc(project(side * tipSpanX, yFront + droopFront + sway, 38));

          const s0: [number, number] =
            side < 0
              ? [(31 + idx * 1.4) * hw, (13.0 + idx * 2.7) * hh]
              : [(46 + idx * 1.0) * hw, (14.2 + idx * 2.3) * hh];
          const sideDroop = style === "drooping" ? (6 + idx * 4.5) * droopScale : idx * 3.0;
          const s1: [number, number] =
            side < 0
              ? [(12 - idx * 2.5) * hw, (13.5 + idx * 4.6 + sideDroop * 0.45 - howlLift * 0.5) * hh]
              : [(55 + lenMult * 5) * hw, (12.5 + idx * 3.6 + sideDroop * 0.35 - howlLift * 0.5) * hh];
          const s2: [number, number] =
            side < 0
              ? [
                  (-10 - lenMult * 16 + idx * 2) * hw,
                  (15.5 + idx * 7.2 + sideDroop * 1.15 - howlLift) * hh + sway,
                ]
              : [
                  (61 + lenMult * 13 - idx * 1.5) * hw,
                  (11.0 + idx * 5.2 + sideDroop * 0.9 - howlLift) * hh + sway,
                ];

          let w0 = mix2(f0, s0);
          const w1 = mix2(f1, s1);
          const w2 = mix2(f2, s2);

          if (puffAnchor && puffSnap > 0) {
            w0 = [
              lerp(w0[0], puffAnchor[0] + side * 6 * (1 - o * 0.5), puffSnap),
              lerp(w0[1], puffAnchor[1] + (idx - 1) * 3, puffSnap),
            ];
          }

          ctx.beginPath();
          ctx.moveTo(w0[0], w0[1]);
          ctx.quadraticCurveTo(w1[0], w1[1], w2[0], w2[1]);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    }
  }

  ctx.restore();
}

export function drawSeatedHead(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  pose: PoseState,
  reducedMotion = false,
): void {
  const off = headOffset(pose);
  const bodyH = char.proportions.bodyHeight;
  const canineLift = char.skeleton === "canine" ? -6 : 0;
  const pivotY = 330 - (330 - 127) * bodyH + canineLift + off.y + pose.breath;
  drawHead(ctx, char, {
    yaw: pose.headYaw,
    pitch: pose.headPitch,
    roll: headRoll(pose),
    pivotX: 231 + off.x,
    pivotY,
    gaze: pose.gaze,
    turn: pose.turn,
    closed: pose.closed,
    keyboardReady: pose.keyboardReady,
    earLeft: pose.earLeft,
    earRight: pose.earRight,
    sideBlend: 0,
    tension: 0,
    reducedMotion,
    timeSec: pose.timeSec,
  });
}
