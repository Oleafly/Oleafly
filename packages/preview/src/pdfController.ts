import type { PDFPageProxy } from "pdfjs-dist";
import { pdfCanvasContext } from "./pdfDocumentOptions";
import { shownBox } from "./pdfShownBox";

export interface SynctexRect {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfTextRun {
  str: string;
  x: number;
  top: number;
  width: number;
  height: number;
  hasEOL?: boolean;
  fontFamily?: string;
  rtl?: boolean;
}

export interface PdfPageGeometry {
  viewBox: number[];
  width?: number;
  convertToPdfPoint(x: number, y: number): number[];
  convertToViewportPoint(x: number, y: number): number[];
}

export type PdfClipRenderer = (
  page: number,
  rect: SynctexRect,
  canvas: HTMLCanvasElement,
  cssScale: number,
  pixelRatio: number,
) => Promise<boolean>;

export interface PaneInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PaneScroll {
  scroller?: HTMLElement | null;
  anchor?: number;
  onlyIfHidden?: boolean;
  insets?: PaneInsets;
  motion?: "smooth" | "near" | "instant";
}

const NO_INSETS: PaneInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const TALL_SHARE = 0.6;
const NEAR_SCREENS = 1.5;

let logMiss: (scope: string, message: string) => void = () => {};

function scrollParent(target: HTMLElement): HTMLElement | null {
  let scroller: HTMLElement | null = target.parentElement;
  while (scroller) {
    const style = getComputedStyle(scroller);
    if (/(auto|scroll|overlay)/u.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight) return scroller;
    scroller = scroller.parentElement;
  }
  return null;
}

function shift(start: number, length: number, from: number, size: number, anchor: number | undefined, onlyIfHidden: boolean): number {
  if (onlyIfHidden && start >= from && start + length <= from + size) return 0;
  if (anchor === undefined) return start - from - (size - length) / 2;
  return start - (length > size * TALL_SHARE ? from : from + size * anchor);
}

/**
 * `scrollIntoView` scrolls every scrollable ancestor, so inside a docked
 * preview it drags the whole app window along with the pane.
 */
export function scrollWithinPane(target: HTMLElement | DOMRect, options: PaneScroll = {}): void {
  const scroller = options.scroller ?? (target instanceof HTMLElement ? scrollParent(target) : null);
  if (!scroller) return;
  const box = target instanceof HTMLElement ? target.getBoundingClientRect() : target;
  const view = scroller.getBoundingClientRect();
  const insets = options.insets ?? NO_INSETS;
  const onlyIfHidden = options.onlyIfHidden === true;
  const height = Math.max(1, scroller.clientHeight - insets.top - insets.bottom);
  const width = Math.max(1, scroller.clientWidth - insets.left - insets.right);
  const down = shift(box.top, box.height, view.top + insets.top, height, options.anchor, onlyIfHidden);
  const sideways = options.anchor !== undefined && scroller.scrollWidth > scroller.clientWidth + 1;
  const sideAnchor = box.width < width ? undefined : 0;
  const across = sideways ? shift(box.left, box.width, view.left + insets.left, width, sideAnchor, onlyIfHidden) : 0;
  if (onlyIfHidden && down === 0 && across === 0) return;
  const motion = options.motion ?? "smooth";
  const near = Math.max(Math.abs(down), Math.abs(across)) <= NEAR_SCREENS * scroller.clientHeight;
  const behavior: ScrollBehavior = motion === "smooth" || (motion === "near" && near) ? "smooth" : "auto";
  const top = Math.max(0, scroller.scrollTop + down);
  scroller.scrollTo(
    options.anchor === undefined ? { top, behavior } : { top, left: Math.max(0, scroller.scrollLeft + across), behavior },
  );
}

export function setPdfLogger(fn: (scope: string, message: string) => void) {
  logMiss = fn;
}

interface PageEntry {
  pageNo: number;
  el: HTMLElement;
}

let viewOwner: object | undefined;
let pages: PageEntry[] = [];
let scale = 1;
let ensurePageRendered: ((pageNo: number) => void) | null = null;
let pageGeometry: ((pageNo: number) => PdfPageGeometry | undefined) | null = null;
let pageText: ((pageNo: number) => Promise<PdfTextRun[] | null>) | null = null;
let clipRenderer: PdfClipRenderer | null = null;
const clipRenders = new WeakMap<HTMLCanvasElement, { cancel(): void }>();

export function registerPdfView(state: {
  pages: PageEntry[];
  scale: number;
  ensurePageRendered?: (pageNo: number) => void;
  pageGeometry?: (pageNo: number) => PdfPageGeometry | undefined;
  pageText?: (pageNo: number) => Promise<PdfTextRun[] | null>;
  renderClip?: PdfClipRenderer;
}, owner?: object) {
  viewOwner = owner;
  pages = state.pages;
  scale = state.scale;
  ensurePageRendered = state.ensurePageRendered ?? null;
  pageGeometry = state.pageGeometry ?? null;
  pageText = state.pageText ?? null;
  clipRenderer = state.renderClip ?? null;
}

export function clearPdfView(owner?: object) {
  if (owner !== viewOwner) return;
  viewOwner = undefined;
  pages = [];
  ensurePageRendered = null;
  pageGeometry = null;
  pageText = null;
  clipRenderer = null;
}

export function renderPdfClip(...clip: Parameters<PdfClipRenderer>): Promise<boolean> {
  return clipRenderer?.(...clip) ?? Promise.resolve(false);
}

export async function renderPageClip(
  page: PDFPageProxy,
  rect: SynctexRect,
  canvas: HTMLCanvasElement,
  cssScale: number,
  pixelRatio: number,
): Promise<boolean> {
  clipRenders.get(canvas)?.cancel();
  const zoom = Math.max(0.1, cssScale * pixelRatio);
  const viewport = page.getViewport({ scale: zoom, rotation: 0, offsetX: -rect.x * zoom, offsetY: -rect.y * zoom });
  const width = Math.max(1, Math.ceil(rect.width * zoom));
  const height = Math.max(1, Math.ceil(rect.height * zoom));
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const context = pdfCanvasContext(scratch);
  if (!context) return false;
  const task = page.render({ canvas: scratch, canvasContext: context, viewport, background: "#ffffff" });
  clipRenders.set(canvas, task);
  try {
    await task.promise;
  } catch {
    return false;
  } finally {
    if (clipRenders.get(canvas) === task) clipRenders.delete(canvas);
  }
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(scratch, 0, 0);
  scratch.width = 0;
  scratch.height = 0;
  return true;
}

export function pdfPageText(pageNo: number): Promise<PdfTextRun[] | null> {
  return pageText?.(pageNo) ?? Promise.resolve(null);
}

export function pdfPageBox(pageNo: number): { width: number; height: number } | null {
  const box = pageGeometry?.(pageNo)?.viewBox;
  if (!box || box.length < 4) return null;
  return { width: Math.abs(box[2] - box[0]), height: Math.abs(box[3] - box[1]) };
}

/**
 * A SyncTeX box, in points from the top-left of the page as TeX laid it out,
 * as a box on the shown page at scale 1. The page's own `/Rotate` and the
 * viewer's rotate control both turn the shown page; SyncTeX knows neither.
 */
function shownRect(rect: SynctexRect, minHeight: number) {
  const geometry = pageGeometry?.(rect.page);
  if (!geometry) return { left: rect.x, top: rect.y, width: rect.width, height: Math.max(rect.height, minHeight) };
  return shownBox(rect, geometry, minHeight);
}

export function pdfClientRect(rect: SynctexRect, root?: Element | null, minHeight = 0): DOMRect | null {
  const wrap = pages.find((entry) => entry.pageNo === rect.page)?.el;
  if (!wrap || (root && !root.contains(wrap))) return null;
  const bounds = wrap.getBoundingClientRect();
  const shown = pageGeometry?.(rect.page)?.width ?? 0;
  const ratio = shown > 0 && bounds.width > 0 ? bounds.width / shown : scale;
  const box = shownRect(rect, minHeight);
  return new DOMRect(bounds.left + box.left * ratio, bounds.top + box.top * ratio, box.width * ratio, box.height * ratio);
}

export function gotoRect(rect: SynctexRect, attempt = 0) {
  const wrap = pages.find((p) => p.pageNo === rect.page)?.el;
  const box = pdfClientRect(rect, null, 8);
  if (!wrap || !box) {
    if (attempt < 20) {
      setTimeout(() => gotoRect(rect, attempt + 1), 150);
      return;
    }
    logMiss(
      "synctex forward",
      `no page element for page ${rect.page} (have pages: ${pages.map((p) => p.pageNo).join(",") || "none"})`
    );
    return;
  }

  ensurePageRendered?.(rect.page);

  wrap.style.position = "relative";

  wrap.querySelector(".ll-synctex-hl")?.remove();

  const page = wrap.getBoundingClientRect();
  const hl = document.createElement("div");
  hl.className = "ll-synctex-hl";
  Object.assign(hl.style, {
    position: "absolute",
    left: `${box.left - page.left}px`,
    top: `${box.top - page.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    background: "rgba(37, 99, 235, 0.28)",
    border: "1px solid rgb(37, 99, 235)",
    borderRadius: "2px",
    pointerEvents: "none",
    zIndex: "30",
  } as Partial<CSSStyleDeclaration>);
  wrap.appendChild(hl);

  scrollWithinPane(hl);
  hl.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 120,
    fill: "forwards",
  });
  window.setTimeout(() => {
    const a = hl.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 450,
      fill: "forwards",
    });
    a.onfinish = () => hl.remove();
  }, 1800);
}

export async function gotoPdfPage(page: number, waitMs = 0): Promise<boolean> {
  const deadline = Date.now() + Math.max(0, waitMs);
  for (;;) {
    const entry = pages.find((p) => p.pageNo === page);
    if (entry) {
      ensurePageRendered?.(page);
      scrollWithinPane(entry.el);
      return true;
    }
    if (Date.now() >= deadline) {
      logMiss(
        "pdf goto page",
        `no page element for page ${page} (have pages: ${pages.map((p) => p.pageNo).join(",") || "none"})`
      );
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export function pdfScroller(): HTMLElement | null {
  const [first] = pages;
  return first ? scrollParent(first.el) : null;
}

export function pdfPointAt(
  clientX: number,
  clientY: number,
): { page: number; x: number; y: number; fraction: number } | null {
  let nearest: { entry: PageEntry; rect: DOMRect } | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const entry of pages) {
    const rect = entry.el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const away = Math.max(rect.top - clientY, clientY - rect.bottom, 0);
    if (away < distance) {
      distance = away;
      nearest = { entry, rect };
    }
  }
  if (!nearest) return null;
  const { entry, rect } = nearest;
  const x = Math.min(Math.max(clientX, rect.left), rect.right);
  const y = Math.min(Math.max(clientY, rect.top), rect.bottom);
  const hit = pageClickToBp(entry.el, entry.pageNo, { clientX: x, clientY: y });
  return hit && { ...hit, fraction: (y - rect.top) / rect.height };
}

export function pageClickToBp(
  el: HTMLElement,
  pageNo: number,
  e: { clientX: number; clientY: number },
  viewScale = scale,
  geometry = pageGeometry?.(pageNo),
): { page: number; x: number; y: number } | null {
  const rect = el.getBoundingClientRect();
  const x = (e.clientX - rect.left) / viewScale;
  const y = (e.clientY - rect.top) / viewScale;
  if (x < 0 || y < 0 || x > rect.width / viewScale || y > rect.height / viewScale) {
    return null;
  }
  if (!geometry) return { page: pageNo, x, y };
  const [pdfX, pdfY] = geometry.convertToPdfPoint(x, y);
  return { page: pageNo, x: pdfX - geometry.viewBox[0], y: geometry.viewBox[3] - pdfY };
}
