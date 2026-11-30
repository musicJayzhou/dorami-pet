import {
  DEFAULT_BREED,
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
  PoseState,
} from "./types";

// §I.2 Handover total duration & timeline milestones (ms)
export const HANDOVER_DURATION_MS = 10_580;
export const HANDOVER_APPROACH_END = 1550;
export const HANDOVER_BRACE_END = 2420;
export const HANDOVER_DUEL_END = 5420;
export const HANDOVER_TURN_END = 6000;
export const HANDOVER_EXIT_END = 7920;
export const HANDOVER_WATCH_END = 8150;
export const HANDOVER_WALK_END = 9250;
export const HANDOVER_SIT_END = 10_200;

interface ActiveHandover {
  from: BreedKey;
  to: BreedKey;
  startMs: number;
}

// §I.2 Stage 5 exit ease-in + linear cruise curve C(u)
function exitCurve(u: number): number {
  return (u < 0.16 ? (u * u) / 0.32 : u - 0.08) / 0.92;
}

export class HandoverController {
  private chosenBreed: BreedKey = DEFAULT_BREED;
  private active: ActiveHandover | null = null;
  private currentFrame: HandoverFrame | null = null;

  get breed(): BreedKey {
    return this.chosenBreed;
  }

  get playing(): boolean {
    return this.active !== null;
  }

  get duelStartMs(): number | null {
    return this.active ? this.active.startMs + HANDOVER_BRACE_END : null;
  }

  get frame(): HandoverFrame | null {
    return this.currentFrame;
  }

  // §I.1 Set breed with animation branch / serial queue / instant fallback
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

    const enableAnim =
      options.initialized &&
      options.handoverAnimation &&
      options.visible &&
      !options.reducedMotion &&
      !options.paused;

    if (!enableAnim) {
      this.active = null;
      this.currentFrame = null;
      return;
    }

    if (prevBreed !== nextBreed && !this.active) {
      this.active = {
        from: prevBreed,
        to: nextBreed,
        startMs: nowMs,
      };
    }
  }

  // Force-start a handover (used in demo mode / verification)
  triggerHandover(from: BreedKey, to: BreedKey, startMs: number): void {
    this.chosenBreed = to;
    this.active = { from, to, startMs };
  }

  // §I.1 Interrupt on hide / pause / reducedMotion / disabled
  interrupt(): void {
    this.active = null;
    this.currentFrame = null;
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

    const canPlay =
      options.handoverAnimation &&
      options.visible &&
      !options.reducedMotion &&
      !options.paused;
    if (!canPlay) {
      this.interrupt();
      return null;
    }

    let elapsed = Math.max(0, nowMs - this.active.startMs);
    if (elapsed >= HANDOVER_DURATION_MS) {
      // §I.1 Serial queue if breed changed again mid-handover
      if (this.chosenBreed !== this.active.to) {
        this.active = {
          from: this.active.to,
          to: this.chosenBreed,
          startMs: nowMs,
        };
        elapsed = 0;
      } else {
        this.active = null;
        this.currentFrame = null;
        return null;
      }
    }

    this.currentFrame = this.evaluate(this.active, elapsed, userScale);
    return this.currentFrame;
  }

  // §I.2 Complete 10,580 ms 9-stage evaluation
  private evaluate(
    play: ActiveHandover,
    t: number,
    userScale: number,
  ): HandoverFrame {
    // §I.1 Scale-adaptive entry/exit edges (`Ae`)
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
    else if (t < HANDOVER_DUEL_END) phase = "duel";
    else if (t < HANDOVER_TURN_END) phase = "turn";
    else if (t < HANDOVER_EXIT_END) phase = "exit";
    else if (t < HANDOVER_WATCH_END) phase = "watch";
    else if (t < HANDOVER_WALK_END) phase = "walk";
    else if (t < HANDOVER_SIT_END) phase = "sit";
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
    } else if (t < HANDOVER_DUEL_END) {
      vx = visitorDuelX;
      vTension = 1;
      vHeadHeight = -111;
      vLook = 0.65;
      const T = unitProgress(t, HANDOVER_BRACE_END, HANDOVER_DUEL_END);
      vLean = 1.55 * smoothstep(unitProgress(T, 0, 0.16)) + 0.3 * Math.sin(4 * Math.PI * T);
    } else if (t < HANDOVER_WATCH_END) {
      vx = visitorDuelX;
      const d = smoothstep(unitProgress(t, 5520, 6100));
      vTension = 1 - d;
      vHeadHeight = lerp(-111, -147, d);
      vLook = lerp(0.65, 0.74, d);
      vPitch = lerp(0, -0.035, d);
    } else if (t < HANDOVER_WALK_END) {
      const c = smoothstep(unitProgress(t, HANDOVER_WATCH_END, HANDOVER_WALK_END));
      vx = lerp(visitorDuelX, 231, c);
      vy = lerp(324, 330, c);
      vStride = Math.sin(Math.PI * c);
      vStep = ((vx - visitorDuelX) / 118) * Math.PI * 2;
      vLook = lerp(0.74, 0, c);
      vPitch = lerp(-0.035, 0, c);
      if (t >= 9170) {
        const yTurn = smoothstep(unitProgress(t, 9170, 9670));
        vHeading = lerp(1, 0, yTurn);
        vSettling = true;
      }
    } else if (t < HANDOVER_SIT_END) {
      vx = 231;
      vy = 330;
      vLook = 0;
      vPitch = 0;
      const yTurn = smoothstep(unitProgress(t, 9170, 9670));
      vHeading = lerp(1, 0, yTurn);
      vSettling = true;
      // 9380..9600 micro-crouch before sitting
      if (t >= 9380 && t <= 9600) {
        vCrouch = 0.25 * Math.sin(Math.PI * unitProgress(t, 9380, 9600));
      }
      // 9530..10200 stand 1 -> 0, head -211 -> -204
      const f = smoothstep(unitProgress(t, 9530, HANDOVER_SIT_END));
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
      vWorking = smoothstep(unitProgress(t, HANDOVER_SIT_END, HANDOVER_DURATION_MS));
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
    if (t < HANDOVER_EXIT_END) {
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
      } else if (t < HANDOVER_DUEL_END) {
        rx = residentDuelX;
        ry = 324;
        rStand = 1;
        rHeading = -1;
        rWorking = 0;
        rTension = 1;
        rLook = -0.65;
        rHeadHeight = -111;
        const T = unitProgress(t, HANDOVER_BRACE_END, HANDOVER_DUEL_END);
        rLean = 1.55 * smoothstep(unitProgress(T, 0, 0.16)) + 0.3 * Math.sin(4 * Math.PI * T);
      } else if (t < HANDOVER_TURN_END) {
        rx = residentDuelX;
        ry = 324;
        rStand = 1;
        rWorking = 0;
        const l = smoothstep(unitProgress(t, 5460, 5785));
        rTension = 1 - l;
        rLook = lerp(-0.65, 0.6, l);
        rHeadHeight = lerp(-111, -147, l);
        if (t >= 5560) {
          const h = smoothstep(unitProgress(t, 5560, HANDOVER_TURN_END));
          rHeading = lerp(-1, 1, h);
          rTurningToExit = true;
          rCrouch = 0.22 * Math.sin(Math.PI * h);
          rStride = 0.38 * Math.sin(Math.PI * h);
          rStep = h * Math.PI;
        } else {
          rHeading = -1;
        }
      } else {
        // 6000..7920 exit run
        const u = unitProgress(t, HANDOVER_TURN_END, HANDOVER_EXIT_END);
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

    return {
      playing: true,
      phase,
      elapsedMs: t,
      leftEdge,
      rightEdge,
      duelStartMs: play.startMs + HANDOVER_BRACE_END,
      duelEndMs: play.startMs + HANDOVER_DUEL_END,
      visitor,
      resident,
    };
  }
}

// §I.2 Stage 9 (`ln`): blend seated handover cat into live PoseState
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
