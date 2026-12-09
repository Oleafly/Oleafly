// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  anchorDelta,
  anchorScroll,
  MOUNT_MARGIN,
  PREFETCH_MARGIN,
  RELEASE_MARGIN,
  reservedLines,
  revealDelta,
  useSectionWindow,
} from "./section-window";

type Within = Record<string, boolean>;

let within: Within = {};
const observers = new Set<MarginObserver>();

class MarginObserver {
  readonly targets = new Set<Element>();
  readonly margin: string;
  constructor(
    private readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit = {},
  ) {
    this.margin = options.rootMargin ?? "0px";
    observers.add(this);
  }
  observe(target: Element) {
    this.targets.add(target);
    this.notify();
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
  notify() {
    const entries = [...this.targets].map((target) => ({ target, isIntersecting: within[this.margin] === true }));
    if (entries.length) this.callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver);
  }
}

function move(next: Within) {
  within = next;
  act(() => {
    for (const observer of observers) observer.notify();
  });
}

beforeEach(() => {
  within = {};
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, writable: true, value: MarginObserver });
});

afterEach(() => {
  observers.clear();
  delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  vi.unstubAllGlobals();
});

describe("useSectionWindow", () => {
  it("prefetches ahead, mounts within a viewport and releases only beyond three", () => {
    const element = document.createElement("section");
    const root = document.createElement("div");
    const { result } = renderHook(() => useSectionWindow(element, root, true));
    expect(result.current).toEqual({ prefetch: false, mounted: false });

    move({ [PREFETCH_MARGIN]: true, [RELEASE_MARGIN]: true });
    expect(result.current).toEqual({ prefetch: true, mounted: false });

    move({ [PREFETCH_MARGIN]: true, [MOUNT_MARGIN]: true, [RELEASE_MARGIN]: true });
    expect(result.current.mounted).toBe(true);

    move({ [RELEASE_MARGIN]: true });
    expect(result.current.mounted).toBe(true);

    move({});
    expect(result.current).toEqual({ prefetch: true, mounted: false });
  });

  it("mounts nothing for a folded section", () => {
    move({ [PREFETCH_MARGIN]: true, [MOUNT_MARGIN]: true, [RELEASE_MARGIN]: true });
    const { result } = renderHook(() => useSectionWindow(document.createElement("section"), null, false));
    expect(result.current).toEqual({ prefetch: false, mounted: false });
    expect(observers.size).toBe(0);
  });
});

describe("heights and anchoring", () => {
  it("reserves the changed lines plus context, capped at 400", () => {
    expect(reservedLines(3, 1)).toBe(12);
    expect(reservedLines(null, null)).toBe(8);
    expect(reservedLines(900, 10)).toBe(400);
  });

  it("moves the scroll by the growth of a section above the viewport only", () => {
    expect(anchorDelta(0, 100, 260, 400)).toBe(160);
    expect(anchorDelta(0, 300, 120, 400)).toBe(-180);
    expect(anchorDelta(350, 100, 260, 400)).toBe(0);
    expect(anchorDelta(500, 100, 260, 400)).toBe(0);
  });

  function watchResizes(): { report: (target: Element) => void } {
    let callback: ResizeObserverCallback = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(next: ResizeObserverCallback) {
          callback = next;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    return { report: (target) => callback([{ target } as unknown as ResizeObserverEntry], {} as ResizeObserver) };
  }

  function scrolledBy(scroller: HTMLElement, start: number): void {
    let scrolled = start;
    Object.defineProperty(scroller, "scrollTop", { get: () => scrolled, set: (value: number) => { scrolled = value; } });
  }

  function sized(section: HTMLElement, top: number, height: { value: number }): void {
    Object.defineProperty(section, "offsetHeight", { get: () => height.value });
    section.getBoundingClientRect = () => ({ top }) as DOMRect;
  }

  it("applies the delta when an observed section above the viewport resizes", () => {
    const observer = watchResizes();
    const scroller = document.createElement("div");
    const section = document.createElement("section");
    const height = { value: 100 };
    sized(section, -300, height);
    scrolledBy(scroller, 400);
    const anchor = anchorScroll(scroller);
    anchor.observe(section);
    height.value = 250;
    observer.report(section);
    expect(scroller.scrollTop).toBe(550);
    anchor.disconnect();
  });

  it("leaves the scroll alone when a section below the top grows or a late report arrives for one it let go", () => {
    const observer = watchResizes();
    const scroller = document.createElement("div");
    const below = document.createElement("section");
    const gone = document.createElement("section");
    const height = { value: 100 };
    sized(below, 200, height);
    sized(gone, -300, height);
    scrolledBy(scroller, 400);
    const anchor = anchorScroll(scroller);
    anchor.observe(below);
    const release = anchor.observe(gone);
    height.value = 250;
    observer.report(below);
    release();
    observer.report(gone);
    expect(scroller.scrollTop).toBe(400);
    anchor.disconnect();
  });

  it("still hands out watchers where the webview has no ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const scroller = document.createElement("div");
    scrolledBy(scroller, 120);
    const anchor = anchorScroll(scroller);
    const release = anchor.observe(document.createElement("section"));
    release();
    anchor.disconnect();
    expect(scroller.scrollTop).toBe(120);
  });
});

describe("revealDelta", () => {
  it("leaves a visible line alone and centres one outside the band below the sticky header", () => {
    expect(revealDelta(100, 120, 40, 400)).toBe(0);
    expect(revealDelta(20, 40, 40, 400)).toBe(30 - 220);
    expect(revealDelta(500, 520, 40, 400)).toBe(510 - 220);
  });
});
