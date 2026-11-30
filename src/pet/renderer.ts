import type { Settings } from "../../shared/types";
import { characterRegistry, type CharacterRegistry } from "./character";
import {
  ANCHOR_X,
  ANCHOR_Y,
  BASE_SCALE,
  BUBBLE_KEY_TTL_MS,
  BUBBLE_WHEEL_TTL_MS,
  MAX_BUBBLE_SCALE,
  MAX_DPR,
  MIN_BUBBLE_SCALE,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  buildRoundedRect,
  clamp,
} from "./constants";
import {
  drawArm,
  drawSeatedHead,
  drawSeatedTail,
  drawSeatedTorso,
} from "./draw-cat";
import { drawHandoverCat } from "./draw-handover";
import { drawKeyboard, drawMouse } from "./draw-peripherals";
import { blendSeatedPose } from "./handover";
import { isWheelCode } from "./keymap";
import { effectiveScale, sceneToStage } from "./projection";
import type { HandoverCatState, HandoverFrame, PoseState } from "./types";

// Ground shadow radial ellipse
function drawGroundShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, `rgba(25, 23, 27, ${alpha})`);
  grad.addColorStop(1, "rgba(25, 23, 27, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Floating key/mouse bubbles drawn in logical stage coordinates after `ctx.restore()`,
// scaled solely by `bubbleScale` (0.5–2.0) and never multiplied by pet `scale`.
function drawBubbles(
  ctx: CanvasRenderingContext2D,
  pose: PoseState,
  userScale: number,
  rawBubbleScale: number,
  nowMs: number,
): void {
  if (pose.bubbles.length === 0) return;

  const bubbleScale =
    typeof rawBubbleScale === "number" && Number.isFinite(rawBubbleScale)
      ? clamp(rawBubbleScale, MIN_BUBBLE_SCALE, MAX_BUBBLE_SCALE)
      : 1;
  const baseH = 25;
  const shadowOffsetY = 3;
  const strokeHalf = 0.75;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.font = "600 14px -apple-system, 'Segoe UI', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const bubble of pose.bubbles) {
    const t = Math.max(0, (nowMs - bubble.atMs) / 1000);
    const lifeSec =
      (isWheelCode(bubble.code) ? BUBBLE_WHEEL_TTL_MS : BUBBLE_KEY_TTL_MS) / 1000;
    const alpha = Math.min(1, t * 10) * Math.min(1, (lifeSec - t) * 3);
    if (alpha <= 0.005) continue;

    // Measure base pill size at 1.0x (even width avoids half-pixel shifts under uniform scale)
    const textW = ctx.measureText(bubble.text).width;
    const rawW = Math.max(28, Math.round(textW + 18));
    const baseW = rawW % 2 === 1 ? rawW + 1 : rawW;
    const baseHalfW = baseW * 0.5;

    // Anchor bubble bottom-center above the scaled keycap / paw / mouse in stage space.
    // Anchor point depends only on `userScale`, not on `bubbleScale`.
    const anchor = sceneToStage({ x: bubble.x, y: bubble.y + baseH }, userScale);
    const driftX = Math.sin(bubble.id * 2.4) * t * 9 * BASE_SCALE;
    const driftY = -65 * BASE_SCALE * t;

    const scaledHalfW = (baseHalfW + strokeHalf) * bubbleScale;
    const scaledTopH = (baseH + strokeHalf) * bubbleScale;
    const scaledBottomH = shadowOffsetY * bubbleScale;

    const ax = clamp(
      Math.round(anchor.x + driftX),
      Math.ceil(scaledHalfW) + 4,
      STAGE_WIDTH - Math.ceil(scaledHalfW) - 4,
    );
    const ay = clamp(
      Math.round(anchor.y + driftY),
      Math.ceil(scaledTopH) + 4,
      STAGE_HEIGHT - Math.ceil(scaledBottomH) - 4,
    );

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(ax, ay);
    ctx.scale(bubbleScale, bubbleScale);

    // 3px drop pill shadow `#595459`
    ctx.fillStyle = "#595459";
    ctx.fill(buildRoundedRect(-baseHalfW, -baseH + shadowOffsetY, baseW, baseH, 8));

    // Pill body `#fffdf6` + border `#b0aaab`
    const body = buildRoundedRect(-baseHalfW, -baseH, baseW, baseH, 8);
    ctx.fillStyle = "#fffdf6";
    ctx.fill(body);
    ctx.strokeStyle = "#b0aaab";
    ctx.lineWidth = 1.5;
    ctx.stroke(body);

    // Label `#302d32`
    ctx.fillStyle = "#302d32";
    ctx.fillText(bubble.text, 0, -baseH + 12.5);

    ctx.restore();
  }

  ctx.restore();
}

// Floating sleep "z z" marks
function drawSleepMarks(
  ctx: CanvasRenderingContext2D,
  timeSec: number,
  reducedMotion: boolean,
): void {
  const t = reducedMotion ? 0 : timeSec;
  const alpha = 0.5 + 0.2 * Math.sin(1.5 * t);

  ctx.save();
  ctx.fillStyle = "#6d9475";
  ctx.globalAlpha = alpha;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.font = "600 15px Georgia, serif";
  ctx.fillText("z", 283, 134 + 3 * Math.sin(t));

  ctx.font = "600 10px Georgia, serif";
  ctx.fillText("z", 295, 118 + 3 * Math.sin(t + 1));
  ctx.restore();
}

export class PetCanvasRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly registry: CharacterRegistry;
  private dpr = 1;
  private diagnosticText: string | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    registry: CharacterRegistry = characterRegistry,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Unable to acquire CanvasRenderingContext2D");
    }
    this.ctx = ctx;
    this.registry = registry;
    this.resize();
  }

  get currentDpr(): number {
    return this.dpr;
  }

  setDiagnosticText(text: string | null): void {
    this.diagnosticText = text;
  }

  // Backing store sync with DPR clamped to 2.5
  resize(): { width: number; height: number; dpr: number } {
    this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.round(STAGE_WIDTH * this.dpr);
    const height = Math.round(STAGE_HEIGHT * this.dpr);

    this.canvas.style.width = `${STAGE_WIDTH}px`;
    this.canvas.style.height = `${STAGE_HEIGHT}px`;

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    return { width, height, dpr: this.dpr };
  }

  // Per-frame transform stack and Z-order
  draw(
    pose: PoseState,
    settings: Settings,
    handover: HandoverFrame | null,
    nowMs: number,
  ): void {
    const ctx = this.ctx;
    const bufferScale = this.canvas.width / STAGE_WIDTH;
    const S = effectiveScale(settings.scale);

    // 1. Clear full logical stage (transparent background)
    ctx.setTransform(bufferScale, 0, 0, bufferScale, 0, 0);
    ctx.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    // 2. Apply exact stage pivot transform
    ctx.save();
    ctx.translate(ANCHOR_X, ANCHOR_Y);
    ctx.scale(S, S);
    ctx.translate(-ANCHOR_X, -ANCHOR_Y);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    const inHandover = Boolean(handover && handover.playing);

    // Determine which cat(s) are standing vs seated
    let seatedCat: HandoverCatState | null = null;
    const standingCats: HandoverCatState[] = [];

    if (inHandover && handover) {
      const candidates = [handover.resident, handover.visitor].filter(
        (c): c is HandoverCatState => c !== null,
      );
      for (const cat of candidates) {
        if (cat.stand <= 0.001) {
          seatedCat = cat;
        } else {
          standingCats.push(cat);
        }
      }
      standingCats.sort((a, b) => a.y - b.y);
    }

    // Layer 1: Ground shadows (cat(s) -> keyboard -> mouse)
    if (inHandover && handover) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        handover.leftEdge,
        -480,
        handover.rightEdge - handover.leftEdge,
        1920,
      );
      ctx.clip();
      const shadowCats = [handover.resident, handover.visitor].filter(
        (c): c is HandoverCatState => c !== null,
      );
      for (const cat of shadowCats) {
        const a = cat.alpha !== undefined ? clamp(cat.alpha, 0, 1) : 1;
        if (a > 0.005) {
          drawGroundShadow(ctx, cat.x, cat.y, 75, 6, 0.23 * a);
        }
      }
      ctx.restore();
    } else {
      drawGroundShadow(ctx, 229, 330, 75, 6, 0.23);
    }
    drawGroundShadow(ctx, 257, 382, 140, 7, 0.1);
    drawGroundShadow(ctx, pose.mouse.x - 4, pose.mouse.y + 20, 19, 4.3, 0.2);

    // Layer 2: Standing/walking handover cats (y-sorted, horizontally clipped)
    if (inHandover && handover && standingCats.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        handover.leftEdge,
        -480,
        handover.rightEdge - handover.leftEdge,
        1920,
      );
      ctx.clip();
      for (const cat of standingCats) {
        drawHandoverCat(ctx, this.registry.resolve(cat.breed), cat);
      }
      ctx.restore();
    }

    // Prepare seated pose & resolved CharacterSpec
    const drawSeated = !inHandover || seatedCat !== null;
    const seatedAlpha =
      seatedCat && seatedCat.alpha !== undefined ? clamp(seatedCat.alpha, 0, 1) : 1;
    const seatedChar = this.registry.resolve(seatedCat ? seatedCat.breed : settings.breed);
    const seatedPose = seatedCat ? blendSeatedPose(seatedCat, pose) : pose;

    // Layer 3: Seated tail -> Seated torso & hind paws
    if (drawSeated && seatedAlpha > 0.005) {
      ctx.save();
      if (seatedAlpha < 1) ctx.globalAlpha *= seatedAlpha;
      drawSeatedTail(ctx, seatedChar, seatedPose);
      drawSeatedTorso(ctx, seatedChar, seatedPose);
      ctx.restore();
    }

    // Layer 4: Keyboard
    drawKeyboard(ctx, pose, settings.showKeyLabels, nowMs);

    // Layer 5: Mouse
    drawMouse(ctx, pose, nowMs);

    // Layer 6: Seated left arm -> right arm -> seated head
    if (drawSeated && seatedAlpha > 0.005) {
      ctx.save();
      if (seatedAlpha < 1) ctx.globalAlpha *= seatedAlpha;
      drawArm(ctx, seatedChar, seatedPose, "left");
      drawArm(ctx, seatedChar, seatedPose, "right");
      drawSeatedHead(ctx, seatedChar, seatedPose, settings.reducedMotion);
      ctx.restore();
    }

    // Layer 7: Sleep "z z" (scaled with cat)
    if (!inHandover && pose.sleeping) {
      drawSleepMarks(ctx, pose.timeSec, settings.reducedMotion);
    }

    ctx.restore();

    // Layer 8: Floating key/mouse bubbles (scaled solely by `bubbleScale` in logical stage space)
    if (
      !inHandover &&
      settings.showKeyBubbles &&
      !pose.privacy &&
      !pose.systemPrivacy &&
      !pose.paused
    ) {
      drawBubbles(ctx, pose, settings.scale, settings.bubbleScale, nowMs);
    }

    // Optional Tauri window-bounds diagnostic text in physical pixel space
    if (this.diagnosticText) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#b3261e";
      ctx.font = `600 ${Math.round(12 * this.dpr)}px sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(this.diagnosticText, 8 * this.dpr, 18 * this.dpr);
      ctx.restore();
    }
  }
}
