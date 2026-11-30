import "./style.css";
import {
  beginDrag,
  diagNote,
  getState,
  isTauriRuntime,
  listCharacters,
  onCharactersUpdated,
  onPanelStatus,
  onPetAction,
  onPetInput,
  onPetSettings,
  resetWindowBounds,
  setHitRegions,
  showPetMenu,
} from "../shared/ipc";
import { DEFAULT_SETTINGS, type Settings } from "../shared/types";
import {
  DemoDriver,
  HandoverController,
  HitRegionSyncer,
  PetAudioEngine,
  PetCanvasRenderer,
  PoseController,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  characterRegistry,
  normalizeBreed,
  parseDemoQuery,
  type BreedKey,
  type DemoMetrics,
  type NormalizedInputFrame,
} from "./pet";

const ACTIVE_FRAME_MS = 1000 / 60 - 1;
const IDLE_FRAME_MS = 1000 / 24 - 1;
const INPUT_CATCHUP_MS = 90;

export class PetApp {
  private settings: Settings = { ...DEFAULT_SETTINGS };
  private readonly renderer: PetCanvasRenderer;
  private readonly pose: PoseController;
  private readonly handover: HandoverController;
  private readonly audio: PetAudioEngine;
  private readonly hitSyncer: HitRegionSyncer;
  private readonly tauri: boolean;

  private visible = true;
  private initialized = false;
  private lastTickMs = performance.now();
  private lastRenderMs = 0;
  private rafId: number | null = null;
  private demoDriver: DemoDriver | null = null;

  // Lightweight metrics for verification
  private framesRendered = 0;
  private metricsStartMs = performance.now();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.tauri = isTauriRuntime();
    this.renderer = new PetCanvasRenderer(canvas);
    this.pose = new PoseController(this.settings);
    this.handover = new HandoverController();
    this.audio = new PetAudioEngine(this.settings);
    this.hitSyncer = new HitRegionSyncer((regions) => setHitRegions(regions));
  }

  async start(): Promise<void> {
    this.bindWindowEvents();
    this.applyDomFlags();

    const demoQuery = parseDemoQuery(window.location.search, !this.tauri);

    if (this.tauri) {
      await this.initTauri();
    }

    if (demoQuery.enabled) {
      this.demoDriver = new DemoDriver(demoQuery, {
        getSettings: () => this.settings,
        applySettings: (patch) => this.applySettings({ ...this.settings, ...patch }),
        pushFrame: (frame) => this.handleNormalizedFrame(frame),
        triggerHandover: (from, to, elapsedMs) =>
          this.triggerHandoverDemo(from, to, elapsedMs),
        forceSleep: () => {
          this.pose.forceIdleDuration(30_000, Date.now());
          this.renderFrame(performance.now());
        },
        getMetrics: () => this.getMetrics(),
        getHandoverDebug: () => ({
          frame: this.handover.frame,
          cueRecord: this.handover.lastAudioCueRecord,
          audioCueLog: this.audio.lastDuelCueLog,
        }),
      });
      this.demoDriver.start();
    }

    this.initialized = true;
    this.lastTickMs = performance.now();
    this.renderFrame(this.lastTickMs);
    this.scheduleLoop();
  }

  getMetrics(): DemoMetrics {
    const elapsedSec = Math.max(0.001, (performance.now() - this.metricsStartMs) / 1000);
    const s = this.pose.state;
    let mode = "idle";
    if (s.paused) mode = "paused";
    else if (s.systemPrivacy) mode = "system-privacy";
    else if (s.anonymousTyping) mode = "anonymous-typing";
    else if (s.privacy) mode = "privacy";
    else if (this.handover.playing) mode = "handover";
    else if (s.sleeping) mode = "sleep";
    else if (s.active) mode = "active";

    return {
      framesRendered: this.framesRendered,
      fpsEstimate: Math.round((this.framesRendered / elapsedSec) * 10) / 10,
      mode,
      breed: normalizeBreed(this.settings.breed),
      handoverPlaying: this.handover.playing,
      bubbleCount: s.bubbles.length,
      active: s.active,
      sleeping: s.sleeping,
    };
  }

  private triggerHandoverDemo(from: BreedKey, to: BreedKey, elapsedMs = 0): void {
    const nowPerf = performance.now();
    this.settings = { ...this.settings, breed: to, handoverAnimation: true };
    this.handover.triggerHandover(from, to, nowPerf - elapsedMs, this.settings.reducedMotion);
    this.renderFrame(nowPerf);
  }

  private async initTauri(): Promise<void> {
    try {
      const catalog = await listCharacters();
      characterRegistry.applyCatalog(catalog);
    } catch {
      // keep bundled built-in specs if list_characters fails
    }

    try {
      const state = await getState();
      this.visible = !state.petHidden;
      this.applySettings(state.settings, false);
      await this.checkWindowBounds();
      await diagNote("canvas pet renderer bootstrapped");
    } catch {
      // keep default settings if state query fails
    }

    await onCharactersUpdated((catalog) => {
      characterRegistry.applyCatalog(catalog);
      this.hitSyncer.invalidate();
      this.renderFrame(performance.now());
    });

    await onPetSettings((next) => {
      this.applySettings(next, true);
    });

    await onPetInput((payload) => {
      const frame = this.pose.receivePayload(payload, Date.now());
      this.audio.receive(frame, this.visible);

      // Input catch-up render if last render was > 90 ms ago
      const nowPerf = performance.now();
      if (this.visible && nowPerf - this.lastRenderMs > INPUT_CATCHUP_MS) {
        this.renderFrame(nowPerf);
      }
    });

    await onPetAction((ev) => {
      if (ev.action === "hide") {
        this.setHidden(true);
      } else if (ev.action === "show") {
        this.setHidden(false);
      }
    });

    await onPanelStatus((status) => {
      this.setHidden(status.petHidden || status.fullscreenSuppressed);
    });
  }

  private handleNormalizedFrame(frame: NormalizedInputFrame): void {
    this.pose.receive(frame, Date.now());
    this.audio.receive(frame, this.visible);
    const nowPerf = performance.now();
    if (this.visible && nowPerf - this.lastRenderMs > INPUT_CATCHUP_MS) {
      this.renderFrame(nowPerf);
    }
  }

  private applySettings(next: Settings, allowHandover = true): void {
    const normalized: Settings = {
      ...this.settings,
      ...next,
      breed: characterRegistry.resolveId(normalizeBreed(next.breed)),
    };
    const scaleChanged =
      normalized.scale !== this.settings.scale || normalized.breed !== this.settings.breed;
    this.settings = normalized;

    const nowPerf = performance.now();
    this.pose.configure(normalized);
    this.audio.configure(normalized);
    this.handover.setBreed(normalized.breed, nowPerf, {
      handoverAnimation: normalized.handoverAnimation,
      visible: this.visible && (this.tauri || !document.hidden),
      reducedMotion: normalized.reducedMotion,
      paused: normalized.paused,
      initialized: this.initialized && allowHandover,
    });

    if (scaleChanged) {
      this.hitSyncer.invalidate();
    }
    this.applyDomFlags();

    if (this.initialized && allowHandover && this.visible && this.handover.playing) {
      this.renderFrame(nowPerf);
    }
  }

  private setHidden(hidden: boolean): void {
    const nextVisible = !hidden;
    if (this.visible === nextVisible) return;
    this.visible = nextVisible;

    if (!this.visible) {
      this.handover.interrupt();
      this.pose.resetInput();
      this.audio.stopAll();
    } else {
      this.lastTickMs = performance.now();
      this.hitSyncer.invalidate();
      this.renderFrame(this.lastTickMs);
    }
  }

  // Window bounds self-check in Tauri runtime (up to 2 retries at 300ms)
  private async checkWindowBounds(attempt = 0): Promise<void> {
    if (!this.tauri) return;
    if (window.innerWidth >= STAGE_WIDTH - 2 && window.innerHeight >= STAGE_HEIGHT - 2) {
      this.renderer.setDiagnosticText(null);
      return;
    }
    if (attempt < 2) {
      try {
        await resetWindowBounds();
      } catch {
        // retry check below
      }
      window.setTimeout(() => {
        void this.checkWindowBounds(attempt + 1);
      }, 300);
      return;
    }
    this.renderer.setDiagnosticText(
      `Window bounds mismatch: ${window.innerWidth}x${window.innerHeight} (expected ${STAGE_WIDTH}x${STAGE_HEIGHT})`,
    );
  }

  private applyDomFlags(): void {
    document.body.classList.toggle("is-private", this.settings.privacyMode);
    document.body.classList.toggle("is-paused", this.settings.paused);
  }

  private bindWindowEvents(): void {
    // Resize & DPR sync
    window.addEventListener("resize", () => {
      this.renderer.resize();
      this.hitSyncer.invalidate();
      this.renderFrame(performance.now());
    });

    // Browser visibility change interrupts handover
    document.addEventListener("visibilitychange", () => {
      if (!this.tauri && document.hidden) {
        this.handover.interrupt();
        this.audio.stopAll();
      } else if (!document.hidden) {
        this.lastTickMs = performance.now();
      }
    });

    // Non-click-through interactions: right-click menu & left-drag > 5px without Ctrl
    this.canvas.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      if (this.tauri) {
        void showPetMenu();
      }
    });

    let dragOrigin: { x: number; y: number } | null = null;
    this.canvas.addEventListener("pointerdown", (event) => {
      if (event.button === 0 && !event.ctrlKey) {
        dragOrigin = { x: event.clientX, y: event.clientY };
      } else {
        dragOrigin = null;
      }
    });

    this.canvas.addEventListener("pointermove", (event) => {
      if (!dragOrigin) return;
      if ((event.buttons & 1) === 0) {
        dragOrigin = null;
        return;
      }
      if (Math.hypot(event.clientX - dragOrigin.x, event.clientY - dragOrigin.y) > 5) {
        dragOrigin = null;
        if (this.tauri) {
          void beginDrag();
        }
      }
    });

    const clearDrag = () => {
      dragOrigin = null;
    };
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);
  }

  // Main rAF loop with 60 fps active/handover, 24 fps idle/paused, 0 fps hidden
  private scheduleLoop(): void {
    const step = (nowPerf: number) => {
      this.rafId = window.requestAnimationFrame(step);

      const isHidden = !this.visible || (!this.tauri && document.hidden);
      if (isHidden) {
        this.lastTickMs = nowPerf;
        return;
      }

      const wants60 =
        (this.pose.state.active || this.handover.playing) && !this.settings.paused;
      const minInterval = wants60 ? ACTIVE_FRAME_MS : IDLE_FRAME_MS;

      if (nowPerf - this.lastRenderMs < minInterval) {
        return;
      }

      this.renderFrame(nowPerf);
    };

    this.rafId = window.requestAnimationFrame(step);
  }

  private renderFrame(nowPerf: number): void {
    const dt = Math.min(0.06, Math.max(0, (nowPerf - this.lastTickMs) / 1000));
    this.lastTickMs = nowPerf;
    this.lastRenderMs = nowPerf;

    const nowWall = Date.now();
    const poseState = this.pose.update(nowWall, dt);
    const handoverFrame = this.handover.update(nowPerf, this.settings.scale, {
      handoverAnimation: this.settings.handoverAnimation,
      visible: this.visible && (this.tauri || !document.hidden),
      reducedMotion: this.settings.reducedMotion,
      paused: this.settings.paused,
    });

    // Sync duel/howl voice with handover audioCueMs (phase 0% for duel, phase 18% for howl)
    const audioCue =
      handoverFrame && handoverFrame.playing ? handoverFrame.audioCueMs : null;
    const audioMaxDur =
      handoverFrame && handoverFrame.playing ? handoverFrame.audioMaxDurationSec : 3.0;
    this.audio.syncDuel(audioCue, nowPerf, audioMaxDur);

    // Update aria-label during handover
    const targetAria =
      handoverFrame && handoverFrame.playing
        ? "正在切换猫咪…"
        : "Dorami Pet Stage";
    if (this.canvas.getAttribute("aria-label") !== targetAria) {
      this.canvas.setAttribute("aria-label", targetAria);
    }

    this.renderer.draw(poseState, this.settings, handoverFrame, nowWall);
    this.framesRendered += 1;

    if (this.tauri) {
      const activeChar = characterRegistry.resolve(this.settings.breed);
      this.hitSyncer.update(nowPerf, poseState, handoverFrame, this.settings.scale, activeChar);
    }
  }

  dispose(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.demoDriver?.dispose();
    this.audio.stopAll();
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>("#pet-canvas");
  if (!canvas) return;
  const app = new PetApp(canvas);
  await app.start();
}

void bootstrap();
