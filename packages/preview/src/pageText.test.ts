// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageText } from "./pageText";

const pdfjs = vi.hoisted(() => ({ fails: false, cancelled: 0 }));
vi.mock("pdfjs-dist/web/pdf_viewer.css", () => ({}));
vi.mock("pdfjs-dist", () => ({
  normalizeUnicode: (text: string) => text.normalize("NFKC"),
  TextLayer: class {
    readonly textDivs: HTMLElement[] = [];
    constructor(private readonly options: { textContentSource: { items: { str?: string }[] }; container: HTMLElement }) {}
    async render() {
      if (pdfjs.fails) throw new Error("no text");
      for (const { str } of this.options.textContentSource.items) {
        if (str === undefined) continue;
        const run = document.createElement("span");
        if (str) run.textContent = str;
        this.options.container.append(run);
        this.textDivs.push(run);
      }
    }
    cancel() {
      pdfjs.cancelled += 1;
    }
  },
}));

import { layPageText } from "./pageText";

const run = (str: string) => ({ str, dir: "ltr", transform: [10, 0, 0, 10, 0, 0], width: 50, height: 10, fontName: "f", hasEOL: false });
const words = (...strs: string[]): PageText => ({ content: { items: strs.map(run), styles: {}, lang: null }, width: 600, height: 800 });
const t = (key: string, params?: Record<string, unknown>) => `${key} ${JSON.stringify(params ?? {})}`;
const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height }) as DOMRect;

let holder: HTMLElement;
let ranges: [string, number, string, number][];

beforeEach(() => {
  pdfjs.fails = false;
  pdfjs.cancelled = 0;
  ranges = [];
  holder = document.createElement("div");
  document.body.append(holder);
  holder.getBoundingClientRect = () => rect(100, 50, 200, 400);
  Range.prototype.getClientRects = function (this: Range) {
    ranges.push([this.startContainer.textContent ?? "", this.startOffset, this.endContainer.textContent ?? "", this.endOffset]);
    return [rect(120, 90, 50, 20), rect(120, 90, 0, 20)] as unknown as DOMRectList;
  };
});
afterEach(() => {
  holder.remove();
  Reflect.deleteProperty(Range.prototype, "getClientRects");
});

describe("the words over a picture of a page", () => {
  it("fill the page at the size it is shown, and follow the zoom", async () => {
    const layer = await layPageText(words("Hello", "world"), { page: 3, scale: 1.5, holder, t: t as never });
    expect(holder.lastElementChild).toBe(layer.element);
    expect(layer.element.textContent).toBe("Helloworld");
    expect(layer.element.getAttribute("aria-label")).toBe('a11y.textLayer {"page":3}');
    expect(layer.element.style.width).toBe("calc(var(--total-scale-factor) * 600px)");
    expect(layer.element.style.getPropertyValue("--scale-factor")).toBe("1.5");
    layer.zoom(2);
    expect(layer.element.style.getPropertyValue("--scale-factor")).toBe("2");
  });

  it("show each match in place, as a share of the page, and the current one stronger", async () => {
    const layer = await layPageText(words("Hello", "world"), { page: 1, scale: 1, holder, t: t as never });
    const match = { pageNumber: 1, startItem: 0, startOffset: 2, endItem: 1, endOffset: 99 };
    layer.mark([
      { match, active: false },
      { match: { ...match, startItem: 1, startOffset: 0 }, active: true },
    ]);
    expect(ranges).toEqual([
      ["Hello", 2, "world", 5],
      ["world", 0, "world", 5],
    ]);
    const marks = [...holder.querySelectorAll<HTMLElement>(".pdf-search-highlight")];
    expect(marks.map((mark) => mark.classList.contains("pdf-search-highlight-current"))).toEqual([false, true]);
    expect(marks[0]?.style).toMatchObject({ left: "10%", top: "10%", width: "25%", height: "5%" });
    expect(marks[0]?.parentElement?.getAttribute("aria-hidden")).toBe("true");
    layer.mark([]);
    expect(holder.querySelector(".pdf-search-highlight")).toBeNull();
  });

  it("skip a match in a run that has no text", async () => {
    const layer = await layPageText(words("Hello", ""), { page: 1, scale: 1, holder, t: t as never });
    layer.mark([{ match: { pageNumber: 1, startItem: 0, startOffset: 0, endItem: 1, endOffset: 0 }, active: true }]);
    layer.mark([{ match: { pageNumber: 1, startItem: 7, startOffset: 0, endItem: 7, endOffset: 1 }, active: true }]);
    expect(ranges).toEqual([]);
    expect(holder.querySelector(".pdf-search-highlight")).toBeNull();
  });

  it("are copied the way they read, and leave nothing behind when they go", async () => {
    const layer = await layPageText(words("ﬁne"), { page: 1, scale: 1, holder, t: t as never });
    document.getSelection()?.selectAllChildren(layer.element.firstElementChild as Element);
    const setData = vi.fn();
    const copy = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), { clipboardData: { setData } });
    layer.element.dispatchEvent(copy);
    expect(setData).toHaveBeenCalledExactlyOnceWith("text/plain", "fine");
    layer.remove();
    expect(holder.childElementCount).toBe(0);
    expect(pdfjs.cancelled).toBe(1);
  });

  it("leave the page clean when they can't be laid", async () => {
    pdfjs.fails = true;
    await expect(layPageText(words("a"), { page: 1, scale: 1, holder, t: t as never })).rejects.toThrow("no text");
    expect(holder.childElementCount).toBe(0);
  });
});
