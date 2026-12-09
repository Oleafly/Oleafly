// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import {
  clearPdfView,
  gotoPdfPage,
  gotoRect,
  pageClickToBp,
  pdfClientRect,
  pdfPageBox,
  pdfPageText,
  pdfPointAt,
  registerPdfView,
  renderPageClip,
  renderPdfClip,
  scrollWithinPane,
  setPdfLogger,
} from "./pdfController";

function box(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function mountPages(count: number) {
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  document.body.append(scroller);
  const pages = Array.from({ length: count }, (_, i) => {
    const el = document.createElement("div");
    scroller.append(el);
    return { pageNo: i + 1, el };
  });
  return pages;
}

afterEach(() => {
  clearPdfView();
  setPdfLogger(() => {});
  document.body.innerHTML = "";
});

describe("gotoPdfPage", () => {
  it("scrolls a mounted page into view", async () => {
    const pages = mountPages(3);
    const ensurePageRendered = vi.fn();
    registerPdfView({ pages, scale: 1, ensurePageRendered });

    await expect(gotoPdfPage(2)).resolves.toBe(true);
    expect(ensurePageRendered).toHaveBeenCalledWith(2);
  });

  it("gives up at once when no viewer is mounted", async () => {
    clearPdfView();
    await expect(gotoPdfPage(1)).resolves.toBe(false);
  });

  it("reports a page the document does not have", async () => {
    registerPdfView({ pages: mountPages(2), scale: 1 });
    await expect(gotoPdfPage(9)).resolves.toBe(false);
  });

  it("waits for a viewer that is still mounting", async () => {
    clearPdfView();
    const pending = gotoPdfPage(1, 1000);
    setTimeout(() => registerPdfView({ pages: mountPages(1), scale: 1 }), 150);
    await expect(pending).resolves.toBe(true);
  });

  it("misses quietly before anything has set a logger", async () => {
    vi.resetModules();
    const fresh = await import("./pdfController");
    await expect(fresh.gotoPdfPage(1)).resolves.toBe(false);
  });
});

describe("the registered document", () => {
  it("sizes a page from the viewer's geometry", () => {
    expect(pdfPageBox(1)).toBeNull();
    const shifted = {
      viewBox: [10, 20, 622, 812],
      convertToViewportPoint: (x: number, y: number) => [x, y],
      convertToPdfPoint: (x: number, y: number) => [x, y],
    };
    registerPdfView({
      pages: mountPages(3),
      scale: 1,
      pageGeometry: (page) => (page === 1 ? shifted : page === 2 ? { ...shifted, viewBox: [0, 0, 612] } : undefined),
    });
    expect(pdfPageBox(1)).toEqual({ width: 612, height: 792 });
    expect(pdfPageBox(2)).toBeNull();
    expect(pdfPageBox(3)).toBeNull();
  });
});

describe("gotoPdfPage scrolling", () => {
  function scrollablePane(pages: Array<{ el: HTMLElement }>, scrollTop: number) {
    const scroller = pages[0].el.parentElement as HTMLElement;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 3_000 });
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 600 });
    scroller.scrollTop = scrollTop;
    scroller.getBoundingClientRect = () => box(0, 50, 800, 600);
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as typeof scroller.scrollTo;
    return scrollTo;
  }

  it("centres the page inside its own scroll pane", async () => {
    const pages = mountPages(3);
    const scrollTo = scrollablePane(pages, 100);
    pages[2].el.getBoundingClientRect = () => box(0, 900, 600, 200);
    registerPdfView({ pages, scale: 1 });

    await expect(gotoPdfPage(3)).resolves.toBe(true);

    expect(scrollTo).toHaveBeenCalledWith({ top: 750, behavior: "smooth" });
  });

  it("never scrolls above the start of the pane", async () => {
    const pages = mountPages(2);
    const scrollTo = scrollablePane(pages, 10);
    pages[0].el.getBoundingClientRect = () => box(0, -400, 600, 200);
    registerPdfView({ pages, scale: 1 });

    await gotoPdfPage(1);

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("logs the pages it had when the target never appears", async () => {
    const log = vi.fn();
    setPdfLogger(log);
    registerPdfView({ pages: mountPages(2), scale: 1 });

    await expect(gotoPdfPage(9)).resolves.toBe(false);
    clearPdfView();
    await expect(gotoPdfPage(1)).resolves.toBe(false);

    expect(log.mock.calls).toEqual([
      ["pdf goto page", "no page element for page 9 (have pages: 1,2)"],
      ["pdf goto page", "no page element for page 1 (have pages: none)"],
    ]);
  });
});

describe("gotoRect", () => {
  let animate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    animate = vi.fn(() => ({ onfinish: null as (() => void) | null }));
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: animate,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  });

  it("highlights the SyncTeX box at the viewer scale and fades it out", () => {
    const pages = mountPages(2);
    const ensurePageRendered = vi.fn();
    registerPdfView({ pages, scale: 2, ensurePageRendered });

    gotoRect({ page: 2, x: 10, y: 20, width: 30, height: 4 });

    const highlight = pages[1].el.querySelector<HTMLElement>(".ll-synctex-hl");
    expect(ensurePageRendered).toHaveBeenCalledWith(2);
    expect(pages[1].el.style.position).toBe("relative");
    expect(highlight).toHaveStyle({ left: "20px", top: "40px", width: "60px", height: "16px" });
    expect(animate).toHaveBeenCalledWith([{ opacity: 0 }, { opacity: 1 }], {
      duration: 120,
      fill: "forwards",
    });

    vi.advanceTimersByTime(1_800);
    expect(animate).toHaveBeenLastCalledWith([{ opacity: 1 }, { opacity: 0 }], {
      duration: 450,
      fill: "forwards",
    });
    animate.mock.results.at(-1)?.value.onfinish();
    expect(highlight?.isConnected).toBe(false);
  });

  it("keeps a single highlight per page and its own height when tall enough", () => {
    const pages = mountPages(1);
    registerPdfView({ pages, scale: 1 });

    gotoRect({ page: 1, x: 0, y: 0, width: 10, height: 4 });
    gotoRect({ page: 1, x: 5, y: 6, width: 10, height: 12 });

    const highlights = pages[0].el.querySelectorAll<HTMLElement>(".ll-synctex-hl");
    expect(highlights).toHaveLength(1);
    expect(highlights[0]).toHaveStyle({ left: "5px", top: "6px", height: "12px" });
  });

  it("waits for a page that registers while it retries", () => {
    clearPdfView();
    gotoRect({ page: 1, x: 1, y: 1, width: 1, height: 1 });
    vi.advanceTimersByTime(300);
    const pages = mountPages(1);
    registerPdfView({ pages, scale: 1 });

    vi.advanceTimersByTime(150);

    expect(pages[0].el.querySelector(".ll-synctex-hl")).not.toBeNull();
  });

  it("logs a miss after twenty retries", () => {
    const log = vi.fn();
    setPdfLogger(log);
    registerPdfView({ pages: mountPages(1), scale: 1 });

    gotoRect({ page: 4, x: 1, y: 1, width: 1, height: 1 });
    vi.advanceTimersByTime(150 * 19);
    expect(log).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);

    expect(log).toHaveBeenCalledWith(
      "synctex forward",
      "no page element for page 4 (have pages: 1)",
    );
    clearPdfView();
    gotoRect({ page: 2, x: 1, y: 1, width: 1, height: 1 });
    vi.advanceTimersByTime(150 * 20);
    expect(log).toHaveBeenLastCalledWith(
      "synctex forward",
      "no page element for page 2 (have pages: none)",
    );
  });
});

describe("pdfPointAt", () => {
  function stackedPages() {
    const pages = mountPages(3);
    pages.forEach((page, index) => {
      page.el.getBoundingClientRect = () => box(10, 20 + index * 310, 200, 300);
    });
    registerPdfView({ pages, scale: 1 });
  }

  it("names the page under a point and how far down that page it is", () => {
    stackedPages();
    expect(pdfPointAt(110, 20 + 310 + 75)).toEqual({ page: 2, x: 100, y: 75, fraction: 0.25 });
  });

  it("takes the nearest page for a point in the gap between pages or beside them", () => {
    stackedPages();
    expect(pdfPointAt(110, 20 + 302)).toMatchObject({ page: 1, y: 300, fraction: 1 });
    expect(pdfPointAt(500, 20 + 310 + 150)).toMatchObject({ page: 2, x: 200, y: 150 });
  });

  it("finds nothing while no page is on screen", () => {
    expect(pdfPointAt(10, 10)).toBeNull();
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(0, 0, 0, 0);
    registerPdfView({ pages: [page], scale: 1 });
    expect(pdfPointAt(10, 10)).toBeNull();
  });
});

describe("pageClickToBp", () => {
  it("converts a click to PDF points at the registered scale", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(10, 20, 200, 300);
    registerPdfView({ pages: [page], scale: 2 });

    expect(pageClickToBp(page.el, 1, { clientX: 110, clientY: 120 })).toEqual({
      page: 1,
      x: 50,
      y: 50,
    });
  });

  it.each([
    ["left of", 5, 120],
    ["above", 110, 15],
    ["right of", 215, 120],
    ["below", 110, 325],
  ])("ignores a click %s the page", (_label, clientX, clientY) => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(10, 20, 200, 300);
    registerPdfView({ pages: [page], scale: 1 });

    expect(pageClickToBp(page.el, 1, { clientX, clientY })).toBeNull();
  });
});

describe("SyncTeX on rotated pages", () => {
  // pdf.js 6.3 viewports for a 612 x 792 page, measured: rotated 90 degrees,
  // TeX's (100, 200) from the top-left shows at (592, 100).
  const upright = {
    viewBox: [0, 0, 612, 792],
    convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    convertToPdfPoint: (x: number, y: number) => [x, 792 - y],
  };
  const turned = {
    viewBox: [0, 0, 612, 792],
    convertToViewportPoint: (x: number, y: number) => [y, x],
    convertToPdfPoint: (x: number, y: number) => [y, x],
  };

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: vi.fn(() => ({ onfinish: null })),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "animate");
  });

  it("maps a click on a turned page back to the page as TeX laid it out", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(0, 0, 792, 612);
    registerPdfView({ pages: [page], scale: 1, pageGeometry: () => turned });

    expect(pageClickToBp(page.el, 1, { clientX: 592, clientY: 100 })).toEqual({ page: 1, x: 100, y: 200 });
  });

  it("draws the highlight where a turned page shows the text", () => {
    const [page] = mountPages(1);
    registerPdfView({ pages: [page], scale: 2, pageGeometry: () => turned });

    gotoRect({ page: 1, x: 100, y: 200, width: 50, height: 10 });

    expect(page.el.querySelector(".ll-synctex-hl")).toHaveStyle({
      left: "1164px",
      top: "200px",
      width: "20px",
      height: "100px",
    });
  });

  it("leaves an upright page exactly as before", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(10, 20, 1224, 1584);
    registerPdfView({ pages: [page], scale: 2, pageGeometry: () => upright });

    expect(pageClickToBp(page.el, 1, { clientX: 110, clientY: 120 })).toEqual({ page: 1, x: 50, y: 50 });
    gotoRect({ page: 1, x: 10, y: 20, width: 30, height: 4 });
    expect(page.el.querySelector(".ll-synctex-hl")).toHaveStyle({ left: "20px", top: "40px", width: "60px", height: "16px" });
  });

  it("hands out the page text the viewer registered", async () => {
    const runs = [{ str: "model", x: 72, top: 100, width: 30, height: 10 }];
    const pageText = vi.fn(async () => runs);
    registerPdfView({ pages: mountPages(1), scale: 1, pageText });

    await expect(pdfPageText(1)).resolves.toBe(runs);
    expect(pageText).toHaveBeenCalledWith(1);
    clearPdfView();
    await expect(pdfPageText(1)).resolves.toBeNull();
  });
});

describe("pdfClientRect", () => {
  const upright = {
    viewBox: [0, 0, 612, 792],
    width: 612,
    convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
    convertToPdfPoint: (x: number, y: number) => [x, 792 - y],
  };

  it("places a SyncTeX box on screen at the page's shown size, even while a zoom is still settling", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(10, 20, 1224, 1584);
    registerPdfView({ pages: [page], scale: 2, pageGeometry: () => upright });
    expect(pdfClientRect({ page: 1, x: 100, y: 200, width: 50, height: 10 })).toEqual(new DOMRect(210, 420, 100, 20));
    page.el.getBoundingClientRect = () => box(10, 20, 1836, 2376);
    expect(pdfClientRect({ page: 1, x: 100, y: 200, width: 50, height: 10 })).toEqual(new DOMRect(310, 620, 150, 30));
    expect(pdfClientRect({ page: 2, x: 0, y: 0, width: 1, height: 1 })).toBeNull();
  });

  it("finds nothing for a page outside the given root, such as another viewer's page", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(10, 20, 1224, 1584);
    registerPdfView({ pages: [page], scale: 2, pageGeometry: () => upright });
    const scroller = page.el.parentElement as HTMLElement;
    const elsewhere = document.createElement("section");
    document.body.append(elsewhere);
    const rect = { page: 1, x: 100, y: 200, width: 50, height: 10 };
    expect(pdfClientRect(rect, scroller)).toEqual(new DOMRect(210, 420, 100, 20));
    expect(pdfClientRect(rect, elsewhere)).toBeNull();
    expect(pdfClientRect(rect, null)).toEqual(new DOMRect(210, 420, 100, 20));
  });

  it("falls back to the registered scale before the page has a size", () => {
    const [page] = mountPages(1);
    page.el.getBoundingClientRect = () => box(0, 0, 0, 0);
    registerPdfView({ pages: [page], scale: 1.5 });
    expect(pdfClientRect({ page: 1, x: 10, y: 20, width: 4, height: 2 })).toEqual(new DOMRect(15, 30, 6, 3));
  });
});

describe("scrollWithinPane with an anchor", () => {
  const insets = { top: 48, right: 16, bottom: 84, left: 16 };
  const zoneTop = 48;
  const zoneHeight = 1000 - 48 - 84;

  function pane(scrollWidth = 800) {
    const scroller = document.createElement("section");
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 1000 },
      clientWidth: { configurable: true, value: 800 },
      scrollWidth: { configurable: true, value: scrollWidth },
    });
    scroller.scrollTop = 400;
    scroller.getBoundingClientRect = () => box(0, 0, 800, 1000);
    const scrollTo = vi.fn();
    scroller.scrollTo = scrollTo as typeof scroller.scrollTo;
    return { scroller, scrollTo };
  }

  it("leaves a target alone while it is inside the zone, when asked to scroll only if it is hidden", () => {
    const { scroller, scrollTo } = pane();
    scrollWithinPane(new DOMRect(100, 300, 200, 40), { scroller, anchor: 0.25, onlyIfHidden: true, insets });
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("puts the target's top at the anchor, smoothly when it is near and at once when it is far", () => {
    const { scroller, scrollTo } = pane();
    scrollWithinPane(new DOMRect(100, 1200, 200, 40), { scroller, anchor: 0.25, onlyIfHidden: true, insets, motion: "near" });
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 400 + 1200 - (zoneTop + zoneHeight * 0.25), left: 0, behavior: "smooth" });
    scrollWithinPane(new DOMRect(100, 9000, 200, 40), { scroller, anchor: 0.25, insets, motion: "near" });
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
    scrollWithinPane(new DOMRect(100, 1200, 200, 40), { scroller, anchor: 0.25, insets, motion: "instant" });
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
  });

  it("aligns a target taller than most of the zone with the zone's top", () => {
    const { scroller, scrollTo } = pane();
    scrollWithinPane(new DOMRect(100, 1200, 200, 700), { scroller, anchor: 0.25, insets });
    expect(scrollTo).toHaveBeenCalledWith({ top: 400 + 1200 - zoneTop, left: 0, behavior: "smooth" });
  });

  it("scrolls sideways only when the content is wider than the pane, centring a narrow target", () => {
    const narrow = pane();
    scrollWithinPane(new DOMRect(1500, 300, 100, 20), { scroller: narrow.scroller, anchor: 0.25, onlyIfHidden: true, insets });
    expect(narrow.scrollTo).not.toHaveBeenCalled();
    const wide = pane(2000);
    scrollWithinPane(new DOMRect(1500, 300, 100, 20), { scroller: wide.scroller, anchor: 0.25, onlyIfHidden: true, insets });
    expect(wide.scrollTo).toHaveBeenCalledWith({ top: 400, left: 1500 - (16 + (768 - 100) / 2), behavior: "smooth" });
    scrollWithinPane(new DOMRect(1500, 300, 900, 20), { scroller: wide.scroller, anchor: 0.25, onlyIfHidden: true, insets });
    expect(wide.scrollTo).toHaveBeenLastCalledWith({ top: 400, left: 1500 - 16, behavior: "smooth" });
  });

  it("does nothing without a pane to scroll", () => {
    expect(() => scrollWithinPane(new DOMRect(0, 0, 1, 1))).not.toThrow();
  });
});

describe("clips of the shown PDF", () => {
  const context = { drawImage: vi.fn() };

  beforeEach(() => {
    context.drawImage.mockClear();
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: () => context });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, "getContext");
  });

  it("asks the viewer that is on screen, and nothing once it is gone", async () => {
    const canvas = document.createElement("canvas");
    const rect = { page: 2, x: 1, y: 2, width: 3, height: 4 };
    await expect(renderPdfClip(2, rect, canvas, 1, 2)).resolves.toBe(false);
    const renderClip = vi.fn(async () => true);
    registerPdfView({ pages: [], scale: 1, renderClip });
    await expect(renderPdfClip(2, rect, canvas, 1.5, 2)).resolves.toBe(true);
    expect(renderClip).toHaveBeenCalledWith(2, rect, canvas, 1.5, 2);
    clearPdfView();
    await expect(renderPdfClip(2, rect, canvas, 1, 2)).resolves.toBe(false);
  });

  it("draws the clipped part of a page at the asked scale and drops an older render of the same canvas", async () => {
    const cancel = vi.fn();
    const getViewport = vi.fn((params: Record<string, number>) => params);
    let finish: () => void = () => {};
    const render = vi
      .fn()
      .mockReturnValueOnce({ promise: new Promise<void>((resolve) => (finish = resolve)), cancel })
      .mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
    const page = { getViewport, render } as unknown as PDFPageProxy;
    const canvas = document.createElement("canvas");
    const rect = { page: 1, x: 10, y: 20, width: 100, height: 30 };
    const first = renderPageClip(page, rect, canvas, 1.5, 2);
    const second = renderPageClip(page, rect, canvas, 1.5, 2);
    expect(cancel).toHaveBeenCalledOnce();
    await expect(second).resolves.toBe(true);
    finish();
    await first;
    expect(getViewport).toHaveBeenCalledWith({ scale: 3, rotation: 0, offsetX: -30, offsetY: -60 });
    expect([canvas.width, canvas.height]).toEqual([300, 90]);
    expect(context.drawImage).toHaveBeenCalled();
  });

  it("draws nothing when the browser gives no canvas to draw on", async () => {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { configurable: true, value: () => null });
    const render = vi.fn();
    const page = { getViewport: () => ({}), render } as unknown as PDFPageProxy;
    const canvas = document.createElement("canvas");
    await expect(renderPageClip(page, { page: 1, x: 0, y: 0, width: 4, height: 4 }, canvas, 1, 1)).resolves.toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect([canvas.width, canvas.height]).toEqual([300, 150]);
  });

  it("reports a render that failed", async () => {
    const page = {
      getViewport: () => ({}),
      render: () => ({ promise: Promise.reject(new Error("cancelled")), cancel: vi.fn() }),
    } as unknown as PDFPageProxy;
    await expect(renderPageClip(page, { page: 1, x: 0, y: 0, width: 1, height: 1 }, document.createElement("canvas"), 1, 1)).resolves.toBe(
      false,
    );
  });
});
