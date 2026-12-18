import { forEachDiagnostic } from "@codemirror/lint";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { isSpellingDiagnosticKind } from "@oleafly/editor";
import { proofreadingCardFor } from "@oleafly/editor/diagnostic-card";
import { compileProblems, type CompileProblemSource } from "@/lib/compile-log-problems";
import { compileFailed, NO_PROBLEMS, type ProblemCounts } from "@/lib/compile-problems";
import { documentStats } from "@/lib/document-stats";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import { engineLabel } from "@/lib/template-pack-browser";

export const WORD_COUNT_LIMIT = 500_000;
export const WORD_COUNT_DELAY_MS = 400;
export const INDENT_SIZES = [2, 4, 8] as const;

export type FindingKind = "spelling" | "style";

export interface CaretPosition {
  readonly line: number;
  readonly column: number;
  readonly selected: number;
}

interface FindingRange {
  from: number;
  to: number;
}

export const NO_CARET: CaretPosition = { line: 1, column: 1, selected: 0 };

const RESERVED_COLUMN = 100;

export const NO_RESERVE = "9 999 0";

export function caretPosition(state: EditorState): CaretPosition {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  let selected = 0;
  for (const range of state.selection.ranges) selected += range.to - range.from;
  return { line: line.number, column: head - line.from + 1, selected };
}

function widestOf(value: number): number {
  return value > 0 ? 10 ** String(value).length - 1 : 0;
}

export function positionReserve(state: EditorState): string {
  const caret = caretPosition(state);
  return [state.doc.lines, Math.max(caret.column, RESERVED_COLUMN), caret.selected].map((value) => widestOf(value)).join(" ");
}

export function reservedCaret(reserve: string): CaretPosition {
  const [line, column, selected] = reserve.split(" ").map(Number);
  return { line, column, selected };
}

export function selectedText(state: EditorState): string {
  return state.selection.ranges
    .filter((range) => !range.empty)
    .map((range) => state.sliceDoc(range.from, range.to))
    .join("\n");
}

export function countWords(text: string, path: string): number | null {
  return text.length > WORD_COUNT_LIMIT ? null : documentStats(text, path).words;
}

export function engineName(engine: DocumentEngineDescriptor): string {
  return engine.id === "latexmk" && engine.tex_flavor ? engineLabel(engine.tex_flavor) : engine.label;
}

export function shownProblems(source: CompileProblemSource, cleared: boolean): ProblemCounts {
  if (cleared) return NO_PROBLEMS;
  const { errors, warnings, info } = compileProblems(source);
  return { errors: errors === 0 && compileFailed(source.status) ? 1 : errors, warnings, info };
}

export function sameProblems(left: ProblemCounts, right: ProblemCounts): boolean {
  return left.errors === right.errors && left.warnings === right.warnings && left.info === right.info;
}

function findingIs(kind: FindingKind, findingKind: string | undefined, spellcheck: boolean): boolean {
  const spelling = spellcheck && isSpellingDiagnosticKind(findingKind);
  return kind === "spelling" ? spelling : !spelling;
}

export function revealNextFinding(view: EditorView, kind: FindingKind, spellcheck: boolean): boolean {
  const after = view.state.selection.main.to;
  const found: { first: FindingRange | null; next: FindingRange | null } = { first: null, next: null };
  forEachDiagnostic(view.state, (diagnostic, from, to) => {
    if (found.next) return;
    const card = proofreadingCardFor(diagnostic);
    if (!card || !findingIs(kind, card.kind, spellcheck)) return;
    found.first ??= { from, to };
    if (from > after) found.next = { from, to };
  });
  const target = found.next ?? found.first;
  if (!target) return false;
  view.dispatch({ selection: { anchor: target.from, head: target.to }, scrollIntoView: true });
  view.focus();
  return true;
}
