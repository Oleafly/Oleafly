// @vitest-environment jsdom
import { foldAll, foldedRanges, unfoldCode } from "@codemirror/language";
import { EditorSelection, EditorState, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { bibtexFolding } from "./bibtex-folding";
import { foldAround, foldKeys } from "./fold-around";
import { cursorsAroundFolds } from "./fold-cursors";
import { regionFolding } from "./fold-regions";
import { latexFolding } from "./latex-folding";

const BIB = [
  "@article{a,",
  "  title = {{A} title},",
  "  year = {2024}",
  "}",
  "",
  "@book{b,",
  "  year = {2023}",
  "}",
];
const TEX = [
  "\\section{One}",
  "Words.",
  "\\begin{proof}",
  "Take",
  "\\begin{align*}",
  "x",
  "\\end{align*}",
  "Done.",
  "\\end{proof}",
  "After.",
];

let view: EditorView;
let announced: string[] = [];

afterEach(() => view.destroy());

function open(lines: readonly string[], ...cursors: number[]): EditorView {
  announced = [];
  const doc = lines.join("\n");
  const at = (line: number) => EditorState.create({ doc }).doc.line(line);
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(cursors.map((line) => EditorSelection.cursor(at(line).from + Math.min(1, at(line).length)))),
      extensions: [
        regionFolding(),
        lines === BIB ? bibtexFolding() : latexFolding(),
        cursorsAroundFolds,
        EditorState.allowMultipleSelections.of(true),
        keymap.of(foldKeys),
        EditorView.updateListener.of(({ transactions }) => {
          for (const { effects } of transactions) {
            for (const effect of effects) if (effect.is(EditorView.announce)) announced.push(effect.value);
          }
        }),
      ],
    }),
  });
  return view;
}

function closed(): string[] {
  const { doc } = view.state;
  const found: string[] = [];
  foldedRanges(view.state).between(0, doc.length, (from, to) => {
    found.push(`${doc.lineAt(from).number}-${doc.lineAt(to).number}`);
  });
  return found;
}

const cursorLines = () => view.state.selection.ranges.map(({ head }) => view.state.doc.lineAt(head).number);

describe("folding from inside a block", () => {
  it("closes the innermost block, then the next one out with each press", () => {
    open(TEX, 6);
    foldAround(view);
    expect(closed()).toEqual(["5-7"]);
    foldAround(view);
    expect(closed()).toEqual(["3-9", "5-7"]);
    foldAround(view);
    expect(closed()).toEqual(["1-10", "3-9", "5-7"]);
    expect(foldAround(view)).toBe(false);
  });

  it.each([
    ["starts", 3, "3-9"],
    ["ends", 9, "3-9"],
    ["ends inside another", 7, "5-7"],
  ])("closes the block that %s on the cursor's line", (_, line, range) => {
    open(TEX, line);
    foldAround(view);
    expect(closed()).toEqual([range]);
  });

  it.each([1, 2, 3, 4])("closes a BibTeX entry from its line %i", (line) => {
    open(BIB, line);
    foldAround(view);
    expect(closed()).toEqual(["1-4"]);
  });

  it("leaves a block alone that ended above the cursor", () => {
    open(BIB, 5);
    expect(foldAround(view)).toBe(false);
    expect(closed()).toEqual([]);
  });

  it("moves the cursor to the block's first line, so that moving on doesn't open it again", () => {
    open(BIB, 3);
    foldAround(view);
    expect(view.state.selection.main.head).toBe(view.state.doc.line(1).to);
    view.dispatch({ selection: { anchor: view.state.selection.main.head - 1 } });
    expect(closed()).toEqual(["1-4"]);
    expect(unfoldCode(view)).toBe(true);
    expect(closed()).toEqual([]);
  });

  it("keeps the cursor where it is on the block's first line", () => {
    open(TEX, 3);
    const before = view.state.selection;
    foldAround(view);
    expect(view.state.selection.eq(before, true)).toBe(true);
  });

  it("pulls only the hidden end of a selection out of the block", () => {
    open(TEX, 2);
    const { doc } = view.state;
    view.dispatch({ selection: { anchor: doc.line(2).from, head: doc.line(6).from } });
    foldAround(view);
    expect(closed()).toEqual(["5-7"]);
    expect(view.state.selection.main).toMatchObject({ anchor: doc.line(2).from, head: doc.line(5).to });
  });

  it("closes one block for each cursor", () => {
    open(BIB, 2, 3, 7);
    foldAround(view);
    expect(closed()).toEqual(["1-4", "6-8"]);
    expect(cursorLines()).toEqual([1, 6]);
  });

  it("moves cursors out of every block it closes around them", () => {
    open(TEX, 4, 6);
    foldAround(view);
    expect(closed()).toEqual(["3-9", "5-7"]);
    expect(cursorLines()).toEqual([3]);
  });

  it("closes the second group of a command whose first group is closed", () => {
    open(["\\ifthenelse{x}{%", "  one", "}{%", "  two", "}"], 2);
    foldAround(view);
    view.dispatch({ selection: { anchor: view.state.doc.line(4).from } });
    foldAround(view);
    expect(closed()).toEqual(["1-3", "3-5"]);
  });

  it("passes over a block whose first line isn't shown, as in Visual mode", () => {
    open(TEX, 6);
    const { from, to } = view.state.doc.line(5);
    const hidden = EditorView.decorations.of(Decoration.set(Decoration.replace({ block: true }).range(from, to)));
    view.dispatch({ effects: StateEffect.appendConfig.of(hidden) });
    foldAround(view);
    expect(closed()).toEqual(["3-9"]);
  });

  it("closes a region from inside", () => {
    open(["% region Notes", "Words.", "% endregion"], 2);
    foldAround(view);
    expect(closed()).toEqual(["1-3"]);
  });

  it("tells screen readers which lines it closed", () => {
    open(BIB, 3);
    foldAround(view);
    expect(announced).toEqual(["Folded lines 1 to 4."]);
  });

  it("has the usual shortcut", () => {
    open(BIB, 3);
    const press = new KeyboardEvent("keydown", { key: "{", code: "BracketLeft", keyCode: 219, ctrlKey: true, shiftKey: true });
    expect(runScopeHandlers(view, press, "editor")).toBe(true);
    expect(closed()).toEqual(["1-4"]);
  });

  it("goes back in with the unfold shortcut, one block for each press", () => {
    open(TEX, 6);
    const start = view.state.selection.main.head;
    foldAround(view);
    foldAround(view);
    const steps = [1, 2].map(() => {
      foldKeys[1].run?.(view);
      return [cursorLines()[0], closed()];
    });
    expect(steps).toEqual([[5, ["5-7"]], [6, []]]);
    expect(view.state.selection.main.head).toBe(start);
  });

  it("folds everything after one block was closed by hand", () => {
    open(["\\section{A}", "One", "\\section{B}", "Two", "\\begin{proof}", "Three", "\\end{proof}"], 2);
    foldAround(view);
    foldAll(view);
    expect(closed()).toEqual(["1-2", "3-7"]);
    foldAll(view);
    expect(closed()).toEqual(["1-2", "3-7"]);
  });
});
