export type PdfLayout = "single" | "double" | "book";

export function spreadPages(layout: PdfLayout, page: number, pagesCount: number): number[] {
  const clamped = Math.max(1, Math.min(pagesCount, Math.floor(page)));
  if (layout === "single" || pagesCount < 2) return [clamped];
  if (layout === "book" && clamped === 1) return [1];
  const left = layout === "book" ? clamped - (clamped % 2) : clamped - ((clamped + 1) % 2);
  return left + 1 <= pagesCount ? [left, left + 1] : [left];
}
