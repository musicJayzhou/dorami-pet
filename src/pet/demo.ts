import type { CharacterSpec, Settings } from "../../shared/types";
import { characterRegistry } from "./character";
import { clamp, normalizeBreed } from "./constants";
import type { BreedKey, DemoMetrics, NormalizedInputFrame } from "./types";

export interface DemoCallbacks {
  getSettings: () => Settings;
  applySettings: (patch: Partial<Settings>) => void;
  pushFrame: (frame: NormalizedInputFrame) => void;
  triggerHandover: (from: BreedKey, to: BreedKey, elapsedMs?: number) => void;
  forceSleep: () => void;
  getMetrics: () => DemoMetrics;
  getHandoverDebug?: () => unknown;
}

export interface DemoQueryConfig {
  enabled: boolean;
  breed?: BreedKey;
  scale?: number;
  bubbleScale?: number;
  script?: "idle" | "typing" | "mouse" | "handover" | "paused" | "privacy" | "sleep";
  autoplay: boolean;
  handoverFrom?: BreedKey;
  handoverAtMs?: number;
  paused?: boolean;
  privacyMode?: boolean;
  reducedMotion?: boolean;
  showKeyLabels?: boolean;
  showKeyBubbles?: boolean;
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return undefined;
}

export function parseDemoQuery(search: string, forceDemo: boolean): DemoQueryConfig {
  const params = new URLSearchParams(search);
  const demoParam = params.get("demo");
  const enabled = forceDemo || demoParam === "1" || demoParam === "true";

  const breedRaw = params.get("breed");
  const fromRaw = params.get("from");
  const scaleRaw = params.get("scale");
  const bubbleScaleRaw = params.get("bubbleScale");
  const scriptRaw = params.get("script") ?? params.get("mode");
  const tRaw = params.get("t");

  const validScripts = new Set([
    "idle",
    "typing",
    "mouse",
    "handover",
    "paused",
    "privacy",
    "sleep",
  ]);

  return {
    enabled,
    breed: breedRaw ? normalizeBreed(breedRaw) : undefined,
    handoverFrom: fromRaw ? normalizeBreed(fromRaw) : undefined,
    scale:
      scaleRaw !== null && Number.isFinite(Number(scaleRaw))
        ? clamp(Number(scaleRaw), 0.4, 1.4)
        : undefined,
    bubbleScale:
      bubbleScaleRaw !== null && Number.isFinite(Number(bubbleScaleRaw))
        ? clamp(Number(bubbleScaleRaw), 0.5, 2.0)
        : undefined,
    script:
      scriptRaw && validScripts.has(scriptRaw)
        ? (scriptRaw as DemoQueryConfig["script"])
        : undefined,
    autoplay: parseBoolParam(params.get("autoplay")) === true,
    handoverAtMs:
      tRaw !== null && Number.isFinite(Number(tRaw)) ? Math.max(0, Number(tRaw)) : undefined,
    paused: parseBoolParam(params.get("paused")),
    privacyMode: parseBoolParam(params.get("privacy")),
    reducedMotion: parseBoolParam(params.get("reducedMotion")),
    showKeyLabels: parseBoolParam(params.get("showKeyLabels")),
    showKeyBubbles: parseBoolParam(params.get("showKeyBubbles")),
  };
}

export interface PetDemoApi {
  pressKey: (code: string, holdMs?: number) => void;
  clickMouse: (button?: "MouseLeft" | "MouseRight" | "MouseMiddle", holdMs?: number) => void;
  moveCursor: (x: number, y: number) => void;
  wheel: (direction: "WheelUp" | "WheelDown") => void;
  switchBreed: (breed: BreedKey) => void;
  registerCharacter: (spec: CharacterSpec, activate?: boolean, audioDurationSec?: number | null) => void;
  triggerHandover: (from: BreedKey, to: BreedKey, elapsedMs?: number) => void;
  setSettings: (patch: Partial<Settings>) => void;
  forceSleep: () => void;
  getMetrics: () => DemoMetrics;
  getHandoverDebug: () => unknown;
}

declare global {
  interface Window {
    __PET_DEMO__?: PetDemoApi;
  }
}

export class DemoDriver {
  private seq = 0;
  private pulseId = 0;
  private heldKeys = new Set<string>();
  private heldButtons = new Set<string>();
  private cursor = { x: 260, y: 240 };
  private timers: number[] = [];
  private disposed = false;

  constructor(
    private readonly config: DemoQueryConfig,
    private readonly cb: DemoCallbacks,
  ) {}

  start(): void {
    const patch: Partial<Settings> = {};
    if (this.config.breed) patch.breed = this.config.breed;
    if (this.config.scale !== undefined) patch.scale = this.config.scale;
    if (this.config.bubbleScale !== undefined) patch.bubbleScale = this.config.bubbleScale;
    if (this.config.paused !== undefined) patch.paused = this.config.paused;
    if (this.config.privacyMode !== undefined) patch.privacyMode = this.config.privacyMode;
    if (this.config.reducedMotion !== undefined) patch.reducedMotion = this.config.reducedMotion;
    if (this.config.showKeyLabels !== undefined) patch.showKeyLabels = this.config.showKeyLabels;
    if (this.config.showKeyBubbles !== undefined) {
      patch.showKeyBubbles = this.config.showKeyBubbles;
    }

    if (this.config.script === "paused") patch.paused = true;
    if (this.config.script === "privacy") patch.privacyMode = true;

    if (Object.keys(patch).length > 0) {
      this.cb.applySettings(patch);
    }

    this.attachBrowserListeners();
    this.exposeGlobalApi();

    // Run optional deterministic script for screenshot/feature verification
    if (this.config.script === "typing") {
      this.runTypingShowcase();
    } else if (this.config.script === "mouse") {
      this.runMouseShowcase();
    } else if (this.config.script === "handover") {
      const target = this.config.breed ?? normalizeBreed(this.cb.getSettings().breed);
      const from: BreedKey =
        this.config.handoverFrom ??
        (target === "huangzongzi" ? "black" : "huangzongzi");
      this.cb.triggerHandover(from, target, this.config.handoverAtMs ?? 3200);
    } else if (this.config.script === "sleep") {
      this.cb.forceSleep();
    } else if (this.config.autoplay) {
      this.startAutoplayLoop();
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers = [];
  }

  private emit(pulses: Array<{ code: string; atMs?: number }> = []): void {
    if (this.disposed) return;
    const now = Date.now();
    const s = this.cb.getSettings();
    this.seq += 1;
    const builtPulses = pulses.map((p) => {
      this.pulseId += 1;
      return { id: this.pulseId, code: p.code, atMs: p.atMs ?? now };
    });

    this.cb.pushFrame({
      seq: this.seq,
      keys: Array.from(this.heldKeys),
      buttons: Array.from(this.heldButtons),
      cursor: { ...this.cursor },
      pulses: builtPulses,
      privacy: s.privacyMode,
      typingActive: this.heldKeys.size > 0,
      systemPrivacy: false,
      paused: s.paused,
    });
  }

  private pressKey(code: string, holdMs = 120): void {
    this.heldKeys.add(code);
    this.emit([{ code }]);
    if (holdMs > 0) {
      const id = window.setTimeout(() => {
        this.heldKeys.delete(code);
        this.emit();
      }, holdMs);
      this.timers.push(id);
    }
  }

  private clickMouse(
    button: "MouseLeft" | "MouseRight" | "MouseMiddle" = "MouseLeft",
    holdMs = 150,
  ): void {
    this.heldButtons.add(button);
    this.emit([{ code: button }]);
    if (holdMs > 0) {
      const id = window.setTimeout(() => {
        this.heldButtons.delete(button);
        this.emit();
      }, holdMs);
      this.timers.push(id);
    }
  }

  private moveCursor(x: number, y: number): void {
    this.cursor = { x, y };
    this.emit();
  }

  private wheel(direction: "WheelUp" | "WheelDown"): void {
    this.emit([{ code: direction }]);
  }

  private runTypingShowcase(): void {
    // Staggered multi-key strike with floating bubbles for crisp visual inspection
    const now = Date.now();
    this.cursor = { x: 250, y: 310 };
    this.emit();
    this.heldKeys.add("KeyF");
    this.heldKeys.add("KeyJ");
    this.emit([
      { code: "KeyF", atMs: now - 360 },
      { code: "Space", atMs: now - 180 },
      { code: "KeyJ", atMs: now },
    ]);
  }

  private runMouseShowcase(): void {
    this.cursor = { x: 80, y: 320 };
    this.emit();
    this.cursor = { x: 40, y: 340 };
    this.heldButtons.add("MouseLeft");
    this.emit([{ code: "MouseLeft" }]);
  }

  private startAutoplayLoop(): void {
    const keys = ["KeyC", "KeyL", "KeyA", "KeyK", "Space", "Enter"];
    let idx = 0;
    const tick = () => {
      if (this.disposed) return;
      if (idx % 8 === 6) {
        this.moveCursor(90 + (idx % 3) * 18, 330);
        this.clickMouse("MouseLeft", 140);
      } else {
        this.pressKey(keys[idx % keys.length], 110);
      }
      idx += 1;
      const id = window.setTimeout(tick, 420);
      this.timers.push(id);
    };
    tick();
  }

  private attachBrowserListeners(): void {
    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      this.heldKeys.add(e.code);
      this.emit([{ code: e.code }]);
    });

    window.addEventListener("keyup", (e) => {
      if (this.heldKeys.delete(e.code)) {
        this.emit();
      }
    });

    window.addEventListener("mousemove", (e) => {
      this.cursor = { x: e.clientX, y: e.clientY };
      this.emit();
    });

    window.addEventListener("mousedown", (e) => {
      const code =
        e.button === 0
          ? "MouseLeft"
          : e.button === 2
            ? "MouseRight"
            : e.button === 1
              ? "MouseMiddle"
              : null;
      if (!code) return;
      this.cursor = { x: e.clientX, y: e.clientY };
      this.heldButtons.add(code);
      this.emit([{ code }]);
    });

    window.addEventListener("mouseup", (e) => {
      const code =
        e.button === 0
          ? "MouseLeft"
          : e.button === 2
            ? "MouseRight"
            : e.button === 1
              ? "MouseMiddle"
              : null;
      if (!code) return;
      this.heldButtons.delete(code);
      this.emit();
    });

    window.addEventListener(
      "wheel",
      (e) => {
        const code = e.deltaY < 0 ? "WheelUp" : "WheelDown";
        this.emit([{ code }]);
      },
      { passive: true },
    );
  }

  private exposeGlobalApi(): void {
    window.__PET_DEMO__ = {
      pressKey: (code, holdMs) => this.pressKey(code, holdMs),
      clickMouse: (btn, holdMs) => this.clickMouse(btn, holdMs),
      moveCursor: (x, y) => this.moveCursor(x, y),
      wheel: (dir) => this.wheel(dir),
      switchBreed: (breed) => this.cb.applySettings({ breed }),
      registerCharacter: (spec, activate = true, audioDurationSec = null) => {
        characterRegistry.registerSpec(spec, audioDurationSec);
        if (activate) {
          this.cb.applySettings({ breed: spec.id });
        }
      },
      triggerHandover: (from, to, elapsedMs) =>
        this.cb.triggerHandover(from, to, elapsedMs),
      setSettings: (patch) => this.cb.applySettings(patch),
      forceSleep: () => this.cb.forceSleep(),
      getMetrics: () => this.cb.getMetrics(),
      getHandoverDebug: () => (this.cb.getHandoverDebug ? this.cb.getHandoverDebug() : null),
    };
  }
}
