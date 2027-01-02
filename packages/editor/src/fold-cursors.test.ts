import { codeFolding, foldedRanges, foldEffect, unfoldEffect } from "@codemirror/language";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { cursorsAroundFolds } from "./fold-cursors";

const DOC = ["0", "1 {", "2", "3 {", "4", "5", "6 }", "7", "8 }", "9", "10 {", "11", "12 }"].join("\n");
const OUTER = [1, 8];
const INNER = [3, 6];
const LAST = [10, 12];

function editor(...cursors: number[]) {
  let state = EditorState.create({
    doc: DOC,
    extensions: [codeFolding(), cursorsAroundFolds, EditorState.allowMultipleSelections.of(true)],
  });
  const { doc } = state;
  const block = ([first, last]: number[]) => ({ from: doc.line(first + 1).to, to: doc.line(last + 1).to });
  const on = (line: number) => doc.line(line + 1).from;
  const apply = (...specs: TransactionSpec[]) => {
    for (const spec of specs) state = state.update(spec).state;
  };
  apply({ selection: EditorSelection.create(cursors.map((line) => EditorSelection.cursor(on(line)))) });
  return {
    apply,
    on,
    close: (...blocks: number[][]) => apply({ effects: blocks.map((each) => foldEffect.of(block(each))) }),
    open: (...blocks: number[][]) => apply({ effects: blocks.map((each) => unfoldEffect.of(block(each))) }),
    lines: () => state.selection.ranges.map(({ head }) => state.doc.lineAt(head).number - 1),
    head: () => state.selection.main.head,
    lineEnd: (line: number) => state.doc.line(line + 1).to,
    selected: () => state.sliceDoc(state.selection.main.from, state.selection.main.to),
    closed: () => foldedRanges(state).size,
  };
}

describe("a cursor in a block that closes", () => {
  it("waits at the end of the block's first line and comes back when the block opens", () => {
    const { apply, on, close, open, head, lineEnd } = editor(4);
    apply({ selection: { anchor: on(4) + 1 } });
    close(OUTER);
    expect(head()).toBe(lineEnd(1));
    open(OUTER);
    expect(head()).toBe(on(4) + 1);
  });

  it("goes back in step by step, the way it came out", () => {
    const { close, open, lines } = editor(4);
    close(INNER);
    expect(lines()).toEqual([3]);
    close(OUTER);
    expect(lines()).toEqual([1]);
    open(OUTER);
    expect(lines()).toEqual([3]);
    open(INNER);
    expect(lines()).toEqual([4]);
  });

  it("comes back at once when everything opens", () => {
    const { close, open, lines } = editor(4);
    close(INNER);
    close(OUTER, LAST);
    open(OUTER, INNER, LAST);
    expect(lines()).toEqual([4]);
  });

  it("stays out while another block opens or closes", () => {
    const { close, open, lines } = editor(4);
    close(OUTER, LAST);
    open(LAST);
    expect(lines()).toEqual([1]);
    close(LAST);
    expect(lines()).toEqual([1]);
    open(OUTER);
    expect(lines()).toEqual([4]);
  });

  it("stays where you put it in the meantime", () => {
    const { apply, on, close, open, lines } = editor(4);
    close(OUTER);
    apply({ selection: { anchor: on(9) } });
    open(OUTER);
    expect(lines()).toEqual([9]);
  });

  it("follows its text when someone else edits above it", () => {
    const { apply, close, lines } = editor(11);
    const added = "new\nnew\n";
    close(LAST);
    apply({ changes: { from: 0, insert: added } });
    const [from, to] = [DOC.indexOf("10 {") + 4, DOC.length].map((at) => at + added.length);
    apply({ effects: unfoldEffect.of({ from, to }) });
    expect(lines()).toEqual([13]);
  });

  it("is moved together with the other cursors", () => {
    const { close, open, lines } = editor(4, 7, 9, 11);
    close(OUTER, LAST);
    expect(lines()).toEqual([1, 9, 10]);
    open(OUTER, LAST);
    expect(lines()).toEqual([4, 7, 9, 11]);
  });
});

describe("a selection", () => {
  it("loses only the end that is hidden", () => {
    const { apply, on, close, open, selected } = editor(0);
    apply({ selection: { anchor: 0, head: on(5) } });
    close(OUTER);
    expect(selected()).toBe("0\n1 {");
    open(OUTER);
    expect(selected()).toBe("0\n1 {\n2\n3 {\n4\n");
  });

  it("stays as it is around a whole block", () => {
    const { apply, on, close, selected } = editor(0);
    apply({ selection: { anchor: 0, head: on(9) } });
    close(OUTER);
    expect(selected()).toBe(DOC.slice(0, DOC.indexOf("9")));
  });
});

describe("folding that comes with a new cursor or text", () => {
  it("keeps a new cursor out of the block too", () => {
    const { apply, on, lines, closed } = editor(0);
    apply({ selection: { anchor: on(5) }, effects: foldEffect.of({ from: DOC.indexOf("1 {") + 3, to: DOC.indexOf("8 }") + 3 }) });
    expect(lines()).toEqual([1]);
    expect(closed()).toBe(1);
  });

  it("leaves a transaction that changes text alone", () => {
    const { apply, lines } = editor(4);
    apply({ changes: { from: 0, insert: "x" }, effects: foldEffect.of({ from: DOC.indexOf("1 {") + 4, to: DOC.indexOf("8 }") + 4 }) });
    expect(lines()).toEqual([4]);
  });
});
