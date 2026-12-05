import { isTauri } from "@tauri-apps/api/core";
import { listen, type EventCallback, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const MAIN_WINDOW = "main";
const EXTRA_WINDOW = /^project-\d+$/;
let appRunId: string | null = null;

export function rememberAppRun(run: string | null | undefined): void {
  appRunId = run ?? null;
}

export function appRun(): string | null {
  return appRunId;
}

export function isProjectWindowLabel(label: string): boolean {
  return label === MAIN_WINDOW || EXTRA_WINDOW.test(label);
}

export function currentWindowLabel(): string | null {
  if (!isTauri()) return null;
  try {
    return getCurrentWindow().label;
  } catch {
    return null;
  }
}

export function inProjectWindow(): boolean {
  const label = currentWindowLabel();
  return label === null || isProjectWindowLabel(label);
}

export function listenHere<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  const label = currentWindowLabel();
  if (label === null) return listen<T>(event, handler);
  return listen<T>(event, handler, { target: { kind: "WebviewWindow", label } });
}
