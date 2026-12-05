// @vitest-environment jsdom

import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { stubRangeGeometry } from "../test-geometry";
import { installEnglishEditorMessages } from "../test-messages";
import { snippetAutoExpand } from "./auto";
import { insertSnippet } from "./insert";
import { overtypedField } from "./overtype";
import { expandTabTrigger } from "./tab";
import { destroyViews, portWith, snippetEditor, snippetRecord, type, withCursor } from "./tests/editor";

stubRangeGeometry();

beforeAll(() => installEnglishEditorMessages());

afterEach(() => destroyViews());

const ENTRIES = {
  hl: { prefix: "hl", body: "\\hl{${1:${TM_SELECTED_TEXT}}}$0" },
  quote: { prefix: "qt", body: "\\begin{quote}\n\t${TM_SELECTED_TEXT}\n\\end{quote}" },
  bold: { prefix: "bb", body: "**${TM_SELECTED_TEXT}**", expand: "auto" },
};

function editor(marked: string): EditorView {
  return snippetEditor(marked, { port: portWith(ENTRIES), extensions: [snippetAutoExpand()] });
}

function select(view: EditorView, text: string): void {
  const from = view.state.doc.toString().indexOf(text);
  view.dispatch({ selection: EditorSelection.range(from, from + text.length) });
}

describe("typing a trigger over a selection", () => {
  it("wraps the text the trigger replaced when Tab expands it, as VS Code does", () => {
    const view = editor("Some important words|");
    select(view, "important");
    type(view, "hl");
    expect(withCursor(view)).toBe("Some hl| words");
    expect(expandTabTrigger(view)).toBe(true);
    expect(withCursor(view)).toBe("Some \\hl{[important]} words");
  });

  it("wraps it when the snippet comes from the list, a hint or the palette", () => {
    const view = editor("x yes|");
    select(view, "yes");
    type(view, "hl");
    insertSnippet(view, snippetRecord("hl", ENTRIES.hl.body), 2, 4, "list");
    expect(view.state.doc.toString()).toBe("x \\hl{yes}");
  });

  it("wraps it when an as-you-type trigger completes", () => {
    const view = editor("a b|");
    select(view, "b");
    type(view, "bb");
    expect(withCursor(view)).toBe("a **b**|");
  });

  it("indents a replaced paragraph to the snippet line it lands on", () => {
    const view = editor("  first\n  second|");
    view.dispatch({ selection: EditorSelection.range(2, view.state.doc.length) });
    type(view, "qt");
    expect(expandTabTrigger(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("  \\begin{quote}\n    first\n    second\n  \\end{quote}");
  });

  it("forgets the replaced text once the caret leaves what was typed", () => {
    const view = editor("one two|");
    select(view, "two");
    type(view, "h");
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.dispatch({ selection: EditorSelection.cursor(5) });
    type(view, "l");
    expect(view.state.field(overtypedField)).toBeNull();
    expandTabTrigger(view);
    expect(view.state.doc.toString()).toBe("one \\hl{}");
  });

  it("forgets it after one expansion and when the typed text is deleted", () => {
    const view = editor("one two|");
    select(view, "two");
    type(view, "hl");
    expandTabTrigger(view);
    expect(view.state.field(overtypedField)).toBeNull();
    const cleared = editor("one two|");
    select(cleared, "two");
    type(cleared, "h");
    cleared.dispatch(cleared.state.update({ changes: { from: 4, to: 5 }, userEvent: "delete.backward" }));
    expect(cleared.state.field(overtypedField)).toBeNull();
  });

  it("uses nothing when the trigger does not start where the selection was", () => {
    const view = editor("one two|");
    select(view, "two");
    type(view, "x hl");
    expandTabTrigger(view);
    expect(view.state.doc.toString()).toBe("one x \\hl{}");
  });

  it("keeps one replaced text per cursor", () => {
    const view = editor("alpha beta|");
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 5), EditorSelection.range(6, 10)]) });
    type(view, "hl");
    expect(view.state.field(overtypedField)?.map((run) => run.text)).toEqual(["alpha", "beta"]);
    const main = view.state.selection.main.head;
    insertSnippet(view, snippetRecord("hl", ENTRIES.hl.body), main - 2, main, "tab");
    expect(view.state.doc.toString()).toBe("\\hl{alpha} \\hl{beta}");
    expect(view.state.selection.ranges.map((range) => view.state.sliceDoc(range.from, range.to))).toEqual(["alpha", "beta"]);
  });
});
