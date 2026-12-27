// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookmarkGutter, bookmarksOf, goToBookmark, setBookmarkHost, toggleBookmark } from "./bookmarks";

const saved = new Map<string, readonly number[]>();
const otherFile = vi.fn((_path: string, _direction: 1 | -1) => false);
let path = "a.tex";
let view: EditorView;

const at = (line: number) => view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
const lineOfCursor = () => view.state.doc.lineAt(view.state.selection.main.head).number;

beforeEach(() => {
  saved.clear();
  otherFile.mockClear();
  path = "a.tex";
  setBookmarkHost({
    path: () => path,
    lines: (file) => saved.get(file) ?? [],
    save: (file, lines) => void saved.set(file, lines),
    otherFile,
  });
  view = new EditorView({
    state: EditorState.create({ doc: "one\ntwo\nthree\nfour\nfive", extensions: [bookmarkGutter()] }),
    parent: document.body,
  });
});
afterEach(() => view.destroy());

describe("bookmarks", () => {
  it("turn on and off for the line with the cursor", () => {
    at(3);
    expect(toggleBookmark(view)).toBe(true);
    at(1);
    toggleBookmark(view);
    expect(saved.get("a.tex")).toEqual([1, 3]);
    expect(view.dom.querySelectorAll(".cm-oleaflyBookmark")).toHaveLength(2);
    toggleBookmark(view);
    expect(saved.get("a.tex")).toEqual([3]);
  });

  it("stay on their text while lines are added and removed", () => {
    at(4);
    toggleBookmark(view);
    view.dispatch({ changes: { from: 0, insert: "zero\nzero\n" } });
    expect(bookmarksOf(view)).toEqual([6]);
    expect(saved.get("a.tex")).toEqual([6]);
    view.dispatch({ changes: { from: 0, to: 5 } });
    expect(saved.get("a.tex")).toEqual([5]);
  });

  it("are visited in order, and wrap around when no other file has any", () => {
    for (const line of [2, 4]) {
      at(line);
      toggleBookmark(view);
    }
    at(1);
    goToBookmark(view, 1);
    expect(lineOfCursor()).toBe(2);
    goToBookmark(view, 1);
    expect(lineOfCursor()).toBe(4);
    goToBookmark(view, 1);
    expect(otherFile).toHaveBeenCalledWith("a.tex", 1);
    expect(lineOfCursor()).toBe(2);
    goToBookmark(view, -1);
    expect(lineOfCursor()).toBe(4);
  });

  it("do nothing without a bookmark or a file", () => {
    expect(goToBookmark(view, 1)).toBe(false);
    setBookmarkHost({ path: () => null, lines: () => [], save: () => {}, otherFile: () => false });
    expect(toggleBookmark(view)).toBe(false);
  });

  it("come back when another file takes over the same editor", () => {
    saved.set("b.tex", [2]);
    at(1);
    toggleBookmark(view);
    path = "b.tex";
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "x\ny\nz" } });
    expect(bookmarksOf(view)).toEqual([2]);
    expect(saved.get("a.tex")).toEqual([1]);
    expect(saved.get("b.tex")).toEqual([2]);
  });
});
