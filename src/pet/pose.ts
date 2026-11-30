import type {
  PetInputEvent,
  PetInputFrame,
  PetInputPayload,
  Settings,
} from "../../shared/types";
import {
  BUBBLE_KEY_TTL_MS,
  BUBBLE_MAX_COUNT,
  BUBBLE_WHEEL_TTL_MS,
  DESK_RECT,
  KEY_DWELL_MS,
  KEY_FLASH_TTL_MS,
  KEY_READY_HOLD_MS,
  KEY_STRIKE_ARC_MS,
  MOUSE_BOUNDS,
  MOUSE_GRIP_ARC_SEC,
  MOUSE_GRIP_HOLD_MS,
  MOUSE_PULSE_HOLD_MS,
  MOUSE_REST,
  PAW_REST,
  SCROLL_COALESCE_MS,
  SLEEP_IDLE_MS,
  clamp,
  expAlpha,
  lerp,
  smoothstep,
} from "./constants";
import { isPointOnCat } from "./hit-regions";
import {
  MOUSE_ALL_CODES,
  getBubbleText,
  getKeyPosition,
  isPointerCode,
  isWheelCode,
} from "./keymap";
import { pawHoverTarget, stageToScene } from "./projection";
import type {
  KeyTarget,
  NormalizedInputFrame,
  Point2D,
  PoseState,
  Side,
  SpringPaw,
} from "./types";

const BLINK_INTERVALS = [4.1, 5.7, 3.3] as const;

function isInputFrame(payload: PetInputPayload): payload is PetInputFrame {
  return "seq" in payload && Array.isArray(payload.keys);
}

// §C.3 Second-order damped spring with substep <= 1/120s (`Pe`)
function stepSpringPaw(
  paw: SpringPaw,
  targetX: number,
  targetY: number,
  dt: number,
  isStriking: boolean,
  reducedMotion: boolean,
): void {
  if (reducedMotion) {
    paw.x = targetX;
    paw.y = targetY;
    paw.vx = 0;
    paw.vy = 0;
    return;
  }

  const k = isStriking ? 3600 : 330;
  const c = isStriking ? 112 : 29;
  const maxStep = 1 / 120;
  let remaining = dt;

  while (remaining > 1e-6) {
    const h = Math.min(remaining, maxStep);
    const ax = k * (targetX - paw.x) - c * paw.vx;
    const ay = k * (targetY - paw.y) - c * paw.vy;
    paw.vx += ax * h;
    paw.vy += ay * h;
    paw.x += paw.vx * h;
    paw.y += paw.vy * h;
    remaining -= h;
  }
}

export class PoseController {
  readonly state: PoseState;

  private settings: Settings;
  private lastSeq = -1;
  private seenPulse = 0;
  private latestPress = new Map<string, number>();

  private lastFrame: NormalizedInputFrame = {
    seq: 0,
    keys: [],
    buttons: [],
    cursor: { x: -10000, y: -10000 },
    pulses: [],
    privacy: false,
    typingActive: false,
    systemPrivacy: false,
    paused: false,
  };

  // Adapter state for single-event PetInputEvent payloads (M0/M1 compatibility)
  private adapterSeq = 0;
  private adapterPulseId = 0;
  private adapterKeys = new Set<string>();
  private adapterButtons = new Set<string>();
  private adapterCursor: Point2D = { x: -10000, y: -10000 };

  // Mouse sampling & grip state
  private mouseSample: Point2D | null = null;
  private mouseTarget: Point2D = { ...MOUSE_REST };
  private gripUntil = 0;
  private graspStart: Point2D | null = null;
  private graspTime = 0;
  private cursorDelta = 0;
  private hoveringCat = false;

  // Keyboard readiness & timing
  private readyUntil = 0;
  private keyDirection = 0;
  private lastActionMs = Date.now();
  private breathPhase = 0;
  private tailPhase = 0;
  private nextBlinkSec = 2.4;
  private blinkIndex = 0;
  private blinkStartSec = -10;

  // Scroll bubble coalescing (§E.3)
  private scrollBubble: { atMs: number; cursor: Point2D } | null = null;

  constructor(initialSettings: Settings) {
    this.settings = { ...initialSettings };
    this.state = {
      left: { x: PAW_REST.left.x, y: PAW_REST.left.y, vx: 0, vy: 0 },
      right: { x: PAW_REST.right.x, y: PAW_REST.right.y, vx: 0, vy: 0 },
      mouse: { ...MOUSE_REST },
      mouseReach: 0,
      keyboardReady: 0,
      trunk: { x: 0, y: 0 },
      headLean: { x: 0, y: 0 },
      headYaw: 0,
      headPitch: 0,
      gaze: { x: 0, y: 0 },
      turn: 0,
      closed: 0,
      breath: 0,
      tail: 0,
      tailTip: 0,
      earLeft: 0,
      earRight: 0,
      petting: 0,
      sleeping: false,
      active: false,
      privacy: initialSettings.privacyMode,
      systemPrivacy: false,
      paused: initialSettings.paused,
      anonymousTyping: false,
      pressed: new Set(),
      buttons: new Set(),
      flashes: new Map(),
      bubbles: [],
      timeSec: 0,
    };
  }

  configure(next: Settings): void {
    const prev = this.settings;
    this.settings = { ...next };

    if (!next.showKeyBubbles) {
      this.state.bubbles = [];
      this.scrollBubble = null;
    }
    if (next.paused && !prev.paused) {
      this.resetInput(this.lastFrame);
    }
    if (next.privacyMode && !prev.privacyMode) {
      this.state.pressed.clear();
      this.state.flashes.clear();
      this.state.bubbles = [];
      this.scrollBubble = null;
    }
  }

  resetInput(frame?: NormalizedInputFrame): void {
    this.state.pressed.clear();
    this.state.buttons.clear();
    this.state.flashes.clear();
    this.state.bubbles = [];
    this.latestPress.clear();
    this.scrollBubble = null;
    this.mouseSample = null;
    this.gripUntil = 0;
    this.graspStart = null;
    this.graspTime = 0;
    this.mouseTarget = { ...this.state.mouse };
    this.readyUntil = 0;
    this.keyDirection = 0;
    this.hoveringCat = false;

    if (frame) {
      for (const p of frame.pulses) {
        if (p.id > this.seenPulse) this.seenPulse = p.id;
      }
    }
  }

  // Accepts both spec InputFrame and M0/M1 PetInputEvent
  receivePayload(payload: PetInputPayload, nowMs = Date.now()): NormalizedInputFrame {
    if (isInputFrame(payload)) {
      const normalized: NormalizedInputFrame = {
        seq: payload.seq,
        keys: payload.keys ?? [],
        buttons: payload.buttons ?? [],
        cursor: payload.cursor ?? { x: -10000, y: -10000 },
        pulses: payload.pulses ?? [],
        privacy: Boolean(payload.privacy),
        typingActive: Boolean(payload.typingActive),
        systemPrivacy: Boolean(payload.systemPrivacy),
        paused: Boolean(payload.paused),
      };
      this.receive(normalized, nowMs);
      return normalized;
    }

    return this.receiveEvent(payload, nowMs);
  }

  private receiveEvent(ev: PetInputEvent, nowMs: number): NormalizedInputFrame {
    const atMs = ev.timestampMs || nowMs;
    const pulses: NormalizedInputFrame["pulses"] = [];

    switch (ev.kind) {
      case "keyDown": {
        const code = ev.code ?? ev.label;
        if (code) {
          const isNew = !this.adapterKeys.has(code);
          this.adapterKeys.add(code);
          if (isNew) {
            this.adapterPulseId += 1;
            pulses.push({ id: this.adapterPulseId, code, atMs });
          }
        }
        break;
      }
      case "keyUp": {
        const code = ev.code ?? ev.label;
        if (code) this.adapterKeys.delete(code);
        break;
      }
      case "mouseDown": {
        const btn = normalizeMouseButton(ev.button ?? ev.code);
        if (btn) {
          const isNew = !this.adapterButtons.has(btn);
          this.adapterButtons.add(btn);
          if (isNew) {
            this.adapterPulseId += 1;
            pulses.push({ id: this.adapterPulseId, code: btn, atMs });
          }
        }
        if (typeof ev.x === "number" && typeof ev.y === "number") {
          this.adapterCursor = { x: ev.x, y: ev.y };
        }
        break;
      }
      case "mouseUp": {
        const btn = normalizeMouseButton(ev.button ?? ev.code);
        if (btn) this.adapterButtons.delete(btn);
        if (typeof ev.x === "number" && typeof ev.y === "number") {
          this.adapterCursor = { x: ev.x, y: ev.y };
        }
        break;
      }
      case "mouseMove": {
        if (typeof ev.x === "number" && typeof ev.y === "number") {
          this.adapterCursor = { x: ev.x, y: ev.y };
        }
        break;
      }
      case "wheel": {
        const code =
          ev.code === "WheelUp" || ev.code === "WheelDown"
            ? ev.code
            : (ev.y ?? 0) < 0
              ? "WheelUp"
              : "WheelDown";
        this.adapterPulseId += 1;
        pulses.push({ id: this.adapterPulseId, code, atMs });
        break;
      }
    }

    this.adapterSeq += 1;
    const frame: NormalizedInputFrame = {
      seq: this.adapterSeq,
      keys: Array.from(this.adapterKeys),
      buttons: Array.from(this.adapterButtons),
      cursor: { ...this.adapterCursor },
      pulses,
      privacy: this.settings.privacyMode,
      typingActive: this.adapterKeys.size > 0,
      systemPrivacy: false,
      paused: this.settings.paused,
    };

    this.receive(frame, nowMs);
    return frame;
  }

  // §D.1 Input frame receiver with seq guard & pulse dedup
  receive(frame: NormalizedInputFrame, nowMs = Date.now()): void {
    if (frame.seq <= this.lastSeq) return;
    this.lastSeq = frame.seq;
    this.lastFrame = frame;

    const paused = frame.paused || this.settings.paused;
    const systemPrivacy = frame.systemPrivacy;
    const privacy = frame.privacy || this.settings.privacyMode || systemPrivacy;

    if (paused || systemPrivacy) {
      this.resetInput(frame);
      return;
    }

    // Update mouse sampling (§D.3)
    this.sampleMouse(frame, nowMs);

    if (privacy) {
      // Privacy mode clears key highlights/bubbles/pulses but keeps anonymous typing & cursor
      this.state.pressed.clear();
      this.state.buttons.clear();
      this.state.flashes.clear();
      this.state.bubbles = [];
      this.scrollBubble = null;
      for (const p of frame.pulses) {
        if (p.id > this.seenPulse) this.seenPulse = p.id;
      }
      if (frame.typingActive) {
        this.lastActionMs = nowMs;
      }
      return;
    }

    // Sync held keys & buttons
    const nextKeys = new Set(frame.keys);
    for (const k of nextKeys) {
      if (!this.state.pressed.has(k)) {
        this.latestPress.set(k, nowMs);
      }
    }
    for (const k of Array.from(this.latestPress.keys())) {
      if (!nextKeys.has(k)) {
        this.latestPress.delete(k);
      }
    }
    this.state.pressed = nextKeys;
    this.state.buttons = new Set(frame.buttons);

    if (nextKeys.size > 0 || this.state.buttons.size > 0) {
      this.lastActionMs = nowMs;
    }

    // Process new pulses
    let hadWheelPulse = false;
    for (const pulse of frame.pulses) {
      if (pulse.id <= this.seenPulse) continue;
      this.seenPulse = pulse.id;

      const at = pulse.atMs || nowMs;
      this.state.flashes.set(pulse.code, at);
      if (nextKeys.has(pulse.code)) {
        this.latestPress.set(pulse.code, at);
      }
      this.lastActionMs = nowMs;

      if (isWheelCode(pulse.code)) {
        hadWheelPulse = true;
      } else {
        this.scrollBubble = null;
      }

      // §E.3 Bubble generation & scroll coalescing
      if (
        this.settings.showKeyBubbles &&
        nowMs - at < 1000
      ) {
        if (isWheelCode(pulse.code)) {
          if (
            this.scrollBubble &&
            at - this.scrollBubble.atMs < SCROLL_COALESCE_MS
          ) {
            this.scrollBubble.cursor = { ...frame.cursor };
            continue;
          }
          this.scrollBubble = { atMs: at, cursor: { ...frame.cursor } };
        }

        const anchor = isPointerCode(pulse.code)
          ? this.state.mouse
          : (getKeyPosition(pulse.code) ?? { x: 248, y: DESK_RECT.y });
        const x0 = anchor.x;
        const y0 = Math.min(anchor.y - 35, DESK_RECT.y - 26);

        this.state.bubbles.push({
          id: pulse.id,
          code: pulse.code,
          text: getBubbleText(pulse.code),
          x: x0,
          y: y0,
          atMs: at,
        });
        if (this.state.bubbles.length > BUBBLE_MAX_COUNT) {
          this.state.bubbles = this.state.bubbles.slice(-BUBBLE_MAX_COUNT);
        }
      }
    }

    // Release scroll coalescing if cursor moved > 6px with no new wheel pulse
    if (!hadWheelPulse && this.scrollBubble) {
      const dist = Math.hypot(
        frame.cursor.x - this.scrollBubble.cursor.x,
        frame.cursor.y - this.scrollBubble.cursor.y,
      );
      if (dist > 6) {
        this.scrollBubble = null;
      }
    }
  }

  // §D.3 Mouse sampling & petting suppression
  private sampleMouse(frame: NormalizedInputFrame, nowMs: number): void {
    const { x, y } = frame.cursor;
    const invalid =
      frame.paused ||
      this.settings.paused ||
      frame.systemPrivacy ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      (x === -10000 && y === -10000);

    if (invalid) {
      this.mouseSample = null;
      this.gripUntil = 0;
      this.mouseTarget = { ...this.state.mouse };
      this.hoveringCat = false;
      this.cursorDelta = 0;
      return;
    }

    const sceneCursor = stageToScene({ x, y }, this.settings.scale);
    const onCat = isPointOnCat(sceneCursor, this.state);
    this.hoveringCat = onCat;

    if (!this.mouseSample) {
      this.mouseSample = { x, y };
      this.cursorDelta = 0;
      return;
    }

    const dx = x - this.mouseSample.x;
    const dy = y - this.mouseSample.y;
    this.mouseSample = { x, y };

    if (dx === 0 && dy === 0) {
      this.cursorDelta = 0;
      return;
    }

    const delta = Math.hypot(dx, dy);
    this.cursorDelta = delta;

    // §C.4.5 Petting detection
    if (onCat && delta > 0.15 && delta < 110 && !this.settings.paused) {
      this.state.petting = Math.min(1, this.state.petting + delta * 0.014);
      this.lastActionMs = nowMs;
    }

    // Petting suppresses mouse prop movement & grip when no buttons held
    if (onCat && frame.buttons.length === 0) {
      return;
    }

    this.mouseTarget = {
      x: clamp(this.mouseTarget.x + dx * 0.16, MOUSE_BOUNDS.left, MOUSE_BOUNDS.right),
      y: clamp(this.mouseTarget.y + dy * 0.16, MOUSE_BOUNDS.top, MOUSE_BOUNDS.bottom),
    };
    this.gripUntil = nowMs + MOUSE_GRIP_HOLD_MS;
    this.lastActionMs = nowMs;
  }

  // Force sleep / wake for demo scripts
  forceIdleDuration(idleMs: number, nowMs = Date.now()): void {
    this.lastActionMs = nowMs - idleMs;
  }

  // §C.2 - C.5 Full per-frame state machine update
  update(nowMs: number, dt: number): PoseState {
    const s = this.state;
    const f = this.lastFrame;
    const reduced = this.settings.reducedMotion;
    const paused = f.paused || this.settings.paused;
    const systemPrivacy = f.systemPrivacy;
    const privacy = f.privacy || this.settings.privacyMode || systemPrivacy;
    const anonymousTyping =
      this.settings.privacyMode && f.typingActive && !systemPrivacy && !paused;

    s.paused = paused;
    s.systemPrivacy = systemPrivacy;
    s.privacy = privacy;
    s.anonymousTyping = anonymousTyping;
    s.timeSec += dt;

    // Clean expired flashes (> 500ms)
    for (const [code, at] of s.flashes) {
      if (nowMs - at > KEY_FLASH_TTL_MS) {
        s.flashes.delete(code);
      }
    }

    // Petting linear decay (-0.6 * dt)
    s.petting = paused ? 0 : Math.max(0, s.petting - 0.6 * dt);

    // Sleeping check (§C.2 & §C.4.6)
    if (paused || anonymousTyping) {
      s.sleeping = false;
    } else {
      s.sleeping = nowMs - this.lastActionMs > SLEEP_IDLE_MS;
    }

    // 1. Synthesize dual-channel keyboard targets (§D.2)
    const targets: Record<Side, KeyTarget | null> = { left: null, right: null };
    const hasHeld: Record<Side, boolean> = { left: false, right: false };

    if (!paused && !privacy) {
      for (const code of s.pressed) {
        const pos = getKeyPosition(code);
        if (!pos) continue;
        const at = this.latestPress.get(code) ?? nowMs;
        const prev = targets[pos.side];
        if (!prev || at >= prev.at) {
          targets[pos.side] = { x: pos.x, y: pos.y - 2, at };
        }
        hasHeld[pos.side] = true;
      }

      for (const [code, at] of s.flashes) {
        if (nowMs - at > KEY_DWELL_MS) continue;
        const pos = getKeyPosition(code);
        if (!pos || hasHeld[pos.side]) continue;
        const prev = targets[pos.side];
        if (!prev || at >= prev.at) {
          targets[pos.side] = { x: pos.x, y: pos.y - 2, at };
        }
      }
    }

    const hasKeyTarget = Boolean(targets.left || targets.right);
    if (hasKeyTarget || anonymousTyping) {
      this.readyUntil = nowMs + KEY_READY_HOLD_MS;
      if (targets.left && targets.right) {
        const avgX = (targets.left.x + targets.right.x) * 0.5;
        this.keyDirection = clamp((avgX - 235) / 115, -1, 1);
      } else if (targets.left || targets.right) {
        const t = (targets.left ?? targets.right)!;
        this.keyDirection = clamp((t.x - 235) / 115, -1, 1);
      } else {
        this.keyDirection = 0;
      }
    }

    const typingReady = !paused && !systemPrivacy && (nowMs < this.readyUntil || anonymousTyping);

    // 2. Mouse grip determination (§D.3)
    const mousePulseActive = MOUSE_ALL_CODES.some((code) => {
      const at = s.flashes.get(code);
      return at !== undefined && nowMs - at < MOUSE_PULSE_HOLD_MS;
    });
    const grippingMouse =
      (s.buttons.size > 0 || mousePulseActive || nowMs < this.gripUntil) &&
      !paused &&
      !systemPrivacy &&
      !anonymousTyping;

    // 3. Mouse entity smoothing (§C.3)
    if (reduced) {
      s.mouse.x = this.mouseTarget.x;
      s.mouse.y = this.mouseTarget.y;
      s.mouseReach = grippingMouse ? 1 : 0;
    } else {
      const aMouse = expAlpha(24, dt);
      s.mouse.x += (this.mouseTarget.x - s.mouse.x) * aMouse;
      s.mouse.y += (this.mouseTarget.y - s.mouse.y) * aMouse;
      const aReach = expAlpha(18, dt);
      s.mouseReach += ((grippingMouse ? 1 : 0) - s.mouseReach) * aReach;
    }

    // 4. Posture update (keyboardReady, trunk, headLean, headYaw/Pitch, gaze, turn) (§C.3, §H)
    this.updatePosture(dt, typingReady, paused, systemPrivacy, reduced);

    // 5. Idle micro-motion (breath, tail, blink, ears) (§C.4, §H)
    this.updateIdleMotion(dt, paused, privacy, reduced);

    // 6. Paw motion (§C.3, §C.5, §D.2, §D.3, §H)
    if (paused) {
      s.left.x = PAW_REST.left.x;
      s.left.y = PAW_REST.left.y;
      s.left.vx = 0;
      s.left.vy = 0;
      s.right.x = PAW_REST.right.x;
      s.right.y = PAW_REST.right.y;
      s.right.vx = 0;
      s.right.vy = 0;
      this.graspStart = null;
      this.graspTime = 0;
    } else if (anonymousTyping) {
      // §C.2 & §H Anonymous typing fixed tap positions
      const tapOffset = reduced ? 0 : 3 * Math.sin(14 * s.timeSec);
      stepSpringPaw(s.left, 201, 348 + tapOffset, dt, true, reduced);
      stepSpringPaw(s.right, 272, 350 - tapOffset, dt, true, reduced);
      this.graspStart = null;
      this.graspTime = 0;
    } else {
      // Cross-paw takeover when left paw is gripping mouse (§C.5.3)
      let rightTarget = targets.right;
      if (
        grippingMouse &&
        targets.left &&
        (!targets.right || targets.left.at > targets.right.at)
      ) {
        rightTarget = targets.left;
      }

      // Left paw: mouse grip vs keyboard strike vs hover
      if (grippingMouse) {
        this.moveToGrip(dt, reduced);
      } else {
        this.graspStart = null;
        this.graspTime = 0;
        if (targets.left) {
          const lift = reduced
            ? 0
            : 16 * clamp(1 - (nowMs - targets.left.at) / KEY_STRIKE_ARC_MS, 0, 1);
          stepSpringPaw(s.left, targets.left.x, targets.left.y - lift, dt, true, reduced);
        } else {
          const hover = pawHoverTarget(s, "left");
          stepSpringPaw(s.left, hover.x, hover.y, dt, false, reduced);
        }
      }

      // Right paw: keyboard strike (or takeover) vs hover
      if (rightTarget) {
        const lift = reduced
          ? 0
          : 16 * clamp(1 - (nowMs - rightTarget.at) / KEY_STRIKE_ARC_MS, 0, 1);
        stepSpringPaw(s.right, rightTarget.x, rightTarget.y - lift, dt, true, reduced);
      } else {
        const hover = pawHoverTarget(s, "right");
        stepSpringPaw(s.right, hover.x, hover.y, dt, false, reduced);
      }
    }

    // 7. Filter expired bubbles (§E.3)
    if (s.bubbles.length > 0) {
      s.bubbles = s.bubbles.filter((b) => {
        const ttl = isWheelCode(b.code) ? BUBBLE_WHEEL_TTL_MS : BUBBLE_KEY_TTL_MS;
        return nowMs - b.atMs < ttl;
      });
    }

    // 8. Active state determination (§C.2)
    s.active =
      !paused &&
      (typingReady ||
        grippingMouse ||
        s.pressed.size > 0 ||
        s.keyboardReady > 0.02 ||
        Math.abs(s.headLean.x) > 0.5 ||
        s.petting > 0.03 ||
        this.cursorDelta > 0.2 ||
        s.bubbles.length > 0);

    // Decay cursorDelta after consumption
    this.cursorDelta *= Math.exp(-15 * dt);

    return s;
  }

  // §C.3 Left paw moveToGrip (120ms smoothstep + 5px sin²(πo) parabolic arc)
  private moveToGrip(dt: number, reduced: boolean): void {
    const targetX = this.state.mouse.x;
    const targetY = this.state.mouse.y - 5;

    if (reduced) {
      this.state.left.x = targetX;
      this.state.left.y = targetY;
      this.state.left.vx = 0;
      this.state.left.vy = 0;
      return;
    }

    if (!this.graspStart) {
      this.graspStart = { x: this.state.left.x, y: this.state.left.y };
      this.graspTime = 0;
    }

    this.graspTime = Math.min(MOUSE_GRIP_ARC_SEC, this.graspTime + dt);
    if (this.graspTime >= MOUSE_GRIP_ARC_SEC) {
      this.state.left.x = targetX;
      this.state.left.y = targetY;
      this.state.left.vx = 0;
      this.state.left.vy = 0;
      return;
    }

    const o = this.graspTime / MOUSE_GRIP_ARC_SEC;
    const i = smoothstep(o);
    const arc = Math.sin(Math.PI * o);
    this.state.left.x = lerp(this.graspStart.x, targetX, i);
    this.state.left.y = lerp(this.graspStart.y, targetY, i) - 5 * arc * arc;
    this.state.left.vx = 0;
    this.state.left.vy = 0;
  }

  // §C.3 & §H Posture smoothing
  private updatePosture(
    dt: number,
    typingReady: boolean,
    paused: boolean,
    systemPrivacy: boolean,
    reduced: boolean,
  ): void {
    const s = this.state;

    // keyboardReady asymmetric smoothing
    if (reduced || paused || systemPrivacy) {
      s.keyboardReady = 0;
      if (paused || systemPrivacy) {
        this.keyDirection = 0;
        this.readyUntil = 0;
      }
    } else {
      const target = typingReady ? 1 : 0;
      const lambda = typingReady ? 14 : 5;
      s.keyboardReady += (target - s.keyboardReady) * expAlpha(lambda, dt);
      if (s.keyboardReady < 0.002 && !typingReady) {
        s.keyboardReady = 0;
        this.keyDirection = 0;
        this.readyUntil = 0;
      }
    }

    const c = s.mouseReach;
    const d = s.keyboardReady;

    // trunk & headLean
    if (reduced || paused || systemPrivacy) {
      s.trunk.x = 0;
      s.trunk.y = 0;
      s.headLean.x = 0;
      s.headLean.y = 0;
      s.headYaw = 0;
      s.headPitch = 0;
    } else {
      const tx =
        (s.mouse.x - 230) * 0.53 * c * (1 - 0.48 * d) +
        23 * this.keyDirection * d * (1 - 0.65 * c);
      const ty = 13 * c + 24 * d - 10 * c * d;
      const aTrunk = expAlpha(7.4, dt);
      s.trunk.x += (tx - s.trunk.x) * aTrunk;
      s.trunk.y += (ty - s.trunk.y) * aTrunk;

      const aHead = expAlpha(14, dt);
      s.headLean.x += (s.trunk.x - s.headLean.x) * aHead;
      s.headLean.y += (s.trunk.y - s.headLean.y) * aHead;
    }

    // Cursor in scene coordinates
    const hasCursor = this.mouseSample !== null && !paused && !systemPrivacy;
    const sceneCursor = hasCursor
      ? stageToScene(this.mouseSample!, this.settings.scale)
      : { x: 231, y: 172 };

    // headYaw / headPitch
    if (!reduced && !paused && !systemPrivacy) {
      const yMix = 0.32 * c;
      const bNorm = clamp((s.mouse.x - MOUSE_REST.x) / 22, -1, 1);
      const mNorm = clamp((s.mouse.y - MOUSE_REST.y) / 20, -1, 1);
      const T = Math.tanh((sceneCursor.x - 231 - s.headLean.x) / 165);
      const w = Math.tanh((sceneCursor.y - 126 - s.headLean.y) / 165);
      const P = hasCursor && !s.sleeping ? 1 - 0.82 * d * (1 - c) : 0;
      const targetYaw = 0.44 * P * lerp(T, bNorm, yMix);
      const targetPitch = 0.23 * P * lerp(w, mNorm, yMix);
      const aYaw = expAlpha(8, dt);
      s.headYaw += (targetYaw - s.headYaw) * aYaw;
      s.headPitch += (targetPitch - s.headPitch) * aYaw;
    }

    // gaze & turn (still follows cursor in reducedMotion per §H)
    const aKey = d * (1 - c) * 0.85;
    const gxTarget =
      hasCursor && !s.sleeping
        ? Math.tanh((sceneCursor.x - 230) / 170) * 7 * (1 - aKey) +
          6 * this.keyDirection * aKey
        : 6 * this.keyDirection * aKey;
    const gyTarget =
      hasCursor && !s.sleeping
        ? Math.tanh((sceneCursor.y - 172) / 170) * 5 * (1 - aKey) + 5 * aKey
        : 5 * aKey;

    const aGaze = expAlpha(13, dt);
    s.gaze.x += (gxTarget - s.gaze.x) * aGaze;
    s.gaze.y += (gyTarget - s.gaze.y) * aGaze;

    const aTurn = expAlpha(6, dt);
    s.turn += (0.7 * s.gaze.x - s.turn) * aTurn;
  }

  // §C.4 Idle micro-motion (breath, tail, blink, ears)
  private updateIdleMotion(
    dt: number,
    paused: boolean,
    privacy: boolean,
    reduced: boolean,
  ): void {
    const s = this.state;

    if (reduced) {
      s.breath = 0;
      s.tail = 0;
      s.tailTip = 0;
      s.earLeft = 0;
      s.earRight = 0;
    } else {
      // Breath
      this.breathPhase += dt * (s.sleeping ? 1.25 : 2.0);
      s.breath = Math.sin(this.breathPhase) * 1.35;

      // Tail & tailTip
      const tailSpeed = s.sleeping ? 0.72 : s.active ? 2.35 : 1.45;
      const tailAmp = s.sleeping ? 2 : s.active ? 7 : 5;
      this.tailPhase += dt * tailSpeed;
      const tailTarget = Math.sin(this.tailPhase) * tailAmp;
      s.tail += (tailTarget - s.tail) * expAlpha(5, dt);
      s.tailTip += (1.85 * s.tail - s.tailTip) * expAlpha(3, dt);

      // Left ear periodic twitch (period 7.6s, pulse 420ms)
      const earPhase = (s.timeSec + 4.3) % 7.6;
      let twitch = 0;
      if (!s.sleeping && earPhase < 0.42) {
        const sinVal = Math.sin((Math.PI * earPhase) / 0.42);
        twitch = 9 * sinVal * sinVal;
      }
      const droop = s.sleeping ? 5 : 3 * s.petting;
      const follow = s.sleeping ? 0 : s.gaze.x * 0.65;
      const aEar = expAlpha(12, dt);
      s.earLeft += (follow - droop - twitch - s.earLeft) * aEar;
      s.earRight += (follow + droop - s.earRight) * aEar;
    }

    // Auto-blink (§C.4.3)
    if (s.timeSec >= this.nextBlinkSec) {
      this.blinkStartSec = s.timeSec;
      this.nextBlinkSec =
        s.timeSec + BLINK_INTERVALS[this.blinkIndex % BLINK_INTERVALS.length];
      this.blinkIndex += 1;
    }

    let blinkValue = 0;
    const sinceBlink = s.timeSec - this.blinkStartSec;
    if (sinceBlink >= 0 && sinceBlink < 0.29) {
      if (sinceBlink < 0.09) {
        blinkValue = sinceBlink / 0.09;
      } else if (sinceBlink < 0.13) {
        blinkValue = 1;
      } else {
        blinkValue = (0.29 - sinceBlink) / 0.16;
      }
    }

    // Priority: hoveringCat -> 0 (unless systemPrivacy), else privacy||sleeping -> 1, else reduced -> 0, else blink
    let closedTarget = 0;
    if (s.systemPrivacy) {
      closedTarget = 1;
    } else if (this.hoveringCat && !paused) {
      closedTarget = 0;
    } else if (privacy || s.sleeping) {
      closedTarget = 1;
    } else if (reduced) {
      closedTarget = 0;
    } else {
      closedTarget = blinkValue;
    }

    s.closed += (closedTarget - s.closed) * expAlpha(32, dt);
  }
}

function normalizeMouseButton(raw?: string): string | null {
  if (!raw) return null;
  if (raw === "MouseLeft" || raw === "left" || raw === "0") return "MouseLeft";
  if (raw === "MouseRight" || raw === "right" || raw === "2") return "MouseRight";
  if (raw === "MouseMiddle" || raw === "middle" || raw === "1") return "MouseMiddle";
  return raw;
}
