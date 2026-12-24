// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { Direction, EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bidiView } from "./bidi-view";
import { rtlText } from "./rtl-text";
import { stubRangeGeometry } from "./test-geometry";

const ROW = 10;
const HEIGHT = 20;
let view: EditorView | null = null;

/** Lays the text out in rows of ten characters. */
function open(doc: string, { wrap = true, corrected = true } = {}): EditorView {
  const editor = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [wrap ? EditorView.lineWrapping : [], EditorView.perLineTextDirection.of(true), corrected ? bidiView : []],
    }),
  });
  vi.spyOn(editor, "coordsAtPos").mockImplementation((pos) => {
    const top = Math.floor(pos / ROW) * HEIGHT;
    return { left: 0, right: 0, top, bottom: top + HEIGHT };
  });
  view = editor;
  return editor;
}

function boundary(editor: EditorView, at: number, forward: boolean, assoc = 0): number {
  return editor.moveToLineBoundary(EditorSelection.cursor(at, assoc), forward).head;
}

beforeAll(stubRangeGeometry);

afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});

describe("bidiView", () => {
  it("goes to the first and last character of a row in a mixed-direction line", () => {
    const editor = open("سلام \\emph{word} دنیا و متن");
    expect([boundary(editor, 4, false), boundary(editor, 4, true)]).toEqual([0, 10]);
    expect([boundary(editor, 14, false), boundary(editor, 14, true)]).toEqual([10, 20]);
    expect([boundary(editor, 25, false), boundary(editor, 25, true)]).toEqual([20, editor.state.doc.length]);
  });

  it("keeps the row the caret is drawn on where one row ends and the next starts", () => {
    const editor = open("سلام \\emph{word} دنیا و متن");
    expect([boundary(editor, 10, false, -1), boundary(editor, 10, true, -1)]).toEqual([0, 10]);
    expect([boundary(editor, 10, false, 1), boundary(editor, 10, true, 1)]).toEqual([10, 20]);
  });

  it("stays inside its own line", () => {
    const editor = open("English\nسلام x\n");
    expect([boundary(editor, 9, false), boundary(editor, 12, true)]).toEqual([8, 14]);
    expect(boundary(editor, 15, false)).toBe(15);
  });

  it.each([
    ["left-to-right text", "plain words here", true],
    ["unwrapped lines", "سلام دنیا", false],
  ])("leaves %s to CodeMirror", (_name, doc, wrap) => {
    const coords = vi.spyOn(EditorView.prototype, "posAtCoords").mockReturnValue(3);
    const corrected = open(doc, { wrap });
    const expected = open(doc, { wrap, corrected: false });
    expect(boundary(corrected, 5, false)).toBe(boundary(expected, 5, false));
    expect(coords.mock.calls.length).toBe(wrap ? 2 : 0);
    corrected.destroy();
  });

  it.each([
    ["Adlam", "𞤀𞤣𞤤𞤢𞤥"],
    ["Hanifi Rohingya", "𐴀𐴝𐴁"],
    ["Arabic Extended-A", "ࢭࢮ"],
    ["Hebrew presentation forms", "\ufb2a\ufb2b"],
  ])("reads %s from right to left", (_name, text) => {
    const runs = (editor: EditorView) =>
      editor.bidiSpans(editor.state.doc.line(1)).map((span) => [span.from, span.to, span.dir]);
    const [latin, end] = [3, 3 + text.length];
    const editor = open(`ab ${text}`);
    expect(runs(editor)).toEqual([
      [0, latin, Direction.LTR],
      [latin, end, Direction.RTL],
    ]);
    const plain = open(`ab ${text}`, { corrected: false });
    expect(runs(plain)).toEqual([[0, end, Direction.LTR]]);
    editor.destroy();
  });

  it.each([
    ["after a marked word", "سلام دنیا", 9, "سلام دنیا"],
    ["after text that is not marked", "سلام x", 6, " x"],
  ])("keeps the browser's caret in the text %s", (_name, doc, at, text) => {
    const editor = new EditorView({
      parent: document.body,
      state: EditorState.create({ extensions: [EditorView.perLineTextDirection.of(true), rtlText, bidiView] }),
    });
    view = editor;
    editor.focus();
    editor.dispatch({ changes: { from: 0, insert: doc }, selection: { anchor: at } });
    const selection = document.getSelection();
    expect(selection?.focusNode?.nodeType).toBe(Node.TEXT_NODE);
    expect(selection?.focusNode?.nodeValue).toBe(text);
    expect(selection?.focusOffset).toBe(text.length);
    expect(editor.posAtDOM(selection?.focusNode as Node, selection?.focusOffset)).toBe(at);
  });

  it("hands the view back unchanged", () => {
    const editor = open("سلام");
    const { moveToLineBoundary, bidiSpans } = EditorView.prototype;
    expect(editor.moveToLineBoundary).not.toBe(moveToLineBoundary);
    editor.setState(EditorState.create({ doc: "plain" }));
    expect(editor.moveToLineBoundary).toBe(moveToLineBoundary);
    expect(editor.bidiSpans).toBe(bidiSpans);
  });
});
