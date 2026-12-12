import { type PaneInsets, pdfClientRect, scrollWithinPane } from "@/components/pdf/pdfController";
import type { ReviewChange } from "@/features/pdf-review/model";
import type { SynctexRect } from "@/lib/tauri";

const CROP_HEIGHT_SHARE = 0.45;
const CROP_HEIGHT_REM = 24;
const ZONE_EDGE_REM = 3;
const ZONE_SIDE_REM = 1;
const SEARCH_GAP_REM = 0.5;
const ANCHOR_SHARE = 0.25;
const RETRY_MS = 150;
const RETRIES = 20;

function firstPage(rects: readonly SynctexRect[]): readonly SynctexRect[] {
  const page = rects[0]?.page;
  return rects.filter((rect) => rect.page === page);
}

export function targetRects(change: ReviewChange): readonly SynctexRect[] {
  const marked = [...change.afterWords, ...change.removedAt];
  return firstPage(marked.length > 0 ? marked : change.afterBoxes);
}

export function markIds(change: ReviewChange): string[] {
  return [change.key, `${change.key}:removed`];
}

function unionRect(rects: readonly DOMRect[]): DOMRect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((rect) => rect.left));
  const top = Math.min(...rects.map((rect) => rect.top));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

function markedRect(scroller: Element, marks: readonly string[]): DOMRect | null {
  const found = [...scroller.querySelectorAll<HTMLElement>(".pdf-mark")].filter((mark) =>
    marks.includes(mark.dataset.markId ?? ""),
  );
  const page = found[0]?.closest("[data-page]");
  return unionRect(found.filter((mark) => mark.closest("[data-page]") === page).map((mark) => mark.getBoundingClientRect()));
}

export function rectOnPage(rects: readonly SynctexRect[], scroller: Element | null, marks: readonly string[]): DOMRect | null {
  const placed = rects.map((rect) => pdfClientRect(rect, scroller));
  if (rects.length > 0 && placed.every((rect) => rect !== null)) return unionRect(placed as DOMRect[]);
  return scroller && marks.length > 0 ? markedRect(scroller, marks) : null;
}

export function cropMaxHeight(scrollerHeight: number, rem: number): number {
  return Math.min(scrollerHeight * CROP_HEIGHT_SHARE, CROP_HEIGHT_REM * rem);
}

export function comfortInsets(rem: number, searchBottom: number | null): PaneInsets {
  const top = searchBottom === null ? ZONE_EDGE_REM * rem : searchBottom + SEARCH_GAP_REM * rem;
  return { top, right: ZONE_SIDE_REM * rem, bottom: ZONE_EDGE_REM * rem, left: ZONE_SIDE_REM * rem };
}

export function revealRects(
  scroller: HTMLElement,
  rects: readonly SynctexRect[],
  marks: readonly string[],
  insets: () => PaneInsets,
  motion: boolean,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const attempt = (left: number) => {
    if (stopped || rects.length === 0) return;
    const target = rectOnPage(rects, scroller, marks);
    if (!target) {
      if (left > 0) timer = setTimeout(() => attempt(left - 1), RETRY_MS);
      return;
    }
    scrollWithinPane(target, {
      scroller,
      anchor: ANCHOR_SHARE,
      onlyIfHidden: true,
      insets: insets(),
      motion: motion ? "near" : "instant",
    });
  };
  attempt(RETRIES);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
