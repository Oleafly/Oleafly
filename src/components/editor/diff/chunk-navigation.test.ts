// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { unifiedMergeView } from "@codemirror/merge";

const mocks = vi.hoisted(() => ({ scroll: vi.fn() }));
vi.mock("@oleafly/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@oleafly/editor")>()),
  scrollEditorPositionLocally: mocks.scroll,
}));

import { type ChangeRange, chunkIndexFor, enterChunk, goChunk, stepTarget } from "./chunk-navigation";

const chunks: ChangeRange[] = [
  { fromA: 2, toA: 3, fromB: 2, toB: 3 },
  { fromA: 12, toA: 13, fromB: 12, toB: 13 },
];

const views: EditorView[] = [];

function unified(oldText: string, newText: string): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc: newText, extensions: [unifiedMergeView({ original: oldText, mergeControls: false })] }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  mocks.scroll.mockReset();
});

describe("chunkIndexFor", () => {
  it("picks the chunk after the cursor going forward and the one holding it going back", () => {
    expect(chunkIndexFor(chunks, "b", 0, "next")).toBe(0);
    expect(chunkIndexFor(chunks, "b", 2, "next")).toBe(1);
    expect(chunkIndexFor(chunks, "b", 2, "prev")).toBe(0);
    expect(chunkIndexFor(chunks, "b", 8, "prev")).toBe(1);
    expect(chunkIndexFor(chunks, "a", 20, "next")).toBe(2);
  });

  it("stays put inside the only chunk", () => {
    expect(chunkIndexFor(chunks.slice(0, 1), "b", 2, "next")).toBeNull();
  });
});

describe("stepTarget", () => {
  it("wraps around the file by default", () => {
    expect(stepTarget(chunks, "b", 20, "next", true)).toBe(0);
    expect(stepTarget(chunks, "b", 0, "prev", true)).toBe(1);
    expect(stepTarget(chunks.slice(0, 1), "b", 2, "next", true)).toBeNull();
  });

  it("reports the edge instead of wrapping when the next file takes over", () => {
    expect(stepTarget(chunks, "b", 0, "next", false)).toBe(0);
    expect(stepTarget(chunks, "b", 2, "next", false)).toBe(1);
    expect(stepTarget(chunks, "b", 12, "next", false)).toBeNull();
    expect(stepTarget(chunks, "b", 20, "next", false)).toBeNull();
    expect(stepTarget(chunks, "b", 12, "prev", false)).toBe(0);
    expect(stepTarget(chunks, "b", 2, "prev", false)).toBeNull();
    expect(stepTarget(chunks, "b", 0, "prev", false)).toBeNull();
    expect(stepTarget(chunks.slice(0, 1), "b", 2, "prev", false)).toBeNull();
  });
});

describe("goChunk", () => {
  it("moves the cursor to the next change, scrolls it into view and wraps around", () => {
    const view = unified("a\nb\nc\nd\ne\nf\ng\nh\n", "a\nB\nc\nd\ne\nf\nG\nh\n");
    expect(goChunk(view, "next")).toBe(true);
    expect(view.state.selection.main.head).toBe(2);
    expect(mocks.scroll).toHaveBeenLastCalledWith(view, 2);
    goChunk(view, "next");
    expect(view.state.selection.main.head).toBe(12);
    goChunk(view, "next");
    expect(view.state.selection.main.head).toBe(2);
    goChunk(view, "prev");
    expect(view.state.selection.main.head).toBe(12);
  });

  it("stops at the last change when asked not to wrap", () => {
    const view = unified("a\nb\nc\nd\ne\nf\ng\nh\n", "a\nB\nc\nd\ne\nf\nG\nh\n");
    goChunk(view, "next", false);
    goChunk(view, "next", false);
    expect(goChunk(view, "next", false)).toBe(false);
    expect(view.state.selection.main.head).toBe(12);
  });

  it("enters a file at its first or last change", () => {
    const view = unified("a\nb\nc\nd\ne\nf\ng\nh\n", "a\nB\nc\nd\ne\nf\nG\nh\n");
    expect(enterChunk(view, "prev")).toBe(true);
    expect(view.state.selection.main.head).toBe(12);
    expect(enterChunk(view, "next")).toBe(true);
    expect(view.state.selection.main.head).toBe(2);
    expect(enterChunk(unified("same\n", "same\n"), "next")).toBe(false);
  });

  it("does nothing without a view or without changes", () => {
    expect(goChunk(null, "next")).toBe(false);
    const view = unified("same\n", "same\n");
    expect(goChunk(view, "prev")).toBe(false);
    expect(mocks.scroll).not.toHaveBeenCalled();
  });
});
