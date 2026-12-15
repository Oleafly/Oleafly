// @vitest-environment jsdom

import { createElement } from "react";
import { render } from "@testing-library/react";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CodeMirrorEditor,
  isTypstSourcePath,
  type EditorHost,
} from "./CodeMirrorEditor";
import { getEditorView } from "./controller";
import { englishEditorMessage, installEnglishEditorMessages } from "./test-messages";
import { stubRangeGeometry } from "./test-geometry";

stubRangeGeometry();

afterEach(() => {
  vi.restoreAllMocks();
});

function host(path: string, content: string, autoCloseBrackets = true): EditorHost {
  return {
    t: englishEditorMessage,
    useActivePath: () => path,
    getActivePath: () => path,
    useDocVersion: () => 0,
    useCompletionSyntax: () => (path.endsWith(".typ") ? "typst" : "latex"),
    getContent: () => content,
    setContent: () => {},
    useSettings: () => ({
      keymap: "default",
      tabSize: 2,
      lineWrap: true,
      spellcheck: false,
      harper: false,
      editorTheme: "system",
      autocomplete: true,
      autoCloseBrackets,
      cursorBlinking: "blink",
      highlightCurrentLine: true,
      cursorHeight: "text",
      ghostCompletion: false,
      stickyScroll: false,
      mathPreview: false,
    }),
    useVisualMode: () => false,
    useEditorKeymap: () => ({}),
    useLintRefreshDeps: () => [],
  };
}

function mount(path: string, content: string, autoCloseBrackets = true) {
  installEnglishEditorMessages();
  const mounted = render(
    createElement(CodeMirrorEditor, { host: host(path, content, autoCloseBrackets) }),
  );
  const view = getEditorView();
  if (!view) throw new Error("editor did not mount");
  view.dispatch({ selection: EditorSelection.cursor(content.length) });
  return { view, mounted };
}

function press(view: EditorView, key: string): void {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

function type(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  const handled = view.state
    .facet(EditorView.inputHandler)
    .some((handler) =>
      handler(view, from, to, text, () =>
        view.state.update({ changes: { from, to, insert: text } }),
      ),
    );
  if (!handled) view.dispatch(view.state.replaceSelection(text));
}

describe("Typst editing inside the editor component", () => {
  it("recognizes Typst sources by extension", () => {
    expect(isTypstSourcePath("chapters/intro.typ")).toBe(true);
    expect(isTypstSourcePath("MAIN.TYP")).toBe(true);
    expect(isTypstSourcePath("main.tex")).toBe(false);
    expect(isTypstSourcePath(null)).toBe(false);
  });

  it("continues lists and pairs dollars in a Typst file", () => {
    const { view, mounted } = mount("main.typ", "- first");
    press(view, "Enter");
    expect(view.state.doc.toString()).toBe("- first\n- ");
    type(view, "$");
    expect(view.state.doc.toString()).toBe("- first\n- $$");
    mounted.unmount();
  });

  it("keeps dollar pairing off when auto-closing is off", () => {
    const { view, mounted } = mount("main.typ", "Text ", false);
    type(view, "$");
    expect(view.state.doc.toString()).toBe("Text $");
    press(view, "Enter");
    expect(view.state.doc.toString()).toBe("Text $\n");
    mounted.unmount();
  });

  it("pairs dollars in a Markdown file only while auto-closing is on", () => {
    const paired = mount("notes.md", "Text ");
    type(paired.view, "$");
    expect(paired.view.state.doc.toString()).toBe("Text $$");
    expect(paired.view.state.selection.main.head).toBe(6);
    paired.mounted.unmount();
    const plain = mount("notes.md", "Text ", false);
    type(plain.view, "$");
    expect(plain.view.state.doc.toString()).toBe("Text $");
    plain.mounted.unmount();
  });

  it("leaves Typst list markers alone in a LaTeX file", () => {
    const { view, mounted } = mount("main.tex", "- first");
    press(view, "Enter");
    expect(view.state.doc.toString()).not.toContain("\n- ");
    mounted.unmount();
  });
});
