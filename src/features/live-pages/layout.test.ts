import { describe, expect, it } from "vitest";
import { currentPage, layoutPages, PAGE_GAP, PAGE_PADDING, pageAt, placeAt, topOf, visiblePages } from "./layout";

const pages = [
  { width: 100, height: 200 },
  { width: 300, height: 100 },
  { width: 100, height: 200 },
];

describe("live page layout", () => {
  const layout = layoutPages(pages, 2);

  it("stacks pages with gaps and is as wide as the widest", () => {
    expect(layout.tops).toEqual([PAGE_PADDING, PAGE_PADDING + 400 + PAGE_GAP, PAGE_PADDING + 600 + 2 * PAGE_GAP]);
    expect(layout.width).toBe(600 + 2 * PAGE_PADDING);
    expect(layout.height).toBe(1000 + 2 * PAGE_GAP + 2 * PAGE_PADDING);
    expect(layoutPages([], 2)).toEqual({ tops: [], width: 2 * PAGE_PADDING, height: 0 });
  });

  it("finds the pages on screen", () => {
    expect(pageAt(layout.tops, 0)).toBe(0);
    expect(pageAt(layout.tops, layout.tops[1] ?? 0)).toBe(1);
    expect(pageAt(layout.tops, 1e6)).toBe(2);
    expect(pageAt([], 5)).toBe(0);
    expect(visiblePages(layout, 0, 450)).toEqual([0, 1]);
    expect(currentPage(layout, 300, 400)).toBe(1);
  });

  it("keeps a place across a zoom", () => {
    const place = placeAt(pages, layout, 2, (layout.tops[1] ?? 0) + 50);
    expect(place).toEqual({ page: 1, fraction: 0.25 });
    const larger = layoutPages(pages, 4);
    expect(topOf(pages, larger, 4, place)).toBe((larger.tops[1] ?? 0) + 100);
    expect(topOf(pages, layout, 2, { page: 0, fraction: 0 })).toBe(0);
    expect(topOf(pages, layout, 2, { page: 9, fraction: 0 })).toBe((layout.tops[2] ?? 0) - PAGE_PADDING);
  });
});
