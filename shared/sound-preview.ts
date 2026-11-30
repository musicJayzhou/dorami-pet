export type PreviewToneKey = "mx-blue" | "mx-clear" | "crisp" | "g502";

const TONE_URLS: Record<PreviewToneKey, string> = {
  "mx-blue": "./assets/mx-blue.wav",
  "mx-clear": "./assets/mx-clear.wav",
  crisp: "./assets/crisp.wav",
  g502: "./assets/g502.wav",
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

export class SoundPreviewPlayer {
  private ctx: AudioContext | null = null;
  private cache = new Map<PreviewToneKey, Promise<AudioBuffer>>();
  private activeSource: AudioBufferSourceNode | null = null;
  private activeGain: GainNode | null = null;

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      this.ctx = createAudioContext();
    }
    return this.ctx;
  }

  private loadBuffer(ctx: AudioContext, tone: PreviewToneKey): Promise<AudioBuffer> {
    const existing = this.cache.get(tone);
    if (existing) return existing;

    const promise = fetch(TONE_URLS[tone])
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf));

    this.cache.set(tone, promise);
    return promise;
  }

  async play(tone: PreviewToneKey, volumePercent: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)));
    if (clamped <= 0) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    const buffer = await this.loadBuffer(ctx, tone);
    this.stopCurrent();

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    gain.gain.value = clamped / 100;
    source.connect(gain);
    gain.connect(ctx.destination);

    this.activeSource = source;
    this.activeGain = gain;
    source.onended = () => {
      if (this.activeSource === source) {
        this.activeSource = null;
        this.activeGain = null;
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // ignore cleanup errors
      }
    };
    source.start();
  }

  private stopCurrent(): void {
    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch {
        // ignore
      }
      this.activeSource = null;
    }
    if (this.activeGain) {
      try {
        this.activeGain.disconnect();
      } catch {
        // ignore
      }
      this.activeGain = null;
    }
  }

  dispose(): void {
    this.stopCurrent();
    this.cache.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
