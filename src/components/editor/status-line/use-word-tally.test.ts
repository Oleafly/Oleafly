// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/document-stats", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/document-stats")>();
  return { ...actual, documentStats: vi.fn(actual.documentStats) };
});

import { documentStats } from "@/lib/document-stats";
import { useFilesStore } from "@/store/files";
import { WORD_COUNT_DELAY_MS, WORD_COUNT_LIMIT } from "./status-line-data";
import { useWordTally } from "./use-word-tally";

const PATH = "chapter.md";
const counted = vi.mocked(documentStats);

function setContent(path: string, content: string) {
  act(() => {
    useFilesStore.setState((state) => ({ files: { ...state.files, [path]: { content, dirty: true } } }));
  });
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
  useFilesStore.setState({ files: {} });
});

describe("useWordTally", () => {
  it("counts the open file when the app is next idle", () => {
    const { result } = renderHook(() => useWordTally(PATH));
    expect(result.current).toBeNull();
    settle();
    expect(result.current).toBe(3);
  });

  it("counts nothing without an open file", () => {
    const { result } = renderHook(() => useWordTally(null));
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(result.current).toBeNull();
    expect(counted).not.toHaveBeenCalled();
  });

  it("waits for a pause in typing before it counts again", () => {
    const { result } = renderHook(() => useWordTally(PATH));
    settle();
    counted.mockClear();

    setContent(PATH, "One two three four");
    advance(WORD_COUNT_DELAY_MS - 1);
    setContent(PATH, "One two three four five");
    advance(WORD_COUNT_DELAY_MS - 1);
    expect(counted).not.toHaveBeenCalled();
    expect(result.current).toBe(3);

    settle(1);
    expect(counted).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(5);
  });

  it("counts the open file only", () => {
    renderHook(() => useWordTally(PATH));
    settle();
    counted.mockClear();

    setContent("other.md", "Many words that belong to another file");
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(counted).not.toHaveBeenCalled();
  });

  it("leaves the count out for a very large file", () => {
    useFilesStore.setState({ files: { [PATH]: { content: "a".repeat(WORD_COUNT_LIMIT + 1), dirty: false } } });
    const { result } = renderHook(() => useWordTally(PATH));
    settle();
    expect(result.current).toBeNull();
    expect(counted).not.toHaveBeenCalled();
  });

  it("has no count for a file that is not loaded", () => {
    const { result } = renderHook(() => useWordTally("missing.md"));
    settle();
    expect(result.current).toBeNull();
  });

  it("drops the last file's count when another file opens", () => {
    useFilesStore.setState({
      files: { [PATH]: { content: "One two three", dirty: false }, "next.md": { content: "Four five", dirty: false } },
    });
    const { result, rerender } = renderHook(({ path }) => useWordTally(path), { initialProps: { path: PATH } });
    settle();
    expect(result.current).toBe(3);

    rerender({ path: "next.md" });
    expect(result.current).toBeNull();
    settle();
    expect(result.current).toBe(2);
  });

  it("stops counting once it is gone", () => {
    const { unmount } = renderHook(() => useWordTally(PATH));
    settle();
    setContent(PATH, "One two three four");
    unmount();
    counted.mockClear();
    settle(WORD_COUNT_DELAY_MS * 2);
    expect(counted).not.toHaveBeenCalled();
  });
});
