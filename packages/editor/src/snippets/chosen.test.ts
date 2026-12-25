// @vitest-environment jsdom

import { undo } from "@codemirror/commands";
import { EditorSelection, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { stubRangeGeometry } from "../test-geometry";
import { installEnglishEditorMessages } from "../test-messages";
import { insertSnippet, type SnippetTriggerKind } from "./insert";
import { snippetSessions } from "./session";
import { destroyViews, press, snippetEditor, snippetRecord, type, withCursor } from "./tests/editor";

stubRangeGeometry();
beforeAll(() => installEnglishEditorMessages());
afterEach(() => destroyViews());

const HL = "\\hl{$SELECTION}";

/** `«` and `»` mark a selection, `|` a cursor. */
function editor(marked: string, transactions?: Transaction[]): EditorView {
  const view = snippetEditor("|", transactions ? { transactions } : {});
  const ranges = [];
  let doc = "";
  let start = -1;
  for (const char of marked) {
    if (char === "«") start = doc.length;
    else if (char === "»") ranges.push(EditorSelection.range(start, doc.length));
    else if (char === "|") ranges.push(EditorSelection.cursor(doc.length));
    else doc += char;
  }
  view.dispatch({ changes: { from: 0, insert: doc }, selection: EditorSelection.create(ranges) });
  return view;
}

function use(view: EditorView, body: string, kind: SnippetTriggerKind = "key"): string {
  const { from, to } = view.state.selection.main;
  insertSnippet(view, snippetRecord("x", body), from, to, kind);
  return shown(view);
}

function shown(view: EditorView): string {
  const doc = view.state.doc.toString();
  let out = "";
  let at = 0;
  for (const { from, to, empty } of view.state.selection.ranges) {
    out += doc.slice(at, from) + (empty ? "|" : `«${doc.slice(from, to)}»`);
    at = to;
  }
  return out + doc.slice(at);
}

describe("a snippet chosen for the selected text", () => {
  it.each([
    [HL, "a «word» b", "a \\hl{«word»} b"],
    ["\\textcolor{red}{$SELECTION}", "a «word» b", "a \\textcolor{red}{«word»} b"],
    ["#highlight[$SELECTION]", "a «word» b", "a #highlight[«word»] b"],
    ["\\textbf{${TM_SELECTED_TEXT}}$0", "«word»", "\\textbf{word}|"],
    ["$SELECTION$SELECTION", "«ab»", "«ab»ab"],
  ])("wraps it with %s and keeps it selected", (body, before, after) => {
    expect(use(editor(before), body)).toBe(after);
    expect(use(editor(before), body, "palette")).toBe(after);
  });

  it.each([
    ["\\section{$1}", "a «word» b", "a \\section{«word»} b"],
    ["\\textcolor{red}{${1:text}}", "a «word» b", "a \\textcolor{red}{«word»} b"],
    ["\\begin{${1:center}}\n\t$0\n\\end{$1}", "«word»", "\\begin{«center»}\n  word\n\\end{center}"],
  ])("never drops it, also without a place for it in %s", (body, before, after) => {
    const view = editor(before);
    insertSnippet(view, snippetRecord("x", body), view.state.selection.main.from, view.state.selection.main.to, "key");
    expect(withCursor(view).replace("[", "«").replace("]", "»")).toBe(after);
  });

  it("puts the cursor inside when nothing is selected, and Tab leaves", () => {
    const view = editor("a |b");
    expect(use(view, HL)).toBe("a \\hl{|}b");
    type(view, "x");
    press(view, "Tab");
    expect(shown(view)).toBe("a \\hl{x}|b");
    expect(snippetSessions(view.state)).toHaveLength(0);
  });

  it("does the same for a trigger that expands", () => {
    const view = snippetEditor("hl|");
    insertSnippet(view, snippetRecord("hl", HL), 0, 2, "tab");
    expect(withCursor(view)).toBe("\\hl{|}");
  });

  it.each([
    ["**$SELECTION**", "a «word »b", "a **«word»** b"],
    ["**$SELECTION**", "a« word» b", "a **«word»** b"],
    [HL, "«one\n»two", "\\hl{«one»}\ntwo"],
    ["\\begin{center}\n\t$SELECTION\n\\end{center}", "«one\ntwo\n»three", "\\begin{center}\n  «one\n  two»\n\\end{center}\nthree"],
    ["\\begin{center}\n\t$SELECTION\n\\end{center}", "x\n«  one\n  two»", "x\n  \\begin{center}\n    «one\n    two»\n  \\end{center}"],
    [HL, "a «  » b", "a \\hl{«  »} b"],
  ])("keeps spaces and line breaks at the ends outside %s", (body, before, after) => {
    expect(use(editor(before), body)).toBe(after);
  });

  it("wraps every selection", () => {
    expect(use(editor("«a» b «c »d"), HL)).toBe("\\hl{«a»} b \\hl{«c»} d");
    expect(use(editor("a| b|"), HL)).toBe("a\\hl{|} b\\hl{|}");
  });

  it("asks for what is left to choose", () => {
    const view = editor("«word»");
    expect(use(view, "\\textcolor{${1|red,blue|}}{$SELECTION}")).toBe("\\textcolor{«red»}{word}");
    type(view, "teal");
    press(view, "Tab");
    expect(shown(view)).toBe("\\textcolor{teal}{word}|");
  });
});

describe("the same snippet again", () => {
  it("takes the wrapping off and puts it back", () => {
    const transactions: Transaction[] = [];
    const view = editor("a «word» b", transactions);
    expect(use(view, HL)).toBe("a \\hl{«word»} b");
    expect(use(view, HL)).toBe("a «word» b");
    const said = transactions.flatMap((tr) => tr.effects.filter((effect) => effect.is(EditorView.announce)).map((effect) => effect.value));
    expect(said).toEqual(["Inserted x", "Removed x"]);
    expect(use(view, HL)).toBe("a \\hl{«word»} b");
    undo(view);
    undo(view);
    expect(view.state.doc.toString()).toBe("a \\hl{word} b");
  });

  it.each([
    [HL, "a «\\hl{word}» b", "a «word» b"],
    [HL, "a \\hl{«word»} b", "a «word» b"],
    [HL, "\\hl{|}", "|"],
    [HL, "\\hl{«a»} \\hl{«b»}", "«a» «b»"],
    ["\\textcolor{${1|red,blue|}}{$SELECTION}", "\\textcolor{blue}{«a»}", "«a»"],
    ["> $SELECTION", "> «a»", "«a»"],
  ])("takes off %s from %s", (body, before, after) => {
    expect(use(editor(before), body)).toBe(after);
  });

  it.each([
    ["\\sqrt{$SELECTION}", "\\sqrt{1+|}", "\\sqrt{1+\\sqrt{|}}"],
    ["*$SELECTION*", "**«word»**", "***«word»***"],
    [HL, "«\\hl{a} and \\hl{b}»", "\\hl{«\\hl{a} and \\hl{b}»}"],
    [HL, "\\hl{«a»} «b»", "\\hl{«a»} \\hl{«b»}"],
  ])("wraps with %s where %s only looks the same", (body, before, after) => {
    expect(use(editor(before), body)).toBe(after);
  });
});
