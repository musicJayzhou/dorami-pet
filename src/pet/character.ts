import builtinBlackJson from "../../characters/black/character.json";
import builtinHuangzongziJson from "../../characters/huangzongzi/character.json";
import builtinSiameseJson from "../../characters/siamese/character.json";
import type {
  CharacterBehavior,
  CharacterCatalog,
  CharacterCoatLength,
  CharacterEarFeature,
  CharacterEyebrowsFeature,
  CharacterEyeFeature,
  CharacterFamily,
  CharacterHandoverPose,
  CharacterMuzzleFeature,
  CharacterPatternRegion,
  CharacterPatternType,
  CharacterPupilFeature,
  CharacterSpec,
  CharacterTailFeature,
  CharacterWingFeature,
  PatternPatch,
} from "../../shared/types";
import { clamp } from "./constants";

export type SkeletonTopology = "feline" | "canine";
export type ResolvedWhiskerStyle = "legacy" | "none" | "short" | "long" | "drooping";

export interface ResolvedHowlBehavior {
  headTilt: number;
  mouthOpen: number;
  chestLift: number;
  tailLift: number;
}

export interface ResolvedBehavior {
  handoverPose: CharacterHandoverPose;
  howl: ResolvedHowlBehavior;
}

export interface ResolvedProportions {
  headToBodyRatio: number;
  headWidth: number;
  headHeight: number;
  bodyLength: number;
  chestWidth: number;
  bodyHeight: number;
  legLength: number;
  pawScale: number;
  earLength: number;
  earWidth: number;
  tailLength: number;
  tailThickness: number;
  eyeScale: number;
}

export interface ResolvedFeatures {
  ears: CharacterEarFeature;
  muzzle: CharacterMuzzleFeature;
  tail: CharacterTailFeature;
  coatLength: CharacterCoatLength;
  eyes: CharacterEyeFeature;
  pupil: CharacterPupilFeature;
  whiskers: number;
  whiskerStyle: ResolvedWhiskerStyle;
  eyebrows: CharacterEyebrowsFeature;
  wings: CharacterWingFeature;
  showNose: boolean;
  showInnerEar: boolean;
  eyeHighlight: boolean;
  bristle: number;
}

export interface ResolvedPalette {
  body: string;
  belly: string;
  pattern: string;
  eye: string;
  innerEar: string;
  nose: string;
  secondaryBody: string;
  flankPattern: string;
  limbPattern: string;
  tailTip: string;
  outline: string;
  pupil: string;
  whisker: string;
  outerWhisker: string;
  puffCheek: string;
  pawTipOutline: string;
  armGlow: string;
  armGlowRgb: [number, number, number];
}

export interface ResolvedPattern {
  type: CharacterPatternType;
  density: number;
  stripeWidth: number;
  regions: ReadonlySet<CharacterPatternRegion>;
  patches: readonly PatternPatch[];
}

export interface ResolvedCharacter {
  id: string;
  name: string;
  family: CharacterFamily;
  skeleton: SkeletonTopology;
  skeletonFallback: boolean;
  proportions: ResolvedProportions;
  features: ResolvedFeatures;
  palette: ResolvedPalette;
  pattern: ResolvedPattern;
  behavior: ResolvedBehavior;
  audioDurationSec: number | null;
  spec: CharacterSpec;
}

function clampFinite(raw: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return clamp(raw, min, max);
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [128, 128, 128];
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const ch = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

export function blendHex(hexA: string, hexB: string, t: number): string {
  const u = clamp(t, 0, 1);
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * u, g1 + (g2 - g1) * u, b1 + (b2 - b1) * u);
}

// CIELAB L* perceptual lightness for contrast-guaranteed outline & whisker derivation
function srgbToLabL(hex: string): number {
  const [r8, g8, b8] = hexToRgb(hex);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const y = 0.2126 * lin(r8) + 0.7152 * lin(g8) + 0.0722 * lin(b8);
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  return 116 * fy - 16;
}

function deriveOutlineColor(bodyHex: string): string {
  const lStar = srgbToLabL(bodyHex);
  const [r, g, b] = hexToRgb(bodyHex);
  if (lStar < 25) {
    // Very dark coat: lighten so |ΔL*| >= 18
    for (let k = 0.14; k <= 0.6; k += 0.04) {
      const cand = rgbToHex(r + (255 - r) * k, g + (255 - g) * k, b + (255 - b) * k);
      if (srgbToLabL(cand) - lStar >= 18) return cand;
    }
    return "#525058";
  }
  // Light/medium coat: darken so |ΔL*| >= 22
  for (let k = 0.22; k <= 0.75; k += 0.04) {
    const cand = rgbToHex(r * (1 - k), g * (1 - k), b * (1 - k));
    if (lStar - srgbToLabL(cand) >= 22) return cand;
  }
  return "#3a322c";
}

function deriveWhiskerColor(bodyHex: string, inner: boolean): string {
  const lStar = srgbToLabL(bodyHex);
  if (lStar < 45) {
    return inner ? "#d4d0cc" : "#78737a";
  }
  if (lStar > 78) {
    return inner ? "#675044" : "#676269";
  }
  return inner ? "#fff5df" : "#f2e4cd";
}

function sanitizeHex(raw: string | null | undefined, fallback: string): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return raw.toLowerCase();
  }
  return fallback;
}

export function resolveSkeletonTopology(family: CharacterFamily): {
  skeleton: SkeletonTopology;
  fallback: boolean;
} {
  if (family === "canine") return { skeleton: "canine", fallback: false };
  if (family === "feline") return { skeleton: "feline", fallback: false };
  // leporid / avian / generic currently fall back to feline base skeleton while still
  // honoring all proportions, feature modules, palette, and pattern fields.
  return { skeleton: "feline", fallback: true };
}

export function resolveBehavior(raw?: CharacterBehavior | null): ResolvedBehavior {
  const pose = raw?.handoverPose === "howl" ? "howl" : "duel";
  const h = raw?.howl;
  return {
    handoverPose: pose,
    howl: {
      headTilt: clampFinite(h?.headTilt, 0.9, 0.6, 1.2),
      mouthOpen: clampFinite(h?.mouthOpen, 0.85, 0.0, 1.0),
      chestLift: clampFinite(h?.chestLift, 0.7, 0.0, 1.0),
      tailLift: clampFinite(h?.tailLift, 0.6, 0.0, 1.0),
    },
  };
}

export function resolveCharacterSpec(
  spec: CharacterSpec,
  audioDurationSec: number | null = null,
): ResolvedCharacter {
  const p = spec.proportions ?? {};
  const proportions: ResolvedProportions = {
    headToBodyRatio: clampFinite(p.headToBodyRatio, 1.0, 0.7, 1.35),
    headWidth: clampFinite(p.headWidth, 1.0, 0.8, 1.3),
    headHeight: clampFinite(p.headHeight, 1.0, 0.8, 1.25),
    bodyLength: clampFinite(p.bodyLength, 1.0, 0.75, 1.4),
    chestWidth: clampFinite(p.chestWidth, 1.0, 0.75, 1.35),
    bodyHeight: clampFinite(p.bodyHeight, 1.0, 0.8, 1.25),
    legLength: clampFinite(p.legLength, 1.0, 0.55, 1.35),
    pawScale: clampFinite(p.pawScale, 1.0, 0.75, 1.3),
    earLength: clampFinite(p.earLength, 1.0, 0.4, 1.8),
    earWidth: clampFinite(p.earWidth, 1.0, 0.65, 1.4),
    tailLength: clampFinite(p.tailLength, 1.0, 0.0, 1.5),
    tailThickness: clampFinite(p.tailThickness, 1.0, 0.5, 1.6),
    eyeScale: clampFinite(p.eyeScale, 1.0, 0.75, 1.3),
  };

  const f = spec.features;
  const rawWhiskers = f.whiskers;
  let whiskers = 0;
  let whiskerStyle: ResolvedWhiskerStyle = "none";
  if (typeof rawWhiskers === "number") {
    whiskers = Math.round(clampFinite(rawWhiskers, 3, 0, 3));
    whiskerStyle = whiskers === 0 ? "none" : "legacy";
  } else if (rawWhiskers === "short") {
    whiskers = 2;
    whiskerStyle = "short";
  } else if (rawWhiskers === "long") {
    whiskers = 3;
    whiskerStyle = "long";
  } else if (rawWhiskers === "drooping") {
    whiskers = 3;
    whiskerStyle = "drooping";
  } else {
    whiskers = 0;
    whiskerStyle = "none";
  }

  const rawEyebrows = f.eyebrows;
  const eyebrows: CharacterEyebrowsFeature =
    rawEyebrows === "subtle" || rawEyebrows === "bushy" || rawEyebrows === "arched"
      ? rawEyebrows
      : "none";

  const features: ResolvedFeatures = {
    ears: f.ears ?? "pointed",
    muzzle: f.muzzle ?? "cat",
    tail: f.tail ?? "tapered",
    coatLength: f.coatLength ?? "short",
    eyes: f.eyes ?? "round",
    pupil: f.pupil ?? "slit",
    whiskers,
    whiskerStyle,
    eyebrows,
    wings: f.wings ?? "none",
    showNose: f.showNose ?? true,
    showInnerEar: f.showInnerEar ?? false,
    eyeHighlight: f.eyeHighlight ?? false,
    bristle: clampFinite(f.bristle, 1.0, 0.0, 1.4),
  };

  const pat = spec.pattern;
  const patternType: CharacterPatternType = pat?.type ?? "solid";
  const pattern: ResolvedPattern = {
    type: patternType,
    density: clampFinite(pat?.density, 0.5, 0.0, 1.0),
    stripeWidth: clampFinite(pat?.stripeWidth, 0.5, 0.1, 1.0),
    regions: new Set(pat?.regions ?? []),
    patches: (pat?.patches ?? []).slice(0, 12),
  };

  const pal = spec.palette;
  const body = sanitizeHex(pal.body, "#d79754");
  const belly = sanitizeHex(pal.belly, "#fff4df");
  const patternCol = sanitizeHex(pal.pattern, "#aa632f");
  const eye = sanitizeHex(pal.eye, "#b7be73");
  const innerEar = sanitizeHex(pal.innerEar, "#e9ac83");
  const nose = sanitizeHex(pal.nose, "#af6d57");
  const outline = pal.outline ? sanitizeHex(pal.outline, deriveOutlineColor(body)) : deriveOutlineColor(body);
  const secondaryBody = pal.secondaryBody
    ? sanitizeHex(pal.secondaryBody, blendHex(body, patternCol, 0.55))
    : blendHex(body, patternCol, 0.55);
  const flankPattern = pal.flankPattern ? sanitizeHex(pal.flankPattern, patternCol) : patternCol;
  const limbPattern = pal.limbPattern ? sanitizeHex(pal.limbPattern, patternCol) : patternCol;
  const defaultTailTip = patternType === "pointed" ? patternCol : body;
  const tailTip = pal.tailTip ? sanitizeHex(pal.tailTip, defaultTailTip) : defaultTailTip;
  const pupil = sanitizeHex(pal.pupil, "#151518");
  const whisker = pal.whisker ? sanitizeHex(pal.whisker, deriveWhiskerColor(body, true)) : deriveWhiskerColor(body, true);
  const outerWhisker = pal.outerWhisker
    ? sanitizeHex(pal.outerWhisker, deriveWhiskerColor(body, false))
    : deriveWhiskerColor(body, false);
  const puffCheek = pal.puffCheek ? sanitizeHex(pal.puffCheek, belly) : belly;
  const pawTipOutline = pal.pawTipOutline ? sanitizeHex(pal.pawTipOutline, outline) : outline;
  const armGlow = pal.armGlow ? sanitizeHex(pal.armGlow, outline) : outline;

  const palette: ResolvedPalette = {
    body,
    belly,
    pattern: patternCol,
    eye,
    innerEar,
    nose,
    secondaryBody,
    flankPattern,
    limbPattern,
    tailTip,
    outline,
    pupil,
    whisker,
    outerWhisker,
    puffCheek,
    pawTipOutline,
    armGlow,
    armGlowRgb: hexToRgb(armGlow),
  };

  const { skeleton, fallback } = resolveSkeletonTopology(spec.family ?? "feline");
  const behavior = resolveBehavior(spec.behavior);

  return {
    id: spec.id,
    name: spec.name,
    family: spec.family ?? "feline",
    skeleton,
    skeletonFallback: fallback,
    proportions,
    features,
    palette,
    pattern,
    behavior,
    audioDurationSec,
    spec,
  };
}

export const BUILTIN_CHARACTER_SPECS: readonly CharacterSpec[] = [
  builtinHuangzongziJson as unknown as CharacterSpec,
  builtinBlackJson as unknown as CharacterSpec,
  builtinSiameseJson as unknown as CharacterSpec,
];

export class CharacterRegistry {
  private readonly byId = new Map<string, ResolvedCharacter>();
  private readonly aliasToId = new Map<string, string>();
  private defaultId = "huangzongzi";

  constructor(initialSpecs: readonly CharacterSpec[] = BUILTIN_CHARACTER_SPECS) {
    this.resetSpecs(
      initialSpecs.map((spec) => ({ spec, audioDurationSec: null })),
      "huangzongzi",
    );
  }

  private resetSpecs(
    items: readonly { spec: CharacterSpec; audioDurationSec?: number | null }[],
    defaultId: string,
  ): void {
    this.byId.clear();
    this.aliasToId.clear();
    this.defaultId = defaultId;
    for (const item of items) {
      this.registerSpec(item.spec, item.audioDurationSec ?? null);
    }
    if (!this.byId.has(this.defaultId)) {
      const first = this.byId.keys().next().value;
      if (first) this.defaultId = first;
    }
  }

  registerSpec(spec: CharacterSpec, audioDurationSec: number | null = null): ResolvedCharacter {
    const resolved = resolveCharacterSpec(spec, audioDurationSec);
    this.byId.set(resolved.id, resolved);
    if (Array.isArray(spec.aliases)) {
      for (const alias of spec.aliases) {
        if (alias && !this.byId.has(alias)) {
          this.aliasToId.set(alias, resolved.id);
        }
      }
    }
    return resolved;
  }

  applyCatalog(catalog: CharacterCatalog): void {
    const validItems: { spec: CharacterSpec; audioDurationSec?: number | null }[] = [];
    for (const entry of catalog.characters) {
      if (entry.available && entry.spec) {
        validItems.push({
          spec: entry.spec,
          audioDurationSec: entry.audioDurationSec ?? null,
        });
      }
    }
    if (validItems.length > 0) {
      this.resetSpecs(validItems, catalog.defaultId || "huangzongzi");
    }
  }

  resolveId(raw: string | undefined | null): string {
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed) return this.defaultId;
    if (this.byId.has(trimmed)) return trimmed;
    const aliased = this.aliasToId.get(trimmed);
    if (aliased && this.byId.has(aliased)) return aliased;
    return this.defaultId;
  }

  resolve(raw: string | undefined | null): ResolvedCharacter {
    const id = this.resolveId(raw);
    return this.byId.get(id) ?? this.byId.get(this.defaultId)!;
  }

  has(idOrAlias: string): boolean {
    const trimmed = idOrAlias.trim();
    return this.byId.has(trimmed) || this.aliasToId.has(trimmed);
  }

  listResolved(): ResolvedCharacter[] {
    return Array.from(this.byId.values());
  }
}

export const characterRegistry = new CharacterRegistry();
