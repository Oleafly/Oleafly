// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { EDITOR_COMMANDS, setEditorView } from "@oleafly/editor";
import { bookmarkGutter, bookmarksOf } from "../../packages/editor/src/bookmarks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const openProjectLocation = vi.hoisted(() => vi.fn());
vi.mock("@/lib/open-location", () => ({ openProjectLocation }));

import { useFilesStore } from "@/store/files";
import { hasBookmarks, removeAllBookmarks, useBookmarks } from "./bookmarks";

const KEY = "oleafly.bookmarks.p";
let view: EditorView | null = null;

function open(path: string, lines = 9): EditorView {
  view?.destroy();
  useFilesStore.setState({ activePath: path } as never);
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: Array.from({ length: lines }, (_, index) => `line ${index + 1}`).join("\n"), extensions: bookmarkGutter() }),
  });
  setEditorView(view);
  return view;
}

function at(editor: EditorView, line: number): EditorView {
  editor.dispatch({ selection: { anchor: editor.state.doc.line(line).from } });
  return editor;
}

const saved = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
const cursorLine = (editor: EditorView) => editor.state.doc.lineAt(editor.state.selection.main.head).number;

beforeEach(() => {
  localStorage.clear();
  openProjectLocation.mockClear();
  useBookmarks.setState({ projectId: null, marks: {} });
  useFilesStore.setState({ projectId: "p", tree: ["a.tex", "b.tex", "c.tex"].map((path) => ({ path, is_dir: false })) } as never);
});

afterEach(() => {
  view?.destroy();
  view = null;
  setEditorView(null);
});

describe("bookmarks of a project", () => {
  it("are saved per file, and the last one takes the file with it", () => {
    const editor = open("a.tex");
    EDITOR_COMMANDS.toggleBookmark(at(editor, 5));
    EDITOR_COMMANDS.toggleBookmark(at(editor, 2));
    expect(saved()).toEqual({ "a.tex": [2, 5] });
    expect(hasBookmarks()).toBe(true);
    EDITOR_COMMANDS.toggleBookmark(at(editor, 2));
    EDITOR_COMMANDS.toggleBookmark(at(editor, 5));
    expect(saved()).toEqual({});
    expect(hasBookmarks()).toBe(false);
  });

  it("come back with the project, without lines that make no sense", () => {
    localStorage.setItem(KEY, JSON.stringify({ "a.tex": [3, -1, "x", 4.5], "b.tex": "no", "c.tex": [] }));
    expect(bookmarksOf(open("a.tex"))).toEqual([3]);
    localStorage.setItem(KEY, "[]");
    useBookmarks.setState({ projectId: null, marks: {} });
    expect(hasBookmarks()).toBe(false);
  });

  it("lead from file to file, round and round, past files that are gone", () => {
    localStorage.setItem(KEY, JSON.stringify({ "a.tex": [4], "b.tex": [2, 7], "gone.tex": [1] }));
    const first = at(open("a.tex"), 1);
    EDITOR_COMMANDS.nextBookmark(first);
    expect(cursorLine(first)).toBe(4);
    EDITOR_COMMANDS.nextBookmark(first);
    expect(openProjectLocation).toHaveBeenLastCalledWith({ path: "b.tex", line: 2 });
    EDITOR_COMMANDS.previousBookmark(first);
    expect(openProjectLocation).toHaveBeenLastCalledWith({ path: "b.tex", line: 7 });
    const second = at(open("b.tex"), 8);
    EDITOR_COMMANDS.nextBookmark(second);
    expect(openProjectLocation).toHaveBeenLastCalledWith({ path: "a.tex", line: 4 });
  });

  it("go round in one file when no other has any", () => {
    localStorage.setItem(KEY, JSON.stringify({ "a.tex": [2, 6] }));
    const editor = at(open("a.tex"), 7);
    EDITOR_COMMANDS.nextBookmark(editor);
    expect(cursorLine(editor)).toBe(2);
    expect(openProjectLocation).not.toHaveBeenCalled();
  });

  it("can be removed all at once, also from the open file", async () => {
    localStorage.setItem(KEY, JSON.stringify({ "a.tex": [2], "b.tex": [1] }));
    const editor = open("a.tex");
    removeAllBookmarks();
    expect(saved()).toEqual({});
    await vi.waitFor(() => expect(bookmarksOf(editor)).toEqual([]));
  });

  it("need a project", () => {
    useFilesStore.setState({ projectId: null } as never);
    EDITOR_COMMANDS.toggleBookmark(at(open("a.tex"), 2));
    expect(hasBookmarks()).toBe(false);
    expect(localStorage.length).toBe(0);
  });
});
