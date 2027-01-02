// @vitest-environment jsdom

import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { undo, undoDepth } from "@codemirror/commands";
import { foldedRanges, foldEffect } from "@codemirror/language";
import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { CodeMirrorEditor, createEditorStateCache, type EditorHost, type EditorStateCache } from "./CodeMirrorEditor";
import { editBackgroundDocument, getEditorDocumentPath, getEditorView } from "./controller";
import { englishEditorMessage } from "./test-messages";
import { stubRangeGeometry } from "./test-geometry";

stubRangeGeometry();

interface HostState {
  activePath: string | null;
  passivePath: string | null;
  docVersion: number;
  files: Record<string, string>;
}

type Store = UseBoundStore<StoreApi<HostState>>;

let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
});

function hostFor(store: Store, path: (state: HostState) => string | null): EditorHost {
  return {
    t: englishEditorMessage,
    useActivePath: () => store(path),
    getActivePath: () => path(store.getState()),
    useDocVersion: () => store((s) => s.docVersion),
    useCompletionSyntax: () => "latex",
    getContent: (file) => store.getState().files[file] ?? "",
    setContent: (file, content) => store.setState((s) => ({ files: { ...s.files, [file]: content } })),
    useSettings: () => ({
      keymap: "default", tabSize: 2, lineWrap: true, spellcheck: false, harper: false,
      editorTheme: "system", autocomplete: false, autoCloseBrackets: false,
      cursorBlinking: "blink", highlightCurrentLine: true, cursorHeight: "text", ghostCompletion: false, stickyScroll: false, mathPreview: false,
    }),
    useVisualMode: () => false,
    useEditorKeymap: () => ({}),
    useLintRefreshDeps: () => [],
  };
}

function Passive({ store, file, cache }: Readonly<{ store: Store; file: string; cache: EditorStateCache }>) {
  const [host] = useState(() => hostFor(store, () => file));
  return (
    <div data-testid="passive">
      <CodeMirrorEditor passive cache={cache} host={host} />
    </div>
  );
}

function Groups({ store, cache }: Readonly<{ store: Store; cache: EditorStateCache }>) {
  const [host] = useState(() => hostFor(store, (s) => s.activePath));
  const passivePath = store((s) => s.passivePath);
  return (
    <>
      <div data-testid="main">
        <CodeMirrorEditor cache={cache} host={host} />
      </div>
      {passivePath ? <Passive key={passivePath} store={store} file={passivePath} cache={cache} /> : null}
    </>
  );
}

async function mount(initial: HostState): Promise<Store> {
  const store = create<HostState>(() => initial);
  unmount = render(<Groups store={store} cache={createEditorStateCache()} />).unmount;
  await act(async () => {});
  return store;
}

function viewIn(testId: string): EditorView {
  const element = screen.getByTestId(testId).querySelector<HTMLElement>(".cm-editor");
  const view = element ? EditorView.findFromDOM(element) : null;
  if (!view) throw new Error(`no editor in ${testId}`);
  return view;
}

const CHAPTER = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the chapter.`).join("\n");

describe("editors that share a state cache", () => {
  it("hands a file's cursor, undo history and folds to the editor that shows it next, and back", async () => {
    const store = await mount({ activePath: "a.tex", passivePath: null, docVersion: 0, files: { "a.tex": CHAPTER, "b.tex": "B\n" } });
    const main = viewIn("main");
    const at = main.state.doc.line(40).from;
    await act(async () => {
      main.dispatch({ changes: { from: at, insert: "NEW " }, selection: { anchor: at + 4 }, annotations: Transaction.userEvent.of("input.type") });
      main.dispatch({ effects: foldEffect.of({ from: main.state.doc.line(5).from, to: main.state.doc.line(9).to }) });
    });

    await act(async () => store.setState({ activePath: "b.tex", passivePath: "a.tex" }));

    const passive = viewIn("passive");
    expect(passive.state.doc.toString()).toBe(store.getState().files["a.tex"]);
    expect(passive.state.selection.main.head).toBe(at + 4);
    expect(undoDepth(passive.state)).toBe(1);
    expect(foldedRanges(passive.state).size).toBe(1);
    expect(getEditorView()).toBe(main);
    expect(getEditorDocumentPath()).toBe("b.tex");

    await act(async () => store.setState({ activePath: "a.tex", passivePath: "b.tex" }));

    expect(getEditorView()).toBe(main);
    expect(main.state.selection.main.head).toBe(at + 4);
    expect(undoDepth(main.state)).toBe(1);
    expect(foldedRanges(main.state).size).toBe(1);
    expect(viewIn("passive").state.doc.toString()).toBe("B\n");
  });

  it.each([
    ["a.tex", "\\begin{proof}\nBy cases.\n\\end{proof}\n"],
    ["refs.bib", "@book{knuth,\n  title = {TeX}\n}\n"],
    ["notes.typ", "= Heading\nSome text.\n"],
  ])("shows the fold arrows of %s in the pane without the focus too", async (path, text) => {
    await mount({ activePath: "b.tex", passivePath: path, docVersion: 0, files: { [path]: text, "b.tex": "B\n" } });

    const arrow = '.cm-foldGutter .cm-fold-marker[data-fold-state="open"]';
    await waitFor(() => expect(viewIn("passive").dom.querySelectorAll(arrow)).toHaveLength(1));
  });

  it("never takes the app's editor slot, keeps the focus where it is, and follows outside changes to its file", async () => {
    const store = await mount({ activePath: "a.tex", passivePath: "b.tex", docVersion: 0, files: { "a.tex": "A\n", "b.tex": "B\n" } });
    const main = viewIn("main");

    expect(getEditorView()).toBe(main);
    expect(getEditorDocumentPath()).toBe("a.tex");
    expect(viewIn("passive").hasFocus).toBe(false);

    await act(async () => store.setState((s) => ({ files: { ...s.files, "b.tex": "B changed\n" }, docVersion: s.docVersion + 1 })));
    expect(viewIn("passive").state.doc.toString()).toBe("B changed\n");

    await act(async () => store.setState({ passivePath: null }));
    expect(getEditorView()).toBe(main);
    expect(getEditorDocumentPath()).toBe("a.tex");
  });

  it("keeps an edit made to the file in the other pane as a step of its own that undo takes back", async () => {
    const store = await mount({ activePath: "b.bib", passivePath: "a.tex", docVersion: 0, files: { "a.tex": "A\n", "b.bib": "@book{b}\n" } });
    const main = viewIn("main");
    await act(async () => main.dispatch({ changes: { from: 9, insert: "% mine\n" }, annotations: Transaction.userEvent.of("input.type") }));
    await act(async () => store.setState({ activePath: "a.tex", passivePath: "b.bib" }));

    const before = store.getState().files["b.bib"];
    const entry = { from: before.length, to: before.length, insert: "@book{c}\n" };
    expect(editBackgroundDocument("b.bib", "stale", [entry])).toBe(false);
    await act(async () => {
      store.setState((s) => ({ files: { ...s.files, "b.bib": `${before}@book{c}\n` }, docVersion: s.docVersion + 1 }));
      expect(editBackgroundDocument("b.bib", before, [entry])).toBe(true);
      expect(viewIn("passive").state.doc.toString()).toBe(`${before}@book{c}\n`);
    });
    expect(viewIn("passive").state.doc.toString()).toBe(`${before}@book{c}\n`);
    expect(main.state.doc.toString()).toBe("A\n");

    await act(async () => store.setState({ activePath: "b.bib", passivePath: "a.tex" }));
    await act(async () => {
      undo(main);
    });
    expect(store.getState().files["b.bib"]).toBe(before);
    await act(async () => {
      undo(main);
    });
    expect(store.getState().files["b.bib"]).toBe("@book{b}\n");
  });
});
