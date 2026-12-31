import { codeFolding, foldService } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { bibtexEntryEnd, type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";

const WINDOW = 100_000;
const FIRST_CHUNK = 2_000;

interface EntryBounds {
  to?: number;
  stop?: RegExp;
}

export interface BibtexEntryReach {
  readonly head: BibtexEntryHead;
  readonly end: number;
  readonly complete: boolean;
}

function insideCommentDirective(state: EditorState, lineStart: number): boolean {
  const from = Math.max(0, lineStart - WINDOW);
  const before = state.sliceDoc(from, lineStart);
  if (!/@comment\b/i.test(before)) return false;
  let line = 0;
  while (line < before.length) {
    const head = bibtexEntryHead(before, line);
    if (head) {
      const { end, complete } = bibtexEntryEnd(before, head);
      if (!complete) return head.type === "comment";
      line = end + 1;
      if (bibtexEntryHead(before, line)) continue;
    }
    const nl = before.indexOf("\n", line);
    line = nl < 0 ? before.length : nl + 1;
  }
  return false;
}

export function bibtexEntryReach(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
  { to = state.doc.length, stop }: EntryBounds = {},
): BibtexEntryReach | null {
  const { doc } = state;
  const head = bibtexEntryHead(state.sliceDoc(lineStart, lineEnd));
  if (!head || insideCommentDirective(state, lineStart)) return null;
  const isComment = head.type === "comment";
  const limit = Math.min(to, lineEnd + WINDOW);
  let last = lineEnd;
  let number = doc.lineAt(lineStart).number + 1;
  let chunk = FIRST_CHUNK;
  for (;;) {
    const chunkEnd = Math.min(limit, last + chunk);
    let stopped = false;
    while (number <= doc.lines && last < chunkEnd) {
      const line = doc.line(number);
      if ((!isComment && bibtexEntryHead(line.text)) || stop?.test(line.text)) {
        stopped = true;
        break;
      }
      last = line.to;
      number += 1;
    }
    const sliceEnd = Math.min(last, to);
    const { end, complete } = bibtexEntryEnd(state.sliceDoc(lineStart, sliceEnd), head);
    if (complete || stopped || number > doc.lines || last >= limit) {
      return { head, end: lineStart + end, complete };
    }
    chunk *= 4;
  }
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
