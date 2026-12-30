import { describe, it, expect, beforeEach, vi } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  openInlineEdit,
  openInlineEditWithInstruction,
  resolveTargetRange,
  toggleInlineEdit,
} from "./openSession";
import { useInlineEditStore } from "@/store/inlineEdit";

describe("resolveTargetRange", () => {
  it("uses the selection when there is one", () => {
    const state = EditorState.create({ doc: "hello world", selection: { anchor: 0, head: 5 } });
    expect(resolveTargetRange(state)).toEqual({ from: 0, to: 5, original: "hello" });
  });

  it("falls back to the current line when the selection is empty", () => {
    const state = EditorState.create({ doc: "line one\nline two", selection: { anchor: 2, head: 2 } });
    const r = resolveTargetRange(state);
    expect(r.original).toBe("line one");
    expect(r).toMatchObject({ from: 0, to: 8 });
  });

  it("leaves out the line break a whole-line selection ends with", () => {
    const state = EditorState.create({ doc: "how\ncompletion\nworks", selection: { anchor: 4, head: 15 } });
    expect(resolveTargetRange(state)).toEqual({ from: 4, to: 14, original: "completion" });
    const twoLines = EditorState.create({ doc: "how\ncompletion\nworks", selection: { anchor: 0, head: 15 } });
    expect(resolveTargetRange(twoLines)).toEqual({ from: 0, to: 14, original: "how\ncompletion" });
  });

  it("leaves out the blank lines a selected paragraph ends with", () => {
    const state = EditorState.create({ doc: "one\ntwo\n\nthree", selection: { anchor: 0, head: 9 } });
    expect(resolveTargetRange(state)).toEqual({ from: 0, to: 7, original: "one\ntwo" });
  });

  it("leaves the indentation in the document, because replies come back without it", () => {
    const list = "- pots\n  - leaks\n  - timer";
    const caret = EditorState.create({ doc: list, selection: { anchor: 12 } });
    expect(resolveTargetRange(caret)).toEqual({ from: 9, to: 16, original: "- leaks" });
    const bothItems = EditorState.create({ doc: list, selection: { anchor: 7, head: 26 } });
    expect(resolveTargetRange(bothItems)).toEqual({ from: 9, to: 26, original: "- leaks\n  - timer" });
  });

  it("leaves out a space at the end, which would join the reply to the next word", () => {
    const state = EditorState.create({ doc: "a cheap model", selection: { anchor: 2, head: 8 } });
    expect(resolveTargetRange(state)).toEqual({ from: 2, to: 7, original: "cheap" });
  });

  it("keeps a selection that ends inside a line as it is", () => {
    const state = EditorState.create({ doc: "how\ncompletion", selection: { anchor: 4, head: 6 } });
    expect(resolveTargetRange(state)).toEqual({ from: 4, to: 6, original: "co" });
  });

  it("normalizes a backwards selection (head before anchor)", () => {
    const state = EditorState.create({ doc: "hello world", selection: { anchor: 5, head: 0 } });
    expect(resolveTargetRange(state)).toEqual({ from: 0, to: 5, original: "hello" });
  });
});

describe("toggleInlineEdit", () => {
  beforeEach(() => useInlineEditStore.getState().reset());

  it("opens a session when none is active", () => {
    toggleInlineEdit(editorAt("hello", 0, 5));
    expect(useInlineEditStore.getState().session).toMatchObject({ from: 0, to: 5, original: "hello" });
  });

  it("closes the session when one is already open (toggle off)", () => {
    useInlineEditStore.getState().open({ from: 0, to: 1, original: "x" });
    toggleInlineEdit({} as EditorView);
    expect(useInlineEditStore.getState().session).toBeNull();
  });
});

function editorAt(doc: string, anchor: number, head = anchor, readOnly = false) {
  const editor = {
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: EditorState.readOnly.of(readOnly),
    }),
    dispatch(spec: TransactionSpec) {
      editor.state = editor.state.update(spec).state;
    },
  };
  return editor as unknown as EditorView;
}

describe("openInlineEdit", () => {
  beforeEach(() => useInlineEditStore.getState().reset());

  it("refuses a read-only editor, a blank line and a second session", () => {
    openInlineEdit(editorAt("hello", 0, 5, true));
    expect(useInlineEditStore.getState().session).toBeNull();

    openInlineEdit(editorAt("   \nnext", 1));
    expect(useInlineEditStore.getState().session).toBeNull();

    openInlineEdit(editorAt("first", 0, 5));
    openInlineEdit(editorAt("second", 0, 6));
    expect(useInlineEditStore.getState().session).toMatchObject({ original: "first", autoRun: false });
  });

  it("drops the selection to a caret at the end of the target, so it never covers the box", () => {
    const view = editorAt("one\ntwo\nthree", 0, 8);
    openInlineEdit(view);
    expect(useInlineEditStore.getState().session).toMatchObject({ from: 0, to: 7, original: "one\ntwo" });
    expect(view.state.selection.main).toMatchObject({ anchor: 7, head: 7 });
  });

  it("replaces a session that was withdrawn by someone else's edit", () => {
    openInlineEdit(editorAt("first", 0, 5));
    useInlineEditStore.getState().withdraw();
    openInlineEdit(editorAt("second", 0, 6));
    expect(useInlineEditStore.getState().session).toMatchObject({ original: "second", phase: "prompting" });
  });
});

describe("openInlineEditWithInstruction", () => {
  beforeEach(() => useInlineEditStore.getState().reset());

  it("opens a session that runs the chosen instruction straight away", () => {
    expect(openInlineEditWithInstruction(editorAt("hello world", 0, 5), "Shorten")).toBe(true);
    expect(useInlineEditStore.getState().session).toMatchObject({
      from: 0,
      to: 5,
      original: "hello",
      instruction: "Shorten",
      autoRun: true,
      phase: "prompting",
    });
  });

  it("declines read-only editors, blank targets and a session already in flight", () => {
    expect(openInlineEditWithInstruction(editorAt("hello", 0, 5, true), "Shorten")).toBe(false);
    expect(openInlineEditWithInstruction(editorAt("  ", 1), "Shorten")).toBe(false);
    expect(useInlineEditStore.getState().session).toBeNull();
    useInlineEditStore.getState().open({ from: 0, to: 1, original: "x" });
    expect(openInlineEditWithInstruction(editorAt("hello", 0, 5), "Shorten")).toBe(false);
    expect(useInlineEditStore.getState().session?.original).toBe("x");
  });

  it("replaces a session that was withdrawn by someone else's edit", () => {
    useInlineEditStore.getState().open({ from: 0, to: 1, original: "x" });
    useInlineEditStore.getState().withdraw();
    expect(openInlineEditWithInstruction(editorAt("hello", 0, 5), "Shorten")).toBe(true);
    expect(useInlineEditStore.getState().session).toMatchObject({
      original: "hello",
      instruction: "Shorten",
      phase: "prompting",
    });
  });
});

describe("openInlineEditWithInstruction settling", () => {
  beforeEach(() => useInlineEditStore.getState().reset());

  function liveEditor(doc: string, anchor: number, head: number) {
    const editor = {
      state: EditorState.create({ doc, selection: { anchor, head } }),
      dispatch(spec: TransactionSpec) {
        editor.state = editor.state.update(spec).state;
      },
    };
    const apply = (from: number, to: number, insert: string) => {
      editor.state = editor.state.update({ changes: { from, to, insert } }).state;
    };
    return { view: editor as unknown as EditorView, apply };
  }

  function review(proposed: string) {
    const store = useInlineEditStore.getState();
    store.startStreaming();
    store.appendProposed(proposed);
    store.finishReviewing();
  }

  it("reports an accepted proposal once, with its original and proposed text", () => {
    const { view, apply } = liveEditor("hello world", 0, 5);
    const settled = vi.fn();
    openInlineEditWithInstruction(view, "Shorten", settled);
    review("hi");
    apply(0, 5, "hi");
    useInlineEditStore.getState().reset();
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith({ accepted: true, original: "hello", proposed: "hi" });
    useInlineEditStore.getState().open({ from: 0, to: 1, original: "x" });
    useInlineEditStore.getState().reset();
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("reports a rejected or stopped session as not accepted", () => {
    const rejected = vi.fn();
    openInlineEditWithInstruction(liveEditor("hello world", 0, 5).view, "Shorten", rejected);
    review("hi");
    useInlineEditStore.getState().reset();
    expect(rejected).toHaveBeenCalledWith({ accepted: false, original: "hello", proposed: "hi" });

    const stopped = vi.fn();
    openInlineEditWithInstruction(liveEditor("hello world", 0, 5).view, "Shorten", stopped);
    useInlineEditStore.getState().startStreaming();
    useInlineEditStore.getState().reset();
    expect(stopped).toHaveBeenCalledWith({ accepted: false, original: "hello", proposed: "" });
  });

  it("keeps waiting through a retry and settles when a withdrawn session is replaced", () => {
    const settled = vi.fn();
    openInlineEditWithInstruction(liveEditor("hello world", 0, 5).view, "Shorten", settled);
    review("hi");
    useInlineEditStore.setState((state) => (state.session ? { session: { ...state.session, phase: "prompting" } } : state));
    expect(settled).not.toHaveBeenCalled();
    useInlineEditStore.getState().withdraw();
    useInlineEditStore.getState().open({ from: 0, to: 1, original: "x" });
    expect(settled).toHaveBeenCalledWith({ accepted: false, original: "hello", proposed: "hi" });
  });
});
