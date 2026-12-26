// @vitest-environment jsdom

import { forEachDiagnostic, linter } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import { CodeMirrorEditor, type EditorHost } from "./CodeMirrorEditor";
import { getEditorDocumentPath, getEditorView } from "./controller";
import { setSpellHost } from "./spellcheck";
import { englishEditorMessage } from "./test-messages";
import { isMathPreviewEnabled, mathPreviewTooltipField, setMathPreviewEnabled } from "./visual/math-preview";
import { stickyScrollFor } from "./sticky-scroll";
import { emacsModeExtension } from "./emacs-mode";
import { stubRangeGeometry } from "./test-geometry";

stubRangeGeometry();

type Settings = ReturnType<EditorHost["useSettings"]>;

interface HostState {
  path: string | null;
  files: Record<string, string>;
  settings: Settings;
  version: number;
  lintRevision: number;
}

const SETTINGS: Settings = {
  keymap: "default",
  tabSize: 2,
  lineWrap: true,
  spellcheck: false,
  harper: false,
  editorTheme: "system",
  autocomplete: false,
  autoCloseBrackets: false,
  cursorBlinking: "blink",
  highlightCurrentLine: true,
  cursorHeight: "text",
  ghostCompletion: false,
  stickyScroll: false,
  mathPreview: false,
};

const cancelProofreading = vi.fn();

afterEach(() => {
  cleanup();
  cancelProofreading.mockReset();
});

function installSpellHost(): void {
  setSpellHost({
    t: englishEditorMessage,
    getProjectId: () => "project",
    getActivePath: () => "main.tex",
    getLintPrefs: () => ({ showRegionalism: false, showWordChoice: false }),
    isSessionIgnored: () => false,
    isWordIgnored: () => false,
    ignoreWordForProject: () => undefined,
    ignoreWordGlobally: () => undefined,
    cancelProofreading,
  });
}

async function mountEditor(initial: Partial<HostState> = {}, setMathPreview = vi.fn(), active = true, extraExtensions: Extension[] = []) {
  installSpellHost();
  const store = create<HostState>(() => ({
    path: "main.tex",
    files: { "main.tex": "\\section{One}\nText", "paper.typ": "= One\nText", "notes.md": "# One\n$x$" },
    settings: SETTINGS,
    version: 0,
    lintRevision: 0,
    ...initial,
  }));
  const host: EditorHost = {
    t: englishEditorMessage,
    stickyScroll: stickyScrollFor,
    emacs: emacsModeExtension,
    useActivePath: () => store((state) => state.path),
    getActivePath: () => store.getState().path,
    useDocVersion: () => store((state) => state.version),
    useCompletionSyntax: () => "latex",
    getContent: (path) => store.getState().files[path] ?? "",
    setContent: (path, content) => store.setState((state) => ({ files: { ...state.files, [path]: content } })),
    useSettings: () => store((state) => state.settings),
    useVisualMode: () => false,
    useEditorKeymap: () => ({}),
    useLintRefreshDeps: () => [store((state) => state.lintRevision)],
    setMathPreview,
  };
  render(createElement(CodeMirrorEditor, { active, host, extraExtensions }));
  await act(async () => {});
  return store;
}

function view() {
  const current = getEditorView();
  if (!current) throw new Error("The editor did not mount.");
  return current;
}

function settings(store: Awaited<ReturnType<typeof mountEditor>>, next: Partial<Settings>) {
  return act(async () => store.setState((state) => ({ settings: { ...state.settings, ...next } })));
}

function typeAfter(doc: string, needle: string, text: string): string {
  const current = view();
  current.dispatch({
    changes: { from: 0, to: current.state.doc.length, insert: doc },
    selection: { anchor: doc.indexOf(needle) + needle.length },
  });
  for (const character of text) {
    const { from, to } = current.state.selection.main;
    const insert = () => current.state.update(current.state.replaceSelection(character));
    const handled = current.state
      .facet(EditorView.inputHandler)
      .some((handler) => handler(current, from, to, character, insert));
    if (!handled) current.dispatch(insert());
  }
  return current.state.doc.toString();
}

describe("CodeMirrorEditor document lifecycle", () => {
  it("clears the document and forgets its path when no file is active", async () => {
    const store = await mountEditor();
    expect(getEditorDocumentPath()).toBe("main.tex");
    await act(async () => store.setState({ path: null }));
    expect(view().state.doc.toString()).toBe("");
    expect(getEditorDocumentPath()).toBeNull();
    expect(cancelProofreading).toHaveBeenCalledWith("source", "main.tex");
    await act(async () => store.setState({ path: "paper.typ" }));
    expect(view().state.doc.toString()).toBe("= One\nText");
    expect(getEditorDocumentPath()).toBe("paper.typ");
  });

  it("writes edits back to the host for the active file", async () => {
    const store = await mountEditor();
    await act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: "!" } }));
    expect(store.getState().files["main.tex"]).toBe("\\section{One}\nText!");
  });
});

describe("CodeMirrorEditor activity", () => {
  it("marks an inactive editor on its host element", async () => {
    await mountEditor({}, vi.fn(), false);
    expect(document.querySelector("[data-editor-active]")?.getAttribute("data-editor-active")).toBe("false");
  });
});

describe("CodeMirrorEditor settings", () => {
  it("shows sticky scroll for LaTeX and Typst sources but not for Markdown", async () => {
    const store = await mountEditor({ settings: { ...SETTINGS, stickyScroll: true } });
    expect(view().dom.querySelector(".cm-stickyScroll")).not.toBeNull();
    await act(async () => store.setState({ path: "paper.typ" }));
    expect(view().dom.querySelector(".cm-stickyScroll")).not.toBeNull();
    await act(async () => store.setState({ path: "notes.md" }));
    expect(view().dom.querySelector(".cm-stickyScroll")).toBeNull();
    await act(async () => store.setState({ path: "main.tex" }));
    await settings(store, { stickyScroll: false });
    expect(view().dom.querySelector(".cm-stickyScroll")).toBeNull();
  });

  it("enables the math preview for Markdown and reports preview toggles to the host", async () => {
    const setMathPreview = vi.fn();
    const store = await mountEditor({ path: "notes.md", settings: { ...SETTINGS, mathPreview: true } }, setMathPreview);
    expect(isMathPreviewEnabled(view().state)).toBe(true);
    await act(async () => view().dispatch({ effects: setMathPreviewEnabled.of(false) }));
    expect(setMathPreview).toHaveBeenCalledWith(false);
    await settings(store, { mathPreview: false });
    expect(isMathPreviewEnabled(view().state)).toBe(false);
  });

  it("follows the setting again after the preview was disabled from its menu", async () => {
    const previewOn = () => view().state.field(mathPreviewTooltipField).enabled;
    const store = await mountEditor({ path: "notes.md", settings: { ...SETTINGS, mathPreview: true } });
    await act(async () => view().dispatch({ effects: setMathPreviewEnabled.of(false) }));
    expect(previewOn()).toBe(false);

    await settings(store, { autocomplete: !SETTINGS.autocomplete });
    expect(previewOn()).toBe(true);

    await act(async () => view().dispatch({ effects: setMathPreviewEnabled.of(false) }));
    await settings(store, { mathPreview: false });
    await settings(store, { mathPreview: true });
    expect(previewOn()).toBe(true);
  });

  it("cancels proofreading when both proofreading providers are turned off", async () => {
    const store = await mountEditor({ settings: { ...SETTINGS, spellcheck: true } });
    cancelProofreading.mockReset();
    await settings(store, { spellcheck: false });
    expect(cancelProofreading).toHaveBeenCalledWith("source", "main.tex");
  });

  it("turns the current-line highlight off and back on without remounting", async () => {
    const store = await mountEditor();
    const mounted = view();
    expect(view().dom.querySelector(".cm-activeLine")).not.toBeNull();
    await settings(store, { highlightCurrentLine: false });
    expect(view()).toBe(mounted);
    expect(view().dom.querySelector(".cm-activeLine")).toBeNull();
    await settings(store, { highlightCurrentLine: true });
    expect(view().dom.querySelector(".cm-activeLine")).not.toBeNull();
  });

  it("groups multi-character scripts while both switches are on", async () => {
    const store = await mountEditor({ settings: { ...SETTINGS, autoCloseBrackets: true } });
    await vi.waitFor(() => expect(typeAfter("$x^$", "x^", "10")).toBe("$x^{10}$"));
    await settings(store, { groupScripts: false });
    expect(typeAfter("$x^$", "x^", "10")).toBe("$x^10$");
    await settings(store, { groupScripts: true, autoCloseBrackets: false });
    expect(typeAfter("$x^$", "x^", "10")).toBe("$x^10$");
    await settings(store, { autoCloseBrackets: true });
    expect(typeAfter("$x^$", "x^", "n+1")).toBe("$x^n+1$");
    await settings(store, { scriptOperators: true });
    await vi.waitFor(() => expect(typeAfter("$x^$", "x^", "n+1")).toBe("$x^{n+1}$"));
    await act(async () => store.setState({ path: "paper.typ" }));
    await vi.waitFor(() => expect(typeAfter("$x^$", "x^", "n+1")).toBe("$x^(n+1)$"));
    await settings(store, { scriptOperators: false });
    await vi.waitFor(() => expect(typeAfter("$x^$", "x^", "-1")).toBe("$x^(-1)$"));
    await act(async () => store.setState({ path: "notes.md" }));
    expect(typeAfter("$x^$", "x^", "10")).toBe("$x^10$");
  });

  it("applies tab size, keymap and cursor preferences without remounting", async () => {
    const store = await mountEditor();
    const mounted = view();
    await settings(store, { tabSize: 4, keymap: "emacs", cursorBlinking: "off", autoCloseBrackets: true });
    expect(view()).toBe(mounted);
    expect(view().state.tabSize).toBe(4);
    await settings(store, { keymap: "default" });
    expect(view()).toBe(mounted);
  });
});

describe("CodeMirrorEditor lint refresh", () => {
  it.each([true, false])("runs the host's checks again when what they depend on changes (spelling %s)", async (spellcheck) => {
    let marked = true;
    const check = linter(() => (marked ? [{ from: 0, to: 4, severity: "info", message: "Hint", source: "host" }] : []));
    const shown = () => {
      let count = 0;
      forEachDiagnostic(view().state, (diagnostic) => {
        if (diagnostic.source === "host") count += 1;
      });
      return count;
    };
    const store = await mountEditor({ settings: { ...SETTINGS, spellcheck } }, vi.fn(), true, [check]);
    await vi.waitFor(() => expect(shown()).toBe(1), { timeout: 10_000 });
    marked = false;
    await act(async () => store.setState({ lintRevision: 1 }));
    await vi.waitFor(() => expect(shown()).toBe(0), { timeout: 10_000 });
  }, 25_000);
});

describe("CodeMirrorEditor proofreading events", () => {
  it("cancels proofreading when the settings event turns every provider off", async () => {
    await mountEditor();
    cancelProofreading.mockReset();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("oleafly:proofreading-settings-changed", { detail: { spellcheck: false, harper: false } }),
      );
    });
    expect(cancelProofreading).toHaveBeenCalledWith("source", undefined);
  });

  it("re-lints instead of cancelling when a provider stays on", async () => {
    await mountEditor();
    cancelProofreading.mockReset();
    const dispatch = vi.spyOn(view(), "dispatch");
    act(() => {
      window.dispatchEvent(new CustomEvent("oleafly:proofreading-settings-changed", { detail: { spellcheck: true } }));
    });
    expect(cancelProofreading).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalled();
  });

  it("re-lints for a presentation change", async () => {
    await mountEditor();
    const dispatch = vi.spyOn(view(), "dispatch");
    act(() => {
      window.dispatchEvent(new CustomEvent("oleafly:proofreading-presentation-changed"));
    });
    expect(dispatch).toHaveBeenCalled();
  });
});
