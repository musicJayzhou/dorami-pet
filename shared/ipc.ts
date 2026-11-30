import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import builtinBlackJson from "../characters/black/character.json";
import builtinHuangzongziJson from "../characters/huangzongzi/character.json";
import builtinSiameseJson from "../characters/siamese/character.json";
import {
  APP_DISPLAY_VERSION,
  DEFAULT_PERMISSIONS,
  DEFAULT_SETTINGS,
  EVENT_NAMES,
  type AppStateSnapshot,
  type AutostartState,
  type CharacterCatalog,
  type CharacterEntry,
  type CharacterSpec,
  type FullscreenTarget,
  type HitRegion,
  type InputStatusSnapshot,
  type PanelStatusEvent,
  type PermissionKind,
  type PermissionState,
  type PetActionEvent,
  type PetInputPayload,
  type RunningApp,
  type Settings,
  type SettingsPanelStatusPayload,
  type SettingsStateSnapshot,
} from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke?: unknown;
      [key: string]: unknown;
    };
  }
}

const PREVIEW_BREED_KEY = "dorami-pet.preview.breed";

let previewSettings: Settings = loadPreviewSettings();
const previewSettingsListeners = new Set<(settings: Settings) => void>();
const previewCharactersListeners = new Set<(catalog: CharacterCatalog) => void>();

function makeBuiltinEntry(spec: CharacterSpec): CharacterEntry {
  return {
    id: spec.id,
    name: spec.name,
    family: spec.family,
    description: spec.description ?? "",
    source: "builtin",
    builtin: true,
    available: true,
    errorCode: null,
    errorMessage: null,
    spec,
    dirName: spec.id,
    hasCustomAudio: Boolean(spec.audio?.file),
  };
}

let previewCatalog: CharacterCatalog = {
  characters: [
    makeBuiltinEntry(builtinHuangzongziJson as unknown as CharacterSpec),
    makeBuiltinEntry(builtinBlackJson as unknown as CharacterSpec),
    makeBuiltinEntry(builtinSiameseJson as unknown as CharacterSpec),
  ],
  defaultId: "huangzongzi",
  userDir: "%APPDATA%\\dev.zhenp.dorami\\characters",
};

export function setPreviewCharacterCatalog(catalog: CharacterCatalog): void {
  previewCatalog = catalog;
  for (const cb of previewCharactersListeners) {
    cb(previewCatalog);
  }
}

function loadPreviewSettings(): Settings {
  const base: Settings = { ...DEFAULT_SETTINGS, fullscreenTargets: [] };
  try {
    const savedBreed = window.localStorage.getItem(PREVIEW_BREED_KEY);
    if (savedBreed && savedBreed.trim()) {
      base.breed = savedBreed.trim();
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
  return base;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.__TAURI_INTERNALS__?.invoke === "function"
  );
}

export function isWindowsPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData;
  if (typeof uaData?.platform === "string") {
    return /win/i.test(uaData.platform);
  }
  return /win/i.test(navigator.platform || navigator.userAgent);
}

function previewStatus(): InputStatusSnapshot {
  return {
    permissions: {
      ...DEFAULT_PERMISSIONS,
      message: "浏览器演示仅响应当前页面的键鼠。安装桌面版后可开启全局同步。",
    },
    paused: previewSettings.paused,
    systemPrivacy: false,
    privacy: previewSettings.privacyMode,
  };
}

function fallbackState(): AppStateSnapshot {
  return {
    settings: { ...previewSettings, fullscreenTargets: [...previewSettings.fullscreenTargets] },
    input: previewStatus(),
    position: null,
    petHidden: false,
    autostartEnabled: false,
    importedLegacyConfig: false,
    version: APP_DISPLAY_VERSION,
  };
}

function normalizeRunningApp(raw: Record<string, unknown>): RunningApp {
  const id = typeof raw.id === "string" ? raw.id : "";
  const appName =
    typeof raw.appName === "string" && raw.appName.trim()
      ? raw.appName
      : typeof raw.name === "string" && raw.name.trim()
        ? raw.name
        : id;
  const title =
    typeof raw.title === "string"
      ? raw.title
      : typeof raw.executable === "string"
        ? raw.executable
        : "";
  const dir = typeof raw.dir === "string" && raw.dir ? raw.dir : undefined;
  return {
    id,
    appName,
    title,
    dir,
    name: appName,
    executable: typeof raw.executable === "string" ? raw.executable : undefined,
  };
}

function normalizeAutostartResult(raw: unknown): AutostartState {
  if (typeof raw === "boolean") {
    return { enabled: raw, requiresApproval: false };
  }
  if (raw && typeof raw === "object") {
    const obj = raw as { enabled?: unknown; requiresApproval?: unknown };
    return {
      enabled: Boolean(obj.enabled),
      requiresApproval: Boolean(obj.requiresApproval),
    };
  }
  return { enabled: false, requiresApproval: false };
}

export async function getState(): Promise<AppStateSnapshot> {
  if (!isTauriRuntime()) return fallbackState();
  return invoke<AppStateSnapshot>("get_state");
}

export async function getSettingsState(): Promise<SettingsStateSnapshot> {
  if (!isTauriRuntime()) {
    const base = fallbackState();
    return {
      ...base,
      status: base.input,
      configPath: "(browser preview)",
      diagLogPath: "(browser preview)",
    };
  }
  const raw = await invoke<SettingsStateSnapshot>("get_settings_state");
  return {
    ...raw,
    status: raw.status ?? raw.input,
  };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  if (!isTauriRuntime()) {
    previewSettings = {
      ...previewSettings,
      ...patch,
      fullscreenTargets: patch.fullscreenTargets
        ? patch.fullscreenTargets.map((item) => ({ ...item }))
        : [...previewSettings.fullscreenTargets],
    };
    if (typeof patch.breed === "string") {
      try {
        window.localStorage.setItem(PREVIEW_BREED_KEY, patch.breed);
      } catch {
        // ignore storage errors
      }
    }
    const snapshot: Settings = {
      ...previewSettings,
      fullscreenTargets: previewSettings.fullscreenTargets.map((item) => ({ ...item })),
    };
    for (const cb of previewSettingsListeners) {
      cb(snapshot);
    }
    return snapshot;
  }
  return invoke<Settings>("update_settings", { patch });
}

export async function setHitRegions(regions: HitRegion[]): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_hit_regions", { regions });
}

export async function beginDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("begin_drag");
}

export async function resetPosition(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reset_position");
}

export async function resetWindowBounds(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reset_window_bounds");
}

export async function petHidden(): Promise<boolean | null> {
  if (!isTauriRuntime()) return false;
  try {
    return await invoke<boolean>("pet_hidden");
  } catch {
    return null;
  }
}

export async function setPetHidden(hidden: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return hidden;
  const res = await invoke<boolean | null>("set_pet_hidden", { hidden });
  return typeof res === "boolean" ? res : hidden;
}

export async function autostartEnabled(): Promise<AutostartState | null> {
  if (!isTauriRuntime()) {
    return { enabled: false, requiresApproval: false };
  }
  try {
    const raw = await invoke<unknown>("autostart_enabled");
    return normalizeAutostartResult(raw);
  } catch {
    return null;
  }
}

export async function setAutostart(enabled: boolean): Promise<boolean> {
  const res = await setAutostartState(enabled);
  return res.enabled;
}

export async function setAutostartState(enabled: boolean): Promise<AutostartState> {
  if (!isTauriRuntime()) {
    throw new Error("桌面版才支持开机自启");
  }
  const raw = await invoke<unknown>("set_autostart", { enabled });
  return normalizeAutostartResult(raw);
}

export async function openLink(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_link", { url });
}

export async function openPrivacySettings(kind?: PermissionKind): Promise<void> {
  if (!isTauriRuntime()) return;
  if (kind) {
    await invoke("open_privacy_settings", { kind });
  } else {
    await invoke("open_privacy_settings");
  }
}

export async function requestPermission(
  kind: PermissionKind,
): Promise<PermissionState | null> {
  if (!isTauriRuntime()) return null;
  const res = await invoke<PermissionState | null>("request_permission", { kind });
  return res ?? null;
}

export async function listRunningApps(): Promise<RunningApp[]> {
  if (!isTauriRuntime()) return [];
  const raw = await invoke<Array<Record<string, unknown>>>("list_running_apps");
  return Array.isArray(raw) ? raw.map(normalizeRunningApp) : [];
}

export async function pickFullscreenApp(): Promise<FullscreenTarget | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FullscreenTarget | null>("pick_fullscreen_app");
}

export async function showPetMenu(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("show_pet_menu");
}

export async function quitApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("quit_app");
}

export async function diagNote(message: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("diag_note", { message }).catch(() => {});
}

export async function listCharacters(): Promise<CharacterCatalog> {
  if (!isTauriRuntime()) {
    return {
      ...previewCatalog,
      characters: previewCatalog.characters.map((c) => ({ ...c })),
    };
  }
  return invoke<CharacterCatalog>("list_characters");
}

export async function reloadCharacters(): Promise<CharacterCatalog> {
  if (!isTauriRuntime()) {
    const snap: CharacterCatalog = {
      ...previewCatalog,
      characters: previewCatalog.characters.map((c) => ({ ...c })),
    };
    for (const cb of previewCharactersListeners) {
      cb(snap);
    }
    return snap;
  }
  return invoke<CharacterCatalog>("reload_characters");
}

export async function onCharactersUpdated(
  handler: (catalog: CharacterCatalog) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    previewCharactersListeners.add(handler);
    return () => {
      previewCharactersListeners.delete(handler);
    };
  }
  return listen<CharacterCatalog>(EVENT_NAMES.CHARACTERS_UPDATED, (e) => handler(e.payload));
}

export async function onPetInput(handler: (event: PetInputPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PetInputPayload>(EVENT_NAMES.PET_INPUT, (e) => handler(e.payload));
}

export async function onPetSettings(handler: (settings: Settings) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    previewSettingsListeners.add(handler);
    return () => {
      previewSettingsListeners.delete(handler);
    };
  }
  return listen<Settings>(EVENT_NAMES.PET_SETTINGS, (e) => handler(e.payload));
}

export async function onPetAction(handler: (event: PetActionEvent) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PetActionEvent>(EVENT_NAMES.PET_ACTION, (e) => handler(e.payload));
}

export async function onPanelStatus(handler: (event: PanelStatusEvent) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PanelStatusEvent>(EVENT_NAMES.PANEL_STATUS, (e) => handler(e.payload));
}

export async function onSettingsPanelStatus(
  handler: (event: SettingsPanelStatusPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SettingsPanelStatusPayload>(EVENT_NAMES.PANEL_STATUS, (e) => handler(e.payload));
}
