import { startAiReview, stopAiReview, useAiReviewRun } from "@/features/pdf-review/ai-review-run";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logError, logWarning } from "@/lib/log";
import type { PdfAnnotation, PdfAnnotationSource } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import type { EditMode, EditOutcome } from "./apply";
import type { AnnotationPort, CommentOutcome, CommentSelection, LocateRequest, SectionOutlines, SendOutcome } from "./port";

const synctex = () => import("@/features/synctex");
const synctexForward = () => import("@/features/synctex-forward");

export async function locateAnnotation(request: LocateRequest): Promise<PdfAnnotationSource | null> {
  const [{ chooseSource, locateSource, regionProbePoints }, { canUseSyncTexForCheckpoint, sourceText }, { sourceTexts }] =
    await Promise.all([import("./locate"), synctex(), synctexForward()]);
  const [start, end] = "region" in request ? regionProbePoints(request.region) : [request.start, request.end];
  const synced = canUseSyncTexForCheckpoint(request.checkpoint)
    ? await locateSource(start, end, request.checkpoint, undefined, sourceText)
    : null;
  return chooseSource(request.quote, synced, "region" in request, sourceTexts);
}

export async function commentOnSelection(
  selection: CommentSelection,
  checkpoint: CompileSuccessCheckpoint | null,
): Promise<CommentOutcome> {
  const [{ commentRequestOf }, { canUseSyncTexForCheckpoint }, { requestCommentAt }] = await Promise.all([
    import("./locate"),
    synctex(),
    import("@/components/collab/comments-rail"),
  ]);
  let request: Awaited<ReturnType<typeof commentRequestOf>> = null;
  try {
    request = await commentRequestOf(selection, checkpoint, canUseSyncTexForCheckpoint(checkpoint));
  } catch (error) {
    void logError("comment on a PDF selection", error);
    return "noSource";
  }
  if (!request) {
    void logWarning("comment on a PDF selection", `no source range for the selection on page ${selection.page}`);
    return "noSource";
  }
  if (await requestCommentAt(request)) return "opened";
  void logWarning("comment on a PDF selection", `comments closed before ${request.path} was ready`);
  return "closed";
}

export async function sendAnnotations(projectId: string, annotations: readonly PdfAnnotation[]): Promise<SendOutcome> {
  const [{ ensureAiProviderOrOpenSettings, handoffToAssistant }, { annotationContextItems }] = await Promise.all([
    import("@/features/assistant-handoff"),
    import("./context"),
  ]);
  if (!(await ensureAiProviderOrOpenSettings())) return "noProvider";
  await usePdfAnnotationsStore.getState().load(projectId);
  handoffToAssistant("", { autoSend: false, context: annotationContextItems(annotations) });
  return "sent";
}

export async function editInSource(projectId: string, annotation: PdfAnnotation, mode: EditMode): Promise<EditOutcome> {
  const here = () => useFilesStore.getState().projectId === projectId;
  if (!here()) return "noSource";
  const [{ editAnnotation }] = await Promise.all([import("./apply"), usePdfAnnotationsStore.getState().load(projectId)]);
  return here() ? editAnnotation(annotation, mode) : "noSource";
}

export async function sectionOutlines(paths: readonly string[]): Promise<SectionOutlines> {
  const [{ sourceText }, { sectionOutline }] = await Promise.all([synctex(), import("./outline")]);
  return Object.fromEntries(paths.map((path) => [path, sectionOutline(path, sourceText(path) ?? "")]));
}

export const mainAnnotationPort: AnnotationPort = {
  useAiReview: (projectId) => useAiReviewRun((state) => (state.projectId === projectId ? state.status : null)),
  useAiReviewDone: (projectId) => useAiReviewRun((state) => (state.projectId === projectId ? state.done : null)),
  usePlacesHere: (projectId) => usePreviewDetachedStore((state) => state.projectId !== projectId),
  projectName: () => useFilesStore.getState().projectName,
  locate: (_projectId, request) => locateAnnotation(request),
  compiledText: async (_projectId, path, checkpoint) => (await synctexForward()).compiledSourceText(path, checkpoint),
  typesetLines: async (_projectId, path, startLine, endLine, checkpoint) =>
    (await synctexForward()).typesetLinesOf(path, startLine, endLine, checkpoint),
  commentOn: (_projectId, selection, checkpoint) => commentOnSelection(selection, checkpoint),
  send: sendAnnotations,
  edit: editInSource,
  outlines: (_projectId, paths) => sectionOutlines(paths),
  startAiReview,
  stopAiReview: () => stopAiReview(),
};
