import { describe, expect, it } from "vitest";
import { outlineOf, readSemantics, searchable } from "./text";

const at = (name: string, axis: "width" | "height", value: number) => `${name}: calc(var(--data-text-${axis}) * ${value.toFixed(5)})`;
const run = (text: string, left: number, top: number, size: number, more = "") =>
  `<span class="typst-content-text" data-text-id="0"${more} style="${at("font-size", "height", size)}; ${at("line-height", "height", size)}; ${at("left", "width", left)}; ${at("top", "height", top)}; transform: scaleX(0.9)">${text}</span>`;
const filler = (kind: string, left: number, top: number) =>
  `<span class="typst-content-fallback typst-content-fallback-${kind}" style="${at("left", "width", left)}; ${at("top", "height", top)}; ${at("width", "width", 10)}; ${at("height", "height", 10)};"></span>`;
const PAGE = { width: 300, height: 200 };

type Item = { str: string; width: number; height: number; transform: number[]; hasEOL: boolean; dir: string };
const itemsOf = (html: string) => readSemantics(html, PAGE).content.items as unknown as Item[];

describe("the words of a Typst page", () => {
  it("places each run where it is drawn, as wide as its filler says", () => {
    const [first, second] = itemsOf(
      `<span class="typst-content-group">${filler("whole", 0, 0)}${run("Hello ", 20, 40, 11)}${filler("rb1", 20, 51)}${filler("rb2", 47, 40)}${run("bold", 47, 40, 11)}${filler("rb2", 69, 40)}</span>`,
    );
    expect(first).toMatchObject({ str: "Hello ", width: 27, height: 11, hasEOL: false, dir: "ltr" });
    expect(first?.transform.map((value) => Math.round(value * 100) / 100 + 0)).toEqual([11, 0, 0, 11, 20, 151.2]);
    expect(second).toMatchObject({ str: "bold", width: 22, hasEOL: true });
  });

  it("ends a line where the next run is lower, and not at a subscript", () => {
    const items = itemsOf(`${run("x", 20, 40, 11)}${run("i", 26, 45, 7.7)}${run("next line", 20, 54, 11)}`);
    expect(items.map(({ hasEOL }) => hasEOL)).toEqual([false, true, true]);
  });

  it("reads escaped, right-to-left and turned text", () => {
    const turned = run("up", 24, 54, 10, ' data-matrix="0,1,-1,0"');
    const items = itemsOf(`${run("a &lt; b &amp; &#x201c;c&#8221;", 0, 0, 10)}${run("فارسی", 10, 20, 10)}${turned}`);
    expect(items[0]?.str).toBe("a < b & “c”");
    expect(items[1]?.dir).toBe("rtl");
    expect(items[2]?.transform.map((value) => Math.round(value) + 0)).toEqual([0, -10, 10, 0, 16, 146]);
  });

  it("knows links to the web and to places in the document", () => {
    const box = `${at("left", "width", 10)}; ${at("top", "height", 20)};  ${at("width", "width", 30)}; ${at("height", "height", 5)};`;
    const { links } = readSemantics(
      `<a class="typst-content-link" href="https://typst.app/?a=1&amp;b=2" style="font-size: 0px; ${box}"></a>` +
        `<a class="typst-content-link" href="#" onclick="handleTypstLocation(this, 3, 23.8, 40.5); return false" style="font-size: 0px; ${box}"></a>`,
      PAGE,
    );
    expect(links).toEqual([
      { left: 10, top: 20, right: 40, bottom: 25, uri: "https://typst.app/?a=1&b=2", destination: null },
      { left: 10, top: 20, right: 40, bottom: 25, uri: null, destination: "3 40.5", spot: { page: 2, y: 40.5 } },
    ]);
  });

  it("can be searched like a PDF", async () => {
    const pages = ["first page", "second page"].map((text) => readSemantics(run(text, 0, 0, 10), PAGE));
    const document = searchable(pages.length, async (page) => {
      const text = pages[page];
      if (!text) throw new Error("no page");
      return text;
    });
    const { searchPdfDocument } = await import("@oleafly/preview/pdfSearch");
    const found = await searchPdfDocument(document, "PAGE", new AbortController().signal);
    expect(found.map(({ pageNumber, startOffset }) => [pageNumber, startOffset])).toEqual([
      [1, 6],
      [2, 7],
    ]);
  });
});

describe("the outline of a Typst document", () => {
  it("keeps the levels and leads to each heading", async () => {
    const outline = outlineOf([
      {
        title: "One",
        position: { page_no: 1, x: 20, y: 30 },
        children: [{ title: "Two", position: { page_no: 4, x: 20, y: 90 }, children: [] }],
      },
      { title: "Hidden", position: null, children: [] },
    ]);
    expect(outline.items.map(({ title, children }) => [title, children.map((child) => child.title)])).toEqual([
      ["One", ["Two"]],
      ["Hidden", []],
    ]);
    expect(await outline.placeOf(outline.items[0]?.children[0]?.id ?? "")).toEqual({ page: 3, y: 90 });
    expect(await outline.placeOf(outline.items[1]?.id ?? "")).toBeNull();
  });
});
