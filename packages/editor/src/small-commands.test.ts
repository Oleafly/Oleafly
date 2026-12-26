// @vitest-environment jsdom
import { history, moveLineDown, undo } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { displayMathAt, toggleEquationNumber } from "./display-math-switch";
import { regionFoldRange } from "./fold-regions";
import { renumberMovedItems, renumberedList } from "./list-numbers";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function editor(text: string, extensions: Extension = []): EditorView {
  const at = text.indexOf("¦");
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: text.replace("¦", ""), selection: { anchor: Math.max(0, at) }, extensions }),
  });
  views.push(view);
  return view;
}

describe("switching an equation's number", () => {
  const toggled = (text: string) => {
    const view = editor(text);
    return toggleEquationNumber(view) && view.state.doc.toString();
  };

  it.each([
    ["\\[ a¦ \\]", "\\begin{equation} a \\end{equation}"],
    ["$$ a¦ $$", "\\begin{equation} a \\end{equation}"],
    ["\\begin{equation}\na¦\n\\end{equation}", "\\[\na\n\\]"],
    ["\\begin{align*}\na &= \\begin{cases} b¦ \\end{cases}\n\\end{align*}", "\\begin{align}\na &= \\begin{cases} b \\end{cases}\n\\end{align}"],
    ["\\begin{gather}\na¦\n\\end{gather}", "\\begin{gather*}\na\n\\end{gather*}"],
  ])("%s", (before, after) => {
    expect(toggled(before)).toBe(after);
  });

  it("only works in displayed math", () => {
    expect(toggled("text¦")).toBe(false);
    expect(toggled("$a¦$")).toBe(false);
    expect(displayMathAt(editor("% \\[ a¦ \\]").state)).toBeNull();
  });
});

describe("fold regions", () => {
  const folded = (text: string) => {
    const { state } = editor(text);
    const range = regionFoldRange(state, 0);
    return range && state.sliceDoc(range.from, range.to);
  };

  it("folds from the opening comment to its own closing one", () => {
    expect(folded("% region Setup\na\n% region Inner\nb\n% endregion\nc\n% endregion\nd")).toBe(
      "\na\n% region Inner\nb\n% endregion\nc\n% endregion",
    );
    expect(folded("%BEGIN_FOLD Tables\na\n%END_FOLD\nb")).toBe("\na\n%END_FOLD");
    expect(folded("// #region\na\n// #endregion")).toBe("\na\n// #endregion");
    expect(folded("<!-- region -->\na\n<!-- endregion -->")).toBe("\na\n<!-- endregion -->");
  });

  it("leaves an open region and ordinary comments alone", () => {
    expect(folded("% region\na")).toBeNull();
    expect(folded("% regional differences\na\n% endregion")).toBeNull();
  });
});

describe("numbered lists", () => {
  it("numbers a list again after a line moves, in one undo step", async () => {
    const view = editor("Intro\n\n3. one¦\n4. two\n5. three\n\n1. other", [history(), renumberMovedItems()]);
    moveLineDown(view);
    await Promise.resolve();
    expect(view.state.doc.toString()).toBe("Intro\n\n3. two\n4. one\n5. three\n\n1. other");
    undo(view);
    expect(view.state.doc.toString()).toContain("3. one\n4. two");
  });

  it("keeps nested lists and lists that repeat one number", () => {
    const change = (text: string) => {
      const { state } = editor(text);
      return state.update({ changes: renumberedList(state, state.doc.lineAt(state.selection.main.head).number) }).state.doc.toString();
    };
    expect(change("1. a¦\n   1) x\n   2) y\n3. b")).toBe("1. a\n   1) x\n   2) y\n2. b");
    expect(change("1. a¦\n1. b\n1. c")).toBe("1. a\n1. b\n1. c");
    expect(change("2024. was a year¦\n\n1. a")).toBe("2024. was a year\n\n1. a");
  });
});
