import { codeFolding, foldService } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { bibtexEntryEnd, type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";

const WINDOW = 100_000;

interface EntryBounds {
  to?: number;
  stop?: RegExp;
}

export interface BibtexEntryReach {
  readonly head: BibtexEntryHead;
  readonly end: number;
  readonly complete: boolean;
}

export function bibtexEntryReach(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
  { to = state.doc.length, stop }: EntryBounds = {},
): BibtexEntryReach | null {
  const { doc } = state;
  const head = bibtexEntryHead(state.sliceDoc(lineStart, lineEnd));
  if (!head) return null;
  const limit = Math.min(to, lineEnd + WINDOW);
  let last = lineEnd;
  for (let number = doc.lineAt(lineStart).number + 1; number <= doc.lines && last < limit; number += 1) {
    const line = doc.line(number);
    if (bibtexEntryHead(line.text) || stop?.test(line.text)) break;
    last = line.to;
  }
  const { end, complete } = bibtexEntryEnd(state.sliceDoc(lineStart, Math.min(last, to)), head);
  return { head, end: lineStart + end, complete };
}

export function bibtexEntryClose(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
  bounds?: EntryBounds,
): number | null {
  const reach = bibtexEntryReach(state, lineStart, lineEnd, bounds);
  return reach?.complete ? reach.end : null;
}

export function bibtexEntryFold(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
  bounds?: EntryBounds,
): { from: number; to: number } | null {
  const close = bibtexEntryClose(state, lineStart, lineEnd, bounds);
  return close !== null && close > lineEnd ? { from: lineEnd, to: close } : null;
}

export function bibtexFolding() {
  return [codeFolding(), foldService.of((state, lineStart, lineEnd) => bibtexEntryFold(state, lineStart, lineEnd))];
}
