import { characterRegistry, type ResolvedCharacter } from "./character";
import {
  DEFAULT_BREED,
  clamp,
  lerp,
  normalizeBreed,
  smoothstep,
  unitProgress,
} from "./constants";
import { stageToScene } from "./projection";
import type {
  BreedKey,
  HandoverCatState,
  HandoverFrame,
  HowlRenderState,
  PoseState,
} from "./types";

// Handover total duration & timeline milestones (ms) for default "duel" mode
export const HANDOVER_DURATION_MS = 10_580;
export const HANDOVER_APPROACH_END = 1550;
export const HANDOVER_BRACE_END = 2420;
export const HANDOVER_DUEL_END = 5420;
export const HANDOVER_TURN_END = 6000;
export const HANDOVER_EXIT_END = 7920;
export const HANDOVER_WATCH_END = 8150;
export const HANDOVER_WALK_END = 9250;
export const HANDOVER_SIT_END = 10_200;

// Howl handover milestones (ms)
export const HOWL_APPROACH_END = 1100;
export const HOWL_RESIDENT_FADE_MS = 600;
export const HOWL_RESIDENT_FADE_REDUCED_MS = 150;
export const HOWL_SIT_DURATION_MS = 750;
export const HOWL_WORK_DURATION_MS = 380;
export const HOWL_REDUCED_SIT_MS = 300;

interface HowlInterruptState {
  target: BreedKey;
  startMs: number;
  durationMs: number;
  snapTiltDeg: number;
  snapMouthDeg: number;
  snapBodyWeight: number;
  snapX: number;
  snapY: number;
  snapStand: number;
  snapHeading: number;
}

interface ActiveHandover {
  from: BreedKey;
  to: BreedKey;
  startMs: number;
  mode: "duel" | "howl";
  phaseDurationMs: number; // clamp(audio, 3000, 5000)
  reducedMotion: boolean;
  interrupt: HowlInterruptState | null;
}

export interface HowlAudioCueRecord {
  from: BreedKey;
  to: BreedKey;
  mode: "duel" | "howl";
  handoverStartMs: number;
  howlStartMs: number;
  howlDurationMs: number;
  audioCueMs: number;
  cueRatio: number;
}

// Stage 5 exit ease-in + linear cruise curve C(u)
function exitCurve(u: number): number {
  return (u < 0.16 ? (u * u) / 0.32 : u - 0.08) / 0.92;
}

function resolveHandoverConfig(to: BreedKey): {
  char: ResolvedCharacter;
  mode: "duel" | "howl";
  phaseDurationMs: number;
} {
  const char = characterRegistry.resolve(to);
  const mode = char.behavior.handoverPose === "howl" ? "howl" : "duel";
  const rawSec = char.audioDurationSec ?? 3.0;
  const phaseDurationMs = Math.round(clamp(rawSec, 3.0, 5.0) * 1000);
  return { char, mode, phaseDurationMs };
}

export class HandoverController {
  private chosenBreed: BreedKey = DEFAULT_BREED;
  private active: ActiveHandover | null = null;
  private currentFrame: HandoverFrame | null = null;
  private lastCueRecord: HowlAudioCueRecord | null = null;

  get breed(): BreedKey {
    return this.chosenBreed;
  }

  get playing(): boolean {
    return this.active !== null;
  }

  get duelStartMs(): number | null {
    return this.currentFrame?.audioCueMs ?? null;
  }

  get frame(): HandoverFrame | null {
    return this.currentFrame;
  }

  get lastAudioCueRecord(): HowlAudioCueRecord | null {
    return this.lastCueRecord;
  }

  private createActive(
    from: BreedKey,
    to: BreedKey,
    startMs: number,
    reducedMotion: boolean,
  ): ActiveHandover {
    const { mode, phaseDurationMs } = resolveHandoverConfig(to);
    const howlStartOffset = mode === "howl" ? (reducedMotion ? 0 : HOWL_APPROACH_END) : HANDOVER_BRACE_END;
    const cueRatio = mode === "howl" ? 0.18 : 0.0;
    const audioCueMs = startMs + howlStartOffset + cueRatio * phaseDurationMs;
    this.lastCueRecord = {
      from,
      to,
      mode,
      handoverStartMs: startMs,
      howlStartMs: startMs + howlStartOffset,
      howlDurationMs: phaseDurationMs,
      audioCueMs,
      cueRatio,
    };
    return {
      from,
      to,
      startMs,
      mode,
      phaseDurationMs,
      reducedMotion,
      interrupt: null,
    };
  }

  // Set breed with animation branch / howl immediate-recover interrupt / duel serial queue
  setBreed(
    nextRaw: string,
    nowMs: number,
    options: {
      handoverAnimation: boolean;
      visible: boolean;
      reducedMotion: boolean;
      paused: boolean;
      initialized: boolean;
    },
  ): void {
    const nextBreed = normalizeBreed(nextRaw);
    const prevBreed = this.chosenBreed;
    this.chosenBreed = nextBreed;

    const nextCfg = resolveHandoverConfig(nextBreed);
    const allowReducedForNext = nextCfg.mode === "howl";
    const enableAnimForNext =
      options.initialized &&
      options.handoverAnimation &&
      options.visible &&
      (!options.reducedMotion || allowReducedForNext) &&
      !options.paused;

    // Interrupt active howl immediately (no queue!) when switching away
    if (this.active && this.active.mode === "howl" && nextBreed !== this.active.to) {
      if (!options.handoverAnimation || !options.visible || options.paused) {
        this.interrupt();
        return;
      }
      if (this.active.interrupt) {
        // Already recovering from an earlier interrupt: overwrite target, do NOT reset recover or queue
        this.active.interrupt.target = nextBreed;
        return;
      }

      const elapsed = Math.max(0, nowMs - this.active.startMs);
      const howlStart = this.active.reducedMotion ? 0 : HOWL_APPROACH_END;
      const howlEnd = howlStart + this.active.phaseDurationMs;

      if (elapsed < howlStart || elapsed >= howlEnd) {
        // Still approaching or already sitting/working: immediately switch to next flow
        if (enableAnimForNext) {
          this.active = this.createActive(this.active.to, nextBreed, nowMs, options.reducedMotion);
        } else {
          this.interrupt();
        }
        return;
      }

      // Inside howl phase [0, 1): snapshot current posture and immediately recover
      const snapFrame = this.evaluateHowl(this.active, elapsed, 1.0);
      const howlState = snapFrame.howlState;
      const T = clamp((elapsed - howlStart) / this.active.phaseDurationMs, 0, 1);
      const durationMs =
        T >= 0.82
          ? Math.max(1, howlEnd - elapsed)
          : Math.min(0.18 * this.active.phaseDurationMs, 540);

      this.active.interrupt = {
        target: nextBreed,
        startMs: nowMs,
        durationMs,
        snapTiltDeg: howlState ? howlState.headTiltDeg : 0,
        snapMouthDeg: howlState ? (howlState.mouthOpenRad * 180) / Math.PI : 0,
        snapBodyWeight: howlState ? howlState.bodyWeight : 0,
        snapX: snapFrame.visitor.x,
        snapY: snapFrame.visitor.y,
        snapStand: snapFrame.visitor.stand,
        snapHeading: snapFrame.visitor.heading,
      };
      return;
    }

    if (!enableAnimForNext) {
      if (!this.active || this.active.mode !== "howl") {
        this.active = null;
        this.currentFrame = null;
      }
      return;
    }

    if (prevBreed !== nextBreed && !this.active) {
      this.active = this.createActive(prevBreed, nextBreed, nowMs, options.reducedMotion);
    }
  }

  // Force-start a handover (used in demo mode / verification)
  triggerHandover(
    from: BreedKey,
    to: BreedKey,
    startMs: number,
    reducedMotion = false,
  ): void {
    this.chosenBreed = to;
    this.active = this.createActive(from, to, startMs, reducedMotion);
  }

  // Interrupt on hide / pause / reducedMotion (for duel) / disabled
  interrupt(): void {
    this.active = null;
    this.currentFrame = null;
  }

  private totalDurationMs(play: ActiveHandover): number {
    if (play.mode === "howl") {
      if (play.reducedMotion) {
        return play.phaseDurationMs + HOWL_REDUCED_SIT_MS;
      }
      return (
        HOWL_APPROACH_END +
        play.phaseDurationMs +
        HOWL_SIT_DURATION_MS +
        HOWL_WORK_DURATION_MS
      );
    }
    return HANDOVER_DURATION_MS + (play.phaseDurationMs - 3000);
  }

  update(
    nowMs: number,
    userScale: number,
    options: {
      handoverAnimation: boolean;
      visible: boolean;
      reducedMotion: boolean;
      paused: boolean;
    },
  ): HandoverFrame | null {
    if (!this.active) {
      this.currentFrame = null;
      return null;
    }

    const allowReduced = this.active.mode === "howl";
    const canPlay =
      options.handoverAnimation &&
      options.visible &&
      (!options.reducedMotion || allowReduced) &&
      !options.paused;
    if (!canPlay) {
      this.interrupt();
      return null;
    }

    // Handle active howl interrupt-recover completion
    if (this.active.mode === "howl" && this.active.interrupt) {
      const intr = this.active.interrupt;
      const intrElapsed = Math.max(0, nowMs - intr.startMs);
      if (intrElapsed >= intr.durationMs) {
        const nextBreed = intr.target;
        const fromBreed = this.active.to;
        const nextCfg = resolveHandoverConfig(nextBreed);
        const canAnimNext =
          options.handoverAnimation &&
          options.visible &&
          (!options.reducedMotion || nextCfg.mode === "howl") &&
          !options.paused;
        if (canAnimNext && nextBreed !== fromBreed) {
          this.active = this.createActive(fromBreed, nextBreed, nowMs, options.reducedMotion);
        } else {
          this.active = null;
          this.currentFrame = null;
          return null;
        }
      }
    }

    let elapsed = Math.max(0, nowMs - this.active.startMs);
    const totalMs = this.totalDurationMs(this.active);
    if (!this.active.interrupt && elapsed >= totalMs) {
      if (this.chosenBreed !== this.active.to) {
        const nextCfg = resolveHandoverConfig(this.chosenBreed);
        if (!options.reducedMotion || nextCfg.mode === "howl") {
          this.active = this.createActive(
            this.active.to,
            this.chosenBreed,
            nowMs,
            options.reducedMotion,
          );
          elapsed = 0;
        } else {
          this.active = null;
          this.currentFrame = null;
          return null;
        }
      } else {
        this.active = null;
        this.currentFrame = null;
        return null;
      }
    }

    this.currentFrame =
      this.active.mode === "howl"
        ? this.evaluateHowl(this.active, elapsed, userScale, nowMs)
        : this.evaluateDuel(this.active, elapsed, userScale);
    return this.currentFrame;
  }

  private evaluateHowl(
    play: ActiveHandover,
    t: number,
    userScale: number,
    nowMs = play.startMs + t,
  ): HandoverFrame {
    const leftEdge = Math.max(-52, stageToScene({ x: 4, y: 0 }, userScale).x);
    const rightEdge = Math.min(518, stageToScene({ x: 558, y: 0 }, userScale).x);
    const xStart = leftEdge - 140;
    const centerX = 231;

    const char = characterRegistry.resolve(play.to);
    const howlParams = char.behavior.howl;
    const thetaPeak = clamp(55 * (howlParams.headTilt / 1.2), 0, 55);
    const alphaPeak = clamp(28 * howlParams.mouthOpen, 0, 28);
    const D = play.phaseDurationMs;
    const reduced = play.reducedMotion;
    const howlStart = reduced ? 0 : HOWL_APPROACH_END;
    const howlEnd = howlStart + D;
    const sitEnd = howlEnd + (reduced ? HOWL_REDUCED_SIT_MS : HOWL_SIT_DURATION_MS);
    const totalEnd = sitEnd + (reduced ? 0 : HOWL_WORK_DURATION_MS);

    // 1. Interrupt-recover fast exit branch
    if (play.interrupt) {
      const intr = play.interrupt;
      const u = clamp((nowMs - intr.startMs) / Math.max(1, intr.durationMs), 0, 1);
      const r = reduced ? 1 - u : 1 - smoothstep(u);
      const headTiltDeg = intr.snapTiltDeg * r;
      const mouthOpenDeg = intr.snapMouthDeg * r;
      const bodyWeight = intr.snapBodyWeight * r;
      const howlState: HowlRenderState = {
        phase: "recover",
        progress: 0.82 + 0.18 * u,
        headTiltDeg,
        headTiltRad: (headTiltDeg * Math.PI) / 180,
        mouthOpenRad: (mouthOpenDeg * Math.PI) / 180,
        chestLift: howlParams.chestLift * bodyWeight,
        tailLift: howlParams.tailLift * bodyWeight,
        bodyWeight,
        breathY: 0,
        timeSec: t / 1000,
        reducedMotion: reduced,
      };
      const visitor: HandoverCatState = {
        breed: play.to,
        x: intr.snapX,
        y: intr.snapY,
        stand: intr.snapStand,
        heading: intr.snapHeading,
        look: 0.25 * r,
        pitch: 0,
        stride: 0,
        step: 0,
        crouch: 0,
        tension: 0,
        working: 0,
        lean: 0,
        turningToExit: false,
        settlingAtKeys: false,
        headHeightOffset: -147,
        howl: howlState,
      };
      return {
        playing: true,
        mode: "howl",
        phase: "howl",
        elapsedMs: t,
        leftEdge,
        rightEdge,
        duelStartMs: play.startMs + howlStart,
        duelEndMs: play.startMs + howlEnd,
        audioCueMs: null, // Stop howl audio immediately upon interrupt
        audioMaxDurationSec: (0.82 * D) / 1000,
        howlState,
        residentFadeAlpha: 0,
        visitor,
        resident: null,
      };
    }

    // 2. Resident fades out smoothly in place; never appears opposite during howl
    const fadeDur = reduced ? HOWL_RESIDENT_FADE_REDUCED_MS : HOWL_RESIDENT_FADE_MS;
    let resident: HandoverCatState | null = null;
    let residentFadeAlpha = 0;
    if (t < fadeDur) {
      const f = clamp(t / fadeDur, 0, 1);
      residentFadeAlpha = reduced ? 1 - f : 1 - smoothstep(f);
      resident = {
        breed: play.from,
        x: 231,
        y: 330,
        stand: 0,
        heading: 0,
        look: 0,
        pitch: 0,
        stride: 0,
        step: 0,
        crouch: 0,
        tension: 0,
        working: 0,
        lean: 0,
        turningToExit: false,
        settlingAtKeys: false,
        headHeightOffset: -204,
        alpha: residentFadeAlpha,
      };
    }

    // 3. Visitor evaluation
    let phase: HandoverFrame["phase"] = "approach";
    let vx = centerX;
    let vy = 324;
    let vStand = 1;
    let vHeading = 1;
    let vLook = 0.28;
    let vPitch = 0;
    let vStride = 0;
    let vStep = 0;
    let vCrouch = 0;
    let vWorking = 0;
    let vSettling = false;
    let vHeadHeight = -147;
    let howlState: HowlRenderState | null = null;

    if (t < howlStart) {
      // Standard approach directly to center stage
      phase = "approach";
      const i = smoothstep(unitProgress(t, 0, howlStart));
      vx = lerp(xStart, centerX, i);
      vStride = Math.sin(Math.PI * i);
      vStep = ((vx - xStart) / 118) * Math.PI * 2;
      vLook = lerp(0.5, 0.28, i);
    } else if (t < howlEnd) {
      phase = "howl";
      vx = centerX;
      vy = 324;
      vStand = 1;
      vHeading = 1;
      const T = clamp((t - howlStart) / D, 0, 1);
      const tSec = (t - howlStart) / 1000;

      let subPhase: HowlRenderState["phase"] = "howl";
      let headTiltDeg = 0;
      let mouthOpenDeg = 0;
      let bodyWeight = 0;
      let breathY = 0;

      if (T < 0.18) {
        subPhase = "windup";
        const u1 = T / 0.18;
        if (reduced) {
          headTiltDeg = thetaPeak * u1;
          mouthOpenDeg = alphaPeak * u1;
          bodyWeight = u1;
        } else {
          const dip = u1 < 0.4 ? Math.sin(Math.PI * (u1 / 0.4)) : 0;
          const eTilt = smoothstep(unitProgress(u1, 0.4, 1.0));
          const eMouth = smoothstep(unitProgress(u1, 0.55, 1.0));
          const eBody = smoothstep(unitProgress(u1, 0.35, 1.0));
          vCrouch = 0.42 * dip;
          headTiltDeg = clamp(thetaPeak * eTilt - 4 * dip, -4, 55);
          mouthOpenDeg = clamp(alphaPeak * eMouth, 0, 28);
          bodyWeight = eBody;
        }
      } else if (T < 0.82) {
        subPhase = "howl";
        bodyWeight = 1.0;
        if (reduced) {
          headTiltDeg = thetaPeak;
          mouthOpenDeg = alphaPeak;
          breathY = 0;
        } else {
          const dTheta = 1.5 * Math.sin(2 * Math.PI * 2.5 * tSec);
          const dAlpha = 1.2 * Math.sin(2 * Math.PI * 4.0 * tSec);
          breathY = -2.0 * Math.sin(2 * Math.PI * 2.0 * tSec);
          headTiltDeg = clamp(thetaPeak + dTheta, 0, 55);
          mouthOpenDeg = clamp(alphaPeak + dAlpha, 0, 28);
        }
      } else {
        subPhase = "recover";
        const u3 = (T - 0.82) / 0.18;
        const r = reduced ? 1 - u3 : 1 - smoothstep(u3);
        headTiltDeg = thetaPeak * r;
        mouthOpenDeg = alphaPeak * r;
        bodyWeight = r;
      }

      howlState = {
        phase: subPhase,
        progress: T,
        headTiltDeg,
        headTiltRad: (headTiltDeg * Math.PI) / 180,
        mouthOpenRad: (mouthOpenDeg * Math.PI) / 180,
        chestLift: howlParams.chestLift * bodyWeight,
        tailLift: howlParams.tailLift * bodyWeight,
        bodyWeight,
        breathY,
        timeSec: tSec,
        reducedMotion: reduced,
      };
    } else if (t < sitEnd) {
      phase = "sit";
      const rawU = unitProgress(t, howlEnd, sitEnd);
      const f = reduced ? rawU : smoothstep(rawU);
      vx = centerX;
      vy = lerp(324, 330, f);
      vHeading = lerp(1, 0, f);
      vStand = 1 - f;
      vLook = lerp(0.28, 0, f);
      vSettling = true;
      vHeadHeight = lerp(-147, -204, f);
    } else {
      phase = "work";
      vx = centerX;
      vy = 330;
      vStand = 0;
      vHeading = 0;
      vLook = 0;
      vHeadHeight = -204;
      vWorking = smoothstep(unitProgress(t, sitEnd, totalEnd));
    }

    const visitor: HandoverCatState = {
      breed: play.to,
      x: vx,
      y: vy,
      stand: vStand,
      heading: vHeading,
      look: vLook,
      pitch: vPitch,
      stride: vStride,
      step: vStep,
      crouch: vCrouch,
      tension: 0,
      working: vWorking,
      lean: 0,
      turningToExit: false,
      settlingAtKeys: vSettling,
      headHeightOffset: vHeadHeight,
      howl: howlState,
    };

    const audioCueMs = play.startMs + howlStart + 0.18 * D;
    return {
      playing: true,
      mode: "howl",
      phase,
      elapsedMs: t,
      leftEdge,
      rightEdge,
      duelStartMs: play.startMs + howlStart,
      duelEndMs: play.startMs + howlEnd,
      audioCueMs,
      audioMaxDurationSec: (0.82 * D) / 1000,
      howlState,
      residentFadeAlpha,
      visitor,
      resident,
    };
  }

  // Complete 10,580 ms 9-stage evaluation for default "duel" mode (byte-identical for 3000ms builtins)
  private evaluateDuel(
    play: ActiveHandover,
    t: number,
    userScale: number,
  ): HandoverFrame {
    const shift = play.phaseDurationMs - 3000;
    const duelEnd = HANDOVER_DUEL_END + shift;
    const turnEnd = HANDOVER_TURN_END + shift;
    const exitEnd = HANDOVER_EXIT_END + shift;
    const watchEnd = HANDOVER_WATCH_END + shift;
    const walkEnd = HANDOVER_WALK_END + shift;
    const sitEnd = HANDOVER_SIT_END + shift;
    const totalEnd = HANDOVER_DURATION_MS + shift;

    // Scale-adaptive entry/exit edges
    const leftEdge = Math.max(-52, stageToScene({ x: 4, y: 0 }, userScale).x);
    const rightEdge = Math.min(518, stageToScene({ x: 558, y: 0 }, userScale).x);
    const b = Math.max(0, stageToScene({ x: 5, y: 0 }, userScale).x - 4);
    const xStart = leftEdge - 140;
    const xExitEnd = rightEdge + 136;

    const visitorDuelX = 115 + b;
    const residentDuelX = 344 + b;

    // Phase label
    let phase: HandoverFrame["phase"] = "approach";
    if (t < HANDOVER_APPROACH_END) phase = "approach";
    else if (t < HANDOVER_BRACE_END) phase = "brace";
    else if (t < duelEnd) phase = "duel";
    else if (t < turnEnd) phase = "turn";
    else if (t < exitEnd) phase = "exit";
    else if (t < watchEnd) phase = "watch";
    else if (t < walkEnd) phase = "walk";
    else if (t < sitEnd) phase = "sit";
    else phase = "work";

    // ----- Visitor (incoming new breed) -----
    let vx = xStart;
    let vy = 324;
    let vStand = 1;
    let vHeading = 1;
    let vLook = 0.53;
    let vPitch = 0;
    let vStride = 0;
    let vStep = 0;
    let vCrouch = 0;
    let vTension = 0;
    let vWorking = 0;
    let vLean = 0;
    let vSettling = false;
    let vHeadHeight = -147;

    if (t < HANDOVER_APPROACH_END) {
      const i = smoothstep(unitProgress(t, 0, HANDOVER_APPROACH_END));
      vx = lerp(xStart, 54, i);
      vStride = Math.sin(Math.PI * i);
      vStep = ((vx - xStart) / 118) * Math.PI * 2;
    } else if (t < HANDOVER_BRACE_END) {
      const a = smoothstep(unitProgress(t, HANDOVER_APPROACH_END, HANDOVER_BRACE_END));
      vx = lerp(54, visitorDuelX, a);
      vStride = 0.5 * Math.sin(Math.PI * a);
      vStep = ((vx - xStart) / 118) * Math.PI * 2;
      const r = smoothstep(unitProgress(t, 1740, HANDOVER_BRACE_END));
      vTension = r;
      vHeadHeight = lerp(-147, -111, r);
      vLook = lerp(0.53, 0.65, r);
    } else if (t < duelEnd) {
      vx = visitorDuelX;
      vTension = 1;
      vHeadHeight = -111;
      vLook = 0.65;
      const T = unitProgress(t, HANDOVER_BRACE_END, duelEnd);
      vLean = 1.55 * smoothstep(unitProgress(T, 0, 0.16)) + 0.3 * Math.sin(4 * Math.PI * T);
    } else if (t < watchEnd) {
      vx = visitorDuelX;
      const d = smoothstep(unitProgress(t, 5520 + shift, 6100 + shift));
      vTension = 1 - d;
      vHeadHeight = lerp(-111, -147, d);
      vLook = lerp(0.65, 0.74, d);
      vPitch = lerp(0, -0.035, d);
    } else if (t < walkEnd) {
      const c = smoothstep(unitProgress(t, watchEnd, walkEnd));
      vx = lerp(visitorDuelX, 231, c);
      vy = lerp(324, 330, c);
      vStride = Math.sin(Math.PI * c);
      vStep = ((vx - visitorDuelX) / 118) * Math.PI * 2;
      vLook = lerp(0.74, 0, c);
      vPitch = lerp(-0.035, 0, c);
      if (t >= 9170 + shift) {
        const yTurn = smoothstep(unitProgress(t, 9170 + shift, 9670 + shift));
        vHeading = lerp(1, 0, yTurn);
        vSettling = true;
      }
    } else if (t < sitEnd) {
      vx = 231;
      vy = 330;
      vLook = 0;
      vPitch = 0;
      const yTurn = smoothstep(unitProgress(t, 9170 + shift, 9670 + shift));
      vHeading = lerp(1, 0, yTurn);
      vSettling = true;
      // 9380..9600 micro-crouch before sitting
      if (t >= 9380 + shift && t <= 9600 + shift) {
        vCrouch = 0.25 * Math.sin(Math.PI * unitProgress(t, 9380 + shift, 9600 + shift));
      }
      // 9530..10200 stand 1 -> 0, head -211 -> -204
      const f = smoothstep(unitProgress(t, 9530 + shift, sitEnd));
      vStand = 1 - f;
      vHeadHeight = lerp(-211, -204, f);
    } else {
      vx = 231;
      vy = 330;
      vStand = 0;
      vHeading = 0;
      vLook = 0;
      vPitch = 0;
      vHeadHeight = -204;
      vWorking = smoothstep(unitProgress(t, sitEnd, totalEnd));
    }

    const visitor: HandoverCatState = {
      breed: play.to,
      x: vx,
      y: vy,
      stand: vStand,
      heading: vHeading,
      look: vLook,
      pitch: vPitch,
      stride: vStride,
      step: vStep,
      crouch: vCrouch,
      tension: vTension,
      working: vWorking,
      lean: vLean,
      turningToExit: false,
      settlingAtKeys: vSettling,
      headHeightOffset: vHeadHeight,
    };

    // ----- Resident (outgoing old breed) -----
    let resident: HandoverCatState | null = null;
    if (t < exitEnd) {
      let rx = 231;
      let ry = 330;
      let rStand = 0;
      let rHeading = -1;
      let rLook = 0;
      let rStride = 0;
      let rStep = 0;
      let rCrouch = 0;
      let rTension = 0;
      let rWorking = 1;
      let rLean = 0;
      let rTurningToExit = false;
      let rHeadHeight = -204;

      if (t < HANDOVER_APPROACH_END) {
        rLook = lerp(0, -0.53, smoothstep(unitProgress(t, 470, HANDOVER_APPROACH_END)));
        rWorking = lerp(1, 0, smoothstep(unitProgress(t, 540, HANDOVER_APPROACH_END)));
      } else if (t < HANDOVER_BRACE_END) {
        const a = smoothstep(unitProgress(t, HANDOVER_APPROACH_END, HANDOVER_BRACE_END));
        rWorking = 0;
        rStand = a;
        rCrouch = Math.sin(Math.PI * a);
        rx = lerp(231, residentDuelX, a);
        ry = lerp(330, 324, a);
        rHeading = -1;
        const r = smoothstep(unitProgress(t, 1740, HANDOVER_BRACE_END));
        rTension = r;
        rLook = lerp(-0.53, -0.65, r);
        rHeadHeight = lerp(-147, -111, r);
      } else if (t < duelEnd) {
        rx = residentDuelX;
        ry = 324;
        rStand = 1;
        rHeading = -1;
        rWorking = 0;
        rTension = 1;
        rLook = -0.65;
        rHeadHeight = -111;
        const T = unitProgress(t, HANDOVER_BRACE_END, duelEnd);
        rLean = 1.55 * smoothstep(unitProgress(T, 0, 0.16)) + 0.3 * Math.sin(4 * Math.PI * T);
      } else if (t < turnEnd) {
        rx = residentDuelX;
        ry = 324;
        rStand = 1;
        rWorking = 0;
        const l = smoothstep(unitProgress(t, 5460 + shift, 5785 + shift));
        rTension = 1 - l;
        rLook = lerp(-0.65, 0.6, l);
        rHeadHeight = lerp(-111, -147, l);
        if (t >= 5560 + shift) {
          const h = smoothstep(unitProgress(t, 5560 + shift, turnEnd));
          rHeading = lerp(-1, 1, h);
          rTurningToExit = true;
          rCrouch = 0.22 * Math.sin(Math.PI * h);
          rStride = 0.38 * Math.sin(Math.PI * h);
          rStep = h * Math.PI;
        } else {
          rHeading = -1;
        }
      } else {
        // exit run
        const u = unitProgress(t, turnEnd, exitEnd);
        const dist = (xExitEnd - residentDuelX) * exitCurve(u);
        rx = residentDuelX + dist;
        ry = 324;
        rStand = 1;
        rHeading = 1;
        rLook = 0.6;
        rWorking = 0;
        rStride = 1;
        rStep = (dist / 118) * Math.PI * 2;
        rHeadHeight = -147;
      }

      resident = {
        breed: play.from,
        x: rx,
        y: ry,
        stand: rStand,
        heading: rHeading,
        look: rLook,
        pitch: 0,
        stride: rStride,
        step: rStep,
        crouch: rCrouch,
        tension: rTension,
        working: rWorking,
        lean: rLean,
        turningToExit: rTurningToExit,
        settlingAtKeys: false,
        headHeightOffset: rHeadHeight,
      };
    }

    const duelStartMs = play.startMs + HANDOVER_BRACE_END;
    return {
      playing: true,
      mode: "duel",
      phase,
      elapsedMs: t,
      leftEdge,
      rightEdge,
      duelStartMs,
      duelEndMs: play.startMs + duelEnd,
      audioCueMs: duelStartMs,
      audioMaxDurationSec: play.phaseDurationMs / 1000,
      howlState: null,
      visitor,
      resident,
    };
  }
}

// Stage 9: blend seated handover cat into live PoseState
export function blendSeatedPose(cat: HandoverCatState, live: PoseState): PoseState {
  const w = cat.working;
  const idleYaw = cat.look * 0.44;
  const idlePitch = cat.pitch;
  const idleGazeX = cat.look * 5.5;

  return {
    ...live,
    left: {
      x: lerp(209, live.left.x, w),
      y: lerp(322, live.left.y, w),
      vx: live.left.vx * w,
      vy: live.left.vy * w,
    },
    right: {
      x: lerp(250, live.right.x, w),
      y: lerp(323, live.right.y, w),
      vx: live.right.vx * w,
      vy: live.right.vy * w,
    },
    mouseReach: live.mouseReach * w,
    keyboardReady: live.keyboardReady * w,
    trunk: {
      x: live.trunk.x * w,
      y: live.trunk.y * w,
    },
    headLean: {
      x: live.headLean.x * w,
      y: live.headLean.y * w,
    },
    headYaw: lerp(idleYaw, live.headYaw, w),
    headPitch: lerp(idlePitch, live.headPitch, w),
    gaze: {
      x: lerp(idleGazeX, live.gaze.x, w),
      y: live.gaze.y * w,
    },
    turn: lerp(idleGazeX * 0.7, live.turn, w),
    closed: live.closed * w,
    breath: live.breath * w,
    tail: live.tail * w,
    tailTip: live.tailTip * w,
    earLeft: live.earLeft * w,
    earRight: live.earRight * w,
    sleeping: false,
  };
}
