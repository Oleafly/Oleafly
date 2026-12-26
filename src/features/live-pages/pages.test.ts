// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveFrame, LivePageInfo, LiveRaster } from "./frame";
import { LivePages, pagesAfter } from "./pages";

const put = vi.fn();

beforeEach(() => {
  put.mockClear();
  vi.stubGlobal(
    "ImageData",
    class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ putImageData: put } as never);
});

const raster = (index: number, at: [number, number] | null = null): LiveRaster => ({
  index,
  at,
  width: 2,
  height: 1,
  pixels: new Uint8ClampedArray(8),
});
const frame = (part: Partial<LiveFrame>): LiveFrame => ({
  published: true,
  pageCount: 3,
  changed: [],
  pages: [],
  rasters: [],
  aborted: null,
  tailPending: false,
  rerun: null,
  problems: null,
  texMs: 0,
  ...part,
});

describe("LivePages", () => {
  it("draws a whole page, then patches the same canvas", () => {
    const pages = new LivePages();
    pages.apply(frame({ changed: [1], rasters: [raster(1)] }), 2);
    const canvas = pages.canvasOf(1);
    expect(canvas?.width).toBe(2);
    pages.apply(frame({ changed: [1], rasters: [raster(1, [5, 6])] }), 2);
    expect(pages.canvasOf(1)).toBe(canvas);
    expect(put).toHaveBeenLastCalledWith(expect.anything(), 5, 6);
  });

  it("asks for a page again when a patch has nothing to land on", () => {
    const pages = new LivePages();
    pages.draw([raster(0)], 1);
    pages.draw([raster(0, [0, 0])], 2);
    expect(pages.canvasOf(0)).toBeNull();
    expect(pages.missing(0, 1, 2)).toEqual([0, 1]);
  });

  it("forgets pages that changed out of view or left the document", () => {
    const pages = new LivePages();
    pages.draw([raster(0), raster(1), raster(2)], 1);
    pages.apply(frame({ pageCount: 2, changed: [0] }), 1);
    expect([0, 1, 2].map((index) => pages.canvasOf(index) !== null)).toEqual([false, true, false]);
  });

  it("keeps what it has when a run gives up", () => {
    const pages = new LivePages();
    pages.draw([raster(0)], 1);
    pages.apply(frame({ published: false, pageCount: 0, changed: [0] }), 1);
    expect(pages.canvasOf(0)).not.toBeNull();
  });

  it("tells the page that shows it, and stops when that goes", () => {
    const pages = new LivePages();
    const changed = vi.fn();
    const stop = pages.watch(0, changed);
    pages.draw([raster(0)], 1);
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    pages.clear();
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe("pagesAfter", () => {
  const info = (index: number, height = 10): LivePageInfo => ({ index, width: 5, height, links: [], destinations: [] });

  it("changes only the pages a frame names, and drops the ones past its end", () => {
    const pages = [info(0), info(1), info(2)];
    expect(pagesAfter(pages, frame({ pageCount: 2, pages: [info(1, 20)] })).map(({ height }) => height)).toEqual([10, 20]);
  });

  it("returns the same list when nothing about it changed", () => {
    const pages = [info(0)];
    expect(pagesAfter(pages, frame({ pageCount: 1 }))).toBe(pages);
    expect(pagesAfter(pages, frame({ published: false, pageCount: 0 }))).toBe(pages);
  });
});
