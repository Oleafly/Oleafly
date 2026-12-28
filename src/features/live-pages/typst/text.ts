import type { PageTextContent, PageTextItem } from "@oleafly/preview/pageText";
import type { SearchableDocument } from "@oleafly/preview/pdfSearch";
import type { PdfOutlineItem } from "@oleafly/preview";
import type { LiveLink } from "../frame";
import type { LiveOutline, LivePageText } from "../text";
import type { TypstOutlineItem } from "./backend";

/** The share of the font size above the baseline that the text layer assumes. */
const ASCENT = 0.8;
const FONT = "typst";
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

const TAG = /<(span|a) class="typst-content-(text|link|fallback typst-content-fallback-rb2)"([^>]*)>(?:([^<]*)<)?/g;
const NUMBERS = /(font-size|left|top|width|height): calc\(var\(--data-text-(?:width|height)\) \* (-?[\d.]+)\)/g;
const LOCATION = /handleTypstLocation\(this, (\d+), (-?[\d.]+), (-?[\d.]+)\)/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });
}

function numbersOf(attributes: string): Record<string, number> {
  return Object.fromEntries([...attributes.matchAll(NUMBERS)].map(([, name, value]) => [name, Number(value)]));
}

interface Run {
  readonly str: string;
  readonly left: number;
  readonly top: number;
  readonly size: number;
  readonly matrix: readonly number[] | null;
  width: number;
}

function linkOf(attributes: string): LiveLink | null {
  const { left = 0, top = 0, width = 0, height = 0 } = numbersOf(attributes);
  const box = { left, top, right: left + width, bottom: top + height };
  const location = LOCATION.exec(attributes);
  if (location) {
    const [, page, , y] = location;
    return { ...box, uri: null, destination: `${page} ${y}`, spot: { page: Number(page) - 1, y: Number(y) } };
  }
  const uri = /href="([^"]*)"/.exec(attributes)?.[1];
  return uri && uri !== "#" ? { ...box, uri: decode(uri), destination: null } : null;
}

/**
 * Reads a page's words and links from the renderer's markup. That is laid out
 * for a browser, with a filler after each run that starts where the run ends.
 */
export function readSemantics(html: string, page: { width: number; height: number }): LivePageText {
  const runs: Run[] = [];
  const links: LiveLink[] = [];
  let last: Run | null = null;
  for (const [, , kind, attributes = "", text = ""] of html.matchAll(TAG)) {
    if (kind === "link") {
      const link = linkOf(attributes);
      if (link) links.push(link);
      continue;
    }
    const { left = 0, top = 0, "font-size": size = 0 } = numbersOf(attributes);
    if (kind !== "text") {
      if (last && last.width === 0) last.width = Math.max(0, left - last.left);
      last = null;
      continue;
    }
    const matrix = /data-matrix="([^"]*)"/.exec(attributes)?.[1]?.split(",").map(Number) ?? null;
    // A turned run gives its font size in another unit.
    const turnedSize = Number(/font-size: ([\d.]+)px/.exec(attributes)?.[1] ?? 0);
    last = { str: decode(text), left, top, size: size || turnedSize, matrix, width: 0 };
    if (last.str) runs.push(last);
  }
  const items = runs.map((run, index): PageTextItem => {
    const [a = 1, b = 0] = run.matrix ?? [];
    const angle = Math.atan2(b, a);
    const rise = ASCENT * run.size;
    const next = runs[index + 1];
    const down = next ? next.top + next.size - (run.top + run.size) : 0;
    return {
      str: run.str,
      dir: RIGHT_TO_LEFT.test(run.str) ? "rtl" : "ltr",
      transform: [
        run.size * Math.cos(angle),
        -run.size * Math.sin(angle),
        run.size * Math.sin(angle),
        run.size * Math.cos(angle),
        run.left - rise * Math.sin(angle),
        page.height - (run.top + rise * Math.cos(angle)),
      ],
      // Without a filler the width is a guess from the font size.
      width: run.width || run.str.length * run.size * 0.5,
      height: run.size,
      fontName: FONT,
      hasEOL: !next || Math.abs(down) > run.size * 0.6,
    };
  });
  const content: PageTextContent = {
    items,
    styles: { [FONT]: { ascent: ASCENT, descent: ASCENT - 1, vertical: false, fontFamily: "sans-serif" } },
    lang: null,
  };
  return { content, width: page.width, height: page.height, links };
}

export function outlineOf(items: readonly TypstOutlineItem[]): LiveOutline {
  const places = new Map<string, { page: number; y: number }>();
  const read = (list: readonly TypstOutlineItem[], path: string): PdfOutlineItem[] =>
    list.map(({ title, position, children }, index) => {
      const id = `${path}-${index}`;
      if (position) places.set(id, { page: position.page_no - 1, y: position.y });
      return { id, title, external: false, children: read(children, id) };
    });
  return { items: read(items, "live-outline"), placeOf: async (id) => places.get(id) ?? null };
}

/** The document's words for a search, read page by page. */
export function searchable(pages: number, read: (page: number) => Promise<LivePageText>): SearchableDocument {
  return {
    numPages: pages,
    getPage: async (number) => ({
      getTextContent: async () => (await read(number - 1)).content,
      cleanup: () => undefined,
    }),
  };
}
