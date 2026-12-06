import { annotationContextItems } from "@/features/pdf-annotations/context";
import { handoffToAssistant, revealAssistant } from "@/features/assistant-handoff";
import { i18n } from "@/i18n";
import { promptMentions } from "@/components/ai/acp/acp-attachments";
import {
  type ComposerContextItem,
  composerContextBlock,
  expandComposerContext,
  markComposerContextSent,
  registerComposerContextKind,
} from "@/lib/composer-context";
import { logError } from "@/lib/log";
import { sendResearchTaskFeedback } from "@/lib/research-tasks";
import type { PdfAnnotation } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { type AcpPromptDraft, useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useFilesStore } from "@/store/files";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useResearchTasksStore } from "@/store/research-tasks";
import { reviewDecisionOf } from "./actions";
import { changeLabel, type ReviewChange } from "./model";
import { type ReviewSession, usePdfReviewStore } from "./store";

const REVIEW_FEEDBACK = "pdfReviewFeedback";
const MAX_SNIPPET = 800;
const summaries = new Map<string, string>();

function clip(text: string): string {
  const flat = text.trim();
  return flat.length > MAX_SNIPPET ? `${flat.slice(0, MAX_SNIPPET)}…` : flat;
}

function undoneLine(change: ReviewChange, index: number): string {
  const lines = [`${index + 1}. ${changeLabel(change)}`];
  const yours = change.afterSource || change.addedText;
  const restored = change.beforeSource || change.removedText;
  if (yours) lines.push(`   Your version:\n${indent(clip(yours))}`);
  if (restored) lines.push(`   Now back to:\n${indent(clip(restored))}`);
  return lines.join("\n");
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `   > ${line}`)
    .join("\n");
}

export function feedbackSummary(session: ReviewSession, comments: number, notes: number): string {
  const kept = session.changes.filter((change) => reviewDecisionOf(session, change) === "keep");
  const undone = session.changes.filter((change) => reviewDecisionOf(session, change) === "undo");
  const undecided = session.changes.length - kept.length - undone.length;
  const task = session.target.kind === "task";
  const parts = [
    task
      ? "I reviewed the changes this task proposed, on the compiled PDF."
      : "I reviewed your last changes on the compiled PDF.",
    `Kept: ${kept.length}. Undone: ${undone.length}. Not decided yet: ${undecided}.`,
  ];
  if (undone.length > 0) {
    parts.push(
      task
        ? "Leave these changes out, and don't propose them again unless my comments ask for it:"
        : "I undid these changes. Don't make them again unless my comments ask for it:",
      undone.map((change, index) => undoneLine(change, index)).join("\n"),
    );
  }
  if (comments > 0) {
    const which = comments === 1 ? "one change are" : `${comments} changes are`;
    parts.push(`My comments on ${which} attached as PDF annotations.`);
  }
  if (notes > 0) {
    const which = notes === 1 ? "One annotation is" : `${notes} annotations are`;
    parts.push(`${which} still open and attached too.`);
  }
  parts.push("Revise the work to address the comments and the open annotations. Keep the changes I kept.");
  return parts.join("\n\n");
}

registerComposerContextKind(REVIEW_FEEDBACK, {
  expand(_projectId, refIds) {
    return Promise.resolve(
      refIds.flatMap((refId) => {
        const text = summaries.get(refId);
        return text ? [{ refId, path: null, heading: "PDF review", text }] : [];
      }),
    );
  },
});

function openAnnotations(session: ReviewSession): { comments: PdfAnnotation[]; notes: PdfAnnotation[] } {
  const state = usePdfAnnotationsStore.getState();
  if (state.projectId !== session.target.projectId) return { comments: [], notes: [] };
  const drafts = state.items.filter((item) => item.status === "draft");
  return {
    comments: drafts.filter((item) => item.origin === "review"),
    notes: drafts.filter((item) => item.origin !== "review"),
  };
}

export function feedbackCounts(session: ReviewSession) {
  const { comments, notes } = openAnnotations(session);
  const decided = session.changes.filter((change) => reviewDecisionOf(session, change) !== null).length;
  return { comments: comments.length, notes: notes.length, decided };
}

function sendToAcp(projectId: string, sessionId: string, prompt: string, context: ComposerContextItem[]): Promise<boolean> {
  const acp = useAcpSessionsStore.getState();
  const session = acp.sessions[sessionId];
  if (!session) return Promise.resolve(false);
  acp.setActive(projectId, sessionId);
  useAssistantRuntimeStore.getState().showCliForHandoff();
  revealAssistant();
  const draft: AcpPromptDraft = {
    text: prompt,
    attachments: [],
    mentions: promptMentions(prompt, useFilesStore.getState().tree),
    selections: [],
    skill: null,
    context,
  };
  const busy = session.status === "connecting" || session.status === "running" || session.status === "cancelling";
  if (busy) {
    acp.enqueue(sessionId, draft);
    return Promise.resolve(true);
  }
  if (session.status !== "ready") return Promise.resolve(false);
  return acp.sendPrompt(projectId, sessionId, draft);
}

export async function sendFeedback(): Promise<boolean> {
  const session = usePdfReviewStore.getState().session;
  if (!session) return false;
  const { comments, notes } = openAnnotations(session);
  const summary = feedbackSummary(session, comments.length, notes.length);
  const refId = `${session.target.projectId}:${session.id}:${Date.now()}`;
  summaries.set(refId, summary);
  const context: ComposerContextItem[] = [
    { id: `${REVIEW_FEEDBACK}:${refId}`, kind: REVIEW_FEEDBACK, refId, label: i18n.t(($) => $.annotations.review.feedbackChip) },
    ...annotationContextItems([...comments, ...notes]),
  ];
  const prompt = i18n.t(($) => $.annotations.review.feedbackPrompt);
  const { target } = session;
  try {
    if (target.kind === "task") {
      const expanded = await expandComposerContext(target.projectId, context);
      const text = `${prompt}\n\n${composerContextBlock(expanded)}`;
      const task = await sendResearchTaskFeedback(target.taskId, text);
      markComposerContextSent(target.projectId, context);
      useResearchTasksStore.getState().receiveTask(task);
      usePdfReviewStore.getState().close();
      toast.success(i18n.t(($) => $.annotations.review.feedbackTaskSent));
      return true;
    }
    const conversation = target.conversation;
    if (conversation?.kind === "acp") {
      const sent = await sendToAcp(target.projectId, conversation.sessionId, prompt, context);
      if (sent) {
        toast.success(i18n.t(($) => $.annotations.review.feedbackSent));
        return true;
      }
    }
    handoffToAssistant(prompt, {
      autoSend: conversation?.kind === "chat",
      context,
      chatId: conversation?.kind === "chat" ? conversation.chatId : undefined,
    });
    toast.success(i18n.t(($) => $.annotations.review.feedbackSent));
    return true;
  } catch (error) {
    void logError("send PDF review feedback", error);
    toast.error(i18n.t(($) => $.annotations.review.feedbackFailed));
    return false;
  }
}
