import type { ReviewDecisionKind, ReviewDecisions } from "@/lib/pdf-review";
import type { PdfAnnotation } from "@/lib/tauri";
import { decisionId, type ReviewChange, type ReviewFileChange, type ReviewTarget } from "./model";
import type { ReviewLayout, ReviewSession, ReviewViewChoice } from "./store";

type Decisions = Readonly<Record<string, ReviewDecisionKind>>;
type Judged = Pick<ReviewChange, "unitIds" | "fileKey" | "whole" | "state">;

export function savedVerdicts({ decisions }: ReviewDecisions): Record<string, ReviewDecisionKind> {
  return Object.fromEntries(Object.entries(decisions).map(([id, entry]) => [id, entry.decision]));
}

export function recordedVerdict(decisions: Decisions, change: Judged): ReviewDecisionKind | null {
  const ids = decisionId(change);
  const first = decisions[ids[0]] ?? null;
  return ids.every((id) => (decisions[id] ?? null) === first) ? first : null;
}

export function reviewVerdict(target: ReviewTarget, decisions: Decisions, change: Judged): ReviewDecisionKind | null {
  const recorded = recordedVerdict(decisions, change);
  if (target.kind !== "turn") return recorded;
  if (change.state === "undone") return "revert";
  if (change.state === "partial") return null;
  return recorded === "accept" ? "accept" : null;
}

export interface SelectableFile {
  key: string;
  path: string;
  change: ReviewFileChange;
  units: readonly { id: string }[];
}

export interface AppliedSelection {
  paths: string[];
  units: Record<string, string[]>;
  leftOut: string[];
}

export function appliedSelection(files: readonly SelectableFile[], reverted: ReadonlySet<string>): AppliedSelection {
  const paths: string[] = [];
  const units: Record<string, string[]> = {};
  const leftOut: string[] = [];
  for (const file of files) {
    const whole = `file:${file.key}`;
    if (file.change !== "modified" || file.units.length === 0) {
      if (reverted.has(whole)) leftOut.push(whole);
      else paths.push(file.path);
      continue;
    }
    const kept = file.units.filter((unit) => !reverted.has(unit.id)).map((unit) => unit.id);
    leftOut.push(...file.units.filter((unit) => reverted.has(unit.id)).map((unit) => unit.id));
    if (kept.length === 0) continue;
    paths.push(file.path);
    if (kept.length < file.units.length) units[file.path] = kept;
  }
  return { paths, units, leftOut };
}

export function revertedIds(decisions: Readonly<Record<string, { decision: ReviewDecisionKind }>>): Set<string> {
  return new Set(Object.entries(decisions).flatMap(([id, entry]) => (entry.decision === "revert" ? [id] : [])));
}

export function revertedChanges(ids: readonly string[], decisions: Readonly<Record<string, { at: number }>>): number {
  return new Set(ids.map((id) => String(decisions[id]?.at ?? id))).size;
}

export function reviewDecisionOf(session: ReviewSession, change: ReviewChange): ReviewDecisionKind | null {
  return reviewVerdict(session.target, session.decisions, change);
}

export function showsAllReverted(session: ReviewSession): boolean {
  return (
    session.phase === "ready" &&
    !session.updating &&
    !session.updateFailed &&
    session.changes.length > 0 &&
    !(session.target.kind === "task" && session.extraPaths.length > 0) &&
    session.changes.every((change) => reviewDecisionOf(session, change) === "revert")
  );
}

export function decidableAll(session: ReviewSession, decision: ReviewDecisionKind): ReviewChange[] {
  return session.changes.filter((change) => {
    const verdict = reviewDecisionOf(session, change);
    if (decision === "accept") return verdict === null;
    return verdict !== "revert" && change.state !== "edited";
  });
}

export function taskPicks(
  paths: readonly string[],
  shown: readonly string[],
  selected: readonly string[],
): Pick<ReviewSession, "extraPaths" | "skippedPaths"> {
  const onPdf = new Set(shown);
  const chosen = new Set(selected);
  return {
    extraPaths: paths.filter((path) => chosen.has(path) && !onPdf.has(path)),
    skippedPaths: shown.filter((path) => !chosen.has(path)),
  };
}

function skippedOf(session: ReviewSession): ReadonlySet<string> {
  return new Set(session.skippedPaths ?? []);
}

export function taskSelection(session: ReviewSession): { paths: string[]; units: Record<string, string[]> } {
  const skipped = skippedOf(session);
  const reverted = new Set(Object.keys(session.decisions).filter((id) => session.decisions[id] === "revert"));
  const { paths, units } = appliedSelection(
    session.files.filter((file) => !skipped.has(file.path)),
    reverted,
  );
  return { paths: [...paths, ...session.extraPaths], units };
}

export function hidesReverted({ files, decisions, extraPaths }: ReviewSession): boolean {
  if (extraPaths.length === 0) return false;
  const shown = new Set(files.flatMap((file) => [`file:${file.key}`, ...file.units.map((unit) => unit.id)]));
  return Object.entries(decisions).some(([id, decision]) => decision === "revert" && !shown.has(id));
}

export function taskApplyCounts(session: ReviewSession): { changes: number; files: number } {
  const skipped = skippedOf(session);
  const changes = session.changes.filter(
    (change) => !skipped.has(change.path) && reviewDecisionOf(session, change) !== "revert",
  ).length;
  return { changes, files: session.extraPaths.length };
}

export function acceptedSkipped(session: ReviewSession): string[] {
  const skipped = skippedOf(session);
  const accepted = session.changes.filter(
    (change) => skipped.has(change.path) && reviewDecisionOf(session, change) === "accept",
  );
  return [...new Set(accepted.map((change) => change.path))];
}

export function openNotes(items: readonly PdfAnnotation[]): { comments: PdfAnnotation[]; notes: PdfAnnotation[] } {
  const drafts = items.filter((item) => item.status === "draft");
  return {
    comments: drafts.filter((item) => item.origin === "review"),
    notes: drafts.filter((item) => item.origin !== "review"),
  };
}

export function feedbackCounts(session: ReviewSession, items: readonly PdfAnnotation[]) {
  const { comments, notes } = openNotes(items);
  const reverted = session.changes.filter((change) => reviewDecisionOf(session, change) === "revert").length;
  return { reverted, comments: comments.length, notes: notes.length };
}

export function nextActiveKey(session: ReviewSession, direction: 1 | -1, undecidedOnly = false): string | null {
  const list = session.changes;
  const at = Math.max(
    -1,
    list.findIndex((change) => change.key === session.activeKey),
  );
  for (let offset = 1; offset <= list.length; offset += 1) {
    const candidate = list[(((at + direction * offset) % list.length) + list.length) % list.length];
    if (!undecidedOnly || reviewDecisionOf(session, candidate) === null) return candidate.key;
  }
  return null;
}

export function chosenLayout(current: ReviewLayout, choice: ReviewViewChoice): ReviewLayout {
  return choice === "both" ? { view: current.view, split: true } : { view: choice, split: false };
}
