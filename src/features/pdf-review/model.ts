import type { TurnFileState, TurnUnit } from "@/lib/agent-turns";
import type { ReviewDecisionKind, ReviewRef } from "@/lib/pdf-review";
import type { PdfAnnotation, SynctexRect } from "@/lib/tauri";

export type ReviewConversation = { kind: "chat"; chatId: string } | { kind: "acp"; sessionId: string };

export type ReviewTarget =
  | { kind: "turn"; projectId: string; snapshotId: string; conversation: ReviewConversation | null }
  | { kind: "task"; projectId: string; taskId: string; generation: number };

export type ReviewFileChange = "added" | "modified" | "deleted";

export interface ReviewFile {
  key: string;
  index: number;
  path: string;
  change: ReviewFileChange;
  units: TurnUnit[];
  before: string | null;
  after: string | null;
  state: TurnFileState;
  added: number | null;
  removed: number | null;
}

export type ReviewChangeState = "applied" | "undone" | "partial" | "edited" | "proposed";

export interface WordRun {
  text: string;
  changed: boolean;
}

export interface ReviewChange {
  key: string;
  number: number;
  fileKey: string;
  fileIndex: number;
  path: string;
  unitIds: string[];
  whole: ReviewFileChange | null;
  afterLines: [number, number] | null;
  beforeLines: [number, number] | null;
  afterBoxes: SynctexRect[];
  beforeBoxes: SynctexRect[];
  afterWords: SynctexRect[];
  beforeWords: SynctexRect[];
  removedAt: SynctexRect[];
  addedText: string;
  removedText: string;
  beforeRuns?: WordRun[];
  afterRuns?: WordRun[];
  beforeSource: string;
  afterSource: string;
  state: ReviewChangeState;
  noWordDifference: boolean;
  page: number;
  y: number;
}

export interface ElsewhereChange {
  key: string;
  page: number;
  rects: SynctexRect[];
  beforePage: number | null;
  beforeRects: SynctexRect[];
  addedText: string;
  removedText: string;
}

export interface ReviewDecisionEvent {
  key: string;
  previous: ReviewDecisionKind | null;
  next: ReviewDecisionKind | "comment";
  annotationId?: string;
}

const MAX_SOURCE_CHARS = 1_200;

export function reviewRef(target: ReviewTarget): ReviewRef {
  return target.kind === "turn"
    ? { kind: "turn", snapshotId: target.snapshotId }
    : { kind: "task", taskId: target.taskId, generation: target.generation };
}

export function sameTarget(left: ReviewTarget | null, right: ReviewTarget | null): boolean {
  if (left?.projectId !== right?.projectId) return false;
  if (left?.kind === "turn" && right?.kind === "turn") return left.snapshotId === right.snapshotId;
  if (left?.kind === "task" && right?.kind === "task") return left.taskId === right.taskId && left.generation === right.generation;
  return false;
}

export function liveSide(target: ReviewTarget): "after" | "before" {
  return target.kind === "turn" ? "after" : "before";
}

export function unitAfterLines(target: ReviewTarget, unit: TurnUnit): [number, number] | null {
  return target.kind === "turn" ? unit.currentLines : unit.afterLines;
}

export function unitBeforeLines(target: ReviewTarget, unit: TurnUnit): [number, number] | null {
  return target.kind === "turn" ? unit.beforeLines : unit.currentLines;
}

export function decisionId(change: Pick<ReviewChange, "unitIds" | "fileKey" | "whole">): string[] {
  return change.whole || change.unitIds.length === 0 ? [`file:${change.fileKey}`] : change.unitIds;
}

const TYPESET = /\.(tex|ltx|latex|typ|md|markdown|qmd|rmd|rnw|jnw|rtex|bib)$/iu;

export function typesetSource(path: string): boolean {
  return TYPESET.test(path);
}

export function sliceUtf16(text: string | null, from: number, to: number): string {
  if (!text) return "";
  const piece = text.slice(from, to);
  return piece.length > MAX_SOURCE_CHARS ? `${piece.slice(0, MAX_SOURCE_CHARS)}…` : piece;
}

function verticalOverlap(a: SynctexRect, b: SynctexRect): boolean {
  if (a.page !== b.page) return false;
  const overlap = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlap > Math.min(a.height, b.height) * 0.5;
}

export function sharesTypesetLine(a: readonly SynctexRect[], b: readonly SynctexRect[]): boolean {
  return a.some((left) => b.some((right) => verticalOverlap(left, right)));
}

export function uniqueRects(rects: readonly SynctexRect[]): SynctexRect[] {
  const out: SynctexRect[] = [];
  for (const rect of rects) {
    if (
      !out.some(
        (seen) =>
          seen.page === rect.page &&
          Math.abs(seen.x - rect.x) < 0.5 &&
          Math.abs(seen.y - rect.y) < 0.5 &&
          Math.abs(seen.width - rect.width) < 0.5,
      )
    ) {
      out.push(rect);
    }
  }
  return out.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
}

export function spanLines(a: [number, number] | null, b: [number, number] | null): [number, number] | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

export function withLastWords(changes: readonly ReviewChange[], previous: readonly ReviewChange[]): ReviewChange[] {
  const last = new Map(previous.map((change) => [change.key, change]));
  return changes.map((change) => {
    if (change.state !== "undone") return change;
    const known = last.get(change.key);
    if (!known || (!known.addedText && !known.removedText)) return { ...change, noWordDifference: false };
    return {
      ...change,
      addedText: known.addedText,
      removedText: known.removedText,
      beforeRuns: known.beforeRuns,
      afterRuns: known.afterRuns,
      noWordDifference: false,
    };
  });
}

export function readingOrder(changes: ReviewChange[]): ReviewChange[] {
  const sorted = [...changes].sort((a, b) => {
    const placedA = a.page > 0;
    const placedB = b.page > 0;
    if (placedA !== placedB) return placedA ? -1 : 1;
    if (placedA) return a.page - b.page || a.y - b.y || a.path.localeCompare(b.path);
    return a.path.localeCompare(b.path) || (a.afterLines?.[0] ?? 0) - (b.afterLines?.[0] ?? 0);
  });
  return sorted.map((change, index) => ({ ...change, number: index + 1 }));
}

export function overlapsLines(
  path: string,
  lines: [number, number] | null,
  source: { path: string; startLine: number; endLine: number } | null,
): boolean {
  if (!lines || source?.path !== path) return false;
  return source.startLine <= lines[1] && source.endLine >= lines[0];
}

export function linkedNotes(change: ReviewChange, annotations: readonly PdfAnnotation[]): PdfAnnotation[] {
  return annotations.filter(
    (annotation) =>
      annotation.status !== "resolved" && overlapsLines(change.path, change.afterLines, annotation.source),
  );
}

export function changesForNote(annotation: PdfAnnotation, changes: readonly ReviewChange[]): ReviewChange[] {
  return changes.filter((change) => overlapsLines(change.path, change.afterLines, annotation.source));
}

export function changeLabel(change: Pick<ReviewChange, "path" | "afterLines" | "beforeLines">): string {
  const lines = change.afterLines ?? change.beforeLines;
  if (!lines) return change.path;
  return lines[0] === lines[1] ? `${change.path}:${lines[0]}` : `${change.path}:${lines[0]}-${lines[1]}`;
}
