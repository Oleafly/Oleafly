// @vitest-environment jsdom

import { createElement } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { create } from "zustand";
import { undo, undoDepth } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import { CodeMirrorEditor, type EditorHost } from "./CodeMirrorEditor";
import { editBackgroundDocument, getEditorView } from "./controller";
import { minimalReplacement } from "./minimal-replacement";
import { englishEditorMessage } from "./test-messages";
import { stubRangeGeometry } from "./test-geometry";

stubRangeGeometry();

interface HostState {
  activePath: string | null;
  docVersion: number;
  files: Record<string, string>;
}

let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
});

async function mountEditor(initial: HostState) {
  const store = create<HostState>(() => initial);
  const host: EditorHost = {
    t: englishEditorMessage,
    useActivePath: () => store((s) => s.activePath),
    getActivePath: () => store.getState().activePath,
    useDocVersion: () => store((s) => s.docVersion),
    useCompletionSyntax: () => "latex",
    getContent: (path) => store.getState().files[path] ?? "",
    setContent: (path, content) =>
      store.setState((s) => ({ files: { ...s.files, [path]: content } })),
    useSettings: () => ({
      keymap: "default", tabSize: 2, lineWrap: true, spellcheck: false, harper: false,
      editorTheme: "system", autocomplete: false, autoCloseBrackets: false,
      cursorBlinking: "blink", highlightCurrentLine: true, cursorHeight: "text", ghostCompletion: false, stickyScroll: false, mathPreview: false,
    }),
    useVisualMode: () => false,
    useEditorKeymap: () => ({}),
    useLintRefreshDeps: () => [],
  };
  unmount = render(createElement(CodeMirrorEditor, { active: true, host })).unmount;
  await act(async () => {});
  return store;
}

async function switchTo(store: Awaited<ReturnType<typeof mountEditor>>, path: string) {
  await act(async () => store.setState({ activePath: path }));
}

async function replaceOnDisk(store: Awaited<ReturnType<typeof mountEditor>>, path: string, content: string) {
  await act(async () =>
    store.setState((s) => ({ files: { ...s.files, [path]: content }, docVersion: s.docVersion + 1 })),
  );
}

function typeAt(pos: number, text: string) {
  const view = getEditorView()!;
  view.dispatch({
    changes: { from: pos, insert: text },
    selection: { anchor: pos + text.length },
    annotations: Transaction.userEvent.of("input.type"),
  });
}

const CHAPTER = Array.from(
  { length: 200 },
  (_, i) => `Odstavec ${i + 1}: Tento text je součástí kapitoly.`,
).join("\n");

describe("switching files", () => {
  it("brings back the cursor and undo history of a file after visiting another tab", async () => {
    const store = await mountEditor({
      activePath: "a.tex",
      docVersion: 0,
      files: { "a.tex": CHAPTER, "b.tex": "\\section{B}\n" },
    });
    const lineStart = getEditorView()!.state.doc.line(150).from;
    await act(async () => typeAt(lineStart, "NOVÉ "));
    const cursor = getEditorView()!.state.selection.main.head;

    await switchTo(store, "b.tex");
    expect(undoDepth(getEditorView()!.state)).toBe(0);
    await switchTo(store, "a.tex");

    const view = getEditorView()!;
    expect(view.state.selection.main.head).toBe(cursor);
    expect(undoDepth(view.state)).toBe(1);
    await act(async () => { undo(view); });
    expect(store.getState().files["a.tex"]).toBe(CHAPTER);
    expect(store.getState().files["b.tex"]).toBe("\\section{B}\n");
  });

  it("loads a never-opened file with the same text as a new document", async () => {
    const store = await mountEditor({ activePath: "a.md", docVersion: 0, files: { "a.md": "Same text.\n", "b.md": "Same text.\n" } });
    const before = getEditorView()!.state.doc;
    await switchTo(store, "b.md");
    const view = getEditorView()!;
    expect(view.state.doc.toString()).toBe("Same text.\n");
    expect(view.state.doc).not.toBe(before);
    expect(undoDepth(view.state)).toBe(0);
  });

  it("lets go of the oldest background file after twenty newer ones", async () => {
    const others = Array.from({ length: 21 }, (_, index) => `other-${index}.tex`);
    const store = await mountEditor({
      activePath: "a.tex",
      docVersion: 0,
      files: {
        "a.tex": CHAPTER,
        ...Object.fromEntries(others.map((path) => [path, `\\section{${path}}\n`])),
      },
    });
    await act(async () => typeAt(0, "NOVÉ "));

    for (const path of others) await switchTo(store, path);
    await switchTo(store, "a.tex");

    expect(undoDepth(getEditorView()!.state)).toBe(0);
    expect(store.getState().files["a.tex"]).toBe(`NOVÉ ${CHAPTER}`);
  });

  it("starts a fresh history when the file changed while it was in the background", async () => {
    const store = await mountEditor({
      activePath: "a.tex",
      docVersion: 0,
      files: { "a.tex": CHAPTER, "b.tex": "b" },
    });
    await act(async () => typeAt(getEditorView()!.state.doc.length, "\nkonec"));
    await switchTo(store, "b.tex");
    await act(async () => store.setState((s) => ({ files: { ...s.files, "a.tex": "kratší" } })));
    await switchTo(store, "a.tex");

    const view = getEditorView()!;
    expect(view.state.doc.toString()).toBe("kratší");
    expect(undoDepth(view.state)).toBe(0);
    expect(view.state.selection.main.head).toBeLessThanOrEqual("kratší".length);
  });
});

describe("edits to a file in a background tab", () => {
  it("keeps the undo history of a file renamed while another tab was active", async () => {
    const store = await mountEditor({
      activePath: "a.typ",
      docVersion: 0,
      files: { "a.typ": "#let greet = 1\n#greet\n", "b.typ": "b" },
    });
    await act(async () => typeAt(0, "// "));
    await switchTo(store, "b.typ");

    const base = store.getState().files["a.typ"];
    const changes = [...base.matchAll(/greet/g)].map((match) => ({
      from: match.index,
      to: match.index + "greet".length,
      insert: "hello",
    }));
    const renamed = base.replaceAll("greet", "hello");
    expect(editBackgroundDocument("a.typ", base, changes)).toBe(true);
    await act(async () => store.setState((s) => ({ files: { ...s.files, "a.typ": renamed } })));
    await switchTo(store, "a.typ");

    const view = getEditorView()!;
    expect(view.state.doc.toString()).toBe(renamed);
    expect(undoDepth(view.state)).toBe(2);
    await act(async () => { undo(view); });
    expect(store.getState().files["a.typ"]).toBe(base);
    await act(async () => { undo(view); });
    expect(store.getState().files["a.typ"]).toBe("#let greet = 1\n#greet\n");
  });

  it("declines edits for the active file, unknown files and files whose text moved on", async () => {
    const store = await mountEditor({
      activePath: "a.typ",
      docVersion: 0,
      files: { "a.typ": "a", "b.typ": "b" },
    });
    const change = [{ from: 0, to: 1, insert: "z" }];
    expect(editBackgroundDocument("a.typ", "a", change)).toBe(false);
    expect(editBackgroundDocument("c.typ", "c", change)).toBe(false);
    await switchTo(store, "b.typ");
    expect(editBackgroundDocument("a.typ", "stale", change)).toBe(false);
    expect(getEditorView()!.state.doc.toString()).toBe("b");
  });
});

describe("external changes to the open file", () => {
  it("keeps the cursor in place when a clean file changes elsewhere", async () => {
    const store = await mountEditor({ activePath: "a.tex", docVersion: 0, files: { "a.tex": CHAPTER } });
    const view = getEditorView()!;
    const cursor = view.state.doc.line(150).from + 3;
    await act(async () => view.dispatch({ selection: { anchor: cursor } }));

    await replaceOnDisk(store, "a.tex", CHAPTER.replace("Odstavec 3:", "Odstavek 3:"));
    expect(getEditorView()!.state.selection.main.head).toBe(cursor);

    await replaceOnDisk(store, "a.tex", `${store.getState().files["a.tex"]}\nkonec`);
    expect(getEditorView()!.state.selection.main.head).toBe(cursor);

    const heading = "\\section{Úvod}\n";
    await replaceOnDisk(store, "a.tex", `${heading}${store.getState().files["a.tex"]}`);
    expect(getEditorView()!.state.selection.main.head).toBe(cursor + heading.length);
  });

  it("undoes only the user's own typing, not the external change", async () => {
    const store = await mountEditor({ activePath: "a.tex", docVersion: 0, files: { "a.tex": CHAPTER } });
    const lineStart = getEditorView()!.state.doc.line(150).from;
    await act(async () => typeAt(lineStart, "X"));
    const heading = "\\section{Úvod}\n";
    await replaceOnDisk(store, "a.tex", `${heading}${store.getState().files["a.tex"]}`);

    const view = getEditorView()!;
    await act(async () => { undo(view); });
    expect(store.getState().files["a.tex"]).toBe(`${heading}${CHAPTER}`);
  });
});

describe("text replaced under a selection", () => {
  const TEXT = "One line.\nWe argue by cases here.\nLast line.\n";
  const REPLACED = "One line.\nAnother way is short.\nLast line.\n";
  const LINE = { from: TEXT.indexOf("We"), to: TEXT.indexOf("\nLast"), insert: "Another way is short." };

  async function selectArgue() {
    const from = TEXT.indexOf("argue");
    await act(async () => getEditorView()!.dispatch({ selection: { anchor: from, head: from + "argue".length } }));
  }

  async function typesAt(store: Awaited<ReturnType<typeof mountEditor>>, path: string, text: string, at: number) {
    const view = getEditorView()!;
    expect(view.state.selection.main).toMatchObject({ from: at, to: at });
    await act(async () => view.dispatch(view.state.replaceSelection("x")));
    expect(store.getState().files[path]).toBe(`${text.slice(0, at)}x${text.slice(at)}`);
  }

  it("leaves a cursor at the top of a file opened for the first time", async () => {
    const store = await mountEditor({ activePath: "a.tex", docVersion: 0, files: { "a.tex": TEXT, "b.tex": "\\section{B}\n" } });
    await selectArgue();
    await switchTo(store, "b.tex");
    await typesAt(store, "b.tex", "\\section{B}\n", 0);
  });

  it("leaves a cursor where a line was rewritten on disk", async () => {
    const store = await mountEditor({ activePath: "a.tex", docVersion: 0, files: { "a.tex": TEXT } });
    await selectArgue();
    await replaceOnDisk(store, "a.tex", REPLACED);
    await typesAt(store, "a.tex", REPLACED, LINE.from);
  });

  it("leaves a cursor in a file that was rewritten in a background tab", async () => {
    const store = await mountEditor({ activePath: "a.tex", docVersion: 0, files: { "a.tex": TEXT, "b.tex": "b" } });
    await selectArgue();
    await switchTo(store, "b.tex");
    expect(editBackgroundDocument("a.tex", TEXT, [LINE])).toBe(true);
    await act(async () => store.setState((s) => ({ files: { ...s.files, "a.tex": REPLACED } })));
    await switchTo(store, "a.tex");
    await typesAt(store, "a.tex", REPLACED, LINE.from);
  });
});

describe("minimalReplacement", () => {
  it("replaces only the changed middle of the text", () => {
    expect(minimalReplacement("abcdef", "abXYef")).toEqual({ from: 2, to: 4, insert: "XY" });
    expect(minimalReplacement("aaa", "aaaa")).toEqual({ from: 3, to: 3, insert: "a" });
    expect(minimalReplacement("aaaa", "aa")).toEqual({ from: 2, to: 4, insert: "" });
    expect(minimalReplacement("same", "same")).toEqual({ from: 4, to: 4, insert: "" });
  });

  it("never splits a surrogate pair", () => {
    const change = minimalReplacement("x😀y", "x😁y");
    expect(change).toEqual({ from: 1, to: 3, insert: "😁" });
  });

  it("rebuilds the new text for empty, astral and decomposed documents", () => {
    const splits = (text: string, at: number) =>
      at > 0 && at < text.length && /[\uD800-\uDBFF]/u.test(text[at - 1]) && /[\uDC00-\uDFFF]/u.test(text[at]);
    const pairs: Array<[string, string]> = [
      ["", "\\section{Úvod}\n"],
      ["\\section{Úvod}\n", ""],
      ["\uD83D\uDE00z", "\uD83E\uDE00z"],
      ["😀😀", "😀"],
      ["Cafe\u0301 noir", "Cafe\u0301\u0327 noir"],
      ["Příliš žluťoučký kůň", "Příliš žlutý kůň"],
      ["𝔄𝔅ℭ", "𝔄ℭ"],
    ];
    for (const [before, after] of pairs) {
      const { from, to, insert } = minimalReplacement(before, after);
      expect(before.slice(0, from) + insert + before.slice(to)).toBe(after);
      expect(splits(before, from) || splits(before, to)).toBe(false);
    }
  });
});
