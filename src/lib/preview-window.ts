import { availableMonitors } from "@tauri-apps/api/window";
import { usePreviewDetachedStore, setPreviewDetached, wantsDetachedPreview } from "@/store/preview-detached";
import { geometryOnScreen, readPreviewGeometry } from "@/lib/preview-geometry";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { i18n } from "@/i18n";
import { isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import {
  isCompileSuccessCheckpoint,
  type CompileSuccessCheckpoint,
} from "@/lib/compile-checkpoint";
import type { CompileRequestIdentity } from "@/store/compile";
import { currentProjectStateRevision } from "@/lib/project-state-revision";
import { logError } from "@/lib/log";
import { childWindowLabel, ownerWindowLabel } from "@/lib/child-windows";

let trackedPreview: WebviewWindow | null = null;
let trackedProject: string | null = null;
let projectGeneration = 0;

function trackPreview(preview: WebviewWindow, projectId: string, created: boolean) {
  trackedPreview = preview;
  trackedProject = projectId;
  const markOpen = () => {
    if (trackedPreview === preview) setPreviewDetached(projectId, true);
  };
  if (created) markOpen();
  else void preview.once("tauri://created", markOpen);
  void preview.once("tauri://destroyed", () => {
    if (trackedPreview !== preview) return;
    trackedPreview = null;
    trackedProject = null;
    setPreviewDetached(projectId, false);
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
  if (existing) await existing.destroy();
  if (generation === projectGeneration && projectId && wantsDetachedPreview(projectId)) {
    await openPreviewWindow(projectId, title);
  }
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

function stampProjectStateRevision(
  state: PreviewWindowStateInput,
): PreviewWindowState {
  return {
    ...state,
    projectStateRevision:
      state.projectStateRevision ?? currentProjectStateRevision(),
  };
}

export async function openPreviewWindow(
  projectId: string,
  title: string,
  initialState?: PreviewWindowStateInput,
): Promise<void> {
  if (!isTauri()) return;
  const generation = projectGeneration;
  const stampedState = initialState
    ? stampProjectStateRevision(initialState)
    : undefined;
  const owner = ownerWindowLabel();
  const label = childWindowLabel("preview", owner);
  const existing = await WebviewWindow.getByLabel(label);
  if (generation !== projectGeneration) return;
  if (existing) {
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
  const preview = new WebviewWindow(label, {
    url: `index.html?${query.toString()}`,
    title: i18n.t(($) => $.shell.windows.preview, { title: title || "Oleafly" }),
    width: geometry?.width ?? 720,
    height: geometry?.height ?? 960,
    ...(onScreen && geometry ? { x: geometry.x, y: geometry.y } : {}),
    resizable: true,
    center: !onScreen,
    focus: true,
  });
  trackPreview(preview, projectId, false);
  void preview.once("tauri://error", (event) => {
    void logError("preview-window", event.payload);
  });
}

export function refreshPreviewWindow(state?: PreviewWindowStateInput): void {
  if (!isTauri()) return;
  void emitTo(
    childWindowLabel("preview"),
    "preview:refresh",
    state ? stampProjectStateRevision(state) : undefined,
  ).catch(() => {});
}
