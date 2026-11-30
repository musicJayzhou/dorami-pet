export type BreedId = "black" | "siamese" | "tangerine" | (string & {});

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
