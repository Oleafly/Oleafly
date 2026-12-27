// @vitest-environment jsdom

import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { editorCommandKeymap } from "@oleafly/editor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setEditorView } from "@/components/editor/cm/controller";
import { type AppEditorKeyId, EDITOR_KEY_DEFINITIONS } from "@/store/editor-keymap";
import { useFilesStore } from "@/store/files";
import { EDITOR_KEY_COMMANDS } from "./editor-key-commands";

let view = new EditorView();

function mount(path: string, doc: string, extra: Extension = []) {
  const from = doc.indexOf("[");
  const to = doc.indexOf("]") - 1;
  const text = doc.replace(/[[\]]/gu, "");
  useFilesStore.setState({ activePath: path });
  view = new EditorView({
    state: EditorState.create({ doc: text, selection: { anchor: from, head: to }, extensions: [EditorState.allowMultipleSelections.of(true), extra] }),
    parent: document.body,
  });
  setEditorView(view);
}

/** The document after the command, with the selection in brackets. */
function shown(): string {
  const { from, to } = view.state.selection.main;
  const text = view.state.doc.toString();
  return `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
}

function run(id: AppEditorKeyId, path: string, doc: string): string {
  mount(path, doc);
  expect(EDITOR_KEY_COMMANDS[id](view), id).toBe(true);
  const result = shown();
  view.destroy();
  return result;
}

beforeEach(() => {
  setEditorView(null);
});

afterEach(() => {
  view.destroy();
  setEditorView(null);
});

describe("editor actions with a key", () => {
  it("has a command for every action the app adds", () => {
    const core = Object.keys(editorCommandKeymap({}, {}));
    expect(core).toEqual([]);
    const own = EDITOR_KEY_DEFINITIONS.map(({ id }) => id).filter((id) => id in EDITOR_KEY_COMMANDS);
    expect(own.sort()).toEqual(Object.keys(EDITOR_KEY_COMMANDS).sort());
  });

  it.each([
    ["inlineMath", "a [x] b", "a $[x]$ b"],
    ["inlineMath", "a [] b", "a $[]$ b"],
    ["displayMath", "[x]", "\\[ [x] \\]"],
    ["emphasis", "[x]", "\\emph{[x]}"],
    ["squareRoot", "[x]", "\\sqrt{[x]}"],
    ["listItem", "[x]", "\\item [x]"],
    ["lineBreak", "  a[] b", "  a\\\\\n  [] b"],
  ] as const)("%s writes LaTeX for %j", (id, before, after) => {
    expect(run(id, "main.tex", before)).toBe(after);
    expect(run(id, "class.sty", before), "a package").toBe(after);
  });

  it.each([
    ["inlineMath", "a [x] b", "a $[x]$ b"],
    ["displayMath", "[x]", "$ [x] $"],
    ["emphasis", "[x]", "_[x]_"],
    ["typewriter", "[x]", "`[x]`"],
    ["underline", "[x]", "#underline[[x]]"],
    ["smallCaps", "[x]", "#smallcaps[[x]]"],
    ["subscript", "H[2]O", "H#sub[[2]]O"],
    ["subscript", "$a[2]$", "$a_([2])$"],
    ["superscript", "$a[2]$", "$a^([2])$"],
    ["squareRoot", "$[2]$", "$sqrt([2])$"],
    ["squareRoot", "[2]", "$sqrt([2])$"],
    ["lineBreak", "a[]b", "a \\\n[]b"],
  ] as const)("%s writes Typst for %j", (id, before, after) => {
    // Brackets are Typst syntax too, so the marks are read from a plain copy.
    mount("main.typ", before);
    EDITOR_KEY_COMMANDS[id](view);
    expect(shown()).toBe(after);
  });

  it("writes math as LaTeX in Markdown", () => {
    expect(run("inlineMath", "notes.md", "[x]")).toBe("$[x]$");
    expect(run("displayMath", "notes.qmd", "[x]")).toBe("$$\n[x]\n$$");
    expect(run("squareRoot", "notes.md", "[x]")).toBe("\\sqrt{[x]}");
  });

  it("turns the selection into a numerator and waits in the denominator", () => {
    mount("main.tex", "[a+{b}]");
    EDITOR_KEY_COMMANDS.fraction(view);
    expect(shown()).toBe("\\frac{a+{b}}{[denominator]}");
  });

  it("wraps every selection at once, as one undo step", () => {
    mount("main.tex", "[]a b");
    view.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(2, 3)]) });
    EDITOR_KEY_COMMANDS.inlineMath(view);
    expect(view.state.doc.toString()).toBe("$a$ $b$");
  });

  it("lets the key go on in a format that has no spelling for it", () => {
    for (const [id, path] of [["slanted", "main.typ"], ["leftDelimiter", "main.typ"], ["inlineMath", "data.csv"], ["emphasis", "refs.bib"]] as const) {
      mount(path, "[x]");
      expect(EDITOR_KEY_COMMANDS[id](view), `${id} in ${path}`).toBe(false);
      expect(view.state.doc.toString()).toBe("x");
      view.destroy();
    }
  });

  it.each(["nextProblem", "previousProblem"] as const)("keeps the key of %s to itself when nothing is wrong, so it can't move a line instead", (id) => {
    expect(run(id, "main.tex", "one\n[]two")).toBe("one\n[]two");
  });

  it("writes nothing in a read-only file, and still keeps the key from the browser", () => {
    mount("main.tex", "[x]", EditorState.readOnly.of(true));
    for (const id of ["inlineMath", "fraction", "equation", "lineBreak"] as const) {
      expect(EDITOR_KEY_COMMANDS[id](view), id).toBe(true);
    }
    expect(view.state.doc.toString()).toBe("x");
  });

  it("answers to Ctrl+Shift+. when the key is spelled Ctrl->, as Texmaker's is", () => {
    mount("main.tex", "[x]", keymap.of(editorCommandKeymap({ indentMore: "Mod->" }, EDITOR_KEY_COMMANDS)));
    const event = new KeyboardEvent("keydown", { key: ">", code: "Period", keyCode: 190, ctrlKey: true, shiftKey: true });
    expect(runScopeHandlers(view, event, "editor")).toBe(true);
    expect(view.state.doc.toString()).toBe("  x");
  });
});
