// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Stands in for the WebAssembly renderer: a document is a list of pages, each with a look, a size and its SVG. */
interface FakePage {
  look: string;
  width: number;
  height: number;
  body: string;
}
const wasm = vi.hoisted(() => ({
  pages: [] as FakePage[],
  init: vi.fn(async (_from: { module_or_path: string }) => undefined),
  calls: [] as string[],
  drawn: [] as Record<string, unknown>[],
  freed: 0,
  breaks: false,
}));
const fake = vi.hoisted(() => () => {
  class RenderPageImageOptions {
    page_off = 0;
    pixel_per_pt = 0;
    background_color = "";
    cache_key: string | undefined;
    data_selection: number | undefined;
  }
  class TypstRendererBuilder {
    async build() {
      return {
        create_session: () => ({
          get pages_info() {
            return {
              page_count: wasm.pages.length,
              page: (index: number) => ({ width_pt: wasm.pages[index]?.width, height_pt: wasm.pages[index]?.height, free: () => (wasm.freed += 1) }),
              free: () => (wasm.freed += 1),
            };
          },
          render_in_window: (_left: number, top: number, _right: number, bottom: number) => {
            if (bottom < 0) return "<svg><defs></defs></svg>";
            let above = 0;
            for (const page of wasm.pages) {
              if (above + page.height > top) {
                wasm.calls.push(`svg ${page.look}`);
                return `<svg><defs><path id="gA" class="outline_glyph" d="M 0 0 Z "/></defs><g class="typst-page" transform="translate(0, ${above})">${page.body}</g></svg>`;
              }
              above += page.height;
            }
            return "";
          },
          free: () => wasm.calls.push("closed"),
        }),
        reset: () => wasm.calls.push("reset"),
        manipulate_data: (_session: object, action: string, bytes: Uint8Array) => wasm.calls.push(`${action} ${[...bytes].join(" ")}`),
        render_page_to_canvas: async (_session: object, context: object | undefined, options: RenderPageImageOptions) => {
          if (wasm.breaks) throw new Error("unreachable");
          const page = wasm.pages[options.page_off];
          wasm.drawn.push({ ...options, onCanvas: context !== undefined });
          return { cacheKey: page?.look, htmlSemantics: options.data_selection === 8 ? [`<span>${page?.look}</span>`] : undefined };
        },
      };
    }
  }
  return { default: wasm.init, TypstRendererBuilder, RenderPageImageOptions };
});
vi.mock("typst-renderer-0.13", fake);
vi.mock("typst-renderer-0.14", fake);
vi.mock("typst-renderer-0.15", fake);
vi.mock("typst-renderer-0.13/wasm?url", () => ({ default: "/0.13.wasm" }));
vi.mock("typst-renderer-0.14/wasm?url", () => ({ default: "/0.14.wasm" }));
vi.mock("typst-renderer-0.15/wasm?url", () => ({ default: "/0.15.wasm" }));
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", () => ({ logError }));

import { rendererFor, TypstPages } from "./renderer";

const PLAIN = '<g class="typst-text" fill="#111"><use href="#gA"/></g>';
const OUTLINED = '<g class="typst-text" stroke-width="45" stroke="#284967"><use x="0" y="0" href="#gA"/></g>';
const TILING = '<path fill="url(#p1)" d="M 0 0"/>';
const GRADIENT = '<path fill="url(#g1)" d="M 0 0"/>';
const SVG_FIGURE = '<image href="data:image/svg+xml;base64,AA" width="10" height="10"/>';
const photo = (width: number, height: number) => `<image href="data:image/png;base64,AA" width="${width}" height="${height}"/>`;

const page = (look: string, body = PLAIN, width = 100, height = 200): FakePage => ({ look, width, height, body });

let picture: { width: number; height: number; fails: boolean };

function canvas() {
  const context = {
    canvas: { width: 200, height: 400 },
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    stroke: vi.fn(),
  };
  return { context, element: { getContext: () => context } as unknown as HTMLCanvasElement };
}

async function open(tinymist = "0.15.8", ...pages: FakePage[]) {
  wasm.pages = pages;
  const document = await TypstPages.open(tinymist);
  await document.merge([{ fresh: true, bytes: Uint8Array.from([1]) }]);
  wasm.calls = [];
  return document;
}

beforeEach(() => {
  vi.clearAllMocks();
  wasm.pages = [];
  wasm.calls = [];
  wasm.drawn = [];
  wasm.freed = 0;
  wasm.breaks = false;
  picture = { width: 100, height: 100, fails: false };
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      get naturalWidth() {
        return picture.width;
      }
      get naturalHeight() {
        return picture.height;
      }
      async decode() {
        if (picture.fails) throw new Error("can't be decoded");
      }
    },
  );
  URL.createObjectURL = vi.fn(() => "blob:page");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the renderer for a Tinymist version", () => {
  it("is the one that Tinymist was built with", async () => {
    expect(["0.13.30", "0.14.20", "0.15.8", "0.12.22", "0.16.0"].map(rendererFor)).toEqual(["0.13", "0.14", "0.15", null, null]);
    await expect(TypstPages.open("0.12.22")).rejects.toThrow("Tinymist 0.12.22");
  });

  it("loads once, and again after a download that failed", async () => {
    wasm.init.mockRejectedValueOnce(new Error("offline"));
    await expect(TypstPages.open("0.13.30")).rejects.toThrow("offline");
    await TypstPages.open("0.13.30");
    await TypstPages.open("0.13.30");
    expect(wasm.init.mock.calls).toEqual([[{ module_or_path: "/0.13.wasm" }], [{ module_or_path: "/0.13.wasm" }]]);
  });
});

describe("the pages of a live Typst document", () => {
  it("start over with a whole document, take changes after it, and tell their sizes", async () => {
    wasm.pages = [page("a"), page("b", PLAIN, 300, 150)];
    const document = await TypstPages.open("0.15.8");
    const sizes = await document.merge([
      { fresh: true, bytes: Uint8Array.from([1, 2]) },
      { fresh: false, bytes: Uint8Array.from([3]) },
    ]);
    expect(wasm.calls).toEqual(["reset", "merge 1 2", "merge 3"]);
    expect(sizes).toEqual([
      { width: 100, height: 200 },
      { width: 300, height: 150 },
    ]);
    expect(wasm.freed).toBe(3);
  });

  it("are drawn on white at the size asked for, and left alone while they look the same", async () => {
    const document = await open("0.15.8", page("a"), page("b"));
    const { element, context } = canvas();
    expect(await document.draw(1, element, 2)).toBe("b");
    expect(wasm.drawn[0]).toMatchObject({ page_off: 1, pixel_per_pt: 2, background_color: "#ffffff", onCanvas: true });
    expect(wasm.calls).toEqual(["svg b"]);
    expect(await document.draw(1, element, 2, "b")).toBe("b");
    expect(wasm.drawn[1]).toMatchObject({ cache_key: "b" });
    expect(wasm.calls).toEqual(["svg b"]);
    expect(context.stroke).not.toHaveBeenCalled();
    expect(context.drawImage).not.toHaveBeenCalled();
  });

  it("get the outlines of letters on top, in the place of their own page", async () => {
    const document = await open("0.15.8", page("a"), page("b", OUTLINED));
    const { element, context } = canvas();
    await document.draw(1, element, 2);
    expect(context.stroke).toHaveBeenCalledOnce();
    expect(context.setTransform.mock.calls[0]).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it("are drawn from a picture where the canvas gets a tiling wrong", async () => {
    const document = await open("0.15.8", page("a", TILING));
    const { element, context } = canvas();
    await document.draw(0, element, 2);
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 200, 400);
    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 200, 400);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:page");
  });

  it("need a picture for a gradient only with the renderers that paint it black", async () => {
    for (const [tinymist, times] of [["0.14.20", 1], ["0.15.8", 0]] as const) {
      const document = await open(tinymist, page("a", GRADIENT));
      const { element, context } = canvas();
      await document.draw(0, element, 1);
      expect(context.drawImage).toHaveBeenCalledTimes(times);
    }
  });

  it("need a picture for an image that is stretched, not for one that is only resized", async () => {
    picture = { width: 400, height: 200, fails: false };
    const document = await open("0.15.8", page("a", photo(40, 20)), page("b", photo(40, 40)));
    const resized = canvas();
    await document.draw(0, resized.element, 1);
    expect(resized.context.drawImage).not.toHaveBeenCalled();
    const stretched = canvas();
    await document.draw(1, stretched.element, 1);
    expect(stretched.context.drawImage).toHaveBeenCalledOnce();
  });

  it("stay as the canvas has them when the picture can't be read", async () => {
    const document = await open("0.15.8", page("a", TILING));
    picture.fails = true;
    const { element, context } = canvas();
    expect(await document.draw(0, element, 1)).toBe("a");
    expect(context.drawImage).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledExactlyOnceWith("draw a live page from its picture", expect.any(Error));
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
  });

  it("wait for a pause in typing when a sharper figure takes long, and then get it", async () => {
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    const document = await open("0.15.8", page("a", SVG_FIGURE));
    const { element, context } = canvas();
    await document.draw(0, element, 1);
    expect(context.drawImage).toHaveBeenCalledOnce();
    wasm.pages = [page("a2", SVG_FIGURE)];
    await document.draw(0, element, 1, "a");
    expect(context.drawImage).toHaveBeenCalledOnce();
    expect(await document.needsMore(0, "a2")).toBe(true);
    await document.draw(0, element, 1, undefined, true);
    expect(context.drawImage).toHaveBeenCalledTimes(2);
    expect(await document.needsMore(0, "a2")).toBe(false);
  });

  it("are looked at once more after typing, for outlines they didn't have before", async () => {
    const document = await open("0.15.8", page("a"));
    const { element } = canvas();
    expect(await document.needsMore(0, "a")).toBe(false);
    await document.draw(0, element, 1);
    wasm.pages = [page("a2")];
    expect(await document.needsMore(0, "a2")).toBe(false);
    wasm.calls = [];
    expect(await document.needsMore(0, "a2")).toBe(false);
    expect(wasm.calls).toEqual([]);
    wasm.pages = [page("a3", OUTLINED)];
    expect(await document.needsMore(0, "a3")).toBe(true);
  });

  it("give their words without being drawn", async () => {
    const document = await open("0.15.8", page("a"), page("b"));
    expect(await document.semantics(1)).toEqual({ key: "b", html: "<span>b</span>" });
    expect(wasm.drawn[0]).toMatchObject({ page_off: 1, data_selection: 8, onCanvas: false });
  });

  it("go on after a page that couldn't be drawn, and end once they are closed", async () => {
    const document = await open("0.15.8", page("a"));
    wasm.breaks = true;
    await expect(document.semantics(0)).rejects.toThrow("unreachable");
    wasm.breaks = false;
    expect((await document.semantics(0)).key).toBe("a");
    document.close();
    await expect(document.semantics(0)).rejects.toThrow("closed");
    document.close();
    expect(wasm.calls).toEqual(["closed"]);
  });
});
