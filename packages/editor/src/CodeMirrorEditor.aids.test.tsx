// @vitest-environment jsdom

import { createElement } from "react";
import { act, render, waitFor } from "@testing-library/react";
import type { Text } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import { CodeMirrorEditor, type EditorHost } from "./CodeMirrorEditor";
import { getEditorView } from "./controller";
import { englishEditorMessage } from "./test-messages";
import { stubRangeGeometry } from "./test-geometry";
import type { GutterRailSettings, VisualAids } from "./visual-aids";

stubRangeGeometry();

interface HostState {
  activePath: string;
  files: Record<string, string>;
  aids: VisualAids & GutterRailSettings;
}

const SOURCE = "\\begin{proof}\n  \\textbf{\n    a\n  }\n\\end{proof}";
const SIGNS = {
  indentGuides: ".cm-guides",
  bracketColors: "[class*=cm-bracket-]",
  minimap: ".cm-minimap",
  blockRail: ".cm-gutterRail-blocks",
  changeMarks: ".cm-gutterRail-changes",
};
const compared = vi.fn((_path: string, _doc: Text) => []);
let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  compared.mockClear();
});

async function mountEditor(aids: HostState["aids"] = {}, files: Record<string, string> = { "main.tex": SOURCE }) {
  const store = create<HostState>(() => ({ activePath: Object.keys(files)[0], files, aids }));
  const settings: ReturnType<EditorHost["useSettings"]> = {
    keymap: "default", tabSize: 2, lineWrap: true, spellcheck: false, harper: false,
    editorTheme: "system", autocomplete: false, autoCloseBrackets: false,
    cursorBlinking: "off", highlightCurrentLine: true, cursorHeight: "text", ghostCompletion: false, stickyScroll: false, mathPreview: false,
  };
  const host: EditorHost = {
    t: englishEditorMessage,
    useActivePath: () => store((state) => state.activePath),
    getActivePath: () => store.getState().activePath,
    useDocVersion: () => 0,
    useCompletionSyntax: () => "latex",
    getContent: (path) => store.getState().files[path] ?? "",
    setContent: () => undefined,
    lineChanges: { changes: compared, subscribe: () => () => undefined },
    useSettings: () => ({ ...settings, ...store((state) => state.aids) }),
    useVisualMode: () => false,
    useEditorKeymap: () => ({}),
    useLintRefreshDeps: () => [],
  };
  unmount = render(createElement(CodeMirrorEditor, { active: true, host })).unmount;
  await act(async () => {});
  return store;
}

function shown(): string[] {
  const dom = getEditorView()?.dom;
  return Object.entries(SIGNS).flatMap(([aid, selector]) => (dom?.querySelector(selector) ? [aid] : []));
}

describe("visual aids", () => {
  it("draws none of them unless it is asked to", async () => {
    await mountEditor();
    expect(shown()).toEqual([]);
  });

  it("turns each of them on and off by itself in the open editor", async () => {
    const store = await mountEditor();
    const view = getEditorView();
    const settings: [string, HostState["aids"]][] = [
      ["indentGuides", { indentGuides: true }],
      ["bracketColors", { bracketColors: true }],
      ["minimap", { minimap: true }],
      ["blockRail", { blockRail: "block" }],
      ["changeMarks", { changeMarks: true }],
    ];
    for (const [aid, aids] of settings) {
      await act(async () => store.setState({ aids }));
      await waitFor(() => expect(shown()).toEqual([aid]));
      await act(async () => store.setState({ aids: { blockRail: "off" } }));
      expect(shown()).toEqual([]);
    }
    expect(getEditorView()).toBe(view);
  });

  it("shows the parent block only when that is chosen", async () => {
    const files = { "main.tex": "\\begin{proof}\n\\begin{center}\na\n\\end{center}\n\\end{proof}" };
    const store = await mountEditor({ blockRail: "block" }, files);
    const parent = () => getEditorView()?.dom.querySelector<HTMLElement>(".cm-railLine-parent")?.style.display;
    act(() => getEditorView()?.dispatch({ selection: { anchor: 30 } }));
    expect(parent()).toBe("none");
    await act(async () => store.setState({ aids: { blockRail: "blockAndParent" } }));
    expect(parent()).toBe("");
  });

  it("follows the block rail to files that have blocks and drops it in the others", async () => {
    const files = { "main.tex": SOURCE, "refs.bib": "@book{a,\n  year = 1\n}", "notes.md": "# Notes", "paper.typ": "#figure(\n)" };
    const store = await mountEditor({ blockRail: "block" }, files);
    await waitFor(() => expect(shown()).toEqual(["blockRail"]));
    for (const [path, expected] of [["refs.bib", ["blockRail"]], ["notes.md", []], ["paper.typ", ["blockRail"]]] as const) {
      await act(async () => store.setState({ activePath: path }));
      expect(shown()).toEqual(expected);
    }
  });

  it("compares the open file with its own opened text, in every kind of file", async () => {
    const store = await mountEditor({ changeMarks: true }, { "main.tex": SOURCE, "notes.md": "# Notes" });
    await waitFor(() => expect(shown()).toEqual(["changeMarks"]));
    await act(async () => store.setState({ activePath: "notes.md" }));
    expect(shown()).toEqual(["changeMarks"]);
    const [path, doc] = compared.mock.lastCall ?? [];
    expect([path, doc?.toString()]).toEqual(["notes.md", "# Notes"]);
  });
});

describe("folding", () => {
  it("closes the BibTeX entry around the cursor with the usual shortcut", async () => {
    await mountEditor({}, { "refs.bib": "@book{a,\n  year = 1\n}" });
    const view = getEditorView();
    if (!view) throw new Error("no editor");
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).to } }));
    const press = new KeyboardEvent("keydown", { key: "{", code: "BracketLeft", keyCode: 219, ctrlKey: true, shiftKey: true });
    act(() => {
      runScopeHandlers(view, press, "editor");
    });
    expect(view.contentDOM.textContent).toBe("@book{a,…}");
  });
});
