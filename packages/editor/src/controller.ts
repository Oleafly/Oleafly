import { EditorView } from "@codemirror/view";
import {
  EditorSelection,
  type EditorState,
  type Extension,
  findClusterBreak,
  type SelectionRange,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import { isolateHistory, undo, redo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { CodeMirror, getCM } from "@replit/codemirror-vim";
import { byAssistant } from "./collaboration";
import type { SourceWord } from "./forward-sync";
import { renderedTex, sourceOffset } from "./tex-text";
import {
  contextMatches,
  contextScores,
  convincingFarMatch,
  type WordContext,
  type WordRange,
} from "./word-context";

export type { WordContext, WordRange } from "./word-context";
export {
  findWordOnPages,
  linesFromAnchor,
  pickForwardLine,
  type PageRect,
  type PdfTextRun,
  type SourceWord,
  type SyncTexLine,
} from "./forward-sync";

let view: EditorView | null = null;
let documentPath: string | null = null;

type DocumentReadyListener = (path: string | null, view: EditorView | null) => void;
const documentReadyListeners = new Set<DocumentReadyListener>();

function publishDocumentReady() {
  for (const listener of documentReadyListeners) listener(documentPath, view);
}

export function setEditorView(v: EditorView | null) {
  view = v;
  if (!v) documentPath = null;
  publishDocumentReady();
}

export function getEditorView(): EditorView | null {
  return view;
}

export function setEditorDocumentPath(path: string | null) {
  documentPath = path;
  publishDocumentReady();
}

export function getEditorDocumentPath(): string | null {
  return documentPath;
}

export function subscribeEditorDocument(
  listener: DocumentReadyListener,
): () => void {
  documentReadyListeners.add(listener);
  listener(documentPath, view);
  return () => {
    documentReadyListeners.delete(listener);
  };
}

export function waitForEditorDocument(
  path: string,
  signal?: AbortSignal,
): Promise<EditorView | null> {
  if (documentPath === path && view) return Promise.resolve(view);
  if (signal?.aborted) return Promise.resolve(null);

  return new Promise((resolve) => {
    const finish = (readyView: EditorView | null) => {
      documentReadyListeners.delete(onReady);
      signal?.removeEventListener("abort", onAbort);
      resolve(readyView);
    };
    const onReady: DocumentReadyListener = (readyPath, readyView) => {
      if (readyPath === path && readyView) finish(readyView);
    };
    const onAbort = () => finish(null);
    documentReadyListeners.add(onReady);
    signal?.addEventListener("abort", onAbort, { once: true });

    if (documentPath === path && view) finish(view);
  });
}

export interface BackgroundDocumentChange {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export type BackgroundDocumentEditor = (
  path: string,
  base: string,
  changes: readonly BackgroundDocumentChange[],
) => boolean;

let backgroundDocumentEditor: BackgroundDocumentEditor | null = null;

export function registerBackgroundDocumentEditor(editor: BackgroundDocumentEditor): () => void {
  backgroundDocumentEditor = editor;
  return () => {
    if (backgroundDocumentEditor === editor) backgroundDocumentEditor = null;
  };
}

export function editBackgroundDocument(
  path: string,
  base: string,
  changes: readonly BackgroundDocumentChange[],
): boolean {
  return backgroundDocumentEditor?.(path, base, changes) ?? false;
}

export function getCurrentLine(): number | null {
  const v = getEditorView();
  if (!v) return null;
  return v.state.doc.lineAt(v.state.selection.main.head).number;
}

interface ScreenBox {
  readonly top: number;
  readonly bottom: number;
  readonly left: number | null;
  readonly right: number | null;
}

interface ScrollSpot {
  readonly top: number;
  readonly left: number;
}

const SCROLL_MARGIN = 5;

function visibleBox(v: EditorView) {
  const scroller = v.scrollDOM;
  const box = scroller.getBoundingClientRect();
  const margins = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const source of v.state.facet(EditorView.scrollMargins)) {
    const margin = source(v);
    margins.top = Math.max(margins.top, margin?.top ?? 0);
    margins.bottom = Math.max(margins.bottom, margin?.bottom ?? 0);
    margins.left = Math.max(margins.left, margin?.left ?? 0);
    margins.right = Math.max(margins.right, margin?.right ?? 0);
  }
  return {
    top: box.top + margins.top,
    bottom: box.top + scroller.clientHeight * v.scaleY - margins.bottom,
    left: box.left + margins.left,
    right: box.left + scroller.clientWidth * v.scaleX - margins.right,
  };
}

function edgeRect(rects: ArrayLike<DOMRect>, atEnd: boolean): DOMRect | undefined {
  const list = Array.from(rects);
  return atEnd ? list.at(-1) : list[0];
}

function characterRect(node: Node, offset: number, side: -1 | 1): DOMRect | undefined {
  const text = node.nodeValue ?? "";
  const before = side < 0 ? offset > 0 : offset >= text.length;
  const from = before ? findClusterBreak(text, offset, false) : offset;
  const to = before ? offset : findClusterBreak(text, offset);
  const range = node.ownerDocument?.createRange();
  if (from >= to || typeof range?.getClientRects !== "function") return undefined;
  range.setStart(node, from);
  range.setEnd(node, to);
  return edgeRect(range.getClientRects(), before);
}

function caretRect(v: EditorView, pos: number, side: -1 | 1): DOMRect | undefined {
  const { node, offset } = v.domAtPos(pos, side);
  if (node.nodeType === Node.TEXT_NODE) return characterRect(node, offset, side);
  const after = node.childNodes[offset];
  const before = node.childNodes[offset - 1];
  const child = (side < 0 ? before : after) ?? (side < 0 ? after : before);
  if (!child) return undefined;
  const atEnd = child === before;
  if (child.nodeType === Node.TEXT_NODE) return characterRect(child, atEnd ? (child.nodeValue?.length ?? 0) : 0, atEnd ? -1 : 1);
  if (child.nodeType !== Node.ELEMENT_NODE) return undefined;
  return edgeRect((child as Element).getClientRects(), atEnd);
}

function endBox(v: EditorView, pos: number, side: -1 | 1): ScreenBox {
  const block = v.lineBlockAt(pos);
  const top = v.documentTop + block.top;
  const bottom = top + block.height;
  const rect = caretRect(v, pos, side);
  const slack = v.defaultLineHeight;
  if (rect && rect.height > 0 && rect.top >= top - slack && rect.bottom <= bottom + slack) return rect;
  return { top, bottom, left: null, right: null };
}

function headSide(range: SelectionRange): -1 | 1 {
  if (range.assoc) return range.assoc < 0 ? -1 : 1;
  return range.head > range.anchor ? -1 : 1;
}

function targetBox(v: EditorView, range: SelectionRange): ScreenBox {
  const head = endBox(v, range.head, headSide(range));
  if (range.empty) return head;
  const anchor = endBox(v, range.anchor, range.anchor > range.head ? -1 : 1);
  const known = head.left !== null && head.right !== null && anchor.left !== null && anchor.right !== null;
  return {
    top: Math.min(head.top, anchor.top),
    bottom: Math.max(head.bottom, anchor.bottom),
    left: known ? Math.min(head.left as number, anchor.left as number) : null,
    right: known ? Math.max(head.right as number, anchor.right as number) : null,
  };
}

function horizontalMove(target: ScreenBox, visible: ReturnType<typeof visibleBox>, margin: number): number {
  if (target.left === null || target.right === null) return 0;
  if (target.left < visible.left + margin) return target.left - visible.left - margin;
  if (target.right <= visible.right - margin) return 0;
  return Math.min(target.right - visible.right + margin, target.left - visible.left - margin);
}

function centredSpot(v: EditorView, range: SelectionRange, xMargin: number, yMargin: number): ScrollSpot {
  const visible = visibleBox(v);
  const target = targetBox(v, range);
  const fits = target.bottom - target.top <= visible.bottom - visible.top;
  const down = fits ? (target.top + target.bottom - visible.top - visible.bottom) / 2 : target.top - yMargin - visible.top;
  const across = horizontalMove(target, visible, xMargin);
  return { top: v.scrollDOM.scrollTop + down / v.scaleY, left: v.scrollDOM.scrollLeft + across / v.scaleX };
}

function scrollEditorTo(v: EditorView, spot: ScrollSpot) {
  if (spot.top !== v.scrollDOM.scrollTop) v.scrollDOM.scrollTop = spot.top;
  if (spot.left !== v.scrollDOM.scrollLeft) v.scrollDOM.scrollLeft = spot.left;
}

export function rangeIsInView(v: EditorView, range: SelectionRange): boolean {
  if (range.to > v.state.doc.length) return false;
  const visible = visibleBox(v);
  const target = targetBox(v, range);
  return target.top >= visible.top && target.bottom <= visible.bottom;
}

function centerInEditorScroller(
  v: EditorView,
  range: SelectionRange,
  options: { readonly y: string; readonly xMargin: number; readonly yMargin: number },
): boolean {
  if (options.y !== "center") return false;
  scrollEditorTo(v, centredSpot(v, range, options.xMargin, options.yMargin));
  return true;
}

export const centerWithinEditor: Extension = EditorView.scrollHandler.of(centerInEditorScroller);

function centersWithinEditor(v: EditorView): boolean {
  return v.state.facet(EditorView.scrollHandler).includes(centerInEditorScroller);
}

export function scrollEditorPositionLocally(v: EditorView, position: number) {
  const target = EditorSelection.cursor(Math.min(Math.max(0, position), v.state.doc.length));
  if (centersWithinEditor(v)) {
    v.dispatch({ effects: EditorView.scrollIntoView(target, { y: "center" }) });
    return;
  }
  v.requestMeasure({
    read: (current) => centredSpot(current, target, SCROLL_MARGIN, SCROLL_MARGIN),
    write: (spot, current) => scrollEditorTo(current, spot),
  });
}

/**
 * Reveal a source range without invoking the browser's ancestor-scrolling
 * algorithm.
 *
 * CodeMirror's `scrollIntoView` effect is useful in ordinary pages, but a
 * desktop split-pane shell must never allow a source jump to move the document
 * root. In WebKit, a far-away PDF/outline jump can otherwise center the editor
 * by scrolling every scrollable ancestor, which pulls the application toolbar
 * above the viewport. Measure the document position through CodeMirror, then
 * move only its own `.cm-scroller`.
 */
export function revealEditorRange(
  v: EditorView,
  from: number,
  to: number = from,
) {
  const max = v.state.doc.length;
  const a = Math.min(Math.max(0, from), max);
  const b = Math.min(Math.max(a, to), max);
  const selection = EditorSelection.single(a, b);

  if (centersWithinEditor(v)) {
    v.dispatch({ selection, effects: EditorView.scrollIntoView(EditorSelection.range(b, a), { y: "center" }) });
  } else {
    v.dispatch({ selection });
    scrollEditorPositionLocally(v, a);
  }

  // CodeMirror prevents scrolling and synchronizes the DOM selection while
  // suppressing its observer. Focusing contentDOM directly can restore the
  // old browser selection and overwrite this navigation when focus returns
  // from a toolbar or another editor on Windows.
  v.focus();
}

export function gotoLine(line: number, column?: number, endColumn?: number) {
  const v = getEditorView();
  if (!v) return;
  const n = Math.min(Math.max(1, line), v.state.doc.lines);
  const lineObj = v.state.doc.line(n);
  const at = (value: number | undefined) => (value === undefined ? 0 : Math.min(Math.max(0, value - 1), lineObj.length));
  revealEditorRange(v, lineObj.from + at(column), lineObj.from + at(endColumn ?? column));
}

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}\u200C\u200D]/u;

function characterBefore(text: string, index: number): string | undefined {
  return index > 0 ? Array.from(text.slice(Math.max(0, index - 2), index)).pop() : undefined;
}

function characterAt(text: string, index: number): string | undefined {
  const codePoint = text.codePointAt(index);
  return codePoint === undefined ? undefined : String.fromCodePoint(codePoint);
}

/**
 * Lines on each side of the reported line searched for the clicked word.
 * SyncTeX names the right line for almost every word, but table cells come out
 * a row or two off and `\maketitle` text a few lines below `\title`.
 */
const NEAR_LINES = 3;
const LINE_PENALTY = 1.5;
/**
 * A near match whose context scores this much is taken without looking
 * further. Below it, a match elsewhere in the file can win, but only on the
 * evidence `convincingFarMatch` asks for: without that a generated word
 * ("Figure", a section number, a citation label) jumped to whatever spelled
 * the same anywhere in the file, since "of the" lines up almost everywhere.
 * This is what finds `\title` text, which SyncTeX puts on the `\maketitle` line.
 */
const NEAR_EVIDENCE = 3;

/**
 * The whole word when the clicked one is half of a word LaTeX hyphenated at a
 * line end ("sec-" then "tion"), with the other half taken out of the context.
 */
function rejoinHyphenated(word: string, context: WordContext | undefined) {
  if (!context) return null;
  const next = /^-\s+([\p{L}\p{M}]+)/u.exec(context.after);
  if (next) return { word: word + next[1], context: { ...context, after: context.after.slice(next[0].length) } };
  const trimmed = context.before.trimEnd();
  if (trimmed.length === context.before.length || !trimmed.endsWith("-")) return null;
  const hyphen = trimmed.length - 1;
  let start = hyphen;
  for (let previous = characterBefore(trimmed, start); previous && HYPHENATED_LETTER.test(previous); ) {
    start -= previous.length;
    previous = characterBefore(trimmed, start);
  }
  if (start === hyphen) return null;
  return { word: trimmed.slice(start, hyphen) + word, context: { ...context, before: context.before.slice(0, start) } };
}

const HYPHENATED_LETTER = /^[\p{L}\p{M}]$/u;

interface WordCandidate extends WordRange {
  distance: number;
  standalone: boolean;
}

function best<T>(items: readonly T[], score: (item: T, index: number) => number): T | undefined {
  let chosen: T | undefined;
  let chosenScore = Number.NEGATIVE_INFINITY;
  items.forEach((item, index) => {
    const value = score(item, index);
    if (value > chosenScore + 1e-9) {
      chosen = item;
      chosenScore = value;
    }
  });
  return chosen;
}

export function wordRangeNearLine(doc: Text, line: number, word: string, context?: WordContext): WordRange | null {
  const clicked = word.trim().normalize("NFC");
  if (!clicked) return null;
  const total = doc.lines;
  const target = Math.min(Math.max(1, line), total);
  const isWordChar = (c: string | undefined) => !!c && WORD_CHARACTER.test(c);

  const findInLine = (needle: string, ln: number): WordCandidate[] => {
    const l = doc.line(ln);
    const rendered = renderedTex(l.text);
    const text = rendered.text;
    const offset = (index: number, roundUp: boolean) => l.from + sourceOffset(rendered, index, roundUp);
    const found: WordCandidate[] = [];
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
      const before = characterBefore(text, i);
      const standalone = !isWordChar(before) && before !== "\\" && !isWordChar(characterAt(text, i + needle.length));
      let start = i;
      let end = i + needle.length;
      while (isWordChar(characterBefore(text, start))) start -= (characterBefore(text, start) as string).length;
      while (isWordChar(characterAt(text, end))) end += (characterAt(text, end) as string).length;
      found.push({ from: offset(start, false), to: offset(end, true), distance: Math.abs(ln - target), standalone });
    }
    return found;
  };

  const find = (needle: string, around: WordContext | undefined): WordCandidate | undefined => {
    const near: WordCandidate[] = [];
    for (let d = 0; d <= NEAR_LINES; d++) {
      for (const ln of d === 0 ? [target] : [target - d, target + d]) {
        if (ln >= 1 && ln <= total) near.push(...findInLine(needle, ln));
      }
    }
    const whole = near.filter((candidate) => candidate.standalone);
    const pool = whole.length ? whole : near;
    const scores = contextScores(doc, pool, around);
    const nearest = best(
      pool.map((candidate, index) => ({ candidate, score: scores[index] })),
      (entry) => entry.score - LINE_PENALTY * entry.candidate.distance,
    );
    if (nearest && (!around || nearest.score >= NEAR_EVIDENCE)) return nearest.candidate;
    if (!around) return undefined;
    return findFar(needle, around) ?? nearest?.candidate;
  };

  const findFar = (needle: string, around: WordContext): WordCandidate | undefined => {
    const far: WordCandidate[] = [];
    for (let ln = 1; ln <= total; ln++) {
      if (Math.abs(ln - target) > NEAR_LINES) {
        far.push(...findInLine(needle, ln).filter((candidate) => candidate.standalone));
      }
    }
    const ranked = contextMatches(doc, far, around)
      .map((match, index) => ({ candidate: far[index], ...match }))
      .sort((a, b) => b.score - a.score);
    const [first, second] = ranked;
    return convincingFarMatch(first, second) ? first.candidate : undefined;
  };

  const joined = rejoinHyphenated(clicked, context);
  const chosen = (joined && find(joined.word, joined.context)) || find(clicked, context);
  return chosen ? { from: chosen.from, to: chosen.to } : null;
}

export function selectWordNearLine(line: number, word: string, context?: WordContext): boolean {
  const v = getEditorView();
  if (!v) return false;
  const range = wordRangeNearLine(v.state.doc, line, word, context);
  if (!range) return false;
  revealEditorRange(v, range.from, range.to);
  return true;
}

export interface QuotedText extends WordContext {
  text: string;
}

const QUOTED_WORD = /[\p{L}\p{M}\p{N}\u200C\u200D]+/gu;
const LETTER = /\p{L}/u;

function trimmedLines(doc: Text, first: number, last: number): WordRange {
  const from = doc.line(first).from;
  const to = doc.line(last).to;
  const text = doc.sliceString(from, to);
  const start = text.length - text.trimStart().length;
  return { from: from + start, to: Math.max(from + start, to - (text.length - text.trimEnd().length)) };
}

export function quoteRange(doc: Text, startLine: number, endLine: number, quote: QuotedText): WordRange {
  const first = Math.min(Math.max(1, Math.min(startLine, endLine)), doc.lines);
  const last = Math.min(Math.max(first, startLine, endLine), doc.lines);
  const words = [...quote.text.matchAll(QUOTED_WORD)];
  const lettered = words.filter((word) => LETTER.test(word[0]));
  const head = lettered[0] ?? words[0];
  const tail = lettered.at(-1) ?? words.at(-1);
  if (head && tail) {
    const headEnd = head.index + head[0].length;
    const tailEnd = tail.index + tail[0].length;
    const from = wordRangeNearLine(doc, first, head[0], {
      before: `${quote.before} ${quote.text.slice(0, head.index)}`,
      after: `${quote.text.slice(headEnd)} ${quote.after}`,
    });
    const to = wordRangeNearLine(doc, last, tail[0], {
      before: `${quote.before} ${quote.text.slice(0, tail.index)}`,
      after: `${quote.text.slice(tailEnd)} ${quote.after}`,
    });
    if (from && to && to.to > from.from) return { from: from.from, to: to.to };
  }
  return trimmedLines(doc, first, last);
}

/**
 * Selects the word at a 0-based column of a 1-based line when it is the word
 * that was clicked, and reports whether it did. Typst's preview server names
 * the clicked character exactly, but a click on link text can come back
 * elsewhere in the line.
 */
export function selectWordAt(line: number, column: number, word: string): boolean {
  const v = getEditorView();
  if (!v || line < 1 || line > v.state.doc.lines) return false;
  const l = v.state.doc.line(line);
  const text = l.text;
  const isWordChar = (c: string | undefined) => !!c && WORD_CHARACTER.test(c);
  let at = Math.min(Math.max(0, column), text.length);
  if (!isWordChar(characterAt(text, at)) && isWordChar(characterBefore(text, at))) {
    at -= (characterBefore(text, at) as string).length;
  }
  if (!isWordChar(characterAt(text, at))) return false;
  let start = at;
  let end = at;
  while (isWordChar(characterBefore(text, start))) start -= (characterBefore(text, start) as string).length;
  while (isWordChar(characterAt(text, end))) end += (characterAt(text, end) as string).length;
  const found = text.slice(start, end).normalize("NFC").toLowerCase();
  if (found !== word.trim().normalize("NFC").toLowerCase()) return false;
  revealEditorRange(v, l.from + start, l.from + end);
  return true;
}

const SOURCE_AROUND = 300;

/**
 * The word the cursor is in, or the one it just left, with the source text on
 * each side, so the PDF side can find the same spot. Null off a word and on a
 * command name, which never reaches the PDF.
 */
export function wordAtCursor(): SourceWord | null {
  const v = getEditorView();
  if (!v) return null;
  const doc = v.state.doc;
  const head = v.state.selection.main.head;
  const line = doc.lineAt(head);
  // Read the line as the PDF shows it, so a cursor in `caf\'e` looks for "café".
  const rendered = renderedTex(line.text);
  const text = rendered.text;
  const isWordChar = (c: string | undefined) => !!c && WORD_CHARACTER.test(c);
  let at = head - line.from;
  if (rendered.offsets) {
    let mapped = 0;
    for (const [source, shown] of rendered.offsets) {
      if (source > at) break;
      mapped = shown;
    }
    at = mapped;
  }
  if (!isWordChar(characterAt(text, at)) && isWordChar(characterBefore(text, at))) {
    at -= (characterBefore(text, at) as string).length;
  }
  if (!isWordChar(characterAt(text, at))) return null;
  let start = at;
  let end = at;
  while (isWordChar(characterBefore(text, start))) start -= (characterBefore(text, start) as string).length;
  while (isWordChar(characterAt(text, end))) end += (characterAt(text, end) as string).length;
  if (characterBefore(text, start) === "\\") return null;
  const from = line.from + sourceOffset(rendered, start, false);
  const to = line.from + sourceOffset(rendered, end, true);
  return {
    word: text.slice(start, end),
    before: doc.sliceString(Math.max(0, from - SOURCE_AROUND), from),
    after: doc.sliceString(to, Math.min(doc.length, to + SOURCE_AROUND)),
  };
}

export function gotoRange(from: number, to: number) {
  const v = getEditorView();
  if (!v) return;
  const max = v.state.doc.length;
  const a = Math.min(Math.max(0, from), max);
  const b = Math.min(Math.max(0, to), max);
  revealEditorRange(v, a, b);
}

export interface InsertOptions {
  byAssistant?: boolean;
}

function insertedBy(options: InsertOptions | undefined): Pick<TransactionSpec, "annotations" | "effects"> {
  return options?.byAssistant ? byAssistant() : { annotations: isolateHistory.of("full") };
}

export function insertAtCursor(text: string, options?: InsertOptions) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  v.dispatch({
    changes: { from: sel.from, to: sel.to, insert: text },
    selection: { anchor: sel.from + text.length },
    ...insertedBy(options),
  });
  v.focus();
}

export function replaceRange(from: number, to: number, text: string, options?: InsertOptions) {
  const v = getEditorView();
  if (!v) return;
  const len = v.state.doc.length;
  const a = Math.max(0, Math.min(from, len));
  const b = Math.max(a, Math.min(to, len));
  v.dispatch({
    changes: { from: a, to: b, insert: text },
    selection: { anchor: a + text.length },
    ...insertedBy(options),
  });
  v.focus();
}

export function wrapSelection(before: string, after: string) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  const selected = v.state.sliceDoc(sel.from, sel.to);
  v.dispatch({
    changes: {
      from: sel.from,
      to: sel.to,
      insert: `${before}${selected}${after}`,
    },
    selection: {
      anchor: sel.from + before.length,
      head: sel.to + before.length,
    },
    annotations: isolateHistory.of("full"),
  });
  v.focus();
}

export function insertTemplate(template: string, selStart: number, selEnd: number) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  v.dispatch({
    changes: { from: sel.from, to: sel.to, insert: template },
    selection: { anchor: sel.from + selStart, head: sel.from + selEnd },
    annotations: isolateHistory.of("full"),
  });
  v.focus();
}

export function wrapSelectionOrPlaceholder(before: string, after: string, placeholder: string) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  const content = sel.from !== sel.to ? v.state.sliceDoc(sel.from, sel.to) : placeholder;
  insertTemplate(`${before}${content}${after}`, before.length, before.length + content.length);
}

export function insertEnvironment(name: string) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  const block = environmentBlock(v.state, sel.from, sel.to, name);
  v.dispatch({
    changes: { from: block.from, to: block.to, insert: block.text },
    selection: { anchor: block.from + block.cursor },
    annotations: isolateHistory.of("full"),
  });
  v.focus();
}

const LEADING_SPACE = /^[ \t]*/u;

function leadingSpace(text: string): string {
  return LEADING_SPACE.exec(text)?.[0] ?? "";
}

function indentAbove(state: EditorState, lineNumber: number): string | null {
  for (let number = lineNumber - 1; number >= 1; number -= 1) {
    const text = state.doc.line(number).text;
    if (text.trim() !== "") return leadingSpace(text);
  }
  return null;
}

export function environmentBlock(
  state: EditorState,
  from: number,
  to: number,
  name: string,
): { from: number; to: number; text: string; cursor: number } {
  const unit = "  ";
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  const before = state.sliceDoc(first.from, from);
  if (before.trim() !== "") {
    const head = `\\begin{${name}}\n${unit}`;
    const inner = state.sliceDoc(from, to);
    return { from, to, text: `${head}${inner}\n\\end{${name}}\n`, cursor: head.length + inner.length };
  }
  const own = leadingSpace(state.sliceDoc(first.from, first.to));
  const above = indentAbove(state, first.number);
  const outer = above !== null && above.length < own.length ? above : own;
  const after = state.sliceDoc(to, last.to);
  const lines = state.sliceDoc(first.from, to).split("\n");
  const common = Math.min(...lines.filter((line) => line.trim() !== "").map((line) => leadingSpace(line).length), own.length);
  const inner = lines.map((line) => (line.trim() === "" ? "" : `${outer}${unit}${line.slice(common)}`)).join("\n") || `${outer}${unit}`;
  const head = `${outer}\\begin{${name}}\n`;
  let tail = `\n${outer}`;
  if (after.trim() === "") tail = last.to === state.doc.length ? "\n" : "";
  return {
    from: first.from,
    to: after.trim() === "" ? last.to : to,
    text: `${head}${inner}\n${outer}\\end{${name}}${tail}`,
    cursor: head.length + inner.length,
  };
}

export function insertListEnvironment(name: string) {
  const v = getEditorView();
  if (!v) return;
  const sel = v.state.selection.main;
  const items = v.state
    .sliceDoc(sel.from, sel.to)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const body = items.length > 0 ? items.map((item) => String.raw`  \item ${item}`).join("\n") : String.raw`  \item `;
  const head = `\\begin{${name}}\n`;
  const cursor = head.length + body.length;
  insertTemplate(`${head}${body}\n\\end{${name}}\n`, cursor, cursor);
}

export function focusEditor() {
  getEditorView()?.focus();
}

export function editorUndo() {
  const v = getEditorView();
  if (v) undo(v);
}
export function editorRedo() {
  const v = getEditorView();
  if (v) redo(v);
}

/**
 * Runs history through the Vim adapter when the published source view is in
 * Vim mode. The adapter also restores Vim's expected cursor/selection state,
 * which CodeMirror's bare history commands cannot do on their own.
 */
export function editorVimUndo(): boolean {
  const v = getEditorView();
  const cm = v ? getCM(v) : null;
  if (!cm?.state.vim) return false;
  cm.operation(() => CodeMirror.commands.undo(cm));
  return true;
}

export function editorVimRedo(): boolean {
  const v = getEditorView();
  const cm = v ? getCM(v) : null;
  if (!cm?.state.vim) return false;
  cm.operation(() => CodeMirror.commands.redo(cm));
  return true;
}

export function editorFind() {
  const v = getEditorView();
  if (v) openSearchPanel(v);
}

export function insertText(text: string) {
  insertAtCursor(text);
}
