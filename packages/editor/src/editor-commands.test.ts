// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { gotoLine, searchKeymap } from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import {
  EDITOR_COMMANDS,
  EDITOR_COMMAND_IDS,
  deleteLineCommand,
  duplicateSelection,
  editorCommandKeymap,
  editorSearchKeymap,
  goToLine,
  lowercaseSelection,
  setGoToLineHost,
  titleCaseSelection,
  uppercaseSelection,
} from "./editor-commands";
import { stubRangeGeometry } from "./test-geometry";

stubRangeGeometry();

let view: EditorView | null = null;

function mount(doc: string, selection?: { anchor: number; head?: number }): EditorView {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: selection ? EditorSelection.single(selection.anchor, selection.head) : undefined,
      extensions: [EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  return view;
}

afterEach(() => {
  view?.destroy();
  view = null;
  setGoToLineHost(null);
});

describe("case commands", () => {
  it("uppercases and lowercases the selected text", () => {
    const editor = mount("alpha beta", { anchor: 0, head: 5 });
    expect(uppercaseSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("ALPHA beta");
    expect(editor.state.selection.main.from).toBe(0);
    expect(editor.state.selection.main.to).toBe(5);
    expect(lowercaseSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("alpha beta");
  });

  it("operates on the word under an empty caret", () => {
    const editor = mount("alpha beta", { anchor: 8 });
    expect(uppercaseSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("alpha BETA");
    expect(editor.state.selection.main.empty).toBe(true);
    expect(editor.state.selection.main.head).toBe(8);
  });

  it("title-cases every word of the selection", () => {
    const editor = mount("the QUICK brown fox", { anchor: 0, head: 19 });
    expect(titleCaseSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("The Quick Brown Fox");
  });

  it("declines when the target is already in the requested case", () => {
    const editor = mount("ALPHA", { anchor: 0, head: 5 });
    expect(uppercaseSelection(editor)).toBe(false);
  });

  it("declines on an empty caret with no word under it", () => {
    const editor = mount("   ", { anchor: 1 });
    expect(uppercaseSelection(editor)).toBe(false);
  });

  it("changes every range of a multi-cursor selection", () => {
    const editor = mount("one two");
    editor.dispatch({
      selection: EditorSelection.create([
        EditorSelection.range(0, 3),
        EditorSelection.range(4, 7),
      ]),
    });
    expect(uppercaseSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("ONE TWO");
  });
});

describe("duplicateSelection", () => {
  it("copies the whole line below when nothing is selected", () => {
    const editor = mount("first\nsecond\n", { anchor: 2 });
    expect(duplicateSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("first\nfirst\nsecond\n");
  });

  it("copies the selected text after the selection and selects the copy", () => {
    const editor = mount("alpha beta", { anchor: 0, head: 5 });
    expect(duplicateSelection(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("alphaalpha beta");
    expect(editor.state.selection.main.from).toBe(5);
    expect(editor.state.selection.main.to).toBe(10);
  });
});

describe("deleteLineCommand", () => {
  it("removes the line holding the caret", () => {
    const editor = mount("first\nsecond\nthird\n", { anchor: 7 });
    expect(deleteLineCommand(editor)).toBe(true);
    expect(editor.state.doc.toString()).toBe("first\nthird\n");
  });
});

describe("editorCommandKeymap", () => {
  it("binds only the ids that carry a key", () => {
    const bindings = editorCommandKeymap({ uppercase: "Ctrl-u", lowercase: "", deleteLine: "Mod-d" });
    expect(bindings.map((binding) => binding.key)).toEqual(["uppercase", "deleteLine"].map(
      (id) => (id === "uppercase" ? "Ctrl-u" : "Mod-d"),
    ));
    expect(bindings[0].run).toBe(uppercaseSelection);
  });

  it("ignores whitespace-only keys", () => {
    expect(editorCommandKeymap({ uppercase: "   " })).toEqual([]);
  });

  it("exposes a command for every id", () => {
    for (const id of EDITOR_COMMAND_IDS) {
      expect(typeof EDITOR_COMMANDS[id]).toBe("function");
    }
  });
});

describe("go to line", () => {
  function press(target: EditorView, key: string, modifiers: KeyboardEventInit = {}): boolean {
    return runScopeHandlers(target, new KeyboardEvent("keydown", { key, ...modifiers }), "editor");
  }

  function mountWithKeys(): EditorView {
    view = new EditorView({
      state: EditorState.create({
        doc: "one\ntwo\nthree",
        extensions: keymap.of([...editorCommandKeymap({ gotoLine: "Ctrl-g" }), ...editorSearchKeymap]),
      }),
      parent: document.body,
    });
    return view;
  }

  it("hands the command to the host and never opens CodeMirror's own panel", () => {
    const host = vi.fn(() => true);
    setGoToLineHost(host);
    const editor = mountWithKeys();

    expect(press(editor, "g", { ctrlKey: true })).toBe(true);
    expect(press(editor, "g", { ctrlKey: true, altKey: true })).toBe(true);
    expect(host).toHaveBeenCalledTimes(2);
    expect(host).toHaveBeenCalledWith(editor);
    expect(editor.dom.querySelector(".cm-goto-line")).toBeNull();
    expect(editor.dom.querySelector(".cm-panel")).toBeNull();
  });

  it("does nothing without a host or when the host declines", () => {
    const editor = mountWithKeys();
    expect(goToLine(editor)).toBe(false);
    setGoToLineHost(() => false);
    expect(goToLine(editor)).toBe(false);
    press(editor, "g", { ctrlKey: true, altKey: true });
    expect(editor.dom.querySelector(".cm-goto-line")).toBeNull();
  });

  it("replaces CodeMirror's command in the search keys and the command list", () => {
    expect(searchKeymap.some((binding) => binding.run === gotoLine)).toBe(true);
    expect(editorSearchKeymap.some((binding) => binding.run === gotoLine)).toBe(false);
    expect(editorSearchKeymap.find((binding) => binding.key === "Mod-Alt-g")?.run).toBe(goToLine);
    expect(editorSearchKeymap).toHaveLength(searchKeymap.length);
    expect(EDITOR_COMMANDS.gotoLine).toBe(goToLine);
  });

  it("checks for the dialog CodeMirror's own command would show", () => {
    const editor = mountWithKeys();
    gotoLine(editor);
    expect(editor.dom.querySelector(".cm-goto-line")).not.toBeNull();
  });
});
