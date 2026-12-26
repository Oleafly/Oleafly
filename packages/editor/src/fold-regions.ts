import { codeFolding, foldService } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";

const OPEN = /^\s*(?:%+|\/\/|<!--)\s*(?:#?region\b|BEGIN_FOLD\b)/iu;
const CLOSE = /^\s*(?:%+|\/\/|<!--)\s*(?:#?endregion\b|END_FOLD\b)/iu;
const MAX_LINES = 20_000;

export function regionFoldRange(state: EditorState, lineStart: number): { from: number; to: number } | null {
  const first = state.doc.lineAt(lineStart);
  if (!OPEN.test(first.text)) return null;
  let depth = 1;
  let at = first.to + 1;
  let seen = 0;
  if (first.number >= state.doc.lines) return null;
  for (const text of state.doc.iterLines(first.number + 1)) {
    if ((seen += 1) > MAX_LINES) return null;
    if (OPEN.test(text)) depth += 1;
    else if (CLOSE.test(text) && (depth -= 1) === 0) return { from: first.to, to: at + text.length };
    at += text.length + 1;
  }
  return null;
}

export function regionFolding(): Extension {
  return [codeFolding(), foldService.of(regionFoldRange)];
}
