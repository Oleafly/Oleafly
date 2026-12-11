import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import {
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
} from "@/lib/agent-turns";
import { logError } from "@/lib/log";
import { pdfReviewDecide, type ReviewDecisionKind } from "@/lib/pdf-review";
import type { NewPdfAnnotation, PdfAnnotation } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useResearchTasksStore } from "@/store/research-tasks";
import { decisionId, linkedNotes, type ReviewChange, type ReviewDecisionEvent, reviewRef } from "./model";
import { outcome, type ReviewNotice, type ReviewOutcome } from "./port";
import { type ReviewSession, usePdfReviewStore } from "./store";
import { decidableAll, hidesReverted, reviewDecisionOf, savedVerdicts, taskSelection } from "./verdict";

const MAX_QUOTE = 2_000;
const MAX_BOXES = 400;
const MAX_EXCERPT_LINES = 40;
const ALL_CHANGES = "*";

function current(): ReviewSession | null {
  return usePdfReviewStore.getState().session;
}

function changeOf(session: ReviewSession, key: string): ReviewChange | null {
  return session.changes.find((change) => change.key === key) ?? null;
}

async function persist(session: ReviewSession, changes: readonly ReviewChange[], decision: ReviewDecisionKind | null) {
  const saved = await pdfReviewDecide(
    session.target.projectId,
    reviewRef(session.target),
    changes.flatMap((change) => decisionId(change)).map((id) => ({ id, decision })),
  );
  usePdfReviewStore.getState().patch((latest) =>
    latest.id === session.id
      ? {
          decisions: savedVerdicts(saved),
        }
      : {},
  );
}

interface TurnWrite {
  done: ReviewChange[];
  edited: boolean;
}

function wholeFile(change: ReviewChange): boolean {
  return change.whole !== null || change.unitIds.length === 0;
}

async function runTurn(session: ReviewSession, changes: readonly ReviewChange[], action: "undo" | "redo"): Promise<TurnWrite> {
  if (session.target.kind !== "turn") return { done: [...changes], edited: false };
  const { projectId, snapshotId } = session.target;
  const files = useFilesStore.getState();
  const whole = changes.filter(wholeFile);
  const byFile = new Map<number, ReviewChange[]>();
  for (const change of changes.filter((entry) => !wholeFile(entry))) {
    byFile.set(change.fileIndex, [...(byFile.get(change.fileIndex) ?? []), change]);
  }
  const done: ReviewChange[] = [];
  let edited = false;
  try {
    if (whole.length > 0) {
      const indices = [...new Set(whole.map((change) => change.fileIndex))];
      const result = await files.runExternalProjectMutation(projectId, (generation) =>
        (action === "undo" ? agentTurnRevert : agentTurnRedo)(projectId, snapshotId, indices, generation),
      );
      done.push(...whole.filter((change) => result.reverted.includes(change.fileIndex)));
      edited ||= result.skipped.some((entry) => entry.reason === "edited");
    }
    for (const [index, group] of byFile) {
      const result = await files.runExternalProjectMutation(projectId, (generation) =>
        (action === "undo" ? agentTurnRevertUnits : agentTurnRedoUnits)(
          projectId,
          snapshotId,
          index,
          group.flatMap((change) => change.unitIds),
          generation,
        ),
      );
      const kept = new Set(result.skipped.map((entry) => entry.id));
      done.push(
        ...group.filter(
          (change) => change.unitIds.some((id) => result.done.includes(id)) && !change.unitIds.some((id) => kept.has(id)),
        ),
      );
      edited ||= result.skipped.some((entry) => entry.reason === "edited");
    }
  } catch (error) {
    void logError("change a file from the PDF review", error);
  } finally {
    await useTurnReviewStore
      .getState()
      .refresh(projectId, snapshotId)
      .catch((error: unknown) => logError("refresh the turn after a PDF review write", error));
  }
  return { done, edited };
}

function setPending(session: ReviewSession, key: string | null) {
  usePdfReviewStore.getState().patch((latest) => (latest.id === session.id ? { pending: key } : {}));
}

function remember(session: ReviewSession, events: readonly ReviewDecisionEvent[]) {
  usePdfReviewStore.getState().patch((latest) =>
    latest.id === session.id ? { history: [...latest.history, ...events].slice(-200) } : {},
  );
}

export function answeredNotes(session: ReviewSession, items: readonly PdfAnnotation[]): string[] {
  return items
    .filter((item) => item.status === "sent" || item.status === "addressed")
    .filter((note) => {
      const linked = session.changes.filter((change) => linkedNotes(change, [note]).length > 0);
      return linked.length > 0 && linked.every((change) => reviewDecisionOf(session, change) === "accept");
    })
    .map((note) => note.id);
}

async function resolveAnswered(session: ReviewSession) {
  const latest = current();
  if (latest?.id !== session.id) return;
  const annotations = usePdfAnnotationsStore.getState();
  if (annotations.projectId !== latest.target.projectId || !annotations.loaded) {
    await annotations.load(latest.target.projectId);
  }
  const answered = answeredNotes(latest, usePdfAnnotationsStore.getState().items);
  if (answered.length === 0) return;
  await usePdfAnnotationsStore.getState().update(
    answered.map((id) => ({ id, status: "resolved" as const })),
    { quiet: true },
  );
}

function turnAction(decision: ReviewDecisionKind, change: ReviewChange): "undo" | "redo" | null {
  if (decision === "revert") return "undo";
  return change.state === "undone" || change.state === "partial" ? "redo" : null;
}

const SAVE_FAILED: ReviewNotice = { tone: "error", key: "saveFailed" };
const APPLY_FAILED: ReviewNotice = { tone: "error", key: "applyFailed" };
const EDITED_SINCE: ReviewNotice = { tone: "info", key: "editedSince" };

async function writeTurnDecisions(
  session: ReviewSession,
  changes: readonly ReviewChange[],
  decision: ReviewDecisionKind,
): Promise<{ written: ReviewChange[]; notices: ReviewNotice[] }> {
  const action = (change: ReviewChange) => (session.target.kind === "turn" ? turnAction(decision, change) : null);
  const plain = changes.filter((change) => action(change) === null);
  const written = changes.filter((change) => action(change) !== null);
  if (written.length === 0) return { written: plain, notices: [] };
  const turn = await runTurn(session, written, decision === "revert" ? "undo" : "redo");
  const notices: ReviewNotice[] = [];
  if (turn.done.length < written.length) notices.push(turn.edited ? EDITED_SINCE : { tone: "error", key: "writeFailed" });
  if (turn.done.length > 0) await usePdfReviewStore.getState().settled();
  return { written: [...plain, ...turn.done], notices };
}

export async function decide(key: string, decision: ReviewDecisionKind, advance = true): Promise<ReviewOutcome<boolean>> {
  const session = current();
  if (!session || session.pending) return outcome(false);
  const change = changeOf(session, key);
  if (!change) return outcome(false);
  const previous = reviewDecisionOf(session, change);
  if (previous === decision) {
    if (advance) usePdfReviewStore.getState().step(1, true);
    return outcome(true);
  }
  setPending(session, key);
  try {
    const { written, notices } = await writeTurnDecisions(session, [change], decision);
    if (written.length === 0) return outcome(false, ...notices);
    await persist(session, [change], decision);
    remember(session, [{ key, previous, next: decision }]);
    if (decision === "accept") await resolveAnswered(session);
    if (advance) usePdfReviewStore.getState().step(1, true);
    return outcome(true, ...notices);
  } catch (error) {
    void logError("save a PDF review decision", error);
    return outcome(false, SAVE_FAILED);
  } finally {
    setPending(session, null);
  }
}

export async function decideAll(decision: ReviewDecisionKind): Promise<ReviewOutcome<number>> {
  const session = current();
  if (!session || session.pending) return outcome(0);
  const chosen = decidableAll(session, decision);
  if (chosen.length === 0) return outcome(0);
  setPending(session, ALL_CHANGES);
  try {
    const { written, notices } = await writeTurnDecisions(session, chosen, decision);
    if (written.length === 0) return outcome(0, ...notices);
    await persist(session, written, decision);
    remember(
      session,
      written.map((change) => ({ key: change.key, previous: reviewDecisionOf(session, change), next: decision })),
    );
    if (decision === "accept") await resolveAnswered(session);
    return outcome(written.length, ...notices);
  } catch (error) {
    void logError("save PDF review decisions", error);
    return outcome(0, SAVE_FAILED);
  } finally {
    setPending(session, null);
  }
}

function takeBack(event: ReviewDecisionEvent, change: ReviewChange): "undo" | "redo" | null {
  if (event.next === "revert") return change.state === "applied" ? null : "redo";
  if (event.next === "accept" && event.previous === "revert") return change.state === "undone" ? null : "undo";
  return null;
}

export async function undoLastDecision(): Promise<ReviewOutcome<boolean>> {
  const session = current();
  if (!session || session.pending) return outcome(false);
  const event = session.history.at(-1);
  if (!event) return outcome(false);
  const change = changeOf(session, event.key);
  setPending(session, event.key);
  try {
    if (event.next === "comment") {
      if (event.annotationId) await usePdfAnnotationsStore.getState().remove([event.annotationId]);
    } else if (change) {
      const back = session.target.kind === "turn" ? takeBack(event, change) : null;
      if (back) {
        const turn = await runTurn(session, [change], back);
        if (turn.done.length === 0) return outcome(false, EDITED_SINCE);
        await usePdfReviewStore.getState().settled();
      }
      await persist(session, [change], event.previous);
    }
    usePdfReviewStore.getState().patch((latest) =>
      latest.id === session.id ? { history: latest.history.slice(0, -1), activeKey: event.key } : {},
    );
    return outcome(true);
  } catch (error) {
    void logError("undo a PDF review decision", error);
    return outcome(false, SAVE_FAILED);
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
  remember(session, [{ key, previous: reviewDecisionOf(session, change), next: "comment", annotationId: added.id }]);
  return added;
}

export async function applyTaskReview(): Promise<ReviewOutcome<boolean>> {
  const session = current();
  if (session?.target.kind !== "task") return outcome(false);
  if (session.phase !== "ready" || hidesReverted(session)) return outcome(false, APPLY_FAILED);
  const { paths, units } = taskSelection(session);
  try {
    await useResearchTasksStore.getState().applyTask(session.target.taskId, paths, units);
    if (current()?.id === session.id) usePdfReviewStore.getState().close();
    return outcome(true, { tone: "success", key: "applied" });
  } catch (error) {
    void logError("apply the reviewed task changes", error);
    return outcome(false, APPLY_FAILED);
  }
}
