// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const live = vi.hoisted(() => ({ text: null as unknown }));
vi.mock("@/features/live-pages/controller", () => ({ liveText: () => live.text }));

import { useLivePagesStore } from "@/features/live-pages/store";
import { useLiveOutline } from "./use-live-outline";
import { useLiveSearch } from "./use-live-search";
import type { PdfReader } from "./use-pdf-reader";

const setOutlineState = vi.fn();
const setSearchState = vi.fn();
const reader = {
  outlineOpen: true,
  setOutlineState,
  searchOpen: true,
  deferredSearch: "eps",
  setSearchState,
} as unknown as PdfReader;
const goTo = vi.fn();
const text = (parts: object) => ({ document: () => ({}), unreadable: false, ...parts });

beforeEach(() => {
  vi.clearAllMocks();
  useLivePagesStore.setState({ textVersion: 0 });
});

describe("the outline of live pages", () => {
  it("lists the headings and goes to one", async () => {
    const placeOf = vi.fn(async () => ({ page: 2, y: 40 }));
    live.text = text({ outline: async () => ({ items: [{ id: "a", title: "Methods" }], placeOf }) });
    const { result } = renderHook(() => useLiveOutline(reader, goTo));
    await waitFor(() => expect(setOutlineState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "success" })));
    act(() => result.current("a"));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith({ page: 2, y: 40 }));
  });

  it("waits while the document is typeset", () => {
    live.text = text({ document: () => null });
    renderHook(() => useLiveOutline(reader, goTo));
    expect(setOutlineState).toHaveBeenLastCalledWith({ status: "loading", items: [] });
  });

  it("points to the PDF tab when the words can't be read", () => {
    live.text = text({ document: () => null, unreadable: true });
    renderHook(() => useLiveOutline(reader, goTo));
    expect(setOutlineState).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "error", message: expect.stringContaining("can't be read") }),
    );
  });
});

describe("searching live pages", () => {
  it("doesn't go on searching when the words can't be read", () => {
    live.text = text({ document: () => null, unreadable: true });
    renderHook(() => useLiveSearch(reader, goTo));
    expect(setSearchState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error", query: "eps" }));
  });
});
