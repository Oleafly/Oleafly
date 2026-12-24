import { EditorSelection, type Extension, type Line, type SelectionRange } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { hasRtlText } from "@oleafly/latex/text-direction";

// Right-to-left letters that CodeMirror's own table reads as left to right: Arabic Extended-A,
// the presentation forms, and scripts outside the first plane such as Adlam and Hanifi Rohingya.
const UNLISTED_RTL = /[\u200f\u08ad-\u08ff\ufb1d-\ufb4f\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/gu;
const LISTED_RTL_LETTER = "\u05d0";

/** The same line with those letters swapped for one CodeMirror knows, so its runs come out right. */
function withListedLetters(line: Line): Line {
  const text = line.text.replace(UNLISTED_RTL, (letter) => LISTED_RTL_LETTER.repeat(letter.length));
  return text === line.text ? line : { from: line.from, to: line.to, number: line.number, length: line.length, text };
}

/** How far down the character after `at` is drawn. Text only ever moves down as a line goes on. */
function rowMiddle(view: EditorView, at: number): number | null {
  const box = view.coordsAtPos(at, 1);
  return box && (box.top + box.bottom) / 2;
}

function lastMatching(from: number, to: number, matches: (at: number) => boolean): number {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (matches(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The first or last position of the row the caret is on, or null when CodeMirror's answer is right. */
function rowBoundary(view: EditorView, start: SelectionRange, forward: boolean): SelectionRange | null {
  const line = view.lineBlockAt(start.head);
  if (!view.lineWrapping || line.length === 0 || !hasRtlText(view.state.sliceDoc(line.from, line.to))) return null;
  const last = line.to - 1;
  const caretAt = start.assoc < 0 && start.head > line.from ? start.head - 1 : Math.min(start.head, last);
  const caret = view.coordsAtPos(caretAt, 1);
  if (!caret) return null;
  const edge = forward
    ? lastMatching(caretAt, last, (at) => (rowMiddle(view, at) ?? Number.POSITIVE_INFINITY) < caret.bottom)
    : lastMatching(line.from - 1, caretAt - 1, (at) => at < line.from || (rowMiddle(view, at) ?? 0) < caret.top);
  return EditorSelection.cursor(edge + 1, forward ? -1 : 1);
}

const WEBKIT = typeof navigator !== "undefined" && /Apple Computer/.test(navigator.vendor);

/** The end of the text right before a caret that sits between elements, as after a marked word. */
function textBeforeCaret(node: Node | null, offset: number): Text | null {
  if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
  let before: Node | null = node.childNodes[offset - 1] ?? null;
  while (before && before.nodeType !== Node.TEXT_NODE) {
    if ((before as HTMLElement).contentEditable === "false") return null;
    before = before.lastChild;
  }
  return before as Text | null;
}

/**
 * Two answers CodeMirror gets wrong in right-to-left text. Every command that moves the caret asks
 * the view, so the view is where they are corrected.
 *
 * It finds the start and end of a wrapped line at the editor's left and right edges. Where
 * directions mix, the text at an edge can come from the middle of the line, so Home, End and
 * deleting to a line's end would stop there. It also reads some scripts as left to right, which
 * would swap the arrow keys in them.
 */
class BidiView {
  private readonly moveToLineBoundary: EditorView["moveToLineBoundary"];
  private readonly bidiSpans: EditorView["bidiSpans"];

  constructor(private readonly view: EditorView) {
    const { moveToLineBoundary, bidiSpans } = view;
    this.moveToLineBoundary = moveToLineBoundary;
    this.bidiSpans = bidiSpans;
    view.moveToLineBoundary = (start, forward, includeWrap = true) =>
      (includeWrap ? rowBoundary(view, start, forward) : null) ??
      moveToLineBoundary.call(view, start, forward, includeWrap);
    view.bidiSpans = (line) => bidiSpans.call(view, withListedLetters(line));
  }

  /**
   * After redrawing a line, CodeMirror leaves the caret beside a marked word instead of in it. Until
   * WebKit has laid the line out again, it takes that place for the start of a right-to-left line,
   * so a letter typed at once, as when queued keys arrive together, would land there.
   */
  docViewUpdate(view: EditorView) {
    const { main } = view.state.selection;
    if (!WEBKIT || !main.empty || !view.hasFocus || !hasRtlText(view.state.doc.lineAt(main.head).text)) return;
    const selection = view.contentDOM.ownerDocument.getSelection();
    if (!selection?.isCollapsed || !view.contentDOM.contains(selection.focusNode)) return;
    const text = textBeforeCaret(selection.focusNode, selection.focusOffset);
    if (text) selection.collapse(text, text.length);
  }

  destroy() {
    this.view.moveToLineBoundary = this.moveToLineBoundary;
    this.view.bidiSpans = this.bidiSpans;
  }
}

export const bidiView: Extension = ViewPlugin.fromClass(BidiView);
