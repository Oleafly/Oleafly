// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

const geometry = vi.hoisted(() => ({ offset: { left: 100, top: 50 }, missing: false, roots: [] as (Element | null | undefined)[] }));
vi.mock("@/components/pdf/pdfController", async () => ({
  scrollWithinPane: (await import("@oleafly/preview/controller")).scrollWithinPane,
  pdfClientRect: (rect: { x: number; y: number; width: number; height: number }, root?: Element | null) => {
    geometry.roots.push(root);
    return geometry.missing
      ? null
      : new DOMRect(rect.x + geometry.offset.left, rect.y + geometry.offset.top, rect.width, rect.height);
  },
}));

import type { ReviewChange } from "@/features/pdf-review/model";
import { comfortInsets, cropMaxHeight, markIds, rectOnPage, revealRects, targetRects } from "./pdf-review-place";

function change(overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key: "a",
    number: 3,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: ["a"],
    whole: null,
    afterLines: [4, 6],
    beforeLines: [4, 6],
    afterBoxes: [
      { page: 2, x: 72, y: 100, width: 450, height: 12 },
      { page: 2, x: 72, y: 114, width: 450, height: 12 },
      { page: 2, x: 72, y: 128, width: 300, height: 12 },
      { page: 3, x: 72, y: 10, width: 300, height: 12 },
    ],
    beforeBoxes: [{ page: 2, x: 72, y: 100, width: 453.6, height: 12 }],
    afterWords: [{ page: 2, x: 200, y: 115, width: 40, height: 10 }],
    beforeWords: [],
    removedAt: [{ page: 2, x: 260, y: 129, width: 0.5, height: 10 }],
    addedText: "quick",
    removedText: "slow",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 2,
    y: 100,
    ...overrides,
  };
}

const insets = { top: 48, right: 16, bottom: 84, left: 16 };

function scroller(view: DOMRect) {
  const element = document.createElement("section");
  element.getBoundingClientRect = () => view;
  Object.defineProperties(element, {
    clientHeight: { value: view.height },
    clientWidth: { value: view.width },
    scrollWidth: { value: view.width },
  });
  const scrollTo = vi.fn();
  element.scrollTo = scrollTo as never;
  return { element, scrollTo };
}

function mark(id: string, page: HTMLElement, rect: DOMRect) {
  const element = document.createElement("div");
  element.className = "pdf-mark";
  element.dataset.markId = id;
  element.getBoundingClientRect = () => rect;
  page.append(element);
}

describe("finding a change on the page", () => {
  it("asks only for pages inside the preview, and falls back to the change's own marks on one page", () => {
    const { element } = scroller(new DOMRect(0, 0, 1000, 1000));
    geometry.roots = [];
    rectOnPage(change().afterBoxes, element, markIds(change()));
    expect(geometry.roots.every((root) => root === element)).toBe(true);
    geometry.missing = true;
    const first = document.createElement("div");
    first.dataset.page = "2";
    const second = document.createElement("div");
    second.dataset.page = "3";
    element.append(first, second);
    mark("a", first, new DOMRect(300, 400, 40, 10));
    mark("a:removed", first, new DOMRect(420, 412, 1, 10));
    mark("a", second, new DOMRect(300, 900, 40, 10));
    mark("other", first, new DOMRect(0, 0, 5, 5));
    const found = rectOnPage(change().afterBoxes, element, markIds(change()));
    expect([found?.left, found?.top, found?.right, found?.bottom]).toEqual([300, 400, 421, 422]);
    expect(markIds(change())).toEqual(["a", "a:removed"]);
    geometry.missing = false;
  });

  it("caps the original passage at 45% of the scroller or 24rem", () => {
    expect(cropMaxHeight(600, 16)).toBe(270);
    expect(cropMaxHeight(2000, 16)).toBe(384);
  });
});

describe("keeping the change in view", () => {
  it("puts a hidden change a quarter of the way down the zone and leaves a visible one alone", () => {
    const { element, scrollTo } = scroller(new DOMRect(0, 0, 800, 1000));
    element.scrollTop = 400;
    geometry.offset = { left: 0, top: 0 };
    revealRects(element, [{ page: 2, x: 100, y: 300, width: 200, height: 40 }], [], () => insets, true);
    expect(scrollTo).not.toHaveBeenCalled();
    revealRects(element, [{ page: 2, x: 100, y: 1200, width: 200, height: 40 }], [], () => insets, true);
    expect(scrollTo).toHaveBeenCalledWith({ top: 400 + 1200 - (48 + (1000 - 48 - 84) * 0.25), left: 0, behavior: "smooth" });
    revealRects(element, [{ page: 2, x: 100, y: 1200, width: 200, height: 40 }], [], () => insets, false);
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
    geometry.offset = { left: 100, top: 50 };
  });

  it("keeps the change clear of the pane edges and of an open search bar, with no room kept for a bar that never covers the page", () => {
    expect(comfortInsets(16, null)).toEqual({ top: 48, right: 16, bottom: 48, left: 16 });
    expect(comfortInsets(16, 60)).toEqual({ top: 68, right: 16, bottom: 48, left: 16 });
  });

  it("targets the marked words and carets, else the line boxes, and retries until the page exists", () => {
    vi.useFakeTimers();
    expect(targetRects(change()).map((rect) => rect.x)).toEqual([200, 260]);
    expect(targetRects(change({ afterWords: [], removedAt: [] }))).toHaveLength(3);
    const { element, scrollTo } = scroller(new DOMRect(0, 0, 800, 100));
    geometry.missing = true;
    revealRects(element, targetRects(change()), markIds(change()), () => ({ top: 0, right: 0, bottom: 0, left: 0 }), false);
    expect(scrollTo).not.toHaveBeenCalled();
    geometry.missing = false;
    vi.advanceTimersByTime(150);
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: "auto" }));
    const stop = revealRects(element, [], [], () => insets, false);
    stop();
    vi.useRealTimers();
  });

  it("reveals the change's own marks when the shown pages belong to another viewer", () => {
    const { element, scrollTo } = scroller(new DOMRect(0, 0, 800, 1000));
    const page = document.createElement("div");
    page.dataset.page = "2";
    element.append(page);
    mark("a", page, new DOMRect(100, 1500, 40, 10));
    geometry.missing = true;
    revealRects(element, targetRects(change()), markIds(change()), () => insets, false);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1500 - (48 + (1000 - 48 - 84) * 0.25), left: 0, behavior: "auto" });
    geometry.missing = false;
  });
});
