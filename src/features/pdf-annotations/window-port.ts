import { sendToMain } from "@/lib/preview-protocol";
import { previewRequest } from "@/lib/preview-requests";
import { type PreviewWorkspace, usePreviewWorkspace } from "@/store/preview-workspace";
import type { AnnotationPort } from "./port";

const LONG_REQUEST_MS = 120_000;

async function ask<T>(projectId: string, command: { action: string } & Record<string, unknown>, timeoutMs?: number): Promise<T> {
  const reply = await previewRequest(projectId, command, timeoutMs);
  return reply.value as T;
}

function useSnapshotField<T>(projectId: string, pick: (snapshot: PreviewWorkspace) => T | null | undefined): T | null {
  return usePreviewWorkspace((state) => (state.snapshot?.projectId === projectId ? (pick(state.snapshot) ?? null) : null));
}

export const windowAnnotationPort: AnnotationPort = {
  useAiReview: (projectId) => useSnapshotField(projectId, (snapshot) => snapshot.aiReview),
  useAiReviewDone: (projectId) => useSnapshotField(projectId, (snapshot) => snapshot.aiReviewDone),
  usePlacesHere: () => true,
  projectName: () => usePreviewWorkspace.getState().snapshot?.projectName ?? "",
  locate: (projectId, request) => ask(projectId, { action: "annotations:locate", ...request }),
  compiledText: (projectId, path, checkpoint) => ask(projectId, { action: "annotations:compiled-text", path, checkpoint }),
  typesetLines: (projectId, path, startLine, endLine, checkpoint) =>
    ask(projectId, { action: "annotations:typeset-lines", path, startLine, endLine, checkpoint }),
  commentOn: (projectId, selection, checkpoint) =>
    ask(projectId, { action: "annotations:comment-selection", selection, checkpoint }, LONG_REQUEST_MS),
  send: (projectId, annotations) => ask(projectId, { action: "annotations:send", annotations }, LONG_REQUEST_MS),
  edit: (projectId, annotation, mode) => ask(projectId, { action: "annotations:apply", annotation, mode }, LONG_REQUEST_MS),
  outlines: (projectId, paths) => ask(projectId, { action: "annotations:outlines", paths }),
  startAiReview: (projectId) => ask(projectId, { action: "annotations:ai-review" }, LONG_REQUEST_MS),
  stopAiReview: (projectId) => {
    void sendToMain(projectId, { action: "annotations:ai-stop" }).catch(() => {});
  },
};
