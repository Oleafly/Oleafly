// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import type { PdfViewerHandle } from "@/components/pdf/PdfViewer";
import type { LivePageInfo } from "@/features/live-pages/frame";
import { layoutPages } from "@/features/live-pages/layout";
import { LIVE_PAGES_OFF, useLivePagesStore } from "@/features/live-pages/store";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn(async () => undefined) }));
const controller = vi.hoisted(() => ({
  hide: vi.fn(),
  showLivePages: vi.fn(),
  setLiveView: vi.fn(),
  retryLivePages: vi.fn(),
  openLiveSource: vi.fn(async () => undefined),
  wantLiveText: vi.fn(),
  text: null as null | object,
  canvas: null as HTMLCanvasElement | null,
  liveText: () => controller.text,
  livePages: { canvasOf: () => controller.canvas, watch: () => () => {} },
}));
vi.mock("@/features/live-pages/controller", () => controller);
const openProjectLocation = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/open-location", () => ({ openProjectLocation }));
const layPageText = vi.hoisted(() => vi.fn());
vi.mock("@oleafly/preview/pageText", () => ({ layPageText }));
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", async (original) => ({ ...(await original<object>()), logError }));

import { showLiveJump } from "@/features/live-pages/jump";
import { useTexyonStore } from "@/features/live-pages/latex/install";
import { open as openUrl } from "@tauri-apps/plugin-shell";
import { LivePagesSurface } from "./LivePagesSurface";
import { INITIAL_PDF_OUTLINE_STATE, INITIAL_PDF_SEARCH_STATE, type PdfReader } from "./use-pdf-reader";

const page = (index: number, part: Partial<LivePageInfo> = {}): LivePageInfo => ({
  index,
  width: 600,
  height: 800,
  links: [],
  destinations: [],
  ...part,
});

function renderSurface(pages: LivePageInfo[], state: Partial<ReturnType<typeof useLivePagesStore.getState>> = {}, savedPage = 1, over: object = {}) {
  useLivePagesStore.setState({ ...LIVE_PAGES_OFF, projectId: "p1", engine: "latex", status: "ready", drawn: true, pages, ...state });
  const pdfRef = createRef<PdfViewerHandle>();
  const scrollBoxRef = createRef<HTMLElement>();
  const reader = {
    pdfRef,
    scrollBoxRef,
    attachScrollBox: (element: HTMLElement | null) => {
      scrollBoxRef.current = element;
    },
    scale: 1,
    pdfPageColors: undefined,
    searchOpen: false,
    outlineOpen: false,
    searchInput: "",
    deferredSearch: "",
    searchInputRef: { current: null },
    searchState: INITIAL_PDF_SEARCH_STATE,
    outlineState: INITIAL_PDF_OUTLINE_STATE,
    setSearchState: vi.fn(),
    setOutlineState: vi.fn(),
    setSearchOpen: vi.fn(),
    setSearchInput: vi.fn(),
    setOutlineOpen: vi.fn(),
    fitMode: null,
    fitPreview: vi.fn(() => true),
    markPage: vi.fn(),
    onScrollPosition: vi.fn(),
    resumePosition: { current: vi.fn() },
    savedPage: { current: () => savedPage },
    ...over,
  };
  const view = render(<LivePagesSurface reader={reader as unknown as PdfReader} projectId="p1" active />);
  return { ...view, reader, pdfRef };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  controller.canvas = null;
  controller.text = null;
  controller.showLivePages.mockReturnValue(controller.hide);
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, value: 900 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 632 });
});

describe("LivePagesSurface", () => {
  it("runs the engine only while it is on screen", () => {
    const { unmount } = renderSurface([page(0)]);
    expect(controller.showLivePages).toHaveBeenCalledOnce();
    unmount();
    expect(controller.hide).toHaveBeenCalledOnce();
  });

  it("mounts the pages around the view, not the whole document", () => {
    const pages = Array.from({ length: 200 }, (_, index) => page(index));
    const { reader } = renderSurface(pages);
    expect(screen.getAllByTestId("live-page").length).toBeLessThan(6);
    expect(reader.markPage).toHaveBeenLastCalledWith(1, 200);
  });

  it("answers the page box and the zoom controls", () => {
    const pages = Array.from({ length: 50 }, (_, index) => page(index));
    const { pdfRef, reader } = renderSurface(pages);
    act(() => pdfRef.current?.gotoPage(30));
    expect(pdfRef.current?.getPosition()?.page).toBe(29);
    expect(reader.markPage).toHaveBeenLastCalledWith(30, 50);
    expect(screen.getByLabelText(enPreview.live.page.replace("{{page}}", "30"))).toBeInTheDocument();
    expect(pdfRef.current?.getFitScale("width")).toBe(1);
  });

  it("opens the source of the place that was clicked", () => {
    renderSurface([page(0)]);
    const shown = screen.getByTestId("live-page");
    vi.spyOn(shown, "getBoundingClientRect").mockReturnValue({ left: 10, top: 20 } as DOMRect);
    fireEvent.click(shown, { clientX: 110, clientY: 220 });
    expect(controller.openLiveSource).toHaveBeenCalledWith(0, 100, 200);
  });

  it("follows links inside the document and opens web links outside", () => {
    const link = { left: 0, top: 0, right: 10, bottom: 10, uri: null, destination: null };
    const pages = [
      page(0, {
        links: [
          { ...link, destination: "sec.2" },
          { ...link, left: 20, uri: "https://example.org/a" },
          { ...link, left: 40, uri: "file:///etc/passwd" },
        ],
      }),
      page(1),
      page(2, { destinations: [{ name: "sec.2", y: 400 }] }),
    ];
    const { reader } = renderSurface(pages);
    fireEvent.click(screen.getByRole("button", { name: "https://example.org/a", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "file:///etc/passwd", hidden: true }));
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://example.org/a");
    expect(controller.openLiveSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "sec.2", hidden: true }));
    expect(reader.markPage).toHaveBeenLastCalledWith(3, 3);
  });

  it("shows where a web link leads, and a click there is not a click on the page", async () => {
    const link = { left: 0, top: 0, right: 10, bottom: 10, uri: "https://example.org/a", destination: null };
    renderSurface([page(0, { links: [link] })]);
    fireEvent.mouseEnter(screen.getByRole("button", { name: link.uri, hidden: true }).parentElement as HTMLElement);
    const bubble = await screen.findByRole("tooltip");
    expect(bubble).toHaveTextContent(link.uri);
    fireEvent.click(bubble);
    expect(controller.openLiveSource).not.toHaveBeenCalled();
  });

  it("scrolls to a line the editor asks for and marks it", () => {
    const pages = Array.from({ length: 10 }, (_, index) => page(index));
    const { reader } = renderSurface(pages);
    act(() => showLiveJump({ page: 5, x: 10, y: 100, width: 50, height: 12 }));
    const top = layoutPages(pages, 1).tops[5] ?? 0;
    expect(reader.markPage).toHaveBeenLastCalledWith(6, 10);
    expect(document.querySelector("section")?.scrollTop).toBe(top + 100 - 300);
    expect(screen.getByTestId("live-flash")).toBeInTheDocument();
  });

  it("shows the first error and goes to it, and leaves warnings to the logs", async () => {
    const warning = { severity: "warning", path: null, line: null, message: "Overfull" } as const;
    const { unmount } = renderSurface([page(0)], {
      problems: [{ severity: "error", path: "main.tex", line: 7, message: "Undefined control sequence" }, warning],
    });
    const errors = screen.getByTestId("live-errors");
    expect(errors).toHaveTextContent("1 error");
    fireEvent.click(errors);
    await waitFor(() => expect(openProjectLocation).toHaveBeenCalledWith({ path: "main.tex", line: 7 }));
    unmount();
    renderSurface([page(0)], { problems: [warning] });
    expect(screen.queryByTestId("live-errors")).toBeNull();
  });

  it("takes over the reading position once it has pages, and keeps its place when they change", () => {
    const pages = Array.from({ length: 20 }, (_, index) => page(index));
    const { pdfRef, reader } = renderSurface([]);
    expect(reader.resumePosition.current).not.toHaveBeenCalled();
    act(() => useLivePagesStore.setState({ pages }));
    expect(reader.resumePosition.current).toHaveBeenCalledOnce();
    act(() => pdfRef.current?.gotoPosition({ page: 12, fraction: 0.5 }));
    act(() => useLivePagesStore.setState({ pages: pages.map((info) => ({ ...info })) }));
    expect(pdfRef.current?.getPosition()).toEqual({ page: 12, fraction: 0.5 });
    expect(reader.resumePosition.current).toHaveBeenCalledOnce();
  });

  describe("the place asked for", () => {
    const pages = Array.from({ length: 4 }, (_, index) => page(index));
    const topAt = (index: number, y: number, scale = 1) => (layoutPages(pages, scale).tops[index] ?? 0) + y * scale;

    function openedAt(asked: { page: number; fraction: number }, shown: LivePageInfo[], partial = false) {
      const { pdfRef, reader, rerender } = renderSurface(shown, { partial }, 1, { fitMode: "width" });
      const box = document.querySelector("section") as HTMLElement;
      const end = () => Number.parseFloat((box.firstElementChild as HTMLElement).style.height) - box.clientHeight;
      let top = 0;
      Object.defineProperty(box, "scrollTop", {
        configurable: true,
        get: () => {
          top = Math.max(0, Math.min(top, end()));
          return top;
        },
        set: (next: number) => {
          top = next;
        },
      });
      const zoomed = (scale: number, fitMode: "width" | null) =>
        rerender(<LivePagesSurface reader={{ ...reader, scale, fitMode } as unknown as PdfReader} projectId="p1" active />);
      act(() => pdfRef.current?.gotoPosition(asked));
      fireEvent.scroll(box);
      expect(box.scrollTop).toBe(end());
      expect(pdfRef.current?.getPosition()).toEqual(asked);
      return { box, end, zoomed, position: () => pdfRef.current?.getPosition() };
    }

    it("is reached once the rest of the document is there", () => {
      const asked = { page: 3, fraction: 0.5 };
      const { box, end, position } = openedAt(asked, pages.slice(0, 2), true);
      act(() => useLivePagesStore.setState({ pages: pages.slice(0, 3), partial: true }));
      expect(box.scrollTop).toBe(end());
      expect(position()).toEqual(asked);
      act(() => useLivePagesStore.setState({ pages, partial: false }));
      expect(box.scrollTop).toBe(topAt(2, 400));
      expect(position()).toEqual(asked);
    });

    it("is reached once the pages fit the window", () => {
      const asked = { page: 4, fraction: 0.25 };
      const { box, zoomed, position } = openedAt(asked, pages);
      zoomed(2, "width");
      expect(box.scrollTop).toBe(topAt(3, 200, 2));
      expect(position()).toEqual(asked);
    });

    it("moves nothing when the reader types, zooms or scrolls", () => {
      const asked = { page: 2, fraction: 0.5 };
      const { box, end, zoomed, position } = openedAt(asked, pages.slice(0, 2));
      const shown = box.scrollTop;
      act(() => useLivePagesStore.setState({ pages }));
      expect(box.scrollTop).toBe(shown);
      expect(position()).toEqual(asked);

      zoomed(2, null);
      expect(box.scrollTop).toBe(topAt(0, shown - topAt(0, 0), 2));
      expect(position()?.page).toBe(1);

      box.scrollTop = end();
      fireEvent.scroll(box);
      expect(position()?.page).toBe(4);
    });
  });

  it("asks for the page the reader was on before there are any pages", () => {
    renderSurface([], {}, 509);
    expect(controller.setLiveView).toHaveBeenCalledWith({ first: 508, last: 508, scale: 1 });
  });

  it("says that the rest of a long document is still coming", () => {
    renderSurface([page(0)], { partial: true });
    expect(screen.getByText("Typesetting the rest of the document")).toBeVisible();
    act(() => useLivePagesStore.setState({ partial: false }));
    expect(screen.queryByText("Typesetting the rest of the document")).toBeNull();
  });

  it("says that an empty document has no pages, which is no error", () => {
    renderSurface([]);
    expect(screen.getByRole("status")).toHaveTextContent("The document has no pages yet");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says why a document has no pages", () => {
    renderSurface([], {
      gaveUp: true,
      problems: [{ severity: "error", path: "main.tex", line: 2, message: "File `nope.cls' not found" }],
    });
    expect(screen.getByText(enErrors.live_pages.failed)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("File `nope.cls' not found");
  });

  it("shows the steps of a document that opens, like the PDF does, until a page is drawn", () => {
    renderSurface([], { status: "starting", stage: "files" });
    const steps = enPreview.live.steps;
    const rows = screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      expect.stringMatching(`^${steps.engine}.*${enPreview.startup.status.done}$`),
      expect.stringMatching(`^${steps.files}.*${enPreview.startup.status.running}$`),
      expect.stringMatching(`^${steps.pages}.*${enPreview.startup.status.queued}$`),
      expect.stringMatching(`^${steps.drawing}.*${enPreview.startup.status.queued}$`),
    ]);
    act(() => useLivePagesStore.setState({ status: "ready", stage: "drawing", pages: [page(0)], drawn: false }));
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    act(() => useLivePagesStore.setState({ drawn: true }));
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("says how far the engine's download is", () => {
    useTexyonStore.setState({ progress: { phase: "downloading", receivedBytes: 1, totalBytes: 3 } });
    renderSurface([], { status: "starting", stage: "engine" });
    expect(screen.getByText("Downloading TeXyoN, 33%")).toBeInTheDocument();
    act(() => useTexyonStore.setState({ progress: null }));
  });

  it("spins on a page that takes a while to be drawn, and on no other", async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = renderSurface([page(0)]);
      expect(screen.queryByTestId("live-page-loading")).toBeNull();
      act(() => void vi.advanceTimersByTime(300));
      expect(screen.getByTestId("live-page-loading")).toBeInTheDocument();
      unmount();
      controller.canvas = document.createElement("canvas");
      renderSurface([page(0)]);
      act(() => void vi.advanceTimersByTime(300));
      expect(screen.queryByTestId("live-page-loading")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says that it goes on when an edit takes long", () => {
    vi.useFakeTimers();
    try {
      renderSurface([page(0)], { busy: true });
      act(() => void vi.advanceTimersByTime(900));
      expect(screen.queryByTestId("live-note")).toBeNull();
      act(() => void vi.advanceTimersByTime(200));
      expect(screen.getByTestId("live-note")).toHaveTextContent(enPreview.live.updating);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for the words only while the reader points at the pages, searches or has the outline open", () => {
    const { unmount } = renderSurface([page(0)]);
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(false);
    const surface = screen.getByTestId("live-surface");
    fireEvent.pointerMove(surface);
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(true);
    fireEvent.pointerLeave(surface);
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(false);
    fireEvent.pointerMove(surface);
    act(() => useLivePagesStore.setState({ busy: true }));
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(false);
    unmount();
    renderSurface([page(0)], {}, 1, { outlineOpen: true });
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(true);
  });

  it("searches the words, counts the matches and steps through them", async () => {
    const words = ["alpha beta", "gamma", "beta beta"];
    controller.text = {
      keyOf: () => null,
      document: () => ({
        numPages: words.length,
        getPage: async (number: number) => ({
          getTextContent: async () => ({ items: [{ str: words[number - 1], hasEOL: true }] }),
          cleanup: () => undefined,
        }),
      }),
    };
    const { pdfRef, reader } = renderSurface([page(0), page(1), page(2)], {}, 1, { searchOpen: true, deferredSearch: "beta" });
    const state = () => (reader as unknown as { setSearchState: ReturnType<typeof vi.fn> }).setSearchState.mock.lastCall?.[0];
    await vi.waitFor(() => expect(state()).toMatchObject({ status: "success", current: 1, total: 3 }));
    act(() => pdfRef.current?.findNext());
    expect(state()).toMatchObject({ current: 2, total: 3 });
    expect(reader.markPage).toHaveBeenLastCalledWith(3, 3);
    act(() => pdfRef.current?.findPrevious());
    act(() => pdfRef.current?.findPrevious());
    expect(state()).toMatchObject({ current: 3 });
    controller.text = null;
  });

  it("lists the headings and goes to one", async () => {
    controller.text = {
      keyOf: () => null,
      document: () => ({ numPages: 3 }),
      outline: async () => ({
        items: [{ id: "h", title: "Methods", external: false, children: [] }],
        placeOf: async () => ({ page: 2, y: 400 }),
      }),
    };
    const { pdfRef, reader } = renderSurface([page(0), page(1), page(2)], {}, 1, { outlineOpen: true });
    const { setOutlineState } = reader as unknown as { setOutlineState: ReturnType<typeof vi.fn> };
    await vi.waitFor(() => expect(setOutlineState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "success" })));
    pdfRef.current?.activateOutlineItem("h");
    await vi.waitFor(() => expect(pdfRef.current?.getPosition()).toEqual({ page: 3, fraction: 0.5 }));
    controller.text = null;
  });

  it("doesn't jump to the source while text on the page is selected", () => {
    renderSurface([page(0)]);
    const shown = screen.getByTestId("live-page");
    const text = document.createTextNode("selected words");
    shown.append(text);
    document.getSelection()?.selectAllChildren(shown);
    fireEvent.click(shown);
    expect(controller.openLiveSource).not.toHaveBeenCalled();
    document.getSelection()?.removeAllRanges();
    fireEvent.click(shown);
    expect(controller.openLiveSource).toHaveBeenCalledOnce();
  });

  const layers = () => {
    const laid: { zoom: ReturnType<typeof vi.fn>; mark: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }[] = [];
    layPageText.mockImplementation(async () => {
      const layer = { zoom: vi.fn(), mark: vi.fn(), remove: vi.fn() };
      laid.push(layer);
      return layer;
    });
    return laid;
  };
  const reads = (key: string | null, links: LivePageInfo["links"] | null = null) => ({
    keyOf: () => key,
    document: () => null,
    read: vi.fn(async () => ({ content: { items: [], styles: {}, lang: null }, width: 600, height: 800, links })),
  });
  const newText = (text: object | null) => {
    controller.text = text;
    act(() => useLivePagesStore.setState(({ textVersion }) => ({ textVersion: textVersion + 1 })));
  };

  it("lays the words over a page when the reader points at it, and takes them off while the page is newer", async () => {
    const laid = layers();
    const text = reads("a", [{ left: 1, top: 1, right: 9, bottom: 9, uri: "https://example.org/b", destination: null }]);
    controller.text = text;
    const { unmount } = renderSurface([page(0)]);
    expect(text.read).not.toHaveBeenCalled();
    fireEvent.pointerMove(screen.getByTestId("live-surface"));
    expect(await screen.findByRole("button", { name: "https://example.org/b", hidden: true })).toBeInTheDocument();
    expect(layPageText).toHaveBeenCalledExactlyOnceWith(await text.read.mock.results[0]?.value, expect.objectContaining({ page: 1, scale: 1 }));
    const [, { t }] = layPageText.mock.lastCall as [object, { t: (key: string, params: object) => string }];
    expect(t("a11y.textLayer", { page: 1 })).toBe(enPreview.package.a11y.textLayer.replace("{{page}}", "1"));
    await waitFor(() => expect(laid[0]?.mark).toHaveBeenLastCalledWith([]));
    newText(reads(null));
    expect(laid[0]?.remove).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "https://example.org/b", hidden: true })).toBeNull();
    newText(reads("b"));
    await waitFor(() => expect(laid).toHaveLength(2));
    await waitFor(() => expect(laid[1]?.zoom).toHaveBeenCalledWith(1));
    unmount();
    expect(laid[1]?.remove).toHaveBeenCalledOnce();
  });

  it("drops words that come too late for the page on screen", async () => {
    const late = { zoom: vi.fn(), mark: vi.fn(), remove: vi.fn() };
    let arrive: (layer: object) => void = () => undefined;
    layPageText.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
    controller.text = reads("a");
    renderSurface([page(0)], {}, 1, { outlineOpen: true });
    await waitFor(() => expect(layPageText).toHaveBeenCalledOnce());
    newText(reads(null));
    await act(async () => arrive(late));
    expect(late.remove).toHaveBeenCalledOnce();
    expect(late.zoom).not.toHaveBeenCalled();
  });

  it("tries the words of a page again after they couldn't be read", async () => {
    const laid = layers();
    controller.text = { ...reads("a"), read: vi.fn(async () => Promise.reject(new Error("gone"))) };
    renderSurface([page(0)]);
    fireEvent.pointerMove(screen.getByTestId("live-surface"));
    await waitFor(() => expect(logError).toHaveBeenCalledWith("read the words of a live page", expect.any(Error)));
    newText(reads("a"));
    await waitFor(() => expect(laid).toHaveLength(1));
  });

  it("goes to the place of a link that knows its page, and names that page", () => {
    const link = { left: 0, top: 0, right: 10, bottom: 10, uri: null, destination: "3 400", spot: { page: 2, y: 400 } };
    const { pdfRef } = renderSurface([page(0, { links: [link] }), page(1), page(2)]);
    fireEvent.click(screen.getByRole("button", { name: enPreview.live.page.replace("{{page}}", "3"), hidden: true }));
    expect(pdfRef.current?.getPosition()).toEqual({ page: 3, fraction: 0.5 });
  });

  it("lets the mark on a line fade", () => {
    vi.useFakeTimers();
    try {
      renderSurface([page(0)]);
      act(() => showLiveJump({ page: 0, x: 10, y: 100, width: 50, height: 12 }));
      expect(screen.getByTestId("live-flash")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(2000));
      expect(screen.queryByTestId("live-flash")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the words while the focus stays on the pages, and closes the search", () => {
    const { reader } = renderSurface([page(0)], {}, 1, { searchOpen: true });
    fireEvent.click(screen.getByRole("button", { name: enPreview.search.close }));
    expect(reader.setSearchOpen).toHaveBeenCalledWith(false);
    expect(reader.setSearchInput).toHaveBeenCalledWith("");
    const { unmount } = renderSurface([page(0)]);
    const surface = screen.getAllByTestId("live-surface").at(-1) as HTMLElement;
    const pages = surface.querySelector("section") as HTMLElement;
    fireEvent.focus(pages);
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(true);
    fireEvent.blur(pages, { relatedTarget: pages });
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(true);
    fireEvent.blur(pages, { relatedTarget: document.body });
    expect(controller.wantLiveText).toHaveBeenLastCalledWith(false);
    unmount();
  });

  it("says that it is still searching until the words are there, and when they can't be read", async () => {
    controller.text = reads(null);
    const { reader } = renderSurface([page(0), page(1)], {}, 1, { searchOpen: true, deferredSearch: "beta" });
    const { setSearchState } = reader as unknown as { setSearchState: ReturnType<typeof vi.fn> };
    expect(setSearchState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "searching", query: "beta", totalPages: 2 }));
    newText({ ...reads(null), unreadable: true });
    expect(setSearchState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error", message: enPreview.live.unreadable }));
    newText({ ...reads(null), document: () => ({ numPages: 1, getPage: async () => Promise.reject(new Error("gone")) }) });
    await waitFor(() =>
      expect(setSearchState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error", message: enPreview.package.search.failed })),
    );
  });

  it("says when a document has no headings, and when they can't be read", async () => {
    const outline = (read: () => Promise<object>) => ({ ...reads(null), document: () => ({ numPages: 1 }), outline: read });
    controller.text = reads(null);
    const { reader, pdfRef } = renderSurface([page(0)], {}, 1, { outlineOpen: true });
    const { setOutlineState } = reader as unknown as { setOutlineState: ReturnType<typeof vi.fn> };
    expect(setOutlineState).toHaveBeenLastCalledWith({ status: "loading", items: [] });
    newText(outline(async () => ({ items: [], placeOf: async () => Promise.reject(new Error("gone")) })));
    await waitFor(() =>
      expect(setOutlineState).toHaveBeenLastCalledWith({ status: "success", items: [], message: enPreview.live.emptyOutline }),
    );
    pdfRef.current?.activateOutlineItem("h");
    await waitFor(() => expect(logError).toHaveBeenCalledWith("go to a heading on the live pages", expect.any(Error)));
    newText(outline(async () => Promise.reject(new Error("gone"))));
    await waitFor(() =>
      expect(setOutlineState).toHaveBeenLastCalledWith({ status: "error", items: [], message: enPreview.live.unreadable }),
    );
    newText({ ...reads(null), unreadable: true });
    expect(setOutlineState).toHaveBeenLastCalledWith({ status: "error", items: [], message: enPreview.live.unreadable });
  });

  it("follows the scroll, and leaves the outline when it is closed", async () => {
    const pages = Array.from({ length: 10 }, (_, index) => page(index));
    const { reader } = renderSurface(pages, {}, 1, { outlineOpen: true });
    const box = document.querySelector("section") as HTMLElement;
    box.scrollTop = layoutPages(pages, 1).tops[4] ?? 0;
    fireEvent.scroll(box);
    expect(reader.onScrollPosition).toHaveBeenCalled();
    expect(reader.markPage).toHaveBeenLastCalledWith(5, 10);
    fireEvent.click(await screen.findByRole("button", { name: enPreview.outline.close }));
    expect(reader.setOutlineOpen).toHaveBeenCalledWith(false);
  });

  it("says so when it failed and nothing says why", () => {
    const { unmount } = renderSurface([], { status: "failed" });
    expect(screen.getByText(enPreview.live.failedDetail)).toBeInTheDocument();
    unmount();
    renderSurface([], { gaveUp: true });
    expect(screen.getByRole("alert")).toHaveTextContent(enPreview.live.failedDetail);
  });

  it("offers to try again after a failure", () => {
    renderSurface([], { status: "failed", error: "It broke." });
    expect(screen.getByText("It broke.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(controller.retryLivePages).toHaveBeenCalledOnce();
  });
});
