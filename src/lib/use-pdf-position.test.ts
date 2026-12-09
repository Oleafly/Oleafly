// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PdfViewerHandle, PdfViewPosition } from "@/components/pdf/PdfViewer";
import { readPdfPosition, usePdfPosition } from "./use-pdf-position";

beforeEach(() => localStorage.clear());

it("restores a page remembered by an older version and keeps projects separate", () => {
  localStorage.setItem("oleafly.pdf.page.paper", "7");
  let shown: PdfViewPosition = { page: 1, fraction: 0 };
  const gotoPosition = vi.fn();
  const viewer = { current: { gotoPosition, getPosition: () => shown } as unknown as PdfViewerHandle };
  const { result, rerender } = renderHook(({ projectId }) => usePdfPosition(projectId, viewer), { initialProps: { projectId: "paper" } });
  result.current.onLoad({ status: "loading", documentIdentity: "pdf" });
  result.current.onPage();
  result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
  expect(gotoPosition).toHaveBeenLastCalledWith({ page: 7, fraction: 0 });
  shown = { page: 8, fraction: 0 };
  result.current.onPage();
  expect(readPdfPosition("paper")).toEqual({ page: 8, fraction: 0 });
  rerender({ projectId: "other" });
  result.current.onLoad({ status: "ready", documentIdentity: "other" });
  expect(gotoPosition).toHaveBeenLastCalledWith({ page: 1, fraction: 0 });
  expect(readPdfPosition("paper")).toEqual({ page: 8, fraction: 0 });
});

it("remembers the spot inside the page and returns to it in another mount, as after detaching or a reload", () => {
  vi.useFakeTimers();
  try {
    let shown: PdfViewPosition = { page: 3, fraction: 0.4 };
    const gotoPosition = vi.fn();
    const viewer = { current: { getPosition: () => shown, gotoPosition } as unknown as PdfViewerHandle };
    const pane = renderHook(() => usePdfPosition("paper", viewer));
    pane.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    pane.result.current.onScroll();
    shown = { page: 3, fraction: 0.65 };
    pane.result.current.onScroll();
    expect(readPdfPosition("paper")).toEqual({ page: 1, fraction: 0 });
    vi.advanceTimersByTime(250);
    expect(readPdfPosition("paper")).toEqual({ page: 3, fraction: 0.65 });
    shown = { page: 4, fraction: 0.1 };
    pane.result.current.onScroll();
    pane.unmount();
    expect(readPdfPosition("paper")).toEqual({ page: 4, fraction: 0.1 });

    const detached = renderHook(() => usePdfPosition("paper", viewer));
    detached.result.current.onLoad({ status: "loading", documentIdentity: "pdf" });
    detached.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    expect(gotoPosition).toHaveBeenLastCalledWith({ page: 4, fraction: 0.1 });
    shown = { page: 5, fraction: 0.5 };
    detached.result.current.onScroll();
    globalThis.dispatchEvent(new Event("pagehide"));
    expect(readPdfPosition("paper")).toEqual({ page: 5, fraction: 0.5 });
    detached.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("saves the spot shown when the page goes away before its scroll event arrives, as when a window closes right after a scroll", () => {
  let shown: PdfViewPosition = { page: 2, fraction: 0.2 };
  const viewer = { current: { getPosition: () => shown, gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
  const window = renderHook(() => usePdfPosition("paper", viewer));
  window.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
  shown = { page: 1, fraction: 0.55 };
  globalThis.dispatchEvent(new Event("pagehide"));
  expect(readPdfPosition("paper")).toEqual({ page: 1, fraction: 0.55 });
  window.unmount();
});

it("keeps a newer spot from another window when a page leaves showing the spot it already saved", () => {
  vi.useFakeTimers({ now: 1_000 });
  try {
    const viewer = { current: { getPosition: () => ({ page: 2, fraction: 0.4 }), gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
    const window = renderHook(() => usePdfPosition("paper", viewer));
    window.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    window.result.current.onScroll();
    vi.advanceTimersByTime(250);
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 1, fraction: 0.3, at: 5_000 }));
    vi.advanceTimersByTime(10_000);
    globalThis.dispatchEvent(new Event("pagehide"));
    expect(stored("paper")).toEqual({ page: 1, fraction: 0.3, at: 5_000 });
    window.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("leaves the remembered spot alone when a pane that is not showing goes away with its page", () => {
  localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 4, fraction: 0.5, at: Date.now() - 1_000 }));
  const viewer = { current: { getPosition: () => ({ page: 1, fraction: 0 }), gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
  const pane = renderHook(() => usePdfPosition("paper", viewer, undefined, false, false));
  pane.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
  globalThis.dispatchEvent(new Event("pagehide"));
  expect(readPdfPosition("paper")).toEqual({ page: 4, fraction: 0.5 });
  pane.unmount();
});

it("ignores a stored position it cannot read", () => {
  localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: -2, fraction: 3 }));
  expect(readPdfPosition("paper")).toEqual({ page: 1, fraction: 0 });
  localStorage.setItem("oleafly.pdf.page.paper", "{broken");
  expect(readPdfPosition("paper")).toEqual({ page: 1, fraction: 0 });
  localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 2, fraction: 7 }));
  expect(readPdfPosition("paper")).toEqual({ page: 2, fraction: 0 });
});

it("keeps the exact scroll offset across reloads when asked", () => {
  const gotoPosition = vi.fn();
  const viewer = { current: { gotoPosition, getPosition: () => null } as unknown as PdfViewerHandle };
  const box = document.createElement("div");
  const scrollBox = { current: box };
  const { result, rerender } = renderHook(
    ({ keep }) => usePdfPosition("paper", viewer, scrollBox, keep),
    { initialProps: { keep: true } },
  );
  result.current.onLoad({ status: "loading", documentIdentity: "first" });
  result.current.onLoad({ status: "ready", documentIdentity: "first" });
  expect(gotoPosition).toHaveBeenCalledTimes(1);

  box.scrollTop = 840;
  box.scrollLeft = 12;
  result.current.onLoad({ status: "loading", documentIdentity: "second" });
  box.scrollTop = 0;
  result.current.onLoad({ status: "ready", documentIdentity: "second" });
  expect(gotoPosition).toHaveBeenCalledTimes(1);
  expect(box.scrollTop).toBe(840);
  expect(box.scrollLeft).toBe(12);

  rerender({ keep: false });
  result.current.onLoad({ status: "loading", documentIdentity: "third" });
  result.current.onLoad({ status: "ready", documentIdentity: "third" });
  expect(gotoPosition).toHaveBeenCalledTimes(2);
});

it("reads the remembered spot once, not on every render", () => {
  localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 4, fraction: 0.2 }));
  const reads = vi.spyOn(Storage.prototype, "getItem");
  try {
    const viewer = { current: { gotoPosition: vi.fn(), getPosition: () => null } as unknown as PdfViewerHandle };
    const { rerender } = renderHook(() => usePdfPosition("paper", viewer));
    for (let render = 0; render < 5; render += 1) rerender();
    expect(reads.mock.calls.filter(([key]) => key === "oleafly.pdf.page.paper")).toHaveLength(1);
  } finally {
    reads.mockRestore();
  }
});

it("records nothing while a load restores the spot, so the top of page 1 never replaces it", () => {
  vi.useFakeTimers();
  try {
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 3, fraction: 0.4 }));
    let shown: PdfViewPosition = { page: 1, fraction: 0 };
    let onPage: () => void = () => {};
    const gotoPosition = vi.fn((target: PdfViewPosition) => {
      onPage();
      shown = target;
    });
    const viewer = { current: { getPosition: () => shown, gotoPosition } as unknown as PdfViewerHandle };
    const { result } = renderHook(() => usePdfPosition("paper", viewer));
    onPage = () => result.current.onPage();
    result.current.onLoad({ status: "loading", documentIdentity: "pdf" });
    result.current.onPage();
    result.current.onScroll();
    result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    expect(gotoPosition).toHaveBeenCalledWith({ page: 3, fraction: 0.4 });
    expect(localStorage.getItem("oleafly.pdf.page.paper")).toBe(JSON.stringify({ page: 3, fraction: 0.4 }));
    result.current.onScroll();
    vi.advanceTimersByTime(250);
    expect(readPdfPosition("paper")).toEqual({ page: 3, fraction: 0.4 });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the last spot when the viewer can no longer read its scroller, as when the kept-alive pane leaves first at detach", () => {
  let shown: PdfViewPosition | null = { page: 6, fraction: 0.3 };
  const viewer = { current: { getPosition: () => shown, gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
  const pane = renderHook(() => usePdfPosition("paper", viewer));
  pane.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
  pane.result.current.onPage();
  expect(readPdfPosition("paper")).toEqual({ page: 6, fraction: 0.3 });
  shown = null;
  pane.result.current.onScroll();
  pane.result.current.onPage();
  pane.unmount();
  expect(readPdfPosition("paper")).toEqual({ page: 6, fraction: 0.3 });
});

function stored(projectId: string) {
  return JSON.parse(localStorage.getItem(`oleafly.pdf.page.${projectId}`) ?? "null");
}

it("never lets an older spot replace one another window recorded later", () => {
  vi.useFakeTimers({ now: 1_000 });
  try {
    let shown: PdfViewPosition = { page: 1, fraction: 0.3 };
    const viewer = { current: { getPosition: () => shown, gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
    const pane = renderHook(() => usePdfPosition("paper", viewer));
    pane.result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    pane.result.current.onScroll();
    vi.advanceTimersByTime(5_000);
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 1, fraction: 0.8, at: 9_000 }));
    shown = { page: 1, fraction: 0.31 };
    pane.result.current.onScroll();
    pane.unmount();
    expect(stored("paper")).toEqual({ page: 1, fraction: 0.8, at: 9_000 });
  } finally {
    vi.useRealTimers();
  }
});

it("goes to the newest spot whenever a load lands, not only the one read when it mounted", () => {
  vi.useFakeTimers({ now: 1_000 });
  try {
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 1, fraction: 0.2, at: 500 }));
    const gotoPosition = vi.fn();
    const box = document.createElement("div");
    const viewer = { current: { getPosition: () => ({ page: 1, fraction: 0.2 }), gotoPosition } as unknown as PdfViewerHandle };
    const { result } = renderHook(() => usePdfPosition("paper", viewer, { current: box }, true));
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 2, fraction: 0.6, at: 2_000 }));
    result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    expect(gotoPosition).toHaveBeenLastCalledWith({ page: 2, fraction: 0.6 });
    box.scrollTop = 500;
    result.current.onLoad({ status: "loading", documentIdentity: "next" });
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 1, fraction: 0.9, at: 3_000 }));
    result.current.onLoad({ status: "ready", documentIdentity: "next" });
    expect(gotoPosition).toHaveBeenLastCalledWith({ page: 1, fraction: 0.9 });
  } finally {
    vi.useRealTimers();
  }
});

it("a pane kept mounted while the PDF was elsewhere catches up with the newer spot when it shows again", () => {
  vi.useFakeTimers({ now: 1_000 });
  try {
    const gotoPosition = vi.fn();
    const viewer = { current: { getPosition: () => ({ page: 1, fraction: 0.2 }), gotoPosition } as unknown as PdfViewerHandle };
    const { result, rerender } = renderHook(({ active }) => usePdfPosition("paper", viewer, undefined, false, active), {
      initialProps: { active: true },
    });
    result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    result.current.onPage();
    rerender({ active: false });
    result.current.onScroll();
    localStorage.setItem("oleafly.pdf.page.paper", JSON.stringify({ page: 2, fraction: 0.7, at: 4_000 }));
    rerender({ active: true });
    expect(gotoPosition).toHaveBeenLastCalledWith({ page: 2, fraction: 0.7 });
    expect(stored("paper")).toEqual({ page: 2, fraction: 0.7, at: 4_000 });
  } finally {
    vi.useRealTimers();
  }
});

it("writes the spot down as soon as its window is hidden, so the other window finds it on docking back", () => {
  vi.useFakeTimers({ now: 1_000 });
  try {
    const viewer = { current: { getPosition: () => ({ page: 2, fraction: 0.4 }), gotoPosition: vi.fn() } as unknown as PdfViewerHandle };
    const { result } = renderHook(() => usePdfPosition("paper", viewer));
    result.current.onLoad({ status: "ready", documentIdentity: "pdf" });
    result.current.onScroll();
    expect(stored("paper")).toBeNull();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibility.mockRestore();
    expect(stored("paper")).toEqual({ page: 2, fraction: 0.4, at: 1_000 });
  } finally {
    vi.useRealTimers();
  }
});
