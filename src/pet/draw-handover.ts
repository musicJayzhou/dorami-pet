import { blendHex, type ResolvedCharacter } from "./character";
import { clamp, lerp } from "./constants";
import {
  HIND_PAWS,
  createTabbyLimbGradient,
  drawHead,
  drawTorsoMarkings,
  effectiveChestWidth,
  hindPawCubics,
  strokeCubicBand,
} from "./draw-cat";
import type { HandoverCatState, Point2D } from "./types";

type CubicSeg = [number, number, number, number, number, number];
type BodyFrame = [[number, number], ...CubicSeg[]];

// 14-entry body keyframe tables (seated, walking, braced)
const KF_SEATED: BodyFrame = [
  [40, -182],
  [34, -207, -34, -193, -43, -166],
  [-52, -139, -61, -115, -68, -76],
  [-72, -57, -70, -36, -56, -16],
  [-61, -11, -60, -4, -55, -1],
  [-52, 3, -47, 3, -43, 0],
  [-40, 0, -37, -3, -37, -8],
  [-36, -8, -34, -7, -33, -7],
  [-32, -7, -30, -7, -29, -8],
  [-29, -8, -29, -8, -29, -7],
  [-29, -1, -25, 3, -19, 3],
  [-13, 3, -9, 0, -9, -7],
  [26, -15, 73, -62, 63, -101],
  [54, -127, 46, -157, 40, -182],
];

const KF_WALKING: BodyFrame = [
  [51, -159],
  [21, -143, -1, -170, -39, -161],
  [-69, -156, -84, -128, -83, -100],
  [-82, -71, -92, -54, -90, -18],
  [-91, -12, -95, -2, -85, 0],
  [-80, 1, -73, 1, -68, 0],
  [-62, -1, -63, -11, -69, -15],
  [-67, -38, -44, -58, -25, -83],
  [-11, -77, 10, -73, 18, -76],
  [15, -56, 23, -31, 25, -13],
  [21, 0, 29, 2, 40, 1],
  [50, 2, 55, -7, 46, -15],
  [48, -34, 65, -65, 75, -84],
  [106, -96, 89, -139, 51, -159],
];

const KF_BRACED: BodyFrame = [
  [55, -148],
  [27, -182, 6, -197, -22, -190],
  [-57, -189, -82, -160, -90, -120],
  [-94, -95, -90, -59, -96, -16],
  [-99, -11, -101, -2, -91, 0],
  [-84, 1, -78, 1, -73, 0],
  [-66, -2, -69, -13, -76, -16],
  [-72, -42, -54, -68, -35, -83],
  [-18, -84, 0, -75, 12, -68],
  [22, -47, 32, -27, 36, -14],
  [34, -2, 42, 2, 52, 0],
  [64, 2, 70, -10, 58, -17],
  [53, -32, 44, -51, 46, -67],
  [100, -49, 96, -115, 55, -148],
];

const KF_TURN: BodyFrame = [
  [26, -135],
  [9, -148, -9, -146, -28, -136],
  [-47, -126, -57, -90, -52, -61],
  [-50, -44, -45, -23, -44, -13],
  [-48, -6, -46, 0, -39, 1],
  [-34, 2, -29, 2, -24, 0],
  [-17, -3, -19, -10, -24, -13],
  [-25, -25, -27, -33, -25, -39],
  [-23, -43, -17, -46, -19, -51],
  [-21, -37, -23, -20, -25, -13],
  [-29, -5, -27, 1, -18, 1],
  [-11, 2, -6, 0, -7, -10],
  [16, -18, 44, -58, 46, -83],
  [45, -108, 41, -124, 26, -135],
];

// Far-side limbs & settling keyframe tables
const FAR_HIND_BRACED: readonly CubicSeg[] = [
  [-67, -156, -64, -142, -64, -122],
  [-62, -91, -59, -48, -59, -15],
  [-62, -10, -62, -1, -55, 0],
  [-50, 1, -42, 1, -38, 0],
  [-32, -2, -34, -12, -40, -15],
  [-41, -47, -39, -88, -34, -119],
];

const FAR_HIND_SEATED: readonly CubicSeg[] = [
  [22, -116, 25, -110, 26, -101],
  [30, -79, 34, -30, 34, -9],
  [32, -3, 35, 2, 41, 2],
  [48, 3, 54, 1, 55, -4],
  [56, -9, 55, -13, 53, -15],
  [68, -36, 73, -70, 63, -101],
];

const FORE_LIMB_SETTLE: readonly CubicSeg[] = [
  [20, -117, 20, -119, 19, -119],
  [15, -84, 9, -36, 9, -7],
  [9, -1, 13, 3, 19, 3],
  [25, 3, 29, 0, 29, -7],
  [29, -39, 46, -85, 49, -119],
];

const LEFT_PAW_REL: CubicSeg[] = hindPawCubics(HIND_PAWS.left).map(
  ([c1, c2, end]) => [
    c1.x - 231,
    c1.y - 330,
    c2.x - 231,
    c2.y - 330,
    end.x - 231,
    end.y - 330,
  ],
);

const RIGHT_PAW_REL: CubicSeg[] = hindPawCubics(HIND_PAWS.right).map(
  ([c1, c2, end]) => [
    c1.x - 231,
    c1.y - 330,
    c2.x - 231,
    c2.y - 330,
    end.x - 231,
    end.y - 330,
  ],
);

const SETTLE_BODY: BodyFrame = [
  [40, -182],
  [28, -200, -36, -208, -41, -182],
  [-46, -147, -62, -114, -68, -76],
  [-73, -53, -70, -28, -56, -16],
  LEFT_PAW_REL[0],
  LEFT_PAW_REL[1],
  LEFT_PAW_REL[2],
  KF_SEATED[7],
  KF_SEATED[8],
  KF_SEATED[9],
  KF_SEATED[10],
  KF_SEATED[11],
  [73, -35, 73, -70, 63, -101],
  [57, -121, 46, -154, 40, -182],
];

const FAR_HIND_SETTLE: readonly CubicSeg[] = [
  [28, -89, 28, -82, 26, -76],
  [31, -56, 35, -24, 34, -8],
  RIGHT_PAW_REL[0],
  RIGHT_PAW_REL[1],
  RIGHT_PAW_REL[2],
  [57, -31, 56, -56, 48, -77],
];

// Seated & standing tail 7-point arrays
const TAIL_SEATED_PTS: readonly [number, number][] = [
  [51, -42],
  [73, -41],
  [83, -33],
  [94, -51],
  [104, -68],
  [112, -78],
  [132, -78],
];

const TAIL_STANDING_PTS: readonly [number, number][] = [
  [-67, -112],
  [-91, -131],
  [-102, -162],
  [-99, -193],
  [-98, -215],
  [-86, -234],
  [-70, -239],
];

function effectiveStandingBodyLength(char: ResolvedCharacter): number {
  return char.proportions.bodyLength * (char.skeleton === "canine" ? 1.14 : 1.0);
}

function effectiveStandingLegLength(char: ResolvedCharacter): number {
  return char.proportions.legLength * (char.skeleton === "canine" ? 1.03 : 1.0);
}

function lerpArray(a: readonly number[], b: readonly number[], t: number): number[] {
  const out = new Array<number>(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = lerp(a[i], b[i], t);
  }
  return out;
}

// Gait foot swing
function footSwing(
  cat: HandoverCatState,
  isFore: boolean,
  isNear: boolean,
): Point2D {
  const phase = cat.step + (isNear ? 0 : Math.PI) + (isFore ? 0 : Math.PI);
  return {
    x: cat.stride * 24 * Math.sin(phase),
    y: -cat.stride * 19 * Math.max(0, Math.cos(phase)),
  };
}

// Interpolate main body 14-segment frame for current posture
function buildBodyFrame(cat: HandoverCatState, char: ResolvedCharacter): BodyFrame {
  const turnBlend = cat.turningToExit ? 1 - Math.abs(cat.heading) : 0;
  const settleBlend = cat.settlingAtKeys ? clamp(1 - Math.abs(cat.heading), 0, 1) : 0;

  const baseSeated =
    settleBlend > 0
      ? (KF_SEATED.map((seg, idx) =>
          lerpArray(seg, SETTLE_BODY[idx], settleBlend),
        ) as BodyFrame)
      : KF_SEATED;

  // Canine has flatter backline during brace (less extreme feline Halloween arch)
  const effectiveTension = char.skeleton === "canine" ? cat.tension * 0.55 : cat.tension;
  const standing = KF_WALKING.map((seg, idx) =>
    lerpArray(seg, KF_BRACED[idx], effectiveTension),
  ) as BodyFrame;

  const narrowedStanding =
    settleBlend > 0
      ? (standing.map((seg, idx) =>
          lerpArray(seg, KF_TURN[idx], settleBlend * 0.85),
        ) as BodyFrame)
      : standing;

  let merged = baseSeated.map((seg, idx) =>
    lerpArray(seg, narrowedStanding[idx], cat.stand),
  ) as BodyFrame;

  if (turnBlend > 0) {
    merged = merged.map((seg, idx) =>
      lerpArray(seg, KF_TURN[idx], turnBlend * 0.85),
    ) as BodyFrame;
  }

  return merged;
}

function deformPoint(
  cat: HandoverCatState,
  char: ResolvedCharacter,
  x: number,
  y: number,
  isFore: boolean,
  isNear: boolean,
  bracedFarHind: boolean,
): [number, number] {
  const isCanine = char.skeleton === "canine";

  // Apply bodyLength horizontally (when standing) and chestWidth (when seated)
  const scaleX = lerp(effectiveChestWidth(char), effectiveStandingBodyLength(char), cat.stand);
  let sx = x * scaleX;
  let sy = y;

  // Apply legLength vertically below belly line y = -82 (keeps feet grounded at y = 0!)
  const effLegLen = effectiveStandingLegLength(char);
  if (cat.stand > 0.01 && effLegLen !== 1.0) {
    if (sy < -82) {
      sy = sy - 82 * (effLegLen - 1) * cat.stand;
    } else {
      sy = sy * lerp(1, effLegLen, cat.stand);
    }
  }

  // Canine sturdy terrier limbs (+16% thicker around each leg's vertical axis, clean straight columns)
  const sideStand =
    cat.turningToExit || cat.settlingAtKeys
      ? cat.stand * Math.abs(cat.heading)
      : cat.stand;
  if (isCanine && sideStand > 0.05 && y > -82) {
    const legCenter = (isFore ? 37 : -79) * scaleX;
    const legWeight = clamp((y + 82) / 36, 0, 1) * sideStand;
    sx = legCenter + (sx - legCenter) * (1 + 0.16 * legWeight);
  }

  // Canine lean athletic standing torso (matching 04-side-standing, 09-running & 13-15 duel stature)
  if (isCanine && sideStand > 0.05) {
    if (y < -112 && x > -88 && x < 64) {
      // Flatten arched feline back hump into a sleek level terrier topline around y ~ -136
      const targetBack = -136;
      const blendBack = clamp((-112 - y) / 34, 0, 1) * sideStand;
      sy = lerp(sy, Math.max(sy, targetBack + (sy - targetBack) * 0.22), blendBack);
    } else if (y > -92 && y < -56 && x > -56 && x < 28) {
      // Clean athletic tuck-up along belly underline between fore & hind legs
      sy -= 6 * sideStand;
    } else if (x > 28 && y < -48 && y > -126) {
      // Trim front brisket/chest depth so running/standing profile stays light & wiry
      sx -= 4 * sideStand;
      sy -= 3 * sideStand;
    }
  }

  // Howl chest lift (upper torso y < -82 only; feet at y >= -82 stay grounded at y = 0!)
  if (cat.howl && y < -82) {
    const wChest = clamp((-82 - y) / 90, 0, 1);
    sy += (-14 * cat.howl.chestLift + cat.howl.breathY) * wChest;
    if (x > 0) {
      sx += 6 * cat.howl.chestLift * wChest;
    }
  }

  const m = clamp((y + 82) / 69, 0, 1) * cat.stand;
  const bob = (12 * cat.crouch - 2.4 * cat.stride * Math.sin(cat.step) ** 2) * cat.stand;
  const swing = footSwing(cat, isFore, isNear);

  let dx = swing.x * m + cat.lean * 6 * (1 - m);
  let dy = swing.y * m + bob * (1 - m);

  if (!isNear) {
    const farShiftX =
      (isFore ? 17 : 35) *
      (0.2 + 0.8 * m) *
      (bracedFarHind ? 1 - cat.tension : 1);
    dx += farShiftX * cat.stand;
    dy -= 8 * m;
  }

  return [sx + dx, sy + dy];
}

function buildBodyPath(
  frame: BodyFrame,
  cat: HandoverCatState,
  char: ResolvedCharacter,
): Path2D {
  const path = new Path2D();
  const s0 = deformPoint(cat, char, frame[0][0], frame[0][1], true, true, false);
  path.moveTo(s0[0], s0[1]);

  for (let i = 1; i < frame.length; i++) {
    const seg = frame[i] as CubicSeg;
    const isFore = i >= 8;
    const p1 = deformPoint(cat, char, seg[0], seg[1], isFore, true, false);
    const p2 = deformPoint(cat, char, seg[2], seg[3], isFore, true, false);
    const p3 = deformPoint(cat, char, seg[4], seg[5], isFore, true, false);
    path.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
  }
  path.closePath();
  return path;
}

// Far leg path builder (hind: segs 2..7, fore: segs 8..12)
function buildFarLegPath(
  frame: BodyFrame,
  cat: HandoverCatState,
  char: ResolvedCharacter,
  isFore: boolean,
): { path: Path2D; topY: number; botY: number } {
  const path = new Path2D();
  let topY = -120;
  let botY = 0;

  if (!isFore) {
    const settleBlend = cat.settlingAtKeys ? clamp(1 - Math.abs(cat.heading), 0, 1) : 0;
    const seatedRef = FAR_HIND_SEATED.map((seg, idx) =>
      lerpArray(seg, FAR_HIND_SETTLE[idx], settleBlend),
    ) as CubicSeg[];

    const segs: CubicSeg[] = [];
    for (let k = 0; k < 6; k++) {
      const standSeg = lerpArray(
        frame[2 + k] as CubicSeg,
        FAR_HIND_BRACED[k],
        cat.tension,
      );
      segs.push(lerpArray(seatedRef[k], standSeg, cat.stand) as CubicSeg);
    }

    const start = deformPoint(cat, char, segs[0][0], segs[0][1], false, false, true);
    path.moveTo(start[0], start[1]);
    topY = start[1];
    botY = start[1];

    for (const seg of segs) {
      const p1 = deformPoint(cat, char, seg[0], seg[1], false, false, true);
      const p2 = deformPoint(cat, char, seg[2], seg[3], false, false, true);
      const p3 = deformPoint(cat, char, seg[4], seg[5], false, false, true);
      path.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
      topY = Math.min(topY, p3[1]);
      botY = Math.max(botY, p3[1]);
    }
    path.closePath();
  } else {
    const settleBlend = cat.settlingAtKeys ? clamp(1 - Math.abs(cat.heading), 0, 1) : 0;
    const foreSettleW = settleBlend * (1 - cat.stand);
    const segs: CubicSeg[] = [];
    for (let k = 0; k < 5; k++) {
      const rawSeg = frame[8 + k] as CubicSeg;
      segs.push(
        foreSettleW > 0
          ? (lerpArray(rawSeg, FORE_LIMB_SETTLE[k], foreSettleW) as CubicSeg)
          : rawSeg,
      );
    }

    const start = deformPoint(cat, char, segs[0][0], segs[0][1], true, false, false);
    path.moveTo(start[0], start[1]);
    topY = start[1];
    botY = start[1];

    for (const seg of segs) {
      const p1 = deformPoint(cat, char, seg[0], seg[1], true, false, false);
      const p2 = deformPoint(cat, char, seg[2], seg[3], true, false, false);
      const p3 = deformPoint(cat, char, seg[4], seg[5], true, false, false);
      path.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
      topY = Math.min(topY, p3[1]);
      botY = Math.max(botY, p3[1]);
    }
    path.closePath();
  }

  return { path, topY, botY };
}

// Standing leg shading gradient — driven purely by pattern & palette
function getStandingLegFill(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  topY: number,
  botY: number,
  isFar: boolean,
): string | CanvasGradient {
  const { palette, pattern } = char;
  if (pattern.type === "pointed" && (pattern.regions.has("limbs") || pattern.regions.has("paws"))) {
    const g = ctx.createLinearGradient(0, topY, 0, botY);
    if (isFar) {
      g.addColorStop(0, blendHex(palette.body, palette.pattern, 0.3));
      g.addColorStop(0.57, blendHex(palette.body, palette.pattern, 0.36));
      g.addColorStop(0.85, blendHex(palette.body, palette.pattern, 0.7));
      g.addColorStop(1, blendHex(palette.body, palette.pattern, 0.85));
    } else {
      g.addColorStop(0, palette.body);
      g.addColorStop(0.57, palette.body);
      g.addColorStop(0.85, blendHex(palette.body, palette.pattern, 0.32));
      g.addColorStop(1, blendHex(palette.body, palette.pattern, 0.65));
    }
    return g;
  }
  if (pattern.type === "tabby" && (pattern.regions.has("limbs") || pattern.regions.has("paws"))) {
    return createTabbyLimbGradient(ctx, char, 0, botY - 66, 0, botY, false, isFar ? 1 : 0);
  }
  if (
    (pattern.type === "bicolor" || pattern.type === "tuxedo" || pattern.type === "calico") &&
    pattern.regions.has("paws")
  ) {
    const bodyCol = isFar ? blendHex(palette.body, "#000000", 0.14) : palette.body;
    const sockCol = isFar ? blendHex(palette.belly, "#000000", 0.08) : palette.belly;
    const g = ctx.createLinearGradient(0, topY, 0, botY);
    g.addColorStop(0, bodyCol);
    g.addColorStop(0.76, bodyCol);
    g.addColorStop(0.8, sockCol);
    g.addColorStop(1, sockCol);
    return g;
  }
  if (!isFar) return palette.body;
  const g = ctx.createLinearGradient(0, topY, 0, botY);
  g.addColorStop(0, blendHex(palette.body, "#000000", 0.1));
  g.addColorStop(1, blendHex(palette.body, "#000000", 0.22));
  return g;
}

// Seated-end tail 7-point spine matched to drawSeatedTail (relative to (231, 330))
function buildSeatedTailPoints(char: ResolvedCharacter): readonly [number, number][] {
  const { features, proportions } = char;
  const tailLen = proportions.tailLength;
  const chestW = effectiveChestWidth(char);
  const rootX = 51 * chestW;
  const isShortCanineCarrot =
    char.skeleton === "canine" && features.tail === "fluffy" && tailLen <= 0.45;

  if (isShortCanineCarrot) {
    const rx0 = rootX - 9;
    return [
      [rx0, -48],
      [rx0 + 11 * tailLen, -42 - 14 * tailLen],
      [rx0 + 18 * tailLen, -42 - 36 * tailLen],
      [rx0 + 19 * tailLen, -42 - 60 * tailLen],
      [rx0 + 18 * tailLen, -42 - 84 * tailLen],
      [rx0 + 14 * tailLen, -42 - 104 * tailLen],
      [rx0 + 10 * tailLen, -42 - 118 * tailLen],
    ];
  }
  if (features.tail === "curled") {
    return [
      [rootX - 2, -48],
      [rootX + 26 * tailLen, -48],
      [rootX + 46 * tailLen, -42 - 26 * tailLen],
      [rootX + 42 * tailLen, -42 - 56 * tailLen],
      [rootX + 38 * tailLen, -42 - 82 * tailLen],
      [rootX + 16 * tailLen, -42 - 94 * tailLen],
      [rootX + 4 * tailLen, -42 - 78 * tailLen],
    ];
  }
  if (features.tail === "bob") {
    return TAIL_SEATED_PTS.map(([x, y]) => [
      rootX + (x - 51) * tailLen * 0.25,
      -42 + (y + 42) * tailLen * 0.25,
    ]);
  }
  return TAIL_SEATED_PTS.map(([x, y]) => [
    rootX + (x - 51) * tailLen,
    -42 + (y + 42) * tailLen,
  ]);
}

// Standing tail — driven by features.tail, proportions.tailLength/tailThickness, palette & pattern
function drawStandingTail(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  cat: HandoverCatState,
): void {
  const { features, proportions, palette, pattern } = char;
  const tailLen = proportions.tailLength;
  if (features.tail === "none" || tailLen <= 0.01) return;

  const absHead = Math.abs(cat.heading);
  const bob = (12 * cat.crouch - 2.4 * cat.stride * Math.sin(cat.step) ** 2) * cat.stand;
  const bodyLen = effectiveStandingBodyLength(char);
  const effLegLen = effectiveStandingLegLength(char);
  const legShiftY = -82 * (effLegLen - 1) * cat.stand;
  const howl = cat.howl ?? null;
  const isShortCanineCarrot =
    char.skeleton === "canine" && features.tail === "fluffy" && tailLen <= 0.45;
  const seatedTailPts = buildSeatedTailPoints(char);
  const bodyNarrow = Math.max(
    cat.turningToExit ? 1 - absHead : 0,
    cat.settlingAtKeys ? clamp(1 - absHead, 0, 1) * cat.stand : 0,
  );
  const turnPull = lerp(1, 0.72, bodyNarrow);

  const pts: Point2D[] = TAIL_STANDING_PTS.map((sp, idx) => {
    const frac = idx / 6;
    const sway = frac * 4 * cat.stride * Math.sin(cat.step - frac) + bob;
    const baseDroop = isShortCanineCarrot ? (1 - cat.tension) * 5 * frac * tailLen : (1 - cat.tension) * 21 * frac;
    const droopY = howl ? baseDroop * (1 - howl.bodyWeight) : baseDroop;
    const baseStandX = (isShortCanineCarrot ? -74 : TAIL_STANDING_PTS[0][0]) * bodyLen;
    const baseStandY = (isShortCanineCarrot ? -116 : TAIL_STANDING_PTS[0][1]) + legShiftY;
    let dx = (sp[0] - TAIL_STANDING_PTS[0][0]) * tailLen;
    let dy = (sp[1] - TAIL_STANDING_PTS[0][1]) * tailLen;
    if (isShortCanineCarrot) {
      // Short upright, slightly forward-canted carrot tail (matching 06-back-view.jpg & 08-top-down.jpg)
      dx = (-3 * frac + 20 * frac * frac) * tailLen;
      dy = -124 * frac * tailLen;
    } else if (features.tail === "curled") {
      // Curl tail tip forward over back
      dx += frac * frac * 38 * tailLen;
      dy += frac * 18 * tailLen;
    } else if (features.tail === "bob") {
      dx *= 0.25;
      dy *= 0.25;
    }

    // Howl tail lift (root idx=0 stays strictly locked at hip anchor)
    let howlDx = 0;
    let howlDy = 0;
    if (howl && idx > 0) {
      const flutter =
        !howl.reducedMotion && howl.phase === "howl"
          ? 2.5 * frac * Math.sin(2 * Math.PI * 3.5 * howl.timeSec)
          : 0;
      howlDy = -28 * howl.tailLift * Math.pow(frac, 0.85) + flutter;
      howlDx = 10 * howl.tailLift * frac;
    }

    const standPt: [number, number] = [
      baseStandX + dx + sway + howlDx,
      baseStandY + dy + droopY + howlDy,
    ];
    const seatPt: [number, number] = [
      seatedTailPts[idx][0] * turnPull * (cat.heading < 0 ? -1 : 1),
      seatedTailPts[idx][1],
    ];
    const blend = cat.stand * clamp(absHead * 1.2, 0, 1);
    return {
      x: lerp(seatPt[0], standPt[0], blend),
      y: lerp(seatPt[1], standPt[1], blend),
    };
  });

  const path = new Path2D();
  path.moveTo(pts[0].x, pts[0].y);
  path.bezierCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y, pts[3].x, pts[3].y);
  path.bezierCurveTo(pts[4].x, pts[4].y, pts[5].x, pts[5].y, pts[6].x, pts[6].y);

  const thickBoost =
    proportions.tailThickness *
    (isShortCanineCarrot
      ? 0.82
      : features.tail === "fluffy" || features.tail === "curled"
        ? 1.22
        : 1.0);
  const outerW = lerp(isShortCanineCarrot ? 15.5 : 18.5, 22, cat.stand) * thickBoost;
  const innerW = lerp(isShortCanineCarrot ? 14 : 17, 20, cat.stand) * thickBoost;
  const baseFill =
    pattern.type === "pointed" && pattern.regions.has("tail")
      ? palette.pattern
      : palette.body;

  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = outerW;
  ctx.stroke(path);

  ctx.strokeStyle = baseFill;
  ctx.lineWidth = innerW;
  ctx.stroke(path);

  if (pattern.type === "tabby" && pattern.regions.has("tail")) {
    strokeCubicBand(ctx, pts[3], pts[4], pts[5], pts[6], 0.08, 0.24, palette.pattern, innerW);
    strokeCubicBand(ctx, pts[3], pts[4], pts[5], pts[6], 0.46, 0.64, palette.pattern, innerW);
    strokeCubicBand(ctx, pts[3], pts[4], pts[5], pts[6], 0.82, 1.0, palette.tailTip, innerW);
    ctx.beginPath();
    ctx.arc(pts[6].x, pts[6].y, innerW * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.tailTip;
    ctx.fill();
  }
  ctx.restore();
}

// Bristled back fur tuft (scaled by features.bristle)
function drawBristleTuft(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  frame: BodyFrame,
  cat: HandoverCatState,
): void {
  const bristleScale = char.features.bristle;
  if (bristleScale <= 0.01) return;
  const u = cat.tension * cat.stand * bristleScale;
  if (u <= 0.03) return;

  const p0 = deformPoint(cat, char, frame[0][0], frame[0][1], true, true, false);
  const seg = frame[1] as CubicSeg;
  const p1 = deformPoint(cat, char, seg[0], seg[1], false, true, false);
  const p2 = deformPoint(cat, char, seg[2], seg[3], false, true, false);
  const p3 = deformPoint(cat, char, seg[4], seg[5], false, true, false);
  const t = 0.52;
  const mt = 1 - t;
  const ax =
    mt * mt * mt * p0[0] +
    3 * mt * mt * t * p1[0] +
    3 * mt * t * t * p2[0] +
    t * t * t * p3[0];
  const ay =
    mt * mt * mt * p0[1] +
    3 * mt * mt * t * p1[1] +
    3 * mt * t * t * p2[1] +
    t * t * t * p3[1];

  ctx.save();
  ctx.translate(ax, ay + 2);
  ctx.scale(u, u);

  const ridge = new Path2D();
  ridge.moveTo(-14, 4);
  ridge.quadraticCurveTo(-8, 0, -3, 0);
  ridge.lineTo(-8, -3);
  ridge.quadraticCurveTo(0, -3, 5, 0);
  ridge.lineTo(1, -4);
  ridge.quadraticCurveTo(10, -2, 17, 4);

  const fillPath = new Path2D(ridge);
  fillPath.lineTo(16, 7);
  fillPath.lineTo(-14, 7);
  fillPath.closePath();

  ctx.fillStyle = char.palette.body;
  ctx.fill(fillPath);
  ctx.strokeStyle = char.palette.outline;
  ctx.lineWidth = 1.4;
  ctx.stroke(ridge);

  ctx.restore();
}

// Complete standing / walking / braced handover character renderer
export function drawHandoverCat(
  ctx: CanvasRenderingContext2D,
  char: ResolvedCharacter,
  cat: HandoverCatState,
): void {
  const { palette, pattern, proportions } = char;
  const dir = cat.heading < 0 ? -1 : 1;
  const sideBlend = clamp(cat.stand * Math.abs(cat.heading), 0, 1);
  const frame = buildBodyFrame(cat, char);
  const bodyPath = buildBodyPath(frame, cat, char);

  ctx.save();
  if (cat.alpha !== undefined && cat.alpha < 1) {
    ctx.globalAlpha *= clamp(cat.alpha, 0, 1);
  }
  ctx.translate(cat.x, cat.y);
  ctx.scale(dir, 1);

  // 1. Standing tail behind body
  drawStandingTail(ctx, char, cat);

  // 2. Far-side hind & fore legs
  if (cat.stand > 0.02) {
    const farHind = buildFarLegPath(frame, cat, char, false);
    ctx.fillStyle = getStandingLegFill(ctx, char, farHind.topY, farHind.botY, true);
    ctx.fill(farHind.path);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke(farHind.path);

    const farFore = buildFarLegPath(frame, cat, char, true);
    ctx.fillStyle = getStandingLegFill(ctx, char, farFore.topY, farFore.botY, true);
    ctx.fill(farFore.path);
    ctx.strokeStyle = palette.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke(farFore.path);
  }

  // 3. Bristled back fur tuft during duel
  drawBristleTuft(ctx, char, frame, cat);

  // 4. Main body & near legs
  ctx.fillStyle = palette.body;
  ctx.fill(bodyPath);

  // Clipped torso & near-leg markings
  ctx.save();
  ctx.clip(bodyPath);
  if (pattern.type === "pointed") {
    const legGrad = getStandingLegFill(ctx, char, -100, 0, false);
    ctx.fillStyle = legGrad;
    ctx.fillRect(-130, -90, 260, 100);
  } else {
    drawTorsoMarkings(ctx, char, sideBlend, (u, d) => ({
      x: u * proportions.bodyLength + cat.lean * 4,
      y: d + cat.crouch * 10 - 82 * (proportions.legLength - 1) * cat.stand,
    }));
    if (
      pattern.regions.has("paws") &&
      (pattern.type === "tabby" ||
        pattern.type === "bicolor" ||
        pattern.type === "tuxedo" ||
        pattern.type === "calico")
    ) {
      ctx.fillStyle = palette.belly;
      const hindFoot = deformPoint(cat, char, -78, -6, false, true, false);
      const foreFoot = deformPoint(cat, char, 38, -6, true, true, false);
      const pw = 18 * proportions.pawScale;
      const ph = 12 * proportions.pawScale;
      ctx.beginPath();
      ctx.ellipse(hindFoot[0], hindFoot[1], pw, ph, 0, 0, Math.PI * 2);
      ctx.ellipse(foreFoot[0], foreFoot[1], pw, ph, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.strokeStyle = palette.outline;
  ctx.lineWidth = lerp(1.0, 1.8, cat.stand);
  ctx.stroke(bodyPath);

  // 5. Head (interpolated front -> side profile, with howl neck-pivot tilt & open jaw)
  const bob = (12 * cat.crouch - 2.4 * cat.stride * Math.sin(cat.step) ** 2) * cat.stand;
  const effLegLen = effectiveStandingLegLength(char);
  const legShiftY = -82 * (effLegLen - 1) * cat.stand;
  const bodyLen = effectiveStandingBodyLength(char);
  const canineNeckLift = char.skeleton === "canine" ? -10 * cat.stand : 0;
  const howl = cat.howl ?? null;
  const topGuardY = howl ? clamp((howl.headTiltDeg - 35) / 20, 0, 1) * 8 : 0;
  const chestLiftY = howl ? -10 * howl.chestLift + howl.breathY : 0;
  const seatedHeadY = -203 * proportions.bodyHeight + (char.skeleton === "canine" ? -6 : 0);
  const seatedNeckY = -168 * proportions.bodyHeight + (char.skeleton === "canine" ? -6 : 0);
  const standingHeadY = cat.settlingAtKeys ? -147 : cat.headHeightOffset;
  const headX = lerp(0, 60 * bodyLen, sideBlend) + cat.lean * 7 + (howl ? 4 * howl.chestLift : 0);
  const headY =
    lerp(seatedHeadY, standingHeadY, cat.stand) +
    canineNeckLift +
    bob +
    legShiftY +
    chestLiftY +
    topGuardY;
  const neckX = lerp(0, 42 * bodyLen, sideBlend) + (howl ? 4 * howl.chestLift : 0);
  const neckY =
    lerp(seatedNeckY, -148, cat.stand) +
    canineNeckLift +
    bob +
    legShiftY +
    chestLiftY +
    topGuardY;
  const localYaw = dir * cat.look * 0.44 * (1 - sideBlend * 0.5);
  const howlClosed = howl ? lerp(0, 0.65, clamp(howl.headTiltDeg / 38, 0, 1)) : 0;

  drawHead(ctx, char, {
    yaw: localYaw,
    pitch: cat.pitch + cat.tension * 0.14,
    roll: cat.tension * 0.08 * sideBlend,
    pivotX: headX,
    pivotY: headY,
    neckPivotX: neckX,
    neckPivotY: neckY,
    gaze: { x: clamp(dir * cat.look * 5, -5, 5), y: cat.tension * 2 },
    turn: dir * cat.look * 4,
    closed: howlClosed,
    keyboardReady: 0,
    earLeft: -cat.tension * 10,
    earRight: -cat.tension * 10,
    sideBlend,
    tension: cat.tension,
    bodyMask: bodyPath,
    reducedMotion: howl?.reducedMotion ?? false,
    timeSec: howl?.timeSec ?? 0,
    howl,
  });

  ctx.restore();
}
