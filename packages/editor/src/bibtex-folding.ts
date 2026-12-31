import { codeFolding, foldService } from "@codemirror/language";
import type { EditorState, Text } from "@codemirror/state";
import { bibtexEntryEnd, type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";
import type { Span } from "./latex-lexical";

const WINDOW = 100_000;
const FIRST_CHUNK = 2_000;
const COMMENT_LINE = /^[ \t]*@comment[ \t]*[{(]/gim;

interface EntryBounds {
  to?: number;
  stop?: RegExp;
}

export interface BibtexEntryReach {
  readonly head: BibtexEntryHead;
  readonly end: number;
  readonly complete: boolean;
}

interface CommentWindow extends Span {
  readonly comments: readonly Span[];
}

const commentWindows = new WeakMap<Text, CommentWindow>();

function readComments(doc: Text, near: number): CommentWindow {
  const { from } = doc.lineAt(Math.max(0, near - WINDOW));
  const to = Math.min(doc.length, near + WINDOW);
  const text = doc.sliceString(from, to);
  const comments: Span[] = [];
  let covered = 0;
  for (const { index } of text.matchAll(COMMENT_LINE)) {
    const head = bibtexEntryHead(text, index);
    if (!head || head.at < covered) continue;
    covered = bibtexEntryEnd(text, head).end;
    comments.push({ from: from + head.at, to: from + covered });
  }
  return { from, to, comments };
}

function insideComment(doc: Text, at: number): boolean {
  let window = commentWindows.get(doc);
  if (!window || at > window.to || (window.from > 0 && at < window.from + WINDOW)) {
    window = readComments(doc, at);
    commentWindows.set(doc, window);
  }
  return window.comments.some(({ from, to }) => from < at && at <= to);
}

export function bibtexEntryReach(
  state: EditorState,
  lineStart: number,
  lineEnd: number,
  { to = state.doc.length, stop }: EntryBounds = {},
): BibtexEntryReach | null {
  const { doc } = state;
  const head = bibtexEntryHead(state.sliceDoc(lineStart, lineEnd));
  if (!head || insideComment(doc, lineStart)) return null;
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
