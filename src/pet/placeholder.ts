import type { Settings } from "../../shared/types";

export interface PlaceholderViewState {
  settings: Settings;
  lastEventText: string;
}

export function drawPlaceholderPet(
  canvas: HTMLCanvasElement,
  state: PlaceholderViewState,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.max(window.devicePixelRatio || 1, 1);
  const cssWidth = canvas.clientWidth || 360;
  const cssHeight = canvas.clientHeight || 260;

  if (canvas.width !== Math.round(cssWidth * dpr) || canvas.height !== Math.round(cssHeight * dpr)) {
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  // Clean-room M0 placeholder rectangle representing the pet stage bounds.
  const boxW = 220;
  const boxH = 140;
  const x = Math.round((cssWidth - boxW) / 2);
  const y = Math.round((cssHeight - boxH) / 2);

  ctx.fillStyle = "rgba(24, 30, 42, 0.82)";
  ctx.strokeStyle = state.settings.paused ? "#f59e0b" : "#38bdf8";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.rect(x, y, boxW, boxH);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.font = "600 15px 'Segoe UI', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Clack Clack (M0)", cssWidth / 2, y + 36);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "12px 'Segoe UI', system-ui, sans-serif";
  ctx.fillText(
    `breed: ${state.settings.breed} · scale: ${state.settings.scale.toFixed(2)}`,
    cssWidth / 2,
    y + 64,
  );
  ctx.fillText(
    state.settings.paused ? "status: paused" : "status: active (drag / right-click)",
    cssWidth / 2,
    y + 88,
  );

  if (state.lastEventText) {
    ctx.fillStyle = "#38bdf8";
    ctx.fillText(state.lastEventText, cssWidth / 2, y + 116);
  }

  ctx.restore();
}
