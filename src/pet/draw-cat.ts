import {
  TABBY_ARM_RING,
  TABBY_CREAM,
  TABBY_EAR_INNER,
  TABBY_FLANK,
  TABBY_FUR,
  TABBY_NOSE,
  TABBY_STRIPE,
  TABBY_TAIL_TIP,
  clamp,
  lerp,
  lerpColor,
  lerpPoint,
  smoothstep,
  subdivideCubic,
} from "./constants";
import { computeEarGeometry, type EarGeometry } from "./hit-regions";
import {
  createHeadProjector,
  elbowControl,
  headOffset,
  headRoll,
  spineWeight,
} from "./projection";
import type { BreedPalette, Point2D, PoseState, Side } from "./types";

// §B.3 Cubic Bezier point sampler for tabby tail rings (`je`)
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

// §B.3 Seated tail with base-to-tip taper and uplifted tip angle (`es`)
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
      const r = lerp(baseRadius, tipRadius, smoothstep(u));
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

export function drawSeatedTail(
  ctx: CanvasRenderingContext2D,
  breed: BreedPalette,
  pose: PoseState,
): void {
  const s = pose.tail * 0.28;
  const o = pose.tailTip * 0.38;

  const p0: Point2D = { x: 282, y: 288 };
  const p1: Point2D = { x: 304, y: 290 };
  const p2: Point2D = { x: 315, y: 296 };
  const p3: Point2D = { x: 326, y: 279 + s };
  const q1: Point2D = { x: 336, y: 261 + s };
  const q2: Point2D = { x: 344, y: 253 + o };
  const q3: Point2D = { x: 362, y: 248 + o };

  const tailPath = buildTaperedTailPath(p0, p1, p2, p3, q1, q2, q3, 9.2, 7.0);

  ctx.save();
  ctx.fillStyle = breed.point ?? breed.fur;
  ctx.fill(tailPath);

  // Huangzongzi tail rings + light tip cap clipped cleanly inside tapered silhouette
  if (breed.tabby) {
    ctx.save();
    ctx.clip(tailPath);
    strokeCubicBand(ctx, p3, q1, q2, q3, 0.08, 0.24, TABBY_STRIPE, 20);
    strokeCubicBand(ctx, p3, q1, q2, q3, 0.46, 0.64, TABBY_STRIPE, 20);
    strokeCubicBand(ctx, p3, q1, q2, q3, 0.80, 1.0, TABBY_TAIL_TIP, 20);
    ctx.beginPath();
    ctx.arc(q3.x, q3.y, 9.0, 0, Math.PI * 2);
    ctx.fillStyle = TABBY_TAIL_TIP;
    ctx.fill();
    ctx.restore();
  }

  ctx.strokeStyle = breed.edge;
  ctx.lineWidth = 1.0;
  ctx.stroke(tailPath);
  ctx.restore();
}

// §B.4 Hind paw cubic segments (`Re`, `V`)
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

export function hindPawCubics(paw: HindPawSpec): Array<[Point2D, Point2D, Point2D]> {
  const [c1, c2] = subdivideCubic(paw.start, paw.p1, paw.p2, paw.toe);
  const c3: [Point2D, Point2D, Point2D] = [
    lerpPoint(paw.toe, paw.ctrl, 2 / 3),
    lerpPoint(paw.end, paw.ctrl, 2 / 3),
    paw.end,
  ];
  return [c1, c2, c3];
}

// §B.4 Huangzongzi chest bib & flank stripes (`tn`) — shared by seated (tSide=0) and handover (tSide∈[0,1])
export function drawTabbyTorsoMarkings(
  ctx: CanvasRenderingContext2D,
  tSide: number,
  mapPoint: (u: number, d: number) => Point2D,
): void {
  const mp = (
    front: readonly [number, number],
    side: readonly [number, number],
  ): Point2D => mapPoint(lerp(front[0], side[0], tSide), lerp(front[1], side[1], tSide));

  // Cream chest/belly bib `#fff4df`
  const bib = new Path2D();
  const b0 = mp([-46, -190], [64, -141]);
  const b1a = mp([-32, -155], [67, -122]);
  const b1b = mp([-16, -145], [62, -107]);
  const b1c = mp([-13, -109], [60, -98]);
  const b2a = mp([-12, -41], [58, -92]);
  const b2b = mp([-26, -18], [57, -83]);
  const b2c = mp([-38, 3], [58, -75]);
  const b3 = mp([37, 3], [80, -73]);
  const b4 = mp([13, -109], [97, -79]);
  const b5a = mp([16, -144], [106, -98]);
  const b5b = mp([48, -190], [86, -143]);

  bib.moveTo(b0.x, b0.y);
  bib.bezierCurveTo(b1a.x, b1a.y, b1b.x, b1b.y, b1c.x, b1c.y);
  bib.bezierCurveTo(b2a.x, b2a.y, b2b.x, b2b.y, b2c.x, b2c.y);
  bib.lineTo(b3.x, b3.y);
  bib.lineTo(b4.x, b4.y);
  bib.quadraticCurveTo(b5a.x, b5a.y, b5b.x, b5b.y);
  bib.closePath();

  ctx.fillStyle = TABBY_CREAM;
  ctx.fill(bib);

  // Reverse clip (evenodd) outside bib to draw 3 flank stripes per side `#bf8046`
  ctx.save();
  const invClip = new Path2D();
  invClip.rect(-2048, -2048, 4096, 4096);
  invClip.addPath(bib);
  ctx.clip(invClip, "evenodd");

  ctx.fillStyle = TABBY_FLANK;
  for (const side of [-1, 1] as const) {
    for (let k = 0; k < 3; k++) {
      const a = -130 + 23 * k;
      const r = -65 + 27 * k + (side + 1) * 7;
      const s0 = mp([side * 72, a], [r, -192]);
      const s1a = mp([side * 53, a + 15], [r - 6, -148]);
      const s1b = mp([side * 38, a + 12], [r + 7, -124 + (k % 2) * 11]);
      const s2a = mp([side * 55, a + 24], [r + 10, -152]);
      const s2b = mp([side * 73, a + 9], [r + 13, -192]);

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

// §B.4 Seated torso & hind paws (`nn`)
export function drawSeatedTorso(
  ctx: CanvasRenderingContext2D,
  breed: BreedPalette,
  pose: PoseState,
): void {
  const o = (x: number, y: number): Point2D => {
    const m = spineWeight(y);
    return {
      x: x + m * pose.trunk.x,
      y: y + m * (pose.trunk.y + pose.breath),
    };
  };
  const i = headOffset(pose);

  const torso = new Path2D();
  torso.moveTo(190 + i.x, 148 + i.y + pose.breath);

  const l1a = o(185, 183);
  const l1b = o(169, 216);
  const l1c = o(163, 254);
  torso.bezierCurveTo(l1a.x, l1a.y, l1b.x, l1b.y, l1c.x, l1c.y);

  const l2a = o(158, 277);
  const l2b = o(161, 302);
  torso.bezierCurveTo(l2a.x, l2a.y, l2b.x, l2b.y, HIND_PAWS.left.start.x, HIND_PAWS.left.start.y);

  for (const [c1, c2, end] of hindPawCubics(HIND_PAWS.left)) {
    torso.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  }

  // Belly bridge (`en`)
  torso.bezierCurveTo(209, 326, 249, 326, HIND_PAWS.right.start.x, HIND_PAWS.right.start.y);

  for (const [c1, c2, end] of hindPawCubics(HIND_PAWS.right)) {
    torso.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
  }

  const r1a = o(304, 295);
  const r1b = o(304, 260);
  const r1c = o(294, 229);
  torso.bezierCurveTo(r1a.x, r1a.y, r1b.x, r1b.y, r1c.x, r1c.y);

  const r2a = o(288, 209);
  const r2b = o(277, 176);
  torso.bezierCurveTo(r2a.x, r2a.y, r2b.x, r2b.y, 271 + i.x, 148 + i.y + pose.breath);
  torso.closePath();

  ctx.fillStyle = breed.fur;
  ctx.fill(torso);

  // Clipped breed torso markings
  ctx.save();
  ctx.clip(torso);

  if (breed.id === "siamese") {
    for (const paw of [HIND_PAWS.left, HIND_PAWS.right]) {
      const m = paw.marking;
      const grad = ctx.createLinearGradient(0, m.y - 12, 0, m.y + 2);
      grad.addColorStop(0, "#eee2cf");
      grad.addColorStop(0.6, "#765e4c");
      grad.addColorStop(1, "#3d2c22");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(m.x, m.y, 12, 10, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (breed.tabby) {
    drawTabbyTorsoMarkings(ctx, 0, (u, d) => o(231 + u, 330 + d));
    ctx.fillStyle = TABBY_CREAM;
    for (const paw of [HIND_PAWS.left, HIND_PAWS.right]) {
      ctx.beginPath();
      ctx.ellipse(paw.marking.x, paw.marking.y, 14, 14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();

  ctx.strokeStyle = breed.edge;
  ctx.lineWidth = 1;
  ctx.stroke(torso);
}

// §B.5 Tabby limb striped gradient (`le`) — shared by seated arms & standing legs
export function createTabbyLimbGradient(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  isRight: boolean,
  farDarken = 0,
): CanvasGradient {
  const fur = farDarken > 0 ? lerpColor(TABBY_FUR, "#be8046", farDarken) : TABBY_FUR;
  const ring = farDarken > 0 ? lerpColor(TABBY_ARM_RING, "#a66d39", farDarken) : TABBY_ARM_RING;
  const sock = farDarken > 0 ? lerpColor(TABBY_CREAM, "#eddec6", farDarken) : TABBY_CREAM;
  const l = isRight ? 0.71 : 0.8;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0.0, fur);
  grad.addColorStop(0.31, fur);
  grad.addColorStop(0.33, ring);
  grad.addColorStop(0.38, ring);
  grad.addColorStop(0.4, fur);
  grad.addColorStop(0.52, fur);
  grad.addColorStop(0.54, ring);
  grad.addColorStop(0.58, ring);
  grad.addColorStop(0.6, fur);
  grad.addColorStop(l, fur);
  grad.addColorStop(Math.min(1, l + 0.018), sock);
  grad.addColorStop(1.0, sock);
  return grad;
}

// §B.5 Seated forelimb & paw (`on` / `rn` / `os`)
export function drawArm(
  ctx: CanvasRenderingContext2D,
  breed: BreedPalette,
  pose: PoseState,
  side: Side,
): void {
  const { start, ctrl, paw, grip } = elbowControl(pose, side);

  const normalize = (dx: number, dy: number): Point2D => {
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };
  const perp = (v: Point2D): Point2D => ({ x: v.y, y: -v.x });

  const r = normalize(ctrl.x - start.x, ctrl.y - start.y);
  const l = normalize(paw.x - ctrl.x, paw.y - ctrl.y);
  const pr = perp(r);
  const pl = perp(l);

  const h = 10.2;
  const u = 15 + 7 * grip;
  const d = 6.5 + 1.2 * grip;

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
  const tipLeft: Point2D = { x: wristLeft.x + 14 * l.x, y: wristLeft.y + 14 * l.y };
  const tipRight: Point2D = { x: wristRight.x + 14 * l.x, y: wristRight.y + 14 * l.y };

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

  // Optional grip paw cup subpath `T`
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
  const [gr, gg, gb] = breed.armGlowRgb;
  const glow = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
  glow.addColorStop(0.28, `rgba(${gr}, ${gg}, ${gb}, 0)`);
  glow.addColorStop(0.55, `rgba(${gr}, ${gg}, ${gb}, 0.65)`);
  glow.addColorStop(1.0, breed.id === "black" ? "#eeece6" : breed.edge);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = glow;
  ctx.lineWidth = 3.6;
  ctx.stroke(armPath);
  ctx.lineWidth = 2 * h + 3.6;
  ctx.stroke(bonePath);

  // 2. Main fill & matching bone stroke
  let fillStyle: string | CanvasGradient;
  if (breed.id === "black") {
    fillStyle = breed.fur;
  } else if (breed.id === "siamese") {
    const g = ctx.createLinearGradient(start.x, start.y, paw.x, paw.y);
    g.addColorStop(0.0, "#eee2cf");
    g.addColorStop(0.22, "#eee2cf");
    g.addColorStop(0.49, "#d4c2ac");
    g.addColorStop(0.76, "#856a55");
    g.addColorStop(0.98, "#3d2c22");
    fillStyle = g;
  } else {
    fillStyle = createTabbyLimbGradient(
      ctx,
      start.x,
      start.y,
      paw.x,
      paw.y,
      side === "right",
      0,
    );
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
}

// §B.6 Head, ears, markings, eyes, whiskers & duel cheek puff (`sn` / `ns` / `ts`)
export function drawHead(
  ctx: CanvasRenderingContext2D,
  breed: BreedPalette,
  p: HeadRenderParams,
): void {
  const o = clamp(p.sideBlend ?? 0, 0, 1);
  const tension = clamp(p.tension ?? 0, 0, 1);
  const proj = createHeadProjector(p.yaw, p.pitch);
  const { cy, sy, cp, project, contour } = proj;

  const mix2 = (
    a: readonly [number, number],
    b: readonly [number, number],
  ): [number, number] => [lerp(a[0], b[0], o), lerp(a[1], b[1], o)];

  const leftEar = computeEarGeometry(project, -1, p.earLeft, o);
  const rightEar = computeEarGeometry(project, 1, p.earRight, o);

  const startX = mix2(contour(-46.5, 41.5, 5), [-34, 47]);
  const leftCheekCtrl = mix2(contour(-58, 25, 0), [-52, 37]);
  const crownCtrl = mix2(proj.crownControl, [-2, -38]);
  const rightCheekCtrl = mix2(contour(57, 23, 0), [46, -4]);
  const rightCheekEnd = mix2(contour(46.5, 40, 5), [39, 24]);
  const chinCtrl1 = mix2(contour(34, 55, 12), [33, 48]);
  const chinCtrl2 = mix2(contour(-32, 57, 12), [-13, 51]);

  ctx.save();
  ctx.translate(p.pivotX, p.pivotY);
  ctx.rotate(p.roll);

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
  upperPath.bezierCurveTo(
    rightEar.temple[0],
    rightEar.temple[1],
    rightCheekCtrl[0],
    rightCheekCtrl[1],
    rightCheekEnd[0],
    rightCheekEnd[1],
  );

  // Full closed contour `g`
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
    ctx.strokeStyle = breed.edge;
    ctx.lineWidth = 0.85;
    ctx.stroke(upperPath);
    ctx.restore();
  }

  // Base head fill
  ctx.fillStyle = breed.fur;
  ctx.fill(headPath);

  // 3) Clipped facial & ear markings
  const P = p.gaze.y * 0.55 + 6 * p.keyboardReady;
  const S = sy;

  ctx.save();
  ctx.clip(headPath);

  if (breed.id === "siamese") {
    // Radial gradient point mask
    const maskCenter = mix2(project(0, P + 6, 17), [31, 18]);
    const rx = 54 * cy + (47 - 54 * cy) * o;
    const ry = 38 * cp;
    ctx.save();
    ctx.translate(maskCenter[0], maskCenter[1]);
    ctx.scale(Math.max(1, rx), Math.max(1, ry));
    const maskGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    maskGrad.addColorStop(0, "#3d2c22");
    maskGrad.addColorStop(0.48, "#453126");
    maskGrad.addColorStop(0.72, "#846b58");
    maskGrad.addColorStop(1, "rgba(238, 226, 207, 0)");
    ctx.fillStyle = maskGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Light nose dot `#f6e9d8`
    const [E, R] = mix2(project(0, P + 14, 24), [38, 26]);
    ctx.fillStyle = "#f6e9d8";
    ctx.beginPath();
    ctx.moveTo(E - 3.1 * cy, R);
    ctx.quadraticCurveTo(E, R - 2, E + 3.1 * cy, R);
    ctx.quadraticCurveTo(E, R + 5, E - 3.1 * cy, R);
    ctx.fill();

    // Pointed ears `#3d2c22`
    ctx.fillStyle = "#3d2c22";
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
        const c1 = mix2(ear.point(24, -33), [isLeft ? -25 : 0, isLeft ? -40 : -42]);
        const c2 = mix2(ear.point(40, -25), [isLeft ? -43 : 13, isLeft ? -25 : -40]);
        earFill.moveTo(ear.outer[0], ear.outer[1]);
        traceEarCurve(earFill, ear, true);
        earFill.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], ear.outer[0], ear.outer[1]);
        earFill.closePath();
      }
      ctx.fill(earFill);
    }
  } else if (breed.tabby) {
    // Huangzongzi face mapping (`map`)
    const mapFace = (v: number, E: number, R: number): [number, number] =>
      mix2(project(v, E, R), [17 + v * 0.65 + R * 0.45, E * 0.91 + 7]);

    // 1. Cream muzzle & chin `#fff4df`
    const m0 = mapFace(-52, 42, 3);
    const m1a = mapFace(-35, 36, 12);
    const m1b = mapFace(-15, 37, 24);
    const m1c = mapFace(0, 31, 28);
    const m2a = mapFace(14, 37, 24);
    const m2b = mapFace(36, 36, 12);
    const m2c = mapFace(52, 42, 3);
    const m3 = mapFace(65, 73, 0);
    const m4 = mapFace(-65, 73, 0);
    ctx.fillStyle = TABBY_CREAM;
    ctx.beginPath();
    ctx.moveTo(m0[0], m0[1]);
    ctx.bezierCurveTo(m1a[0], m1a[1], m1b[0], m1b[1], m1c[0], m1c[1]);
    ctx.bezierCurveTo(m2a[0], m2a[1], m2b[0], m2b[1], m2c[0], m2c[1]);
    ctx.lineTo(m3[0], m3[1]);
    ctx.lineTo(m4[0], m4[1]);
    ctx.closePath();
    ctx.fill();

    // 2. Four forehead stripes `#aa632f`
    ctx.fillStyle = TABBY_STRIPE;
    for (const n of [-15, -5, 5, 15]) {
      const yEnd = Math.abs(n) < 10 ? -11 : -18;
      const f0 = mapFace(n, -41, 2);
      const f1a = mapFace(n - 5, -24, 16);
      const f1b = mapFace(n * 0.85, yEnd, 21);
      const f2a = mapFace(n + 4, -23, 16);
      const f2b = mapFace(n + 3, -41, 2);
      ctx.beginPath();
      ctx.moveTo(f0[0], f0[1]);
      ctx.quadraticCurveTo(f1a[0], f1a[1], f1b[0], f1b[1]);
      ctx.quadraticCurveTo(f2a[0], f2a[1], f2b[0], f2b[1]);
      ctx.closePath();
      ctx.fill();
    }

    // 3. Two cheek stripes per side `#aa632f`
    for (const side of [-1, 1] as const) {
      for (const sVal of [8, 18]) {
        const c0 = mapFace(side * 57, sVal - 8, 0);
        const c1a = mapFace(side * 44, sVal + 3, 10);
        const c1b = mapFace(side * 32, sVal + 4, 21);
        const c2a = mapFace(side * 42, sVal + 10, 12);
        const c2b = mapFace(side * 57, sVal, 0);
        ctx.beginPath();
        ctx.moveTo(c0[0], c0[1]);
        ctx.quadraticCurveTo(c1a[0], c1a[1], c1b[0], c1b[1]);
        ctx.quadraticCurveTo(c2a[0], c2a[1], c2b[0], c2b[1]);
        ctx.closePath();
        ctx.fill();
      }
    }

    // 4. Pink nose `#af6d57`
    const n0 = mapFace(-4, 17, 26);
    const n1 = mapFace(0, 15, 27);
    const n2 = mapFace(4, 17, 26);
    const n3 = mapFace(0, 25, 28);
    ctx.fillStyle = TABBY_NOSE;
    ctx.beginPath();
    ctx.moveTo(n0[0], n0[1]);
    ctx.quadraticCurveTo(n1[0], n1[1], n2[0], n2[1]);
    ctx.quadraticCurveTo(n3[0], n3[1], n0[0], n0[1]);
    ctx.closePath();
    ctx.fill();

    // 5. Inner ear triangles `#e9ac83`
    ctx.fillStyle = TABBY_EAR_INNER;
    for (const ear of [leftEar, rightEar]) {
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

  ctx.restore(); // end headPath clip

  // Side-view profile strokes (`o > 0`)
  if (o > 0) {
    ctx.save();
    ctx.globalAlpha *= o;
    ctx.strokeStyle = breed.edge;
    ctx.lineWidth = 1.9;
    ctx.stroke(upperPath);

    // Chin curve (avoiding torso overlap if bodyMask provided)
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

  // 4) Eyes (`ns`)
  const openRatio = clamp(1 - p.closed, 0, 1);
  const mat = ctx.getTransform();
  const tiltComp =
    tension * 22 * (Math.abs(mat.d) > 1e-4 ? mat.b / mat.d : 0);

  for (const side of [-1, 1] as const) {
    const E = Math.max(0, side * S);
    const isNear = side < 0;
    const frontCenter = project(side * 23 + p.turn * 0.35, P, 16 - 24 * E);
    const sideCenter: [number, number] = isNear
      ? [14, 8 + 8 * tension]
      : [36, 8 + 8 * tension - tiltComp];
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
      // Closed eye arc
      ctx.beginPath();
      ctx.moveTo(-13, 2);
      ctx.quadraticCurveTo(0, 7.5, 13, 1);
      ctx.strokeStyle = breed.iris;
      ctx.lineWidth = 1.35;
      ctx.stroke();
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
      irisPath.ellipse(0, 0, 16.4, 14.7, 0, 0, Math.PI * 2);
      ctx.fillStyle = breed.iris;
      ctx.fill(irisPath);

      // Pupil clipped to iris
      ctx.save();
      ctx.clip(irisPath);
      ctx.beginPath();
      ctx.ellipse(p.gaze.x * 1.05, p.gaze.y * 1.05, 5.3, 10.1, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#151518";
      ctx.fill();
      ctx.restore();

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

  // 5) Duel cheek puff (`tension > 0`)
  let puffAnchor: [number, number] | null = null;
  if (tension > 0.001) {
    const G = mix2(project(0, P + 20, 26), [26, 38]);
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
    ctx.fillStyle = breed.puffCheek;
    ctx.fill(puff);
    ctx.strokeStyle = breed.edge;
    ctx.lineWidth = 1.8;
    ctx.stroke(puff);
    ctx.restore();
  }

  // 6) Whiskers (3 per side, two-pass: outer unclipped, inner clipped to headPath)
  const puffSnap = tension > 0 ? smoothstep(Math.min(1, tension * 8)) : 0;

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

      for (let idx = 0; idx < 3; idx++) {
        const Ft = 25 + idx * 5 + 6 * p.keyboardReady;
        const be = -0.6 + idx * 3.4;

        let w0 = mix2(
          project(side * (29 + idx * 0.5), Ft, 31),
          side < 0 ? [0, 26 + idx * 5] : [38, 26 + idx * 5],
        );
        const w1 = mix2(
          project(side * 38, Ft + be * 0.5 - 0.45, 40),
          side < 0 ? [-11, 26 + idx * 5] : [38, 26 + idx * 5],
        );
        const w2 = mix2(
          project(side * (idx === 1 ? 48 : 46.5), Ft + be, 50),
          side < 0 ? [-24, 22 + idx * 8] : [38, 26 + idx * 5],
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

  drawWhiskerPass(breed.outerWhisker, false);
  drawWhiskerPass(breed.whisker, true);

  ctx.restore();
}

export function drawSeatedHead(
  ctx: CanvasRenderingContext2D,
  breed: BreedPalette,
  pose: PoseState,
): void {
  const off = headOffset(pose);
  drawHead(ctx, breed, {
    yaw: pose.headYaw,
    pitch: pose.headPitch,
    roll: headRoll(pose),
    pivotX: 231 + off.x,
    pivotY: 127 + off.y + pose.breath,
    gaze: pose.gaze,
    turn: pose.turn,
    closed: pose.closed,
    keyboardReady: pose.keyboardReady,
    earLeft: pose.earLeft,
    earRight: pose.earRight,
    sideBlend: 0,
    tension: 0,
  });
}
