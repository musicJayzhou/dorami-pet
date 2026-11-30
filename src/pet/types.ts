import type { PetInputFrame, PetInputPulse, Settings } from "../../shared/types";

export type BreedKey = string;
export type Side = "left" | "right";

export interface Point2D {
  x: number;
  y: number;
}

export interface SpringPaw {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface BubbleItem {
  id: number;
  code: string;
  text: string;
  x: number;
  y: number;
  atMs: number;
}

export interface KeyTarget {
  x: number;
  y: number;
  at: number;
}

export interface PoseState {
  left: SpringPaw;
  right: SpringPaw;
  mouse: Point2D;
  mouseReach: number;
  keyboardReady: number;
  trunk: Point2D;
  headLean: Point2D;
  headYaw: number;
  headPitch: number;
  gaze: Point2D;
  turn: number;
  closed: number;
  breath: number;
  tail: number;
  tailTip: number;
  earLeft: number;
  earRight: number;
  petting: number;
  sleeping: boolean;
  active: boolean;
  privacy: boolean;
  systemPrivacy: boolean;
  paused: boolean;
  anonymousTyping: boolean;
  pressed: Set<string>;
  buttons: Set<string>;
  flashes: Map<string, number>;
  bubbles: BubbleItem[];
  timeSec: number;
}

export interface HowlRenderState {
  phase: "windup" | "howl" | "recover";
  progress: number;
  headTiltRad: number;
  headTiltDeg: number;
  mouthOpenRad: number;
  chestLift: number;
  tailLift: number;
  bodyWeight: number;
  breathY: number;
  timeSec: number;
  reducedMotion: boolean;
}

export interface HandoverCatState {
  breed: BreedKey;
  x: number;
  y: number;
  stand: number;
  heading: number;
  look: number;
  pitch: number;
  stride: number;
  step: number;
  crouch: number;
  tension: number;
  working: number;
  lean: number;
  turningToExit: boolean;
  settlingAtKeys: boolean;
  headHeightOffset: number;
  alpha?: number;
  howl?: HowlRenderState | null;
}

export interface HandoverFrame {
  playing: boolean;
  mode: "duel" | "howl";
  phase:
    | "approach"
    | "brace"
    | "duel"
    | "howl"
    | "turn"
    | "exit"
    | "watch"
    | "walk"
    | "sit"
    | "work";
  elapsedMs: number;
  leftEdge: number;
  rightEdge: number;
  duelStartMs: number;
  duelEndMs: number;
  audioCueMs: number | null;
  audioMaxDurationSec: number;
  howlState?: HowlRenderState | null;
  residentFadeAlpha?: number;
  visitor: HandoverCatState;
  resident: HandoverCatState | null;
}

export interface BreedPalette {
  id: BreedKey;
  fur: string;
  edge: string;
  iris: string;
  whisker: string;
  outerWhisker: string;
  point: string | null;
  tabby: boolean;
  puffCheek: string;
  armGlowRgb: [number, number, number];
}

export interface KeyDef {
  code: string;
  label: string;
  row: number;
  units: number;
  side: Side;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProjectedKeyPos extends Point2D {
  side: Side;
}

export interface HitEllipse {
  kind: "ellipse";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HitRect {
  kind: "rect";
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SceneHitShape = HitEllipse | HitRect;

export type NormalizedInputFrame = Required<
  Pick<
    PetInputFrame,
    "seq" | "keys" | "buttons" | "cursor" | "pulses" | "privacy" | "typingActive" | "systemPrivacy" | "paused"
  >
>;

export type AudioToneKey = "mx-blue" | "mx-clear" | "crisp" | "g502" | "duel";

export interface DemoMetrics {
  framesRendered: number;
  fpsEstimate: number;
  mode: string;
  breed: BreedKey;
  handoverPlaying: boolean;
  bubbleCount: number;
  active: boolean;
  sleeping: boolean;
}

export type RendererSettings = Settings;
export type { PetInputPulse };
