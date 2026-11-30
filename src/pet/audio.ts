import type { Settings } from "../../shared/types";
import { clamp } from "./constants";
import { isMouseCode, isWheelCode } from "./keymap";
import type { AudioToneKey, NormalizedInputFrame } from "./types";

interface ToneAssetSpec {
  url: string;
  channels: number;
  sampleRate: number;
  durationSec: number;
}

// §F.1 Five built-in WAV slots (silent placeholders under public/assets/)
export const AUDIO_ASSETS: Record<AudioToneKey, ToneAssetSpec> = {
  "mx-blue": {
    url: "./assets/mx-blue.wav",
    channels: 1,
    sampleRate: 44100,
    durationSec: 0.12,
  },
  "mx-clear": {
    url: "./assets/mx-clear.wav",
    channels: 1,
    sampleRate: 44100,
    durationSec: 0.12,
  },
  crisp: {
    url: "./assets/crisp.wav",
    channels: 1,
    sampleRate: 44100,
    durationSec: 0.18,
  },
  g502: {
    url: "./assets/g502.wav",
    channels: 1,
    sampleRate: 44100,
    durationSec: 0.18,
  },
  duel: {
    url: "./assets/duel.wav",
    channels: 2,
    sampleRate: 48000,
    durationSec: 3.0,
  },
};

function createAudioContext(): AudioContext | null {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

class SoundChannel {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, Promise<AudioBuffer>>();
  private activeSources = new Set<{ source: AudioBufferSourceNode; gain: GainNode }>();
  private revision = 0;

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      this.ctx = createAudioContext();
    }
    return this.ctx;
  }

  private loadBuffer(ctx: AudioContext, tone: AudioToneKey): Promise<AudioBuffer> {
    const cached = this.bufferCache.get(tone);
    if (cached) return cached;

    const spec = AUDIO_ASSETS[tone];
    const promise = fetch(spec.url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf))
      .catch(() => {
        // Fallback silent buffer (e.g. file:// demo mode) matching exact spec duration
        const frames = Math.max(1, Math.round(spec.sampleRate * spec.durationSec));
        return ctx.createBuffer(spec.channels, frames, spec.sampleRate);
      });

    this.bufferCache.set(tone, promise);
    return promise;
  }

  play(tone: AudioToneKey, volumePercent: number, pulseAtMs?: number): void {
    const vol = clamp(volumePercent, 0, 100);
    if (vol <= 0) return;

    const startedAt = Date.now();
    if (pulseAtMs !== undefined && startedAt - pulseAtMs > 200) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    const rev = this.revision;
    const ready =
      ctx.state === "suspended"
        ? ctx.resume().catch(() => {})
        : Promise.resolve();

    void Promise.all([ready, this.loadBuffer(ctx, tone)]).then(([, buffer]) => {
      if (this.revision !== rev) return;
      if (Date.now() - startedAt > 200) return;

      try {
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        source.buffer = buffer;
        gain.gain.value = vol / 100;
        source.connect(gain);
        gain.connect(ctx.destination);

        const entry = { source, gain };
        this.activeSources.add(entry);
        source.onended = () => {
          this.activeSources.delete(entry);
          try {
            source.disconnect();
            gain.disconnect();
          } catch {
            // already disconnected
          }
        };
        source.start();
      } catch {
        // ignore WebAudio autoplay lock errors in headless/browser preview
      }
    });
  }

  stop(): void {
    this.revision += 1;
    for (const entry of this.activeSources) {
      try {
        entry.source.stop();
        entry.source.disconnect();
        entry.gain.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
  }
}

// §F.2 - F.3 Duel voice exclusive channel synced to handover duelStart
class DuelVoiceChannel {
  private ctx: AudioContext | null = null;
  private bufferPromise: Promise<AudioBuffer> | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeCueMs: number | null = null;
  private revision = 0;

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      this.ctx = createAudioContext();
    }
    return this.ctx;
  }

  private loadBuffer(ctx: AudioContext): Promise<AudioBuffer> {
    if (this.bufferPromise) return this.bufferPromise;
    const spec = AUDIO_ASSETS.duel;
    this.bufferPromise = fetch(spec.url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf))
      .catch(() => {
        const frames = Math.round(spec.sampleRate * spec.durationSec);
        return ctx.createBuffer(spec.channels, frames, spec.sampleRate);
      });
    return this.bufferPromise;
  }

  sync(cueMs: number | null, nowPerfMs: number): void {
    if (cueMs === null) {
      if (this.activeCueMs !== null || this.activeSource !== null) {
        this.stop();
      }
      return;
    }

    if (this.activeCueMs === cueMs) return;
    this.stop();
    this.activeCueMs = cueMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const rev = this.revision;
    const ready =
      ctx.state === "suspended"
        ? ctx.resume().catch(() => {})
        : Promise.resolve();

    void Promise.all([ready, this.loadBuffer(ctx)]).then(([, buffer]) => {
      if (this.revision !== rev) return;
      const deltaSec = (cueMs - performance.now()) / 1000;
      const offset = Math.max(0, -deltaSec);
      const maxDur = Math.min(3.0, buffer.duration);
      const dur = maxDur - offset;
      if (dur <= 0.01) return;

      try {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        this.activeSource = source;
        source.onended = () => {
          if (this.activeSource === source) {
            this.activeSource = null;
          }
          try {
            source.disconnect();
          } catch {
            // ignore
          }
        };
        const when = ctx.currentTime + Math.max(0, deltaSec);
        source.start(when, offset, dur);
      } catch {
        // ignore
      }
    });

    // Reference nowPerfMs to keep exact signature parity
    void nowPerfMs;
  }

  stop(): void {
    this.revision += 1;
    this.activeCueMs = null;
    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
  }
}

function resolveKeyboardTone(tone: string): "mx-blue" | "mx-clear" {
  return tone === "mx-clear" ? "mx-clear" : "mx-blue";
}

function resolveMouseTone(tone: string): "crisp" | "g502" {
  return tone === "g502" ? "g502" : "crisp";
}

// §F Complete audio engine (keyboard + mouse + duel voice)
export class PetAudioEngine {
  private readonly keyboardChannel = new SoundChannel();
  private readonly mouseChannel = new SoundChannel();
  private readonly duelChannel = new DuelVoiceChannel();
  private settings: Settings;
  private seenPulse = 0;
  private wasBlocked = false;

  constructor(initialSettings: Settings) {
    this.settings = { ...initialSettings };
  }

  configure(next: Settings): void {
    const prev = this.settings;
    this.settings = { ...next };

    if (next.paused || next.privacyMode) {
      this.keyboardChannel.stop();
      this.mouseChannel.stop();
    } else {
      if (
        next.keyboardSound !== prev.keyboardSound ||
        next.keyboardTone !== prev.keyboardTone ||
        next.keyboardVolume !== prev.keyboardVolume
      ) {
        this.keyboardChannel.stop();
      }
      if (
        next.mouseSound !== prev.mouseSound ||
        next.mouseTone !== prev.mouseTone ||
        next.mouseVolume !== prev.mouseVolume
      ) {
        this.mouseChannel.stop();
      }
    }

    if (!next.duelVoice) {
      this.duelChannel.stop();
    }
  }

  receive(frame: NormalizedInputFrame, visible: boolean): void {
    const blocked =
      !visible ||
      frame.privacy ||
      frame.systemPrivacy ||
      frame.paused ||
      this.settings.paused ||
      this.settings.privacyMode;

    if (blocked) {
      if (!this.wasBlocked) {
        this.keyboardChannel.stop();
        this.mouseChannel.stop();
      }
      this.wasBlocked = true;
      for (const p of frame.pulses) {
        if (p.id > this.seenPulse) this.seenPulse = p.id;
      }
      return;
    }
    this.wasBlocked = false;

    for (const p of frame.pulses) {
      if (p.id <= this.seenPulse) continue;
      this.seenPulse = p.id;

      // §F.1 Wheel events never trigger audio
      if (isWheelCode(p.code)) continue;

      if (isMouseCode(p.code)) {
        if (this.settings.mouseSound) {
          this.mouseChannel.play(
            resolveMouseTone(this.settings.mouseTone),
            this.settings.mouseVolume,
            p.atMs,
          );
        }
      } else if (this.settings.keyboardSound) {
        this.keyboardChannel.play(
          resolveKeyboardTone(this.settings.keyboardTone),
          this.settings.keyboardVolume,
          p.atMs,
        );
      }
    }
  }

  syncDuel(duelStartMs: number | null, nowPerfMs: number): void {
    const cue = this.settings.duelVoice ? duelStartMs : null;
    this.duelChannel.sync(cue, nowPerfMs);
  }

  // Exposed for M3 settings preview
  previewTone(tone: AudioToneKey, volume = 100): void {
    if (tone === "duel") {
      this.duelChannel.sync(performance.now(), performance.now());
      return;
    }
    if (tone === "crisp" || tone === "g502") {
      this.mouseChannel.stop();
      this.mouseChannel.play(tone, volume);
      return;
    }
    this.keyboardChannel.stop();
    this.keyboardChannel.play(tone, volume);
  }

  stopAll(): void {
    this.keyboardChannel.stop();
    this.mouseChannel.stop();
    this.duelChannel.stop();
  }
}
