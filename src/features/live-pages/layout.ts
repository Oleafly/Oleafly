import type { LivePageInfo } from "./frame";

export const PAGE_GAP = 16;
export const PAGE_PADDING = 16;

export interface PageLayout {
  /** The top of each page in the scroller, in CSS pixels. */
  readonly tops: readonly number[];
  readonly width: number;
  readonly height: number;
}

type Sized = Pick<LivePageInfo, "width" | "height">;

export function layoutPages(pages: readonly Sized[], scale: number): PageLayout {
  const tops: number[] = [];
  let top = PAGE_PADDING;
  let width = 0;
  for (const page of pages) {
    tops.push(top);
    top += page.height * scale + PAGE_GAP;
    width = Math.max(width, page.width * scale);
  }
  return {
    tops,
    width: width + 2 * PAGE_PADDING,
    height: pages.length > 0 ? top - PAGE_GAP + PAGE_PADDING : 0,
  };
}

/** The last page that starts at or above `y`. */
export function pageAt(tops: readonly number[], y: number): number {
  let low = 0;
  let high = tops.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((tops[middle] ?? 0) <= y) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/** The page most of the viewport shows. */
export function currentPage(layout: PageLayout, scrollTop: number, height: number): number {
  return pageAt(layout.tops, scrollTop + height / 2);
}

export function visiblePages(layout: PageLayout, scrollTop: number, height: number): readonly [number, number] {
  return [pageAt(layout.tops, scrollTop), pageAt(layout.tops, scrollTop + height)];
}

export interface PagePlace {
  readonly page: number;
  readonly fraction: number;
}

/** Where the top of the viewport is, as a page and how far down it. */
export function placeAt(pages: readonly Sized[], layout: PageLayout, scale: number, scrollTop: number): PagePlace {
  const page = pageAt(layout.tops, scrollTop);
  const height = (pages[page]?.height ?? 0) * scale;
  const inside = scrollTop - (layout.tops[page] ?? 0);
  return { page, fraction: height > 0 ? Math.min(1, Math.max(0, inside / height)) : 0 };
}

export function topOf(pages: readonly Sized[], layout: PageLayout, scale: number, place: PagePlace): number {
  const page = Math.min(Math.max(0, place.page), Math.max(0, pages.length - 1));
  const top = layout.tops[page] ?? 0;
  if (place.fraction <= 0) return Math.max(0, top - PAGE_PADDING);
  return top + place.fraction * (pages[page]?.height ?? 0) * scale;
}
