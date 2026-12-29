import type { CompileSourceSnapshot, CompileState } from "@/store/compile";

export const COMPILE_SUCCEEDED_EVENT = "compile:succeeded";
export const COMPILE_CHECKPOINT_VERSION = 1 as const;

export type CompileOutputKind = "standard" | "tagged" | "partial";

export interface CompileSuccessCheckpoint {
  version: typeof COMPILE_CHECKPOINT_VERSION;
  projectId: string;
  mainDocument: string;
  projectRevision: number;
  requestGeneration: number;
  outputKind: CompileOutputKind;
  producerId: string;
  outputRevision: number;
  outputId: string;
  completedAt: number;
}

export interface CompileSucceededEvent {
  projectStateRevision: number;
  checkpoint: CompileSuccessCheckpoint;
}

export interface PartialCompileOutput {
  readonly bytes: Uint8Array;
  readonly checkpoint: CompileSuccessCheckpoint;
  readonly sources: CompileSourceSnapshot | null;
}

type ShownOutput = Pick<CompileState, "partialOutput" | "pdfBytes" | "lastCompileCheckpoint" | "compiledSources">;

export function shownPdfBytes(state: Pick<ShownOutput, "partialOutput" | "pdfBytes">): Uint8Array | null {
  return state.partialOutput?.bytes ?? state.pdfBytes;
}

export function shownCheckpoint(
  state: Pick<ShownOutput, "partialOutput" | "lastCompileCheckpoint">,
): CompileSuccessCheckpoint | null {
  return state.partialOutput?.checkpoint ?? state.lastCompileCheckpoint;
}

export function shownSources(state: Pick<ShownOutput, "partialOutput" | "compiledSources">): CompileSourceSnapshot | null {
  return state.partialOutput ? state.partialOutput.sources : state.compiledSources;
}

export function sameCompileOutput(
  left: CompileSuccessCheckpoint | null,
  right: CompileSuccessCheckpoint | null,
): boolean {
  return (
    left !== null &&
    right !== null &&
    left.projectId === right.projectId &&
    left.mainDocument === right.mainDocument &&
    left.outputRevision === right.outputRevision &&
    left.outputId === right.outputId
  );
}

export function previewIdentity(checkpoint: CompileSuccessCheckpoint | null, bytes: Uint8Array): string {
  if (!checkpoint) {
    return JSON.stringify({
      projectId: "unverified",
      mainDocument: "unknown",
      projectRevision: -1,
      requestGeneration: -1,
      outputRevision: -1,
      byteLength: bytes.byteLength,
    });
  }
  return JSON.stringify({
    projectId: checkpoint.projectId,
    mainDocument: checkpoint.mainDocument,
    projectRevision: checkpoint.projectRevision,
    requestGeneration: checkpoint.requestGeneration,
    outputRevision: checkpoint.outputRevision,
    outputId: checkpoint.outputId,
  });
}

interface CreateCompileSuccessCheckpointInput {
  projectId: string;
  mainDocument: string;
  projectRevision?: number;
  requestGeneration?: number;
  outputKind: CompileOutputKind;
  producerId: string;
  outputRevision: number;
  outputId: string;
  previousCompletedAt: number | null;
  now?: number;
}

export function nextSuccessfulCompileTimestamp(
  previous: number | null,
  candidate = Date.now(),
): number {
  const finiteCandidate = Number.isFinite(candidate)
    ? Math.max(0, Math.trunc(candidate))
    : 0;
  return Math.max(finiteCandidate, (previous ?? 0) + 1);
}

export function createCompileSuccessCheckpoint({
  projectId,
  mainDocument,
  projectRevision = 0,
  requestGeneration = 0,
  outputKind,
  producerId,
  outputRevision,
  outputId,
  previousCompletedAt,
  now,
}: CreateCompileSuccessCheckpointInput): CompileSuccessCheckpoint {
  return {
    version: COMPILE_CHECKPOINT_VERSION,
    projectId,
    mainDocument,
    projectRevision,
    requestGeneration,
    outputKind,
    producerId,
    outputRevision,
    outputId,
    completedAt: nextSuccessfulCompileTimestamp(previousCompletedAt, now),
  };
}

export function fingerprintCompileOutput(bytes: Uint8Array): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  const length = bytes.length;
  for (let index = 0; index < length; index++) {
    const byte = bytes[index];
    first = Math.imul(first ^ byte, 0x01000193);
    second = Math.imul(second ^ byte, 0x85ebca6b);
    second = (second << 13) | (second >>> 19);
  }
  return `pdf-v1:${bytes.byteLength}:${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0)
    .toString(16)
    .padStart(8, "0")}`;
}

export function isCompileSuccessCheckpoint(
  value: unknown,
): value is CompileSuccessCheckpoint {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CompileSuccessCheckpoint>;
  return (
    candidate.version === COMPILE_CHECKPOINT_VERSION &&
    typeof candidate.projectId === "string" &&
    candidate.projectId.length > 0 &&
    typeof candidate.mainDocument === "string" &&
    candidate.mainDocument.length > 0 &&
    typeof candidate.projectRevision === "number" &&
    Number.isSafeInteger(candidate.projectRevision) &&
    candidate.projectRevision >= 0 &&
    typeof candidate.requestGeneration === "number" &&
    Number.isSafeInteger(candidate.requestGeneration) &&
    candidate.requestGeneration >= 0 &&
    (candidate.outputKind === "partial"
      ? candidate.outputRevision === 0
      : (candidate.outputKind === "standard" || candidate.outputKind === "tagged") && candidate.outputRevision !== 0) &&
    typeof candidate.producerId === "string" &&
    candidate.producerId.length > 0 &&
    typeof candidate.outputRevision === "number" &&
    Number.isSafeInteger(candidate.outputRevision) &&
    candidate.outputRevision >= 0 &&
    typeof candidate.outputId === "string" &&
    /^pdf-v1:\d+:[0-9a-f]{16}$/u.test(candidate.outputId) &&
    typeof candidate.completedAt === "number" &&
    Number.isSafeInteger(candidate.completedAt) &&
    candidate.completedAt > 0
  );
}

export function isCompileSucceededEvent(
  value: unknown,
): value is CompileSucceededEvent {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<CompileSucceededEvent>;
  return (
    typeof candidate.projectStateRevision === "number" &&
    Number.isSafeInteger(candidate.projectStateRevision) &&
    candidate.projectStateRevision >= 0 &&
    isCompileSuccessCheckpoint(candidate.checkpoint) &&
    candidate.checkpoint.outputKind !== "partial"
  );
}

export function isNewerCompileCheckpoint(
  candidate: CompileSuccessCheckpoint,
  current: CompileSuccessCheckpoint | null,
): boolean {
  return current === null || candidate.outputRevision > current.outputRevision;
}

export function hasCompileCheckpointAdvanced(
  checkpointAtStart: CompileSuccessCheckpoint | null,
  current: CompileSuccessCheckpoint | null,
): boolean {
  return current !== null && isNewerCompileCheckpoint(current, checkpointAtStart);
}

export function canApplyLocalCompileOutcome(
  candidate: CompileSuccessCheckpoint | null,
  current: CompileSuccessCheckpoint | null,
  checkpointAtStart: CompileSuccessCheckpoint | null,
): boolean {
  return candidate
    ? isNewerCompileCheckpoint(candidate, current)
    : !hasCompileCheckpointAdvanced(checkpointAtStart, current);
}
