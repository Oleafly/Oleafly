// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/document-stats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/document-stats")>();
  return { ...actual, documentStats: vi.fn(actual.documentStats) };
});

import { setEditorView } from "@/components/editor/cm/controller";
import { bumpEditorSelectionRevision } from "@/components/editor/cm/cursor-signal";
import { documentStats } from "@/lib/document-stats";
import { useFilesStore } from "@/store/files";
import { WORD_COUNT_DELAY_MS, WORD_COUNT_LIMIT } from "./status-line-data";
import { useWordTally } from "./use-word-tally";

const PATH = "chapter.md";
const counted = vi.mocked(documentStats);
let view: EditorView | null = null;

function setContent(path: string, content: string) {
  act(() => {
    useFilesStore.setState((state) => ({ files: { ...state.files, [path]: { content, dirty: true } } }));
  });
}

function editorWith(doc: string, anchor: number, head: number) {
  view = new EditorView({ state: EditorState.create({ doc, selection: { anchor, head } }), parent: document.body });
  setEditorView(view);
}

const IDLE_MS = 1_000;

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function settle(ms = 0) {
  advance(ms);
  advance(IDLE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  useFilesStore.setState({ files: { [PATH]: { content: "One two three", dirty: false } } });
  counted.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  setEditorView(null);
  view?.destroy();
  view = null;
  useFilesStore.setState({ files: {} });
});

describe("useWordTally", () => {
  it("counts the open file when the app is next idle", () => {
    const { result } = renderHook(() => useWordTally(PATH, false));
    expect(result.current).toBeNull();
    settle();
    expect(result.current).toEqual({ words: 3, selected: null });
  });

  it("counts nothing without an open file", () => {
    const { result } = renderHook(() => useWordTally(null, true));
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(result.current).toBeNull();
    expect(counted).not.toHaveBeenCalled();
  });

  it("waits for a pause in typing before it counts again", () => {
    const { result } = renderHook(() => useWordTally(PATH, false));
    settle();
    counted.mockClear();

    setContent(PATH, "One two three four");
    advance(WORD_COUNT_DELAY_MS - 1);
    setContent(PATH, "One two three four five");
    advance(WORD_COUNT_DELAY_MS - 1);
    expect(counted).not.toHaveBeenCalled();
    expect(result.current).toEqual({ words: 3, selected: null });

    settle(1);
    expect(counted).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ words: 5, selected: null });
  });

  it("counts the open file only", () => {
    renderHook(() => useWordTally(PATH, false));
    settle();
    counted.mockClear();

    setContent("other.md", "Many words that belong to another file");
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(counted).not.toHaveBeenCalled();
  });

  it("counts the words of the selection beside the file's", () => {
    useFilesStore.setState({ files: { [PATH]: { content: "One two three four", dirty: false } } });
    editorWith("One two three four", 0, 7);
    const { result } = renderHook(() => useWordTally(PATH, true));
    settle();
    expect(result.current).toEqual({ words: 4, selected: 2 });

    act(() => {
      view?.dispatch({ selection: { anchor: 3 } });
      bumpEditorSelectionRevision();
    });
    settle(WORD_COUNT_DELAY_MS);
    expect(result.current).toEqual({ words: 4, selected: null });
  });

  it("does not count the whole file again when only the selection moved", () => {
    useFilesStore.setState({ files: { [PATH]: { content: "One two three four", dirty: false } } });
    editorWith("One two three four", 0, 3);
    const { result } = renderHook(() => useWordTally(PATH, true));
    settle();
    counted.mockClear();

    act(() => {
      view?.dispatch({ selection: { anchor: 0, head: 13 } });
      bumpEditorSelectionRevision();
    });
    settle(WORD_COUNT_DELAY_MS);
    expect(result.current).toEqual({ words: 4, selected: 3 });
    expect(counted).toHaveBeenCalledTimes(1);
    expect(counted).toHaveBeenCalledWith("One two three", PATH);
  });

  it("leaves the selection out when asked to", () => {
    editorWith("One two three", 0, 7);
    const { result } = renderHook(() => useWordTally(PATH, false));
    settle();
    expect(result.current).toEqual({ words: 3, selected: null });
  });

  it("keeps the same tally while the numbers stay the same", () => {
    editorWith("One two three", 0, 0);
    const { result } = renderHook(() => useWordTally(PATH, true));
    settle();
    const first = result.current;
    act(() => bumpEditorSelectionRevision());
    settle(WORD_COUNT_DELAY_MS);
    expect(result.current).toBe(first);
  });

  it("leaves the count out for a very large file", () => {
    useFilesStore.setState({ files: { [PATH]: { content: "a".repeat(WORD_COUNT_LIMIT + 1), dirty: false } } });
    const { result } = renderHook(() => useWordTally(PATH, true));
    settle();
    expect(result.current).toBeNull();
    expect(counted).not.toHaveBeenCalled();
  });

  it("has no count for a file that is not loaded", () => {
    const { result } = renderHook(() => useWordTally("missing.md", false));
    settle();
    expect(result.current).toBeNull();
  });

  it("drops the last file's count when another file opens", () => {
    useFilesStore.setState({
      files: { [PATH]: { content: "One two three", dirty: false }, "next.md": { content: "Four five", dirty: false } },
    });
    const { result, rerender } = renderHook(({ path }) => useWordTally(path, false), { initialProps: { path: PATH } });
    settle();
    expect(result.current?.words).toBe(3);

    rerender({ path: "next.md" });
    expect(result.current).toBeNull();
    settle();
    expect(result.current?.words).toBe(2);
  });

  it("stops counting once it is gone", () => {
    const { unmount } = renderHook(() => useWordTally(PATH, true));
    settle();
    setContent(PATH, "One two three four");
    unmount();
    counted.mockClear();
    settle(WORD_COUNT_DELAY_MS * 2);
    act(() => bumpEditorSelectionRevision());
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(counted).not.toHaveBeenCalled();
  });
});
