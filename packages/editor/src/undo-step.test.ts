// @vitest-environment jsdom

import { redo, undo, undoDepth } from "@codemirror/commands";
import { Annotation, ChangeSet, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { editHistory, undoStep } from "./undo-step";

const DOC = "top\n\nbody\n";
const views: EditorView[] = [];

function editor(doc = DOC): EditorView {
  const view = new EditorView({ doc, extensions: editHistory() });
  views.push(view);
  return view;
}

function type(view: EditorView, text: string, at = view.state.selection.main.head) {
  view.dispatch({
    changes: { from: at, insert: text },
    selection: { anchor: at + text.length },
    annotations: Transaction.userEvent.of("input.type"),
  });
}

const text = (view: EditorView) => view.state.doc.toString();

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

describe("undoStep", () => {
  it("takes back every edit of one action at once, wherever they are, and puts them all back", () => {
    const view = editor();
    view.dispatch({ selection: { anchor: 9 } });
    const step = undoStep();
    step(view, { changes: { from: 3, insert: " entry" } });
    step(view, { changes: { from: 15, insert: " cite" }, selection: { anchor: 20 } });
    expect(text(view)).toBe("top entry\n\nbody cite\n");

    undo(view);
    expect(text(view)).toBe(DOC);
    expect(view.state.selection.main.head).toBe(9);

    redo(view);
    expect(text(view)).toBe("top entry\n\nbody cite\n");
    expect(view.state.selection.main.head).toBe(20);
  });

  it("keeps the action apart from what was typed just before and after it", () => {
    const view = editor();
    type(view, "a", 9);
    const step = undoStep();
    step(view, { changes: { from: 10, insert: "[" }, selection: { anchor: 11 } });
    step(view, { changes: { from: 0, insert: "]" } });
    type(view, "b");
    expect(text(view)).toBe("]top\n\nbodya[b\n");

    undo(view);
    expect(text(view)).toBe("]top\n\nbodya[\n");
    undo(view);
    expect(text(view)).toBe("top\n\nbodya\n");
    undo(view);
    expect(text(view)).toBe(DOC);
  });

  it("gives a late edit its own step once something else was typed", () => {
    const view = editor();
    const step = undoStep();
    step(view, { changes: { from: 9, insert: " cite" }, selection: { anchor: 14 } });
    type(view, " more");
    step(view, { changes: { from: 3, insert: " entry" } });

    undo(view);
    expect(text(view)).toBe("top\n\nbody cite more\n");
    undo(view);
    expect(text(view)).toBe("top\n\nbody cite\n");
    undo(view);
    expect(text(view)).toBe(DOC);
  });

  it("does not join two actions that follow each other", () => {
    const view = editor();
    undoStep()(view, { changes: { from: 3, insert: "1" } });
    undoStep()(view, { changes: { from: 4, insert: "2" } });
    expect(undoDepth(view.state)).toBe(2);
    undo(view);
    expect(text(view)).toBe("top1\n\nbody\n");
  });

  it("leaves someone else's edit in between alone", () => {
    const view = editor();
    const step = undoStep();
    step(view, { changes: { from: 9, insert: " cite" } });
    view.dispatch({ changes: { from: 0, insert: "theirs " }, annotations: Transaction.addToHistory.of(false) });
    step(view, { changes: { from: 10, insert: " entry" } });
    expect(text(view)).toBe("theirs top entry\n\nbody cite\n");
    undo(view);
    undo(view);
    expect(text(view)).toBe("theirs top\n\nbody\n");
  });

  it("preserves caller annotations and ignores blocked dispatches", () => {
    const marker = Annotation.define<string>();
    const seen: string[] = [];
    let blocked = false;
    const view = new EditorView({
      state: EditorState.create({
        doc: DOC,
        extensions: [
          editHistory(),
          EditorState.transactionFilter.of((tr) => (blocked && tr.docChanged ? [] : tr)),
          EditorView.updateListener.of((update) => {
            for (const tr of update.transactions) {
              const value = tr.annotation(marker);
              if (value) seen.push(value);
            }
          }),
        ],
      }),
    });
    views.push(view);
    type(view, "x", 3);
    blocked = true;
    const step = undoStep();
    step(view, { changes: { from: 4, insert: "!" }, annotations: marker.of("blocked") });
    expect(text(view)).toBe("topx\n\nbody\n");
    blocked = false;
    step(view, { changes: { from: 4, insert: "!" }, annotations: marker.of("applied") });
    expect(seen).toEqual(["applied"]);
    expect(undoDepth(view.state)).toBe(2);
    undo(view);
    expect(text(view)).toBe("topx\n\nbody\n");
  });
});

describe("SelectionRange.map patch", () => {
  it("never produces an inverted range and honors assoc when collapsing", () => {
    const range = EditorSelection.range(4, 8);
    const change = ChangeSet.of({ from: 2, to: 10, insert: "ABC" }, 12);
    const left = range.map(change, -1);
    const right = range.map(change, 1);
    expect(left.from).toBe(2);
    expect(left.to).toBe(2);
    expect(right.from).toBe(5);
    expect(right.to).toBe(5);
  });
});

describe("editHistory", () => {
  it("groups typing as CodeMirror does", () => {
    const view = editor();
    type(view, "a", 9);
    type(view, "b");
    type(view, "c", 0);
    expect(undoDepth(view.state)).toBe(2);
  });
});
