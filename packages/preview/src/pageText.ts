import * as pdfjsLib from "pdfjs-dist";
import "pdfjs-dist/web/pdf_viewer.css";
import type { PreviewTranslator } from "./messages";
import type { PdfSearchMatch } from "./pdfSearch";
import { calibratePdfTextLayerWidths } from "./pdfTextLayerGeometry";
import { registerPdfTextSelection } from "./pdfTextSelection";

/** A run of text on a page, the way pdf.js reports it. */
export interface PageTextItem {
  readonly str: string;
  readonly dir: string;
  /** In PDF space: points from the bottom left of the page. */
  readonly transform: number[];
  readonly width: number;
  readonly height: number;
  readonly fontName: string;
  readonly hasEOL: boolean;
}

export interface PageTextContent {
  readonly items: readonly (PageTextItem | { readonly type: string })[];
  readonly styles: Readonly<Record<string, { ascent: number; descent: number; vertical: boolean; fontFamily: string }>>;
  readonly lang: string | null;
}

export interface PageText {
  readonly content: PageTextContent;
  /** The page in points. */
  readonly width: number;
  readonly height: number;
}

export interface PageTextLayer {
  readonly element: HTMLDivElement;
  zoom(scale: number): void;
  /** Marks search matches on the page. */
  mark(matches: readonly { match: PdfSearchMatch; active: boolean }[]): void;
  remove(): void;
}

function setScale(element: HTMLElement, scale: number): void {
  element.style.setProperty("--scale-factor", String(scale));
  element.style.setProperty("--user-unit", "1");
  element.style.setProperty("--total-scale-factor", "calc(var(--scale-factor) * var(--user-unit))");
}

function textNodeOf(element: HTMLElement | undefined): Text | null {
  const node = element?.firstChild;
  return node?.nodeType === Node.TEXT_NODE ? (node as Text) : null;
}

function rectsOf(match: PdfSearchMatch, divs: readonly HTMLElement[]): DOMRect[] {
  const first = textNodeOf(divs[match.startItem]);
  const last = textNodeOf(divs[match.endItem]);
  if (!first || !last) return [];
  const range = document.createRange();
  range.setStart(first, Math.min(first.length, match.startOffset));
  range.setEnd(last, Math.min(last.length, match.endOffset));
  return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
}

/** Lays a page's text over its picture, so it can be selected, copied and searched. */
export async function layPageText(
  { content, width, height }: PageText,
  { page, scale, holder, t }: { page: number; scale: number; holder: HTMLElement; t: PreviewTranslator },
): Promise<PageTextLayer> {
  const element = document.createElement("div");
  element.className = "textLayer select-text";
  setScale(element, scale);
  element.style.width = `calc(var(--total-scale-factor) * ${width}px)`;
  element.style.height = `calc(var(--total-scale-factor) * ${height}px)`;
  const marks = document.createElement("div");
  marks.className = "pointer-events-none absolute inset-0";
  marks.setAttribute("aria-hidden", "true");
  holder.append(marks, element);
  const viewport = {
    scale,
    rotation: 0,
    userUnit: 1,
    rawDims: { pageWidth: width, pageHeight: height, pageX: 0, pageY: 0 },
  };
  const layer = new pdfjsLib.TextLayer({
    textContentSource: content as never,
    container: element,
    viewport: viewport as never,
  });
  let unregister = () => {};
  const remove = () => {
    layer.cancel();
    unregister();
    element.remove();
    marks.remove();
  };
  try {
    await layer.render();
    calibratePdfTextLayerWidths(element, layer.textDivs, content, viewport);
  } catch (error) {
    remove();
    throw error;
  }
  unregister = registerPdfTextSelection(element, page, pdfjsLib.normalizeUnicode, t);
  return {
    element,
    zoom: (next) => setScale(element, next),
    mark(matches) {
      const box = holder.getBoundingClientRect();
      marks.replaceChildren(
        ...matches.flatMap(({ match, active }) =>
          rectsOf(match, layer.textDivs).map((rect) => {
            const mark = document.createElement("div");
            mark.className = active ? "pdf-search-highlight pdf-search-highlight-current" : "pdf-search-highlight";
            Object.assign(mark.style, {
              position: "absolute",
              left: `${(100 * (rect.left - box.left)) / box.width}%`,
              top: `${(100 * (rect.top - box.top)) / box.height}%`,
              width: `${(100 * rect.width) / box.width}%`,
              height: `${(100 * rect.height) / box.height}%`,
              borderRadius: "2px",
              background: active ? "rgba(245, 158, 11, 0.56)" : "rgba(250, 204, 21, 0.32)",
              boxShadow: active ? "0 0 0 1px rgba(180, 83, 9, 0.82)" : "none",
            } satisfies Partial<CSSStyleDeclaration>);
            return mark;
          }),
        ),
      );
    },
    remove,
  };
}
