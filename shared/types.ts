export type BreedId = string;

export type CharacterFamily = "feline" | "canine" | "leporid" | "avian" | "generic";
export type CharacterEarFeature =
  | "pointed"
  | "rounded"
  | "folded"
  | "floppy"
  | "long-upright"
  | "tufted"
  | "none";
export type CharacterMuzzleFeature =
  | "cat"
  | "short-snout"
  | "long-snout"
  | "rabbit"
  | "beak-short"
  | "beak-hooked"
  | "flat";
export type CharacterTailFeature =
  | "tapered"
  | "fluffy"
  | "curled"
  | "bob"
  | "feathered"
  | "none";
export type CharacterCoatLength = "short" | "medium" | "long" | "curly" | "feathered";
export type CharacterEyeFeature = "round" | "almond" | "wide" | "bead";
export type CharacterPupilFeature = "slit" | "round" | "none";
export type CharacterWingFeature = "none" | "folded" | "tufted";
export type CharacterPatternType =
  | "solid"
  | "tabby"
  | "pointed"
  | "bicolor"
  | "spotted"
  | "calico"
  | "tuxedo"
  | "patched";
export type CharacterPatternRegion =
  | "forehead"
  | "cheeks"
  | "muzzle"
  | "ears"
  | "chest"
  | "belly"
  | "back"
  | "limbs"
  | "paws"
  | "tail";
export type CharacterPatchRegion = "head" | "torso" | "earLeft" | "earRight" | "tail";
export type CharacterPatchColorSlot = "pattern" | "belly" | "secondaryBody";

export interface CharacterProportions {
  headToBodyRatio?: number;
  headWidth?: number;
  headHeight?: number;
  bodyLength?: number;
  chestWidth?: number;
  bodyHeight?: number;
  legLength?: number;
  pawScale?: number;
  earLength?: number;
  earWidth?: number;
  tailLength?: number;
  tailThickness?: number;
  eyeScale?: number;
}

export type CharacterWhiskersFeature = number | "none" | "short" | "long" | "drooping";
export type CharacterEyebrowsFeature = "none" | "subtle" | "bushy" | "arched";
export type CharacterHandoverPose = "duel" | "howl";

export interface HowlBehavior {
  headTilt?: number;
  mouthOpen?: number;
  chestLift?: number;
  tailLift?: number;
}

export interface CharacterBehavior {
  handoverPose?: CharacterHandoverPose;
  howl?: HowlBehavior;
}

export interface CharacterFeatures {
  ears: CharacterEarFeature;
  muzzle: CharacterMuzzleFeature;
  tail: CharacterTailFeature;
  coatLength: CharacterCoatLength;
  eyes: CharacterEyeFeature;
  pupil?: CharacterPupilFeature;
  whiskers?: CharacterWhiskersFeature;
  eyebrows?: CharacterEyebrowsFeature;
  wings?: CharacterWingFeature;
  showNose?: boolean;
  showInnerEar?: boolean;
  eyeHighlight?: boolean;
  bristle?: number;
}

export interface CharacterPalette {
  body: string;
  belly: string;
  pattern: string;
  eye: string;
  innerEar: string;
  nose: string;
  secondaryBody?: string | null;
  flankPattern?: string | null;
  limbPattern?: string | null;
  tailTip?: string | null;
  outline?: string | null;
  pupil?: string;
  whisker?: string | null;
  outerWhisker?: string | null;
  puffCheek?: string | null;
  pawTipOutline?: string | null;
  armGlow?: string | null;
}

export interface PatternPatch {
  region: CharacterPatchRegion;
  u: number;
  v: number;
  rx: number;
  ry: number;
  rotation?: number;
  colorSlot: CharacterPatchColorSlot;
}

export interface CharacterPattern {
  type: CharacterPatternType;
  density?: number;
  stripeWidth?: number;
  regions?: CharacterPatternRegion[];
  patches?: PatternPatch[];
}

export interface CharacterAudio {
  file?: "audio.wav" | null;
  trimStartSec?: number;
  label?: string;
}

export interface CharacterSpec {
  schemaVersion: number;
  id: string;
  name: string;
  family: CharacterFamily;
  description?: string;
  aliases?: string[];
  builtin?: boolean;
  source?: "builtin" | "agent" | "manual";
  proportions: CharacterProportions;
  features: CharacterFeatures;
  palette: CharacterPalette;
  pattern: CharacterPattern;
  audio?: CharacterAudio;
  behavior?: CharacterBehavior;
}

export interface CharacterEntry {
  id: string;
  name: string;
  family: CharacterFamily | string | null;
  description: string;
  source: string;
  builtin: boolean;
  available: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  spec: CharacterSpec | null;
  dirName: string;
  hasCustomAudio: boolean;
  audioDurationSec?: number | null;
}

export interface CharacterCatalog {
  characters: CharacterEntry[];
  defaultId: string;
  userDir: string;
}

export type KeyboardToneId = "mx-clear" | "mx-blue" | (string & {});
export type MouseToneId = "crisp" | "g502" | (string & {});
export type SettingsPageId = "general" | "input" | "privacy" | "about";
export type PermissionKind = "inputMonitoring" | "accessibility";

export const APP_DISPLAY_VERSION = "0.1.0";

export interface FullscreenTarget {
  id: string;
  name: string;
  dir?: string;
  executable?: string;
  [key: string]: unknown;
}

export interface Settings {
  breed: BreedId;
  handoverAnimation: boolean;
  duelVoice: boolean;
  keyboardSound: boolean;
  mouseSound: boolean;
  keyboardTone: KeyboardToneId;
  mouseTone: MouseToneId;
  keyboardVolume: number;
  mouseVolume: number;
  scale: number;
  bubbleScale: number;
  showKeyLabels: boolean;
  showKeyBubbles: boolean;
  privacyMode: boolean;
  paused: boolean;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  reducedMotion: boolean;
  hideInFullscreen: boolean;
  fullscreenTargets: FullscreenTarget[];
}

export interface SavedPosition {
  x: number;
  y: number;
}

export interface StoredSettings {
  settings: Settings;
  position: SavedPosition | null;
}

export interface PermissionState {
  inputMonitoring: boolean;
  accessibility: boolean;
  supported: boolean;
  listenerRunning: boolean;
  message: string;
}

export interface InputStatusSnapshot {
  permissions: PermissionState;
  paused: boolean;
  systemPrivacy: boolean;
  privacy?: boolean;
}

export interface AutostartState {
  enabled: boolean;
  requiresApproval: boolean;
}

export interface AppStateSnapshot {
  settings: Settings;
  input?: InputStatusSnapshot;
  position: SavedPosition | null;
  petHidden: boolean;
  autostartEnabled: boolean;
  importedLegacyConfig: boolean;
  version: string;
}

export interface SettingsStateSnapshot extends AppStateSnapshot {
  status?: InputStatusSnapshot;
  configPath: string;
  diagLogPath: string;
}

export interface HitRegion {
  kind?: "rect" | "ellipse";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RunningApp {
  id: string;
  appName: string;
  title: string;
  dir?: string;
  name?: string;
  executable?: string;
}

export interface PetInputPulse {
  id: number;
  code: string;
  atMs: number;
}

export interface PetInputFrame {
  seq: number;
  keys: string[];
  buttons: string[];
  cursor: { x: number; y: number };
  pulses: PetInputPulse[];
  privacy?: boolean;
  typingActive?: boolean;
  systemPrivacy?: boolean;
  paused?: boolean;
  permissions?: PermissionState;
}

export interface PetInputEvent {
  kind: "keyDown" | "keyUp" | "mouseDown" | "mouseUp" | "mouseMove" | "wheel";
  code?: string;
  label?: string;
  button?: string;
  x?: number;
  y?: number;
  timestampMs: number;
}

export type PetInputPayload = PetInputEvent | PetInputFrame;

export interface PetActionEvent {
  action: string;
  payload?: unknown;
}

export interface PanelStatusEvent {
  petHidden: boolean;
  fullscreenSuppressed: boolean;
  settingsOpen: boolean;
}

export type SettingsPanelStatusPayload =
  | PanelStatusEvent
  | InputStatusSnapshot
  | (Partial<PanelStatusEvent> & Partial<InputStatusSnapshot>);

export const EVENT_NAMES = {
  PET_INPUT: "pet-input",
  PET_SETTINGS: "pet-settings",
  PET_ACTION: "pet-action",
  PANEL_STATUS: "panel-status",
  CHARACTERS_UPDATED: "characters-updated",
} as const;

export const DEFAULT_PERMISSIONS: PermissionState = {
  inputMonitoring: false,
  accessibility: false,
  supported: true,
  listenerRunning: false,
  message: "",
};

export const DEFAULT_SETTINGS: Settings = {
  breed: "tangerine",
  handoverAnimation: true,
  duelVoice: true,
  keyboardSound: false,
  mouseSound: false,
  keyboardTone: "mx-blue",
  mouseTone: "crisp",
  keyboardVolume: 100,
  mouseVolume: 100,
  scale: 1.0,
  bubbleScale: 1.0,
  showKeyLabels: true,
  showKeyBubbles: true,
  privacyMode: false,
  paused: false,
  clickThrough: false,
  alwaysOnTop: true,
  reducedMotion: false,
  hideInFullscreen: true,
  fullscreenTargets: [],
};
