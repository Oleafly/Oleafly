import { availableMonitors } from "@tauri-apps/api/window";
import { usePreviewDetachedStore, setPreviewDetached, wantsDetachedPreview } from "@/store/preview-detached";
import { geometryOnScreen, readPreviewGeometry } from "@/lib/preview-geometry";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { i18n } from "@/i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import {
  isCompileSuccessCheckpoint,
  type CompileSuccessCheckpoint,
} from "@/lib/compile-checkpoint";
import type { CompileRequestIdentity } from "@/store/compile";
import { stampProjectStateRevision } from "@/lib/preview-refresh";
import { logError } from "@/lib/log";
import { childWindowLabel, ownerWindowLabel } from "@/lib/child-windows";
import { listenHere } from "@/lib/window-events";

export const CHILD_WINDOW_CLOSING = "child-window:closing";

let trackedPreview: WebviewWindow | null = null;
let trackedProject: string | null = null;
let projectGeneration = 0;
let opening: Promise<void> = Promise.resolve();
let closingFollowed = false;

function forgetPreview(): void {
  const projectId = trackedProject;
  trackedPreview = null;
  trackedProject = null;
  if (projectId !== null) setPreviewDetached(projectId, false);
}

function followClosing(): void {
  if (closingFollowed) return;
  closingFollowed = true;
  void listenHere<string>(CHILD_WINDOW_CLOSING, ({ payload }) => {
    if (trackedPreview !== null && payload === childWindowLabel("preview")) forgetPreview();
  }).catch((error: unknown) => {
    closingFollowed = false;
    void logError("follow the detached PDF window closing", error);
  });
}

function trackPreview(preview: WebviewWindow, projectId: string, created: boolean) {
  followClosing();
  trackedPreview = preview;
  trackedProject = projectId;
  const markOpen = () => {
    if (trackedPreview === preview) setPreviewDetached(projectId, true);
  };
  if (created) markOpen();
  else void preview.once("tauri://created", markOpen);
  void preview.once("tauri://destroyed", () => {
    if (trackedPreview === preview) forgetPreview();
  });
}

export async function restorePreviewWindow(projectId: string | null, title: string): Promise<void> {
  if (!isTauri()) return;
  const generation = ++projectGeneration;
  if (projectId !== null && trackedProject === projectId) return;
  const existing = await WebviewWindow.getByLabel(childWindowLabel("preview"));
  if (generation !== projectGeneration) return;
  if (projectId !== null && trackedProject === projectId) return;
  trackedPreview = null;
  trackedProject = null;
  usePreviewDetachedStore.setState({ projectId: null });
  const wanted = projectId !== null && wantsDetachedPreview(projectId);
  if (existing && !wanted) await existing.close();
  if (generation === projectGeneration && projectId && wanted) {
    await openPreviewWindow(projectId, title).catch((error: unknown) => logError("reopen the detached PDF window", error));
  }
}

type ChildState = "open" | "parked" | "closed";

async function settledPreview(label: string): Promise<{ state: ChildState; preview: WebviewWindow | null }> {
  const state = await invoke<ChildState>("child_window_settle", { label });
  return { state, preview: state === "closed" ? null : await WebviewWindow.getByLabel(label) };
}

export async function reattachPreviewWindow(): Promise<void> {
  const preview = await WebviewWindow.getByLabel(childWindowLabel("preview"));
  if (preview) await preview.close();
}

export type PreviewCompileStatus =
  | "not_run"
  | "compiling"
  | "success"
  | "error"
  | "unavailable";

export interface PreviewWindowState {
  projectStateRevision: number;
  identity: CompileRequestIdentity;
  attempt?: CompileRequestIdentity;
  status: PreviewCompileStatus;
  checkpoint: CompileSuccessCheckpoint | null;
  message?: string;
}

export type PreviewWindowStateInput = Omit<
  PreviewWindowState,
  "projectStateRevision"
> & {
  projectStateRevision?: number;
};

const PREVIEW_COMPILE_STATUSES = new Set<PreviewCompileStatus>([
  "not_run",
  "compiling",
  "success",
  "error",
  "unavailable",
]);

function isCompileRequestIdentity(
  value: unknown,
): value is CompileRequestIdentity {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CompileRequestIdentity>;
  return (
    typeof candidate.projectId === "string" &&
    candidate.projectId.length > 0 &&
    typeof candidate.mainDocument === "string" &&
    candidate.mainDocument.length > 0 &&
    typeof candidate.projectRevision === "number" &&
    Number.isSafeInteger(candidate.projectRevision) &&
    candidate.projectRevision >= 0 &&
    typeof candidate.requestGeneration === "number" &&
    Number.isSafeInteger(candidate.requestGeneration) &&
    candidate.requestGeneration >= 0
  );
}

export function isPreviewWindowState(
  value: unknown,
): value is PreviewWindowState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PreviewWindowState>;
  if (
    typeof candidate.projectStateRevision !== "number" ||
    !Number.isSafeInteger(candidate.projectStateRevision) ||
    candidate.projectStateRevision < 0 ||
    !isCompileRequestIdentity(candidate.identity) ||
    typeof candidate.status !== "string" ||
    !PREVIEW_COMPILE_STATUSES.has(
      candidate.status as PreviewCompileStatus,
    ) ||
    !(
      candidate.checkpoint === null ||
      isCompileSuccessCheckpoint(candidate.checkpoint)
    ) ||
    !(
      candidate.message === undefined ||
      (typeof candidate.message === "string" &&
        candidate.message.length <= 4_096)
    ) ||
    !(
      candidate.attempt === undefined ||
      (isCompileRequestIdentity(candidate.attempt) &&
        candidate.attempt.projectId === candidate.identity.projectId)
    )
  ) {
    return false;
  }

  const checkpoint = candidate.checkpoint;
  const exactCheckpoint =
    checkpoint !== null &&
    checkpoint.projectId === candidate.identity.projectId &&
    checkpoint.mainDocument === candidate.identity.mainDocument &&
    checkpoint.projectRevision ===
      candidate.identity.projectRevision &&
    checkpoint.requestGeneration ===
      candidate.identity.requestGeneration;
  return candidate.status === "success"
    ? exactCheckpoint
    : checkpoint === null || exactCheckpoint;
}

export function openPreviewWindow(
  projectId: string,
  title: string,
  initialState?: PreviewWindowStateInput,
): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  const generation = projectGeneration;
  const run = opening.then(() => openPreviewWindowNow(projectId, title, generation, initialState));
  opening = run.catch(() => {});
  return run;
}

async function openPreviewWindowNow(
  projectId: string,
  title: string,
  generation: number,
  initialState?: PreviewWindowStateInput,
): Promise<void> {
  const stampedState = initialState
    ? stampProjectStateRevision(initialState)
    : undefined;
  const owner = ownerWindowLabel();
  const label = childWindowLabel("preview", owner);
  const { state, preview: existing } = await settledPreview(label);
  if (generation !== projectGeneration) return;
  if (existing && state === "open") {
    await emitTo(label, "preview:project", { projectId });
    if (stampedState) await emitTo(label, "preview:refresh", stampedState);
    if (trackedProject !== projectId) trackPreview(existing, projectId, true);
    await existing.setFocus();
    return;
  }
  const query = new URLSearchParams({
    view: "preview",
    project: projectId,
    owner,
  });
  if (stampedState) {
    query.set("state", JSON.stringify(stampedState));
  }
  const geometry = readPreviewGeometry(projectId);
  const monitors = geometry ? await availableMonitors().catch(() => []) : [];
  if (generation !== projectGeneration) return;
  const onScreen = geometry && geometryOnScreen(geometry, monitors);
  const windowTitle = i18n.t(($) => $.shell.windows.preview, { title: title || "Oleafly" });
  if (existing && state === "parked") {
    const reopened = await invoke<boolean>("preview_window_reopen", {
      query: query.toString(),
      title: windowTitle,
      placement: onScreen ? geometry : null,
    });
    if (generation !== projectGeneration) return;
    if (reopened) {
      trackPreview(existing, projectId, true);
      return;
    }
  }
  const preview = new WebviewWindow(label, {
    url: `index.html?${query.toString()}`,
    title: windowTitle,
    width: geometry?.width ?? 720,
    height: geometry?.height ?? 960,
    ...(onScreen && geometry ? { x: geometry.x, y: geometry.y } : {}),
    resizable: true,
    center: !onScreen,
    focus: true,
    acceptFirstMouse: true,
    titleBarStyle: "overlay",
    hiddenTitle: true,
  });
  trackPreview(preview, projectId, false);
  void preview.once("tauri://error", (event) => {
    void logError("preview-window", event.payload);
  });
}

export { refreshPreviewWindow } from "@/lib/preview-refresh";
