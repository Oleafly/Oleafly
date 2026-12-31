import { compileTagged } from "@/lib/tauri";
import { readCompiledOutput } from "@/lib/compiled-pdf";
import { useFilesStore } from "@/store/files";
import {
  beginCompileRequestIdentity,
  captureCompileSourceSnapshot,
  compileSaveFailureReason,
  isCompileGenerationCurrent,
  offerPackagesForTaggedCompile,
  reportCompileSaveFailure,
  saveAllForCompile,
  useCompileStore,
} from "@/store/compile";
import { usePreflightStore } from "@/store/preflight";
import { useEngineStore } from "@/store/engine";
import { toast } from "@/lib/toast";
import { logError } from "@/lib/log";
import { decodeAppError, describeError } from "@/lib/app-error";
import { i18n } from "@/i18n";
import {
  canApplyLocalCompileOutcome,
  createCompileSuccessCheckpoint,
  hasCompileCheckpointAdvanced,
} from "@/lib/compile-checkpoint";
import {
  currentCompileProducerId,
  notifyCompileSucceeded,
} from "@/lib/cross-window";
import { refreshPreviewWindow } from "@/lib/preview-refresh";
import { documentFamily } from "@/lib/main-document";
import { resolveCompileTarget, resolveEffectiveMainDoc } from "@/lib/tex-root";

type TaggedCompileResult = Awaited<ReturnType<typeof compileTagged>>;
type TaggedCompileIdentity = ReturnType<typeof beginCompileRequestIdentity>;
type TaggedCheckpoint = ReturnType<typeof createCompileSuccessCheckpoint> | null;
type TaggedSourceSnapshot = Awaited<ReturnType<typeof captureCompileSourceSnapshot>>;

const TAGGED_STOP_NOTICE = "Oleafly stopped the tagged compile on request.";

function taggedCompileToastKey(projectId: string): string {
  return `tagged-compile:${projectId}`;
}

interface TaggedOutcomeArgs {
  readonly res: TaggedCompileResult;
  readonly projectId: string;
  readonly main: string;
  readonly requestIdentity: TaggedCompileIdentity;
  readonly checkpointAtStart: TaggedCheckpoint;
  readonly matchesAttemptIdentity: () => boolean;
  readonly compiledSourceSnapshot: TaggedSourceSnapshot;
}

function taggedAttemptSuperseded(
  matchesAttemptIdentity: () => boolean,
  checkpointAtStart: TaggedCheckpoint,
): boolean {
  if (!matchesAttemptIdentity()) return true;
  return hasCompileCheckpointAdvanced(
    checkpointAtStart,
    useCompileStore.getState().lastCompileCheckpoint,
  );
}

function taggedOutputRevision(res: TaggedCompileResult): number | null {
  return res.success &&
    Number.isSafeInteger(res.output_revision) &&
    (res.output_revision ?? 0) > 0
    ? res.output_revision
    : null;
}

async function applyTaggedPdfOutcome(
  args: TaggedOutcomeArgs,
): Promise<{ acceptedSuccess: boolean; outcomeApplied: boolean }> {
  const { res, requestIdentity, matchesAttemptIdentity } = args;
  const bytes = res.output_id === null ? null : await readCompiledOutput(args.projectId, res.output_id);
  if (!matchesAttemptIdentity()) return { acceptedSuccess: false, outcomeApplied: false };
  const verifiedOutputId = bytes === null ? null : res.output_id;
  const verified = verifiedOutputId !== null;
  const successfulRevision = verified ? taggedOutputRevision(res) : null;
  const compile = useCompileStore.getState();
  const checkpoint =
    successfulRevision !== null && verifiedOutputId
      ? createCompileSuccessCheckpoint({
          projectId: args.projectId,
          mainDocument: args.main,
          projectRevision: requestIdentity.projectRevision,
          requestGeneration: requestIdentity.requestGeneration,
          outputKind: "tagged",
          producerId: currentCompileProducerId(),
          outputRevision: successfulRevision,
          outputId: verifiedOutputId,
          previousCompletedAt: compile.lastCompiledAt,
        })
      : null;
  let outcomeApplied = false;
  useCompileStore.setState((state) => {
    if (
      !matchesAttemptIdentity() ||
      !canApplyLocalCompileOutcome(
        checkpoint,
        state.lastCompileCheckpoint,
        args.checkpointAtStart,
      )
    ) {
      return state;
    }
    outcomeApplied = true;
    return {
      pdfBytes: verified ? bytes : state.pdfBytes,
      partialOutput: checkpoint ? null : state.partialOutput,
      status: checkpoint ? "success" : "error",
      phase: "idle",
      lastAttemptIdentity: requestIdentity,
      failureReason: checkpoint
        ? null
        : i18n.t(($) => $.core.compile.taggedPdfChanged),
      log: verified
        ? res.log
        : `${res.log}\nTagged PDF changed before it could be verified. Keeping the prior preview.`,
      lastCompiledAt: checkpoint?.completedAt ?? state.lastCompiledAt,
      lastCompileCheckpoint: checkpoint ?? state.lastCompileCheckpoint,
      compiledSources: checkpoint ? args.compiledSourceSnapshot : state.compiledSources,
    };
  });
  if (!outcomeApplied || !checkpoint) return { acceptedSuccess: false, outcomeApplied };
  refreshPreviewWindow({
    identity: requestIdentity,
    status: "success",
    checkpoint,
  });
  notifyCompileSucceeded(checkpoint);
  await usePreflightStore.getState().run();
  return { acceptedSuccess: true, outcomeApplied };
}

function applyTaggedMissingPdfOutcome(args: TaggedOutcomeArgs): boolean {
  const { res, requestIdentity, matchesAttemptIdentity } = args;
  const invalidPdf = i18n.t(($) => $.core.compile.taggedPdfInvalid);
  let outcomeApplied = false;
  useCompileStore.setState((state) => {
    if (
      !matchesAttemptIdentity() ||
      !canApplyLocalCompileOutcome(
        null,
        state.lastCompileCheckpoint,
        args.checkpointAtStart,
      )
    ) {
      return state;
    }
    outcomeApplied = true;
    return {
      status: "error",
      phase: "idle",
      lastAttemptIdentity: requestIdentity,
      failureReason: invalidPdf,
      log: res.log,
    };
  });
  if (outcomeApplied) {
    refreshPreviewWindow({
      identity: requestIdentity,
      status: "error",
      checkpoint: null,
      message: invalidPdf,
    });
    offerPackagesForTaggedCompile(args.projectId, res.log, () => void compileTaggedAndVerify());
  }
  return outcomeApplied;
}

function taggedFailureMessage(e: unknown): string {
  return decodeAppError(e) ? describeError(e) : String(e);
}

function taggedRoot(): string {
  const target = resolveCompileTarget().mainDoc;
  return documentFamily(target) === "latex" ? target : resolveEffectiveMainDoc().mainDoc;
}

function taggedStillWanted(identity: TaggedCompileIdentity): boolean {
  return isCompileGenerationCurrent(identity) && taggedRoot() === identity.mainDocument;
}

function markTaggedCompileFailed(
  requestIdentity: TaggedCompileIdentity,
  e: unknown,
  reason = i18n.t(($) => $.core.compile.taggedFailed, { message: taggedFailureMessage(e) }),
): boolean {
  if (!taggedStillWanted(requestIdentity)) return false;
  useCompileStore.setState({
    status: "error",
    phase: "idle",
    failureReason: reason,
    lastAttemptIdentity: requestIdentity,
  });
  refreshPreviewWindow({
    identity: requestIdentity,
    status: "error",
    checkpoint: null,
    message: reason,
  });
  return true;
}

function reportTaggedCompileException(
  requestIdentity: TaggedCompileIdentity,
  e: unknown,
): void {
  const wanted = markTaggedCompileFailed(requestIdentity, e);
  void logError("compile tagged", e);
  if (!wanted) return;
  toast.errorUnique(
    taggedCompileToastKey(requestIdentity.projectId),
    decodeAppError(e) ? describeError(e) : i18n.t(($) => $.core.tagged.compileFailed),
  );
}

export async function compileTaggedAndVerify(): Promise<void> {
  const engine = useEngineStore.getState().info;
  if (!engine || engine.kind === "none") {
    toast.info(i18n.t(($) => $.core.tagged.engineRequired));
    return;
  }

  const files = useFilesStore.getState();
  const capturedProjectId = files.projectId;
  const projectId = files.projectId ?? "default";
  const main = taggedRoot();
  const requestIdentity = beginCompileRequestIdentity(projectId, main);
  const checkpointAtStart =
    useCompileStore.getState().lastCompileCheckpoint;
  const matchesAttemptIdentity = () => {
    const currentFiles = useFilesStore.getState();
    return (
      currentFiles.projectId === capturedProjectId &&
      taggedStillWanted(requestIdentity)
    );
  };
  const canContinueAfterBackendResult = (
    outputRevision: number | null,
  ) => {
    if (!matchesAttemptIdentity()) return false;
    const current = useCompileStore.getState().lastCompileCheckpoint;
    if (!hasCompileCheckpointAdvanced(checkpointAtStart, current)) return true;
    return (
      outputRevision !== null &&
      current !== null &&
      outputRevision > current.outputRevision
    );
  };

  try {
    await saveAllForCompile();
  } catch (e) {
    markTaggedCompileFailed(requestIdentity, e, compileSaveFailureReason(e));
    reportCompileSaveFailure("save before tagged compile", files, e, true);
    return;
  }

  try {
    if (taggedAttemptSuperseded(matchesAttemptIdentity, checkpointAtStart)) {
      return;
    }
    const compiledSourceSnapshot =
      await captureCompileSourceSnapshot(projectId);
    if (taggedAttemptSuperseded(matchesAttemptIdentity, checkpointAtStart)) {
      return;
    }

    useCompileStore.setState({
      status: "compiling",
      phase: "building",
      errors: [],
      diagnostics: null,
      clearedLog: null,
      failureReason: null,
      lastAttemptIdentity: requestIdentity,
    });
    refreshPreviewWindow({
      identity: requestIdentity,
      status: "compiling",
      checkpoint: null,
    });
    const res = await compileTagged(projectId, main);
    if (!canContinueAfterBackendResult(taggedOutputRevision(res))) {
      return;
    }
    const outcomeArgs: TaggedOutcomeArgs = {
      res,
      projectId,
      main,
      requestIdentity,
      checkpointAtStart,
      matchesAttemptIdentity,
      compiledSourceSnapshot,
    };
    const outcome = res.has_pdf
      ? await applyTaggedPdfOutcome(outcomeArgs)
      : {
          acceptedSuccess: false,
          outcomeApplied: applyTaggedMissingPdfOutcome(outcomeArgs),
        };
    if (!outcome.outcomeApplied) {
      return;
    }
    if (outcome.acceptedSuccess) {
      toast.successUnique(taggedCompileToastKey(projectId), i18n.t(($) => $.core.tagged.compiled));
    } else if (!res.log.includes(TAGGED_STOP_NOTICE)) {
      toast.errorUnique(
        taggedCompileToastKey(projectId),
        i18n.t(($) => $.core.tagged.compiledWithErrors),
      );
    }
  } catch (e) {
    reportTaggedCompileException(requestIdentity, e);
  }
}
