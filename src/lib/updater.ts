import { i18n } from "@/i18n";
import { check, type DownloadEvent, type Update } from "@tauri-apps/plugin-updater";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { logError, logWarning } from "@/lib/log";
import { type UpdateRoute, useUpdatesStore } from "@/store/updates";

const UPDATE_WINDOW_LABEL = "update";

// Talks to the GitHub Releases `latest.json` (configured in tauri.conf.json),
// verifies the download's minisign signature against the embedded public
// key, installs, and restarts.
//
// The prompt is fully in-app: the startup check records its result in the
// updates store (for the About indicator) and, when an update exists, opens
// a dedicated frameless window (`UpdateWindow`) rather than a native OS
// dialog.
//
// The updater only exists in a bundled desktop app; in the browser dev
// server (`isTauri()` is false) every entry point is a no-op so nothing
// throws.

let inFlight: Promise<Update | null> | null = null;
let checking: Promise<Update | null> | null = null;

let routeRequest: Promise<UpdateRoute> | null = null;

export function updateRoute(): Promise<UpdateRoute> {
  const known = useUpdatesStore.getState().route;
  if (known) return Promise.resolve(known);
  if (!isTauri()) return Promise.resolve("inPlace");
  routeRequest ??= invoke<UpdateRoute>("update_route")
    .then((route) => {
      const resolved: UpdateRoute = route === "flatpak" || route === "releasePage" ? route : "inPlace";
      useUpdatesStore.getState().setRoute(resolved);
      return resolved;
    })
    .catch((): UpdateRoute => "inPlace")
    .finally(() => { routeRequest = null; });
  return routeRequest;
}

export const openSoftwareCenter = () => invoke<void>("open_software_center");

export async function findUpdate(): Promise<Update | null> {
  if (!isTauri()) return null;
  const route = useUpdatesStore.getState().route ?? (await updateRoute());
  if (route === "flatpak") return null;
  checking ??= check({ timeout: 15000 }).then((update) => update ?? null).finally(() => { checking = null; });
  return checking;
}

const UNREACHABLE = /error (?:sending request|decoding response body)/u;

export function logCheckFailure(error: unknown): Promise<void> {
  const unreachable = UNREACHABLE.test(String(error));
  return (unreachable ? logWarning : logError)("updater", error);
}

export async function installUpdate(
  update: Update,
  onProgress?: (percent: number) => void,
): Promise<void> {
  let total = 0;
  let downloaded = 0;
  const channel = new Channel<DownloadEvent>();
  channel.onmessage = (event) => {
    switch (event.event) {
      case "Started":
        total = event.data.contentLength ?? 0;
        downloaded = 0;
        onProgress?.(0);
        break;
      case "Progress":
        downloaded += event.data.chunkLength;
        if (total > 0) onProgress?.(Math.min(100, Math.round((downloaded / total) * 100)));
        break;
    }
  };
  let rid: number;
  try {
    rid = await invoke<number>("download_update", { rid: update.rid, onEvent: channel });
  } finally {
    channel.onmessage = () => {};
  }
  onProgress?.(100);
  await invoke("install_update", { rid });
}

export async function runUpdateCheck({ rethrow = false }: { rethrow?: boolean } = {}): Promise<Update | null> {
  inFlight ??= (async () => {
    const store = useUpdatesStore.getState();
    try {
      const update = await findUpdate();
      if (update) store.setAvailable(update);
      else store.setUpToDate();
      return update;
    } catch (error) {
      store.setFailed();
      void logCheckFailure(error).catch(() => {});
      throw error;
    }
  })().finally(() => { inFlight = null; });
  try {
    return await inFlight;
  } catch (error) {
    if (rethrow) throw error;
    return null;
  }
}

export async function openUpdateWindow(opts: { manual?: boolean } = {}): Promise<void> {
  if (!isTauri()) return;
  const existing = await WebviewWindow.getByLabel(UPDATE_WINDOW_LABEL);
  if (existing) {
    await existing.setFocus();
    return;
  }
  const window = new WebviewWindow(UPDATE_WINDOW_LABEL, {
    url: `index.html?view=update${opts.manual ? "&manual=1" : ""}`,
    title: i18n.t(($) => $.shell.windows.update),
    width: 600,
    height: 520,
    resizable: false,
    center: true,
    decorations: false,
    // Transparent so the webview's rounded card defines the window shape
    // (macOS draws its shadow around the opaque rounded content).
    transparent: true,
    focus: true,
  });
  void window.once("tauri://error", (event) => {
    void logError("updater", event.payload);
  });
}

export function checkForUpdatesOnStartup(): void {
  if (import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === "1") return;
  void (async () => {
    if ((await updateRoute()) === "flatpak") return;
    const update = await runUpdateCheck();
    if (update) await openUpdateWindow();
  })();
}
