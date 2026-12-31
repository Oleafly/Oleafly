import type { PreviewWorkspace } from "@/store/preview-workspace";

const WORKSPACE_DEFAULTS: Omit<PreviewWorkspace, "projectId" | "engine" | "status" | "log" | "errors"> = {
  projectName: "",
  projectKind: "",
  projectLoading: false,
  engineLoaded: false,
  mainDoc: "",
  compileTarget: "",
  noMainDocument: false,
  phase: "idle",
  logCleared: false,
  diagnostics: null,
  compileTimeMs: null,
  failureReason: null,
  lastAttemptIdentity: null,
  checkpoint: null,
  checkpointCurrent: false,
  syncTex: false,
  hasPdf: false,
  compileRevision: 0,
  autoCompile: false,
  compileMode: "normal",
  checkSyntaxBeforeCompile: true,
  stopOnFirstError: null,
  stopOnErrorByDefault: false,
  systemTexLocked: false,
  typstVariant: null,
  htmlOutput: null,
  pageSavable: false,
  canCompose: false,
  aiReview: null,
  aiReviewDone: null,
  offer: null,
  analysis: { readiness: "not_run", languageReason: "", status: "not_run", reason: "", reasonKey: null, revision: 0 },
  fontPacks: null,
};

export interface PreviewLogWire {
  logRevision: number;
  log?: string;
  logFrom?: number;
  logAppend?: string;
}

export interface SentLog {
  revision: number;
  text: string;
}

export function logPayload(log: string, sent: SentLog | null, whole: boolean): { wire: PreviewLogWire; sent: SentLog } {
  if (!whole && sent && log.startsWith(sent.text)) {
    return {
      wire: { logRevision: sent.revision, logFrom: sent.text.length, logAppend: log.slice(sent.text.length) },
      sent: { revision: sent.revision, text: log },
    };
  }
  const revision = (sent?.revision ?? 0) + 1;
  return { wire: { logRevision: revision, log }, sent: { revision, text: log } };
}

function joinLog(
  payload: Partial<PreviewWorkspace & PreviewLogWire>,
  held: SentLog | null,
): { log: string; held: SentLog | null; gap: boolean } {
  if (typeof payload.log === "string") {
    return { log: payload.log, held: { revision: payload.logRevision ?? 0, text: payload.log }, gap: false };
  }
  if (
    typeof payload.logAppend === "string" &&
    held !== null &&
    payload.logRevision === held.revision &&
    payload.logFrom === held.text.length
  ) {
    const text = held.text + payload.logAppend;
    return { log: text, held: { revision: held.revision, text }, gap: false };
  }
  return { log: held?.text ?? "", held, gap: true };
}

export function previewWorkspaceOf(payload: Partial<PreviewWorkspace> | null | undefined, projectId: string): PreviewWorkspace | null {
  if (
    payload?.projectId !== projectId ||
    typeof payload.log !== "string" ||
    typeof payload.status !== "string" ||
    !Array.isArray(payload.errors) ||
    !payload.engine
  ) {
    return null;
  }
  return { ...WORKSPACE_DEFAULTS, ...payload } as PreviewWorkspace;
}

export function receivedWorkspace(
  payload: Partial<PreviewWorkspace & PreviewLogWire>,
  projectId: string,
  held: SentLog | null,
): { workspace: PreviewWorkspace | null; held: SentLog | null; gap: boolean } {
  const { logRevision: _revision, logFrom: _from, logAppend: _append, ...fields } = payload;
  const joined = joinLog(payload, held);
  return { workspace: previewWorkspaceOf({ ...fields, log: joined.log }, projectId), held: joined.held, gap: joined.gap };
}
