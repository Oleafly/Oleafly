import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { i18n } from "@/i18n";
import {
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
} from "@/lib/agent-turns";
import { logError } from "@/lib/log";
import { pdfReviewDecide, type ReviewDecisionKind } from "@/lib/pdf-review";
import type { NewPdfAnnotation, PdfAnnotation } from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { decisionId, linkedNotes, type ReviewChange, type ReviewDecisionEvent, reviewRef } from "./model";
import { type ReviewSession, usePdfReviewStore } from "./store";

const MAX_QUOTE = 2_000;
const MAX_BOXES = 400;
const MAX_EXCERPT_LINES = 40;

function current(): ReviewSession | null {
  return usePdfReviewStore.getState().session;
}

function changeOf(session: ReviewSession, key: string): ReviewChange | null {
  return session.changes.find((change) => change.key === key) ?? null;
}

function decisionOf(session: ReviewSession, change: ReviewChange): ReviewDecisionKind | null {
  const ids = decisionId(change);
  const first = session.decisions[ids[0]] ?? null;
  return ids.every((id) => (session.decisions[id] ?? null) === first) ? first : null;
}

async function persist(session: ReviewSession, change: ReviewChange, decision: ReviewDecisionKind | null) {
  const ids = decisionId(change);
  const saved = await pdfReviewDecide(
    session.target.projectId,
    reviewRef(session.target),
    ids.map((id) => ({ id, decision })),
  );
  usePdfReviewStore.getState().patch((latest) =>
    latest.id === session.id
      ? {
          decisions: Object.fromEntries(
            Object.entries(saved.decisions).map(([id, entry]) => [id, entry.decision]),
          ),
        }
      : {},
  );
}

async function runTurn(
  session: ReviewSession,
  change: ReviewChange,
  action: "undo" | "redo",
): Promise<"done" | "edited" | "failed"> {
  if (session.target.kind !== "turn") return "done";
  const { projectId, snapshotId } = session.target;
  const files = useFilesStore.getState();
  try {
    if (change.whole || change.unitIds.length === 0) {
      const result = await files.runExternalProjectMutation(projectId, (generation) =>
        (action === "undo" ? agentTurnRevert : agentTurnRedo)(projectId, snapshotId, [change.fileIndex], generation),
      );
      if (result.reverted.length > 0) return "done";
      return result.skipped.some((entry) => entry.reason === "edited") ? "edited" : "failed";
    }
    const result = await files.runExternalProjectMutation(projectId, (generation) =>
      (action === "undo" ? agentTurnRevertUnits : agentTurnRedoUnits)(
        projectId,
        snapshotId,
        change.fileIndex,
        change.unitIds,
        generation,
      ),
    );
    if (result.done.length > 0) return "done";
    return result.skipped.some((entry) => entry.reason === "edited") ? "edited" : "failed";
  } catch (error) {
    void logError("change a file from the PDF review", error);
    return "failed";
  } finally {
    void useTurnReviewStore.getState().refresh(projectId, snapshotId);
  }
}

function setPending(session: ReviewSession, key: string | null) {
  usePdfReviewStore.getState().patch((latest) => (latest.id === session.id ? { pending: key } : {}));
}

function remember(session: ReviewSession, event: ReviewDecisionEvent) {
  usePdfReviewStore.getState().patch((latest) =>
    latest.id === session.id ? { history: [...latest.history, event].slice(-200) } : {},
  );
}

async function markAddressed(session: ReviewSession) {
  const latest = current();
  if (latest?.id !== session.id) return;
  const notes = usePdfAnnotationsStore.getState().items.filter((item) => item.status === "sent");
  const updates = notes.flatMap((note) => {
    const linked = latest.changes.filter((change) => linkedNotes(change, [note]).length > 0);
    if (linked.length === 0) return [];
    const kept = linked.every((change) => decisionOf(latest, change) === "keep");
    return kept ? [{ id: note.id, status: "addressed" as const }] : [];
  });
  if (updates.length > 0) await usePdfAnnotationsStore.getState().update(updates, { quiet: true });
}

function turnAction(decision: ReviewDecisionKind, change: ReviewChange): "undo" | "redo" | null {
  if (decision === "undo") return "undo";
  return change.state === "undone" ? "redo" : null;
}

async function writeTurnDecision(session: ReviewSession, change: ReviewChange, decision: ReviewDecisionKind): Promise<boolean> {
  const action = session.target.kind === "turn" ? turnAction(decision, change) : null;
  if (!action) return true;
  const outcome = await runTurn(session, change, action);
  if (outcome === "edited") toast.info(i18n.t(($) => $.annotations.review.editedSince));
  if (outcome === "failed") toast.error(i18n.t(($) => $.annotations.review.writeFailed));
  return outcome === "done";
}

export async function decide(key: string, decision: ReviewDecisionKind, advance = true): Promise<boolean> {
  const session = current();
  if (!session || session.pending) return false;
  const change = changeOf(session, key);
  if (!change) return false;
  const previous = decisionOf(session, change);
  if (previous === decision) {
    if (advance) usePdfReviewStore.getState().step(1, true);
    return true;
  }
  setPending(session, key);
  try {
    if (!(await writeTurnDecision(session, change, decision))) return false;
    await persist(session, change, decision);
    remember(session, { key, previous, next: decision });
    if (decision === "keep") await markAddressed(session);
    if (advance) usePdfReviewStore.getState().step(1, true);
    return true;
  } catch (error) {
    notifyError("save a PDF review decision", error, i18n.t(($) => $.annotations.review.saveFailed));
    return false;
  } finally {
    setPending(session, null);
  }
}

export async function undoLastDecision(): Promise<boolean> {
  const session = current();
  if (!session || session.pending) return false;
  const event = session.history.at(-1);
  if (!event) return false;
  const change = changeOf(session, event.key);
  setPending(session, event.key);
  try {
    if (event.next === "comment") {
      if (event.annotationId) await usePdfAnnotationsStore.getState().remove([event.annotationId]);
    } else if (change) {
      if (session.target.kind === "turn" && event.next === "undo") {
        const outcome = await runTurn(session, change, "redo");
        if (outcome !== "done") {
          toast.info(i18n.t(($) => $.annotations.review.editedSince));
          return false;
        }
      }
      await persist(session, change, event.previous);
    }
    usePdfReviewStore.getState().patch((latest) =>
      latest.id === session.id ? { history: latest.history.slice(0, -1), activeKey: event.key } : {},
    );
    return true;
  } catch (error) {
    notifyError("undo a PDF review decision", error, i18n.t(($) => $.annotations.review.saveFailed));
    return false;
  } finally {
    setPending(session, null);
  }
}

function excerpt(text: string | null, lines: [number, number] | null): string {
  if (!text || !lines) return "";
  return text
    .split(/\r?\n/u)
    .slice(lines[0] - 1, Math.min(lines[1], lines[0] + MAX_EXCERPT_LINES - 1))
    .join("\n")
    .slice(0, 6_000);
}

export function reviewAnnotationInput(session: ReviewSession, change: ReviewChange, comment: string): NewPdfAnnotation {
  const file = session.files.find((entry) => entry.key === change.fileKey);
  const turn = session.target.kind === "turn";
  const lines = turn ? change.afterLines : change.beforeLines;
  const text = turn ? (file?.after ?? null) : (file?.before ?? null);
  const quote = (change.addedText || change.removedText || change.afterSource || change.beforeSource).slice(0, MAX_QUOTE);
  const placed = change.afterWords.length > 0 ? change.afterWords : change.afterBoxes;
  const boxes = turn ? placed : [];
  return {
    kind: "comment",
    comment,
    quote: { text: quote, before: "", after: "" },
    page: Math.max(1, change.page),
    source: lines ? { path: change.path, startLine: lines[0], endLine: lines[1], excerpt: excerpt(text, lines) } : null,
    boxes: boxes.slice(0, MAX_BOXES),
    build: turn ? session.mappedBuild : null,
    origin: "review",
  };
}

export async function commentOn(key: string, comment: string): Promise<PdfAnnotation | null> {
  const session = current();
  if (!session) return null;
  const change = changeOf(session, key);
  const trimmed = comment.trim();
  if (!change || !trimmed) return null;
  const annotations = usePdfAnnotationsStore.getState();
  if (annotations.projectId !== session.target.projectId || !annotations.loaded) {
    await annotations.load(session.target.projectId);
  }
  const added = await usePdfAnnotationsStore.getState().add(reviewAnnotationInput(session, change, trimmed));
  if (!added) throw new Error(usePdfAnnotationsStore.getState().error ?? "");
  remember(session, { key, previous: decisionOf(session, change), next: "comment", annotationId: added.id });
  return added;
}

export function reviewDecisionOf(session: ReviewSession, change: ReviewChange): ReviewDecisionKind | null {
  return decisionOf(session, change);
}

export function taskSelection(session: ReviewSession): { paths: string[]; units: Record<string, string[]> } {
  const paths: string[] = [];
  const units: Record<string, string[]> = {};
  for (const file of session.files) {
    const changes = session.changes.filter((change) => change.fileKey === file.key);
    const undone = changes.filter((change) => decisionOf(session, change) === "undo");
    if (changes.length > 0 && undone.length === changes.length) continue;
    paths.push(file.path);
    if (undone.length === 0 || file.change !== "modified") continue;
    const dropped = new Set(undone.flatMap((change) => change.unitIds));
    units[file.path] = file.units.map((unit) => unit.id).filter((id) => !dropped.has(id));
  }
  return { paths, units };
}
