import type { EditorState } from "@codemirror/state";
import { latexMaskedSlice } from "./latex-lexical";

const SCAN = 200 * 1024;
const TABLE_EDGE = /\\(begin|end)[ \t]*\{(tabular\*?|tabularx|tabulary|longtable)\}/gu;

export function sourceTableRange(state: EditorState, pos: number): { from: number; to: number } | null {
  const from = Math.max(0, pos - SCAN);
  const text = latexMaskedSlice(state, from, Math.min(state.doc.length, pos + SCAN));
  const open: number[] = [];
  for (const match of text.matchAll(TABLE_EDGE)) {
    const at = from + match.index;
    const end = at + match[0].length;
    if (match[1] === "begin") {
      if (at > pos && open.length === 0) return null;
      open.push(at);
      continue;
    }
    const start = open.pop();
    if (start !== undefined && start <= pos && end >= pos) return { from: start, to: end };
  }
  return null;
}

export function inSourceTable(state: EditorState, pos = state.selection.main.head): boolean {
  return sourceTableRange(state, pos) !== null;
}
