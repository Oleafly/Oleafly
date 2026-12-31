import { isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { describeError } from "@/lib/app-error";
import { childWindowLabel } from "@/lib/child-windows";
import { logError } from "@/lib/log";
import { followModalLayers } from "@/lib/preview-cover";
import { PREVIEW_COMMAND_EVENT, previewEnvelope, sendToMain } from "@/lib/preview-protocol";
import { refuseOtherProtocol, replyToPreview } from "@/lib/preview-requests";
import { listenHere } from "@/lib/window-events";
import { useFilesStore } from "@/store/files";
import { useAiReviewRun } from "@/features/pdf-review/ai-review-run";
import { mainPreviewWindowState } from "@/lib/preview-state";
import { currentProjectStateRevision } from "@/lib/project-state-revision";
import { useCompileStore } from "@/store/compile";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { logPayload, type SentLog } from "@/lib/preview-workspace-payload";
import {
  followMainPreviewWorkspace,
  mainPreviewWorkspace,
  type PreviewWorkspace,
  type PreviewWorkspaceCommand,
} from "@/store/preview-workspace";
import { useStopOnErrorStore } from "@/store/stop-on-error";
import { activeTypstVariant, useTypstVariantStore } from "@/store/typst-variant";

const FOREIGN = ["annotations:", "review:"];

export function sendPreviewCommand(projectId: string, command: PreviewWorkspaceCommand): Promise<void> {
  return sendToMain(projectId, command);
}

function sameValue(left: unknown, right: unknown, depth: number): boolean {
  if (Object.is(left, right)) return true;
  if (depth === 0 || typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) =>
    sameValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key], depth - 1),
  );
}

export function keepUnchanged(previous: PreviewWorkspace | null, next: PreviewWorkspace | null): PreviewWorkspace | null {
  if (!previous || !next) return next;
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  const kept = { ...next } as Record<string, unknown>;
  for (const key of Object.keys(next)) {
    const before = (previous as unknown as Record<string, unknown>)[key];
    if (sameValue(before, kept[key], 4)) kept[key] = before;
    else changed = true;
  }
  return changed ? (kept as unknown as PreviewWorkspace) : previous;
}

function windowWorkspace(): PreviewWorkspace | null {
  const workspace = mainPreviewWorkspace();
  if (!workspace) return null;
  const { projectId, engine } = workspace;
  const compile = useCompileStore.getState();
  const state = mainPreviewWindowState();
  const review = useAiReviewRun.getState();
  const reviewed = review.projectId === projectId;
  return {
    ...workspace,
    compileRevision: compile.lastCompileCheckpoint?.outputRevision ?? 0,
    checkSyntaxBeforeCompile: compile.checkSyntaxBeforeCompile,
    stopOnFirstError: useStopOnErrorStore.getState().selections[projectId] ?? null,
    stopOnErrorByDefault: compile.stopOnFirstError,
    systemTexLocked: folderIsRestricted(useFolderAccessStore.getState(), projectId),
    typstVariant: activeTypstVariant(projectId, engine),
    livePreview: compile.livePreview,
    previewState:
      state?.identity.projectId === projectId ? { ...state, projectStateRevision: currentProjectStateRevision() } : undefined,
    aiReview: reviewed ? review.status : null,
    aiReviewDone: reviewed ? review.done : null,
  };
}

function urgent(last: PreviewWorkspace | null, next: PreviewWorkspace): boolean {
  return last !== null && (last.status !== next.status || last.checkpoint !== next.checkpoint || last.projectId !== next.projectId);
}

export async function startPreviewWorkspaceBridge(): Promise<() => void> {
  if (!isTauri()) return () => {};
  const preview = childWindowLabel("preview");
  let last: PreviewWorkspace | null = null;
  let sentLog: SentLog | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let forced = false;
  const publish = (force: boolean) => {
    clearTimeout(timer);
    timer = undefined;
    forced = false;
    const projectId = useFilesStore.getState().projectId;
    if (!projectId || usePreviewDetachedStore.getState().projectId !== projectId) return;
    const workspace = keepUnchanged(last, windowWorkspace());
    if (!workspace || (!force && workspace === last)) return;
    last = workspace;
    const { log, ...rest } = workspace;
    const { wire, sent } = logPayload(log, sentLog, force);
    sentLog = sent;
    void emitTo(preview, "preview:workspace", { ...previewEnvelope(projectId), ...rest, ...wire }).catch(() => {});
  };
  const schedule = () => {
    const projectId = useFilesStore.getState().projectId;
    if (!projectId || usePreviewDetachedStore.getState().projectId !== projectId) return;
    const next = windowWorkspace();
    if (next && !forced && urgent(last, next)) {
      publish(false);
      return;
    }
    timer ??= setTimeout(() => publish(forced), 100);
  };
  const offRequest = await listenHere<PreviewWorkspaceCommand & { v?: number; projectId?: string; id?: string }>(PREVIEW_COMMAND_EVENT, ({ payload }) => {
    const projectId = payload?.projectId;
    if (!projectId || projectId !== useFilesStore.getState().projectId || typeof payload.action !== "string") return;
    if (refuseOtherProtocol(payload)) {
      publish(true);
      return;
    }
    if (payload.action.startsWith("annotations:")) {
      void import("@/features/pdf-annotations/bridge")
        .then(({ answerAnnotations }) => answerAnnotations(projectId, payload))
        .catch((error: unknown) => logError(`preview command ${payload.action}`, error));
      return;
    }
    if (FOREIGN.some((prefix) => payload.action.startsWith(prefix))) return;
    if (payload.action === "ready") publish(true);
    void import("@/lib/preview-commands")
      .then(({ runPreviewCommand }) => runPreviewCommand(projectId, payload, true))
      .then(
        (value) => (payload.id ? replyToPreview(projectId, { id: payload.id, ok: true, value }) : undefined),
        (error: unknown) =>
          payload.id ? replyToPreview(projectId, { id: payload.id, ok: false, error: describeError(error) }) : undefined,
      );
  });
  const offModel = followMainPreviewWorkspace(schedule);
  const offExtras = [useAiReviewRun, useFolderAccessStore, useTypstVariantStore, useStopOnErrorStore].map((store) =>
    (store as { subscribe: (listener: () => void) => () => void }).subscribe(schedule),
  );
  const offDetached = usePreviewDetachedStore.subscribe(() => {
    forced = true;
    schedule();
  });
  const offCover = followModalLayers();
  publish(true);
  return () => {
    offCover();
    offRequest();
    offModel();
    for (const off of offExtras) off();
    offDetached();
    clearTimeout(timer);
  };
}
