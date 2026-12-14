import { isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { i18n } from "@/i18n";
import { logError } from "@/lib/log";

export const LOG_VIEW = "log";
export const LOG_WINDOW_LABEL = "app-log";

export async function openLogWindow(): Promise<void> {
  if (!isTauri()) return;
  const existing = await WebviewWindow.getByLabel(LOG_WINDOW_LABEL);
  if (existing) {
    await existing.setFocus();
    return;
  }
  const window = new WebviewWindow(LOG_WINDOW_LABEL, {
    url: `index.html?view=${LOG_VIEW}`,
    title: i18n.t(($) => $.settings.logs.windowTitle),
    width: 960,
    height: 680,
    minWidth: 480,
    minHeight: 320,
    resizable: true,
    center: true,
    focus: true,
  });
  void window.once("tauri://error", (event) => {
    void logError("open the app log window", event.payload);
  });
}
