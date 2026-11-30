import "./style.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { diagNote, isTauriRuntime } from "../shared/ipc";
import { mountSettingsPanel } from "../shared/settings-panel";

async function hideOrCloseSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const win = getCurrentWindow();
  try {
    await win.hide();
  } catch (hideErr) {
    await diagNote(`settings window hide failed: ${String(hideErr)}`);
    try {
      await win.close();
    } catch (closeErr) {
      await diagNote(`settings window close fallback failed: ${String(closeErr)}`);
    }
  }
}

async function bootstrap(): Promise<void> {
  const root = document.querySelector<HTMLElement>("#settings-app");
  if (!root) return;

  const handle = await mountSettingsPanel(root, {
    isWindow: true,
    onClose: () => {
      void hideOrCloseSettingsWindow();
    },
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      void hideOrCloseSettingsWindow();
    }
  });

  window.addEventListener("beforeunload", () => {
    handle.dispose();
  });

  await diagNote("settings window bootstrapped (M3)");
}

void bootstrap();
