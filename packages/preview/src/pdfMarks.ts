import type { SynctexRect } from "./pdfController";
import { isWebKitGtk } from "./pdfDocumentOptions";
import { type ShownPageGeometry, shownBox } from "./pdfShownBox";
import { wordRangeInText } from "./textHit";

export type PdfMarkTone = "note" | "delete" | "replace" | "insert" | "finding" | "done" | "change" | "removal";

type NoteTone = Exclude<PdfMarkTone, "change" | "removal">;

export interface PdfMark {
  id: string;
  label: string;
  rects: readonly SynctexRect[];
  active?: boolean;
  tone?: PdfMarkTone;
  badge?: boolean;
  tip?: string;
}

export interface PdfTextSelectionInfo {
  page: number;
  rects: SynctexRect[];
  text: string;
  before: string;
  after: string;
  start: { page: number; x: number; y: number };
  end: { page: number; x: number; y: number };
  clientRect: { left: number; top: number; width: number; height: number };
}

export interface PdfRegionSelectionInfo {
  page: number;
  rect: SynctexRect;
  clientRect: { left: number; top: number; width: number; height: number };
}

interface MarkGeometry extends ShownPageGeometry {
  width: number;
  height: number;
}

export interface PageFraction {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MARK_LAYER_CLASS = "pdf-mark-layer";
interface ToneColors {
  fill: string;
  activeFill: string;
  line: string;
  ink: string;
  pin: string;
}

// Marks are blended into the page, so an opaque fill only colors the paper
// around the text. WebKitGTK before 2.54 drops the blend whenever the marks land
// on a layer of their own, and the fill then hides the text it marks. There a
// fill is shown at half strength, in the color that blends to the same result,
// so the text shows through either way. The fills of a page are faded together,
// or the boxes of a mark would add up wherever they overlap.
const FADE = 0.5;
const fadesFills = isWebKitGtk(globalThis.navigator?.userAgent ?? "");

function onPage(color: string, alpha = 1): string {
  const shown = `color-mix(in srgb, ${color} var(--pdf-mark-strength, 100%), black)`;
  if (!fadesFills) return shown;
  const [red, green, blue] = ["r", "g", "b"].map((channel) => `calc(${channel} * 2 - var(--pdf-mark-paper, 1))`);
  return `color(from ${shown} srgb ${red} ${green} ${blue} / ${alpha})`;
}

function tinted(name: string, pastel: string, deep: string): ToneColors {
  const tone = name ? `${name}-` : "";
  const pin = `var(--annotation-${tone}pin, ${pastel})`;
  const line = `var(--annotation-${tone}deep, ${deep})`;
  return {
    fill: onPage(pin),
    activeFill: onPage(`color-mix(in srgb, ${pin} 75%, ${line})`),
    line: `color-mix(in srgb, ${line} 70%, transparent)`,
    ink: line,
    pin,
  };
}

const NOTE_COLORS: Readonly<Record<NoteTone, ToneColors>> = {
  note: tinted("", "#a9def9", "#2b8cc4"),
  delete: tinted("delete", "#ffadad", "#e0525c"),
  replace: tinted("replace", "#ffd6a5", "#e07b1f"),
  insert: tinted("insert", "#fcf6bd", "#b89a16"),
  finding: tinted("finding", "#e4c1f9", "#9b5cc9"),
  done: tinted("done", "#d0f4de", "#3f9e66"),
};
const PIN_INK = "var(--annotation-pin-ink, #1f1f1f)";
const CHANGE_COLORS = {
  fill: "color-mix(in srgb, var(--diff-insert-strong, #7fdfa2) 42%, transparent)",
  line: "var(--diff-insert-strong, #7fdfa2)",
  activeLine: "var(--diff-insert-text, #047857)",
  removal: "var(--diff-delete-strong, #f79ba6)",
  activeRemoval: "var(--diff-delete-text, #b91c1c)",
  badge: "var(--primary, #171717)",
  badgeInk: "var(--primary-foreground, #fafafa)",
} as const;

function noteColors(mark: PdfMark): ToneColors {
  if (!mark.tone || mark.tone === "change" || mark.tone === "removal") return NOTE_COLORS.note;
  return NOTE_COLORS[mark.tone];
}

function bandColors(mark: PdfMark): { fill: string; line: string } {
  if (mark.tone === "change") {
    return { fill: CHANGE_COLORS.fill, line: mark.active ? CHANGE_COLORS.activeLine : CHANGE_COLORS.line };
  }
  const colors = noteColors(mark);
  return mark.active ? { fill: colors.activeFill, line: colors.ink } : { fill: colors.fill, line: colors.line };
}

function hasFadedFill(mark: PdfMark): boolean {
  return fadesFills && mark.tone !== "change" && mark.tone !== "removal";
}

function markPlace(box: PageFraction): Partial<CSSStyleDeclaration> {
  return { position: "absolute", left: percent(box.left), top: percent(box.top), height: percent(box.height) };
}

/** The part of a mark that is faded with the rest of its page, reaching under the line that `markStyle` draws. */
function fillStyle(mark: PdfMark, box: PageFraction): Partial<CSSStyleDeclaration> {
  return {
    ...markPlace(box),
    width: percent(box.width),
    borderRadius: "2px",
    background: bandColors(mark).fill,
    boxSizing: "content-box",
    paddingBottom: mark.active ? "3px" : "2px",
  };
}

function markStyle(mark: PdfMark, box: PageFraction): Partial<CSSStyleDeclaration> {
  const place = markPlace(box);
  if (mark.tone === "removal") {
    return {
      ...place,
      width: mark.active ? "3px" : "2px",
      marginLeft: "-1px",
      borderRadius: "1px",
      background: mark.active ? CHANGE_COLORS.activeRemoval : CHANGE_COLORS.removal,
    };
  }
  const { fill, line } = bandColors(mark);
  return {
    ...place,
    width: percent(box.width),
    borderRadius: "2px",
    background: hasFadedFill(mark) ? "none" : fill,
    boxSizing: "content-box",
    paddingBottom: "1px",
    borderBottom: mark.active ? `2px solid ${line}` : `1px solid ${line}`,
  };
}

function badgeColors(mark: PdfMark): { resting: string; focused: string; ink: string } {
  if (mark.tone === "change" || mark.tone === "removal") {
    return { resting: CHANGE_COLORS.badge, focused: CHANGE_COLORS.activeLine, ink: CHANGE_COLORS.badgeInk };
  }
  const { pin, ink } = noteColors(mark);
  const deeper = `color-mix(in srgb, ${ink} 80%, black)`;
  return mark.active ? { resting: ink, focused: deeper, ink: "white" } : { resting: pin, focused: ink, ink: PIN_INK };
}

export const MARK_BADGE_CLASS = "pdf-mark-badge";
const PAGE_WRAP_SELECTOR = "[data-page]";
const MIN_MARK_HEIGHT = 4;
const BADGE_EDGE = 0.012;
const BADGE_STEP_REM = 1.5;
const BADGE_ROW = 0.018;

export function badgeSlot(placed: readonly number[], middle: number): number {
  return placed.filter((other) => Math.abs(other - middle) < BADGE_ROW).length;
}
const MAX_SELECTION_RECTS = 400;
const MAX_SELECTION_CHARS = 4_000;
export const QUOTE_CONTEXT_LENGTH = 32;

export function markFraction(rect: SynctexRect, geometry: MarkGeometry): PageFraction | null {
  if (!(geometry.width > 0) || !(geometry.height > 0)) return null;
  if (!Array.isArray(geometry.viewBox) || typeof geometry.convertToViewportPoint !== "function") return null;
  const shown = shownBox(rect, geometry, MIN_MARK_HEIGHT);
  const box = {
    left: shown.left / geometry.width,
    top: shown.top / geometry.height,
    width: shown.width / geometry.width,
    height: shown.height / geometry.height,
  };
  if (![box.left, box.top, box.width, box.height].every(Number.isFinite)) return null;
  return box;
}

const SAME_EDGE = 0.0005;

function covers(outer: PageFraction, inner: PageFraction): boolean {
  return (
    outer.left <= inner.left + SAME_EDGE &&
    outer.top <= inner.top + SAME_EDGE &&
    outer.left + outer.width >= inner.left + inner.width - SAME_EDGE &&
    outer.top + outer.height >= inner.top + inner.height - SAME_EDGE
  );
}

/**
 * The boxes of one mark that show. A selection reports a line it takes in whole
 * twice, once for the element and once for the text in it, so a box inside
 * another one is left out. Of two that match, the last one stays.
 */
function shownBoxes(mark: PdfMark, pageNumber: number, geometry: MarkGeometry): PageFraction[] {
  const boxes: PageFraction[] = [];
  for (const rect of mark.rects) {
    const box = rect.page === pageNumber ? markFraction(rect, geometry) : null;
    if (box) boxes.push(box);
  }
  return boxes.filter(
    (box, index) => !boxes.some((other, at) => at !== index && covers(other, box) && (at > index || !covers(box, other))),
  );
}

function percent(value: number): string {
  return `${(value * 100).toFixed(4)}%`;
}

interface DrawnMark {
  node: HTMLElement;
  fill?: HTMLElement;
  id: string;
  box: PageFraction;
  badge: boolean;
}

interface DrawnLayer {
  key: string;
  drawn: DrawnMark[];
  marks: Map<string, PdfMark>;
}

const drawnLayers = new WeakMap<HTMLElement, DrawnLayer>();

function layerOf(wrap: HTMLElement): HTMLElement | null {
  return wrap.querySelector<HTMLElement>(`:scope > .${MARK_LAYER_CLASS}`);
}

function layoutKey(marks: readonly PdfMark[], pageNumber: number, geometry: MarkGeometry): string {
  return JSON.stringify([
    geometry.width,
    geometry.height,
    geometry.viewBox,
    marks.map((mark) => [
      mark.id,
      mark.label,
      mark.tone ?? "",
      mark.badge !== false,
      mark.tip ?? "",
      mark.rects.filter((rect) => rect.page === pageNumber).map((rect) => [rect.x, rect.y, rect.width, rect.height]),
    ]),
  ]);
}

function showActive(layer: DrawnLayer, marks: readonly PdfMark[]): void {
  layer.marks = new Map(marks.map((mark) => [mark.id, mark]));
  for (const { node, fill, id, box, badge } of layer.drawn) {
    const mark = layer.marks.get(id);
    if (!mark) continue;
    if (mark.active) node.dataset.active = "true";
    else delete node.dataset.active;
    if (!badge) {
      Object.assign(node.style, markStyle(mark, box));
      if (fill) Object.assign(fill.style, fillStyle(mark, box));
      continue;
    }
    const colors = badgeColors(mark);
    const focused = node.ownerDocument.activeElement === node;
    node.style.background = focused ? colors.focused : colors.resting;
    node.style.color = focused ? "white" : colors.ink;
  }
}

export function clearPdfMarks(wrap: HTMLElement): void {
  for (const layer of wrap.querySelectorAll(`:scope > .${MARK_LAYER_CLASS}`)) layer.remove();
}

function drawBadge(
  layer: DrawnLayer,
  mark: PdfMark,
  slot: number,
  middle: number,
  options: { badgeLabel: (mark: PdfMark) => string; onActivate?: (id: string) => void },
): HTMLButtonElement {
  const badge = document.createElement("button");
  badge.type = "button";
  badge.className = MARK_BADGE_CLASS;
  badge.dataset.markId = mark.id;
  if (mark.tone) badge.dataset.markTone = mark.tone;
  if (mark.active) badge.dataset.active = "true";
  if (mark.tip) badge.dataset.tooltip = mark.tip;
  badge.textContent = mark.label;
  badge.setAttribute("aria-label", options.badgeLabel(mark));
  const colors = badgeColors(mark);
  Object.assign(badge.style, {
    position: "absolute",
    left: `calc(${percent(BADGE_EDGE)} + ${slot * BADGE_STEP_REM}rem)`,
    top: percent(middle),
    transform: "translateY(-50%)",
    minWidth: "1.375rem",
    height: "1.375rem",
    padding: "0 0.375rem",
    borderRadius: "0.6875rem",
    border: "1px solid rgba(255, 255, 255, 0.9)",
    background: colors.resting,
    color: colors.ink,
    font: "600 0.75rem/1.25rem system-ui, sans-serif",
    textAlign: "center",
    cursor: "pointer",
    pointerEvents: "auto",
  } as Partial<CSSStyleDeclaration>);
  const current = () => badgeColors(layer.marks.get(mark.id) ?? mark);
  badge.addEventListener("pointerdown", (event) => event.stopPropagation());
  badge.addEventListener("mousedown", (event) => event.stopPropagation());
  badge.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onActivate?.(mark.id);
  });
  badge.addEventListener("focus", () => {
    badge.style.background = current().focused;
    badge.style.color = "white";
  });
  badge.addEventListener("blur", () => {
    badge.style.background = current().resting;
    badge.style.color = current().ink;
  });
  return badge;
}

export function paintPdfMarks(
  wrap: HTMLElement,
  pageNumber: number,
  geometry: MarkGeometry | undefined,
  marks: readonly PdfMark[],
  options: { badgeLabel: (mark: PdfMark) => string; onActivate?: (id: string) => void },
): void {
  const onPage = geometry ? marks.filter((mark) => mark.rects.some((rect) => rect.page === pageNumber)) : [];
  if (!geometry || onPage.length === 0) {
    clearPdfMarks(wrap);
    return;
  }
  const key = layoutKey(onPage, pageNumber, geometry);
  const shown = layerOf(wrap);
  const drawnLayer = shown ? drawnLayers.get(shown) : undefined;
  if (drawnLayer?.key === key) {
    showActive(drawnLayer, onPage);
    return;
  }
  clearPdfMarks(wrap);
  const layer = document.createElement("div");
  layer.className = MARK_LAYER_CLASS;
  Object.assign(layer.style, {
    position: "absolute",
    inset: "0",
    pointerEvents: "none",
    zIndex: "3",
    mixBlendMode: "var(--pdf-mark-blend, multiply)",
  } as Partial<CSSStyleDeclaration>);
  const drawn: DrawnLayer = { key, drawn: [], marks: new Map(onPage.map((mark) => [mark.id, mark])) };
  const badgeRows: number[] = [];
  const fills = document.createElement("div");
  if (onPage.some(hasFadedFill)) {
    Object.assign(fills.style, { position: "absolute", inset: "0", opacity: String(FADE) } as Partial<CSSStyleDeclaration>);
    layer.appendChild(fills);
  }
  for (const mark of onPage) {
    let badgePlaced = false;
    for (const box of shownBoxes(mark, pageNumber, geometry)) {
      const highlight = document.createElement("div");
      highlight.className = "pdf-mark";
      highlight.dataset.markId = mark.id;
      if (mark.tone) highlight.dataset.markTone = mark.tone;
      if (mark.active) highlight.dataset.active = "true";
      highlight.setAttribute("aria-hidden", "true");
      Object.assign(highlight.style, markStyle(mark, box));
      layer.appendChild(highlight);
      const fill = hasFadedFill(mark) ? document.createElement("div") : undefined;
      if (fill) {
        Object.assign(fill.style, fillStyle(mark, box));
        fills.appendChild(fill);
      }
      drawn.drawn.push({ node: highlight, fill, id: mark.id, box, badge: false });
      if (badgePlaced || mark.badge === false) continue;
      badgePlaced = true;
      const middle = box.top + box.height / 2;
      const slot = badgeSlot(badgeRows, middle);
      badgeRows.push(middle);
      const badge = drawBadge(drawn, mark, slot, middle, options);
      layer.appendChild(badge);
      drawn.drawn.push({ node: badge, id: mark.id, box, badge: true });
    }
  }
  drawnLayers.set(layer, drawn);
  wrap.appendChild(layer);
}

type ToPagePoint = (
  wrap: HTMLElement,
  page: number,
  point: { clientX: number; clientY: number },
) => { page: number; x: number; y: number } | null;

interface ClientBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function clientBoxToPageRect(
  box: ClientBox,
  page: number,
  wrap: HTMLElement,
  toPagePoint: ToPagePoint,
): SynctexRect | null {
  const a = toPagePoint(wrap, page, { clientX: box.left, clientY: box.top });
  const b = toPagePoint(wrap, page, { clientX: box.right, clientY: box.bottom });
  if (!a || !b) return null;
  return {
    page,
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

type Side = "start" | "end";

function isTextNode(node: Node | null | undefined): node is Text {
  return node?.nodeType === Node.TEXT_NODE;
}

function elementAt(node: Node | null | undefined, offset: number, side: Side): Element | null {
  if (!node) return null;
  if (node.nodeType !== Node.ELEMENT_NODE) return node.parentElement;
  const child = node.childNodes[side === "start" ? offset : offset - 1];
  if (child?.nodeType === Node.ELEMENT_NODE) return child as Element;
  return node as Element;
}

interface PageAt {
  page: number;
  wrap: HTMLElement;
}

interface PageHit extends PageAt {
  bounds: DOMRect;
}

function pageAt(node: Node | null | undefined, offset: number, side: Side, container: HTMLElement): PageAt | null {
  const wrap = elementAt(node, offset, side)?.closest<HTMLElement>(PAGE_WRAP_SELECTOR);
  if (!wrap || !container.contains(wrap)) return null;
  const page = Number(wrap.dataset.page);
  if (!Number.isInteger(page) || page < 1) return null;
  return { page, wrap };
}

function centredIn(bounds: DOMRect, box: ClientBox): boolean {
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
}

function collapseWhitespace(text: string, normalize: (text: string) => string): string {
  return normalize(text).replace(/\s+/gu, " ").trim();
}

function renderedPiece(node: Node): string {
  if (isTextNode(node)) return node.data;
  return node.nodeName === "BR" ? " " : "";
}

function quoteContext(
  range: Range,
  page: PageAt | null,
  side: Side,
  normalize: (text: string) => string,
): string {
  const node = side === "start" ? range.startContainer : range.endContainer;
  const offset = side === "start" ? range.startOffset : range.endOffset;
  if (!node || !page || typeof range.comparePoint !== "function") return "";
  const layer = elementAt(node, offset, side)?.closest(".textLayer") ?? page.wrap.querySelector(".textLayer");
  if (!layer) return "";
  const pieces: string[] = [];
  const walker = (layer.ownerDocument ?? document).createTreeWalker(
    layer,
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
  );
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const piece = renderedPiece(current);
    if (!piece) continue;
    if (current === node) {
      pieces.push(side === "start" ? piece.slice(0, offset) : piece.slice(offset));
      continue;
    }
    let position: number;
    try {
      position = range.comparePoint(current, 0);
    } catch {
      continue;
    }
    if ((side === "start" && position < 0) || (side === "end" && position > 0)) pieces.push(piece);
  }
  const characters = Array.from(normalize(pieces.join("")).replace(/\s+/gu, " "));
  const kept =
    side === "start" ? characters.slice(-QUOTE_CONTEXT_LENGTH) : characters.slice(0, QUOTE_CONTEXT_LENGTH);
  const context = kept.join("");
  return side === "start" ? context.trimStart() : context.trimEnd();
}

function snapPoint(node: Node, offset: number, side: Side): number {
  if (!isTextNode(node)) return offset;
  const word = wordRangeInText(node.data, offset);
  if (!word || word.start >= offset || word.end <= offset) return offset;
  return side === "start" ? word.start : word.end;
}

export function snapRangeToWords(range: AbstractRange): { start: number; end: number } | null {
  const start = snapPoint(range.startContainer, range.startOffset, "start");
  const end = snapPoint(range.endContainer, range.endOffset, "end");
  if (start === range.startOffset && end === range.endOffset) return null;
  return { start, end };
}

export function snapSelectionToWords(selection: Selection, container: HTMLElement): boolean {
  if (selection.isCollapsed || selection.rangeCount !== 1) return false;
  const range = selection.getRangeAt(0);
  const { startContainer, endContainer } = range;
  if (!isTextNode(startContainer) || !isTextNode(endContainer)) return false;
  if (!container.contains(startContainer) || !container.contains(endContainer)) return false;
  const snapped = snapRangeToWords(range);
  if (!snapped) return false;
  const backward =
    selection.anchorNode === endContainer &&
    selection.anchorOffset === range.endOffset &&
    selection.focusNode === startContainer &&
    selection.focusOffset === range.startOffset;
  if (backward) selection.setBaseAndExtent(endContainer, snapped.end, startContainer, snapped.start);
  else selection.setBaseAndExtent(startContainer, snapped.start, endContainer, snapped.end);
  return true;
}

export function describePdfSelection(
  selection: Selection,
  container: HTMLElement,
  toPagePoint: ToPagePoint,
  normalize: (text: string) => string,
): PdfTextSelectionInfo | null {
  if (selection.isCollapsed || selection.rangeCount === 0) return null;
  const firstRange = selection.getRangeAt(0);
  const lastRange = selection.getRangeAt(selection.rangeCount - 1);
  const startPage = pageAt(firstRange.startContainer, firstRange.startOffset, "start", container);
  const endPage = pageAt(lastRange.endContainer, lastRange.endOffset, "end", container);
  const pages = [startPage, endPage].filter((page): page is PageAt => page !== null);
  if (pages.length === 0) return null;
  const hits: PageHit[] = [];
  for (const page of pages) {
    if (hits.some((hit) => hit.wrap === page.wrap)) continue;
    hits.push({ ...page, bounds: page.wrap.getBoundingClientRect() });
  }
  const placed: { box: ClientBox; hit: PageHit }[] = [];
  for (let index = 0; index < selection.rangeCount && placed.length < MAX_SELECTION_RECTS; index++) {
    const range = selection.getRangeAt(index);
    try {
      if (!range.intersectsNode(container)) continue;
    } catch {
      continue;
    }
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const hit = hits.find((candidate) => centredIn(candidate.bounds, rect));
      if (!hit) continue;
      placed.push({ box: rect, hit });
      if (placed.length >= MAX_SELECTION_RECTS) break;
    }
  }
  const text = collapseWhitespace(selection.toString(), normalize).slice(0, MAX_SELECTION_CHARS);
  if (placed.length === 0 || !text) return null;
  const rects: SynctexRect[] = [];
  for (const { box, hit } of placed) {
    const rect = clientBoxToPageRect(box, hit.page, hit.wrap, toPagePoint);
    if (rect && rect.width > 0 && rect.height > 0) rects.push(rect);
  }
  if (rects.length === 0) return null;
  const head = placed[0];
  const tail = placed[placed.length - 1];
  const start = toPagePoint(head.hit.wrap, head.hit.page, {
    clientX: head.box.left + 1,
    clientY: head.box.top + head.box.height / 2,
  });
  const end = toPagePoint(tail.hit.wrap, tail.hit.page, {
    clientX: tail.box.right - 1,
    clientY: tail.box.top + tail.box.height / 2,
  });
  if (!start || !end) return null;
  const boxes = placed.map(({ box }) => box);
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  return {
    page: rects[0].page,
    rects,
    text,
    before: quoteContext(firstRange, startPage, "start", normalize),
    after: quoteContext(lastRange, endPage, "end", normalize),
    start,
    end,
    clientRect: { left, top, width: right - left, height: bottom - top },
  };
}

export function readPdfTextSelection(
  container: HTMLElement,
  toPagePoint: ToPagePoint,
  normalize: (text: string) => string,
): PdfTextSelectionInfo | null {
  const selection = document.getSelection();
  if (!selection) return null;
  snapSelectionToWords(selection, container);
  return describePdfSelection(selection, container, toPagePoint, normalize);
}

export function watchRegionSelect(
  container: HTMLElement,
  toPagePoint: ToPagePoint,
  onRegion: (region: PdfRegionSelectionInfo) => void,
): () => void {
  const previousCursor = container.style.cursor;
  const previousUserSelect = container.style.userSelect;
  container.style.cursor = "crosshair";
  container.style.userSelect = "none";
  container.dataset.pdfRegionSelect = "true";
  let drag: {
    page: number;
    wrap: HTMLElement;
    x: number;
    y: number;
    box: HTMLElement;
    pointerId: number;
  } | null = null;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const boxFor = (current: { wrap: HTMLElement; x: number; y: number }, clientX: number, clientY: number) => {
    const bounds = current.wrap.getBoundingClientRect();
    const x = clamp(clientX, bounds.left, bounds.right);
    const y = clamp(clientY, bounds.top, bounds.bottom);
    const left = Math.min(current.x, x);
    const top = Math.min(current.y, y);
    const right = Math.max(current.x, x);
    const bottom = Math.max(current.y, y);
    return { left, top, right, bottom, width: right - left, height: bottom - top, bounds };
  };
  const cancel = () => {
    drag?.box.remove();
    drag = null;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    const wrap = target?.closest?.<HTMLElement>(PAGE_WRAP_SELECTOR);
    if (!wrap || !container.contains(wrap)) return;
    if (target?.closest?.(`.${MARK_BADGE_CLASS}`)) return;
    const page = Number(wrap.dataset.page);
    if (!Number.isInteger(page)) return;
    event.preventDefault();
    cancel();
    const box = document.createElement("div");
    box.className = "pdf-region-selection";
    box.setAttribute("aria-hidden", "true");
    Object.assign(box.style, {
      position: "absolute",
      zIndex: "4",
      pointerEvents: "none",
      border: `1px dashed ${NOTE_COLORS.note.ink}`,
      background: onPage(NOTE_COLORS.note.pin, FADE),
      mixBlendMode: "var(--pdf-mark-blend, multiply)",
    } as Partial<CSSStyleDeclaration>);
    wrap.appendChild(box);
    drag = { page, wrap, x: event.clientX, y: event.clientY, box, pointerId: event.pointerId };
    try {
      container.setPointerCapture?.(event.pointerId);
    } catch {
      return;
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const box = boxFor(drag, event.clientX, event.clientY);
    Object.assign(drag.box.style, {
      left: `${box.left - box.bounds.left}px`,
      top: `${box.top - box.bounds.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    cancel();
    const box = boxFor(current, event.clientX, event.clientY);
    if (box.width < 6 || box.height < 6) return;
    const rect = clientBoxToPageRect(box, current.page, current.wrap, toPagePoint);
    if (!rect) return;
    onRegion({
      page: current.page,
      rect,
      clientRect: { left: box.left, top: box.top, width: box.width, height: box.height },
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && drag) {
      event.stopPropagation();
      cancel();
    }
  };
  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("pointermove", onPointerMove);
  container.addEventListener("pointerup", onPointerUp);
  container.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    cancel();
    container.removeEventListener("pointerdown", onPointerDown);
    container.removeEventListener("pointermove", onPointerMove);
    container.removeEventListener("pointerup", onPointerUp);
    container.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", onKeyDown, true);
    container.style.cursor = previousCursor;
    container.style.userSelect = previousUserSelect;
    delete container.dataset.pdfRegionSelect;
  };
}

export interface PdfAnnotationLayer {
  badgeClass: string;
  paint: typeof paintPdfMarks;
  readSelection: typeof readPdfTextSelection;
  watchRegion: typeof watchRegionSelect;
}

export const pdfAnnotationLayer: PdfAnnotationLayer = {
  badgeClass: MARK_BADGE_CLASS,
  paint: paintPdfMarks,
  readSelection: readPdfTextSelection,
  watchRegion: watchRegionSelect,
};
