import { type CompileState, useCompileStore } from "@/store/compile";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { isPreviewWindowState, type PreviewWindowState, type PreviewWindowStateInput } from "@/lib/preview-window";

function checkpointIdentity(checkpoint: CompileSuccessCheckpoint): PreviewWindowStateInput["identity"] {
  return {
    projectId: checkpoint.projectId,
    mainDocument: checkpoint.mainDocument,
    projectRevision: checkpoint.projectRevision,
    requestGeneration: checkpoint.requestGeneration,
  };
}

function sameIdentity(left: PreviewWindowStateInput["identity"], right: PreviewWindowStateInput["identity"]): boolean {
  return (
    left.projectId === right.projectId &&
    left.mainDocument === right.mainDocument &&
    left.projectRevision === right.projectRevision &&
    left.requestGeneration === right.requestGeneration
  );
}

export function previewWindowState(
  status: CompileState["status"],
  identity: CompileState["lastAttemptIdentity"],
  checkpoint: CompileSuccessCheckpoint | null,
  message: string | null,
): PreviewWindowStateInput | undefined {
  const note = message ? { message } : {};
  if (status === "success") {
    if (!checkpoint) return undefined;
    const own = checkpointIdentity(checkpoint);
    const reused = identity && !sameIdentity(identity, own) ? { attempt: identity } : {};
    return { identity: own, status, checkpoint, ...reused, ...note };
  }
  const resolved = identity ?? (checkpoint ? checkpointIdentity(checkpoint) : null);
  if (!resolved) return undefined;
  return { identity: resolved, status: status === "idle" ? "not_run" : status, checkpoint: null, ...note };
}

export function mainPreviewWindowState(): PreviewWindowStateInput | undefined {
  const compile = useCompileStore.getState();
  return previewWindowState(compile.status, compile.lastAttemptIdentity, compile.lastCompileCheckpoint, compile.failureReason);
}

export function previewStateKey(state: PreviewWindowState): string {
  return JSON.stringify({
    identity: state.identity,
    status: state.status,
    outputRevision: state.checkpoint?.outputRevision ?? null,
    outputId: state.checkpoint?.outputId ?? null,
  });
}

const STATUS_RANK: Record<PreviewWindowState["status"], number> = {
  not_run: 0,
  compiling: 1,
  error: 2,
  unavailable: 2,
  success: 3,
};

function supersedes(candidate: PreviewWindowState, current: PreviewWindowState | null): boolean {
  if (!current || current.identity.projectId !== candidate.identity.projectId) return true;
  const next = candidate.attempt ?? candidate.identity;
  const shown = current.attempt ?? current.identity;
  if (next.projectRevision < shown.projectRevision) return false;
  if (candidate.status === "success" && candidate.checkpoint) {
    return (
      !current.checkpoint ||
      next.projectRevision > shown.projectRevision ||
      candidate.checkpoint.outputRevision >= current.checkpoint.outputRevision
    );
  }
  if (next.requestGeneration !== shown.requestGeneration) {
    return next.requestGeneration > shown.requestGeneration;
  }
  if ((candidate.checkpoint?.outputRevision ?? 0) < (current.checkpoint?.outputRevision ?? 0)) return false;
  return STATUS_RANK[candidate.status] >= STATUS_RANK[current.status];
}

export interface PreviewWindowShown {
  projectId: string;
  state: PreviewWindowState | null;
  displayed: CompileSuccessCheckpoint | null;
  projectStateRevision: number;
}

export function acceptPreviewState(candidate: unknown, shown: PreviewWindowShown): PreviewWindowState | null {
  if (!isPreviewWindowState(candidate) || candidate.projectStateRevision < shown.projectStateRevision) return null;
  const sameProject = candidate.identity.projectId === shown.projectId;
  const current = sameProject ? shown.state : null;
  const displayed = sameProject ? shown.displayed : null;
  if (candidate.status === "success" && candidate.checkpoint && displayed && candidate.checkpoint.outputRevision < displayed.outputRevision) {
    return null;
  }
  return supersedes(candidate, current) ? candidate : null;
}
