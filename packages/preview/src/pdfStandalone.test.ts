// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => {
  const state = {
    document: null as unknown,
    getDocument: vi.fn(),
    workers: [] as { destroy: () => void }[],
  };
  class PDFWorker {
    promise = Promise.resolve();
    destroy = vi.fn();
    constructor() {
      state.workers.push(this);
    }
  }
  state.getDocument.mockImplementation(() => ({ promise: Promise.resolve(state.document), destroy: vi.fn(async () => {}) }));
  return { state, PDFWorker, installMainThread: vi.fn(async () => {}) };
});

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  PDFWorker: pdf.PDFWorker,
  getDocument: pdf.state.getDocument,
}));
vi.mock("./pdf.worker?worker&url", () => ({ default: "pdf.worker.js" }));
vi.mock("./mainThreadWorker", () => ({ installMainThreadPdfWorker: pdf.installMainThread }));

let openStandalonePdf: typeof import("./pdfStandalone").openStandalonePdf;
let runtime: typeof import("./pdfWorkerRuntime");

const viewport = { width: 600, height: 800, convertToViewportPoint: (x: number, y: number) => [x, 800 - y] };

function page(text: () => Promise<unknown>) {
  return {
    getTextContent: vi.fn(text),
    getViewport: vi.fn(() => viewport),
  };
}

const content = {
  items: [{ str: "Hello", transform: [10, 0, 0, 10, 72, 700], width: 30, height: 10, fontName: "f", hasEOL: true }],
  styles: { f: { ascent: 0.8 } },
};

beforeEach(async () => {
  vi.resetModules();
  ({ openStandalonePdf } = await import("./pdfStandalone"));
  runtime = await import("./pdfWorkerRuntime");
  pdf.state.getDocument.mockClear();
  pdf.state.workers = [];
  pdf.installMainThread.mockClear();
});

describe("openStandalonePdf", () => {
  it("reads each page's text once and answers nothing outside the document", async () => {
    const first = page(async () => content);
    pdf.state.document = { numPages: 1, getPage: vi.fn(async () => first) };
    const standalone = await openStandalonePdf(new Uint8Array([1]));
    const runs = await standalone.pageText(1);
    expect(runs).toEqual([{ str: "Hello", x: 72, top: 92, width: 30, height: 10, hasEOL: true }]);
    expect(await standalone.pageText(1)).toBe(runs);
    expect(first.getTextContent).toHaveBeenCalledOnce();
    expect(first.getTextContent).toHaveBeenCalledWith({ includeMarkedContent: true, disableNormalization: true });
    expect(await standalone.pageText(2)).toBeNull();
    expect(await standalone.pageSize(1)).toEqual({ width: 600, height: 800 });
    expect(await standalone.pageSize(0)).toBeNull();
  });

  it("draws a clip of a page the same way the viewer on screen does", async () => {
    const drawImage = vi.fn();
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    try {
      const render = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
      const getViewport = vi.fn((params: Record<string, number>) => params);
      pdf.state.document = { numPages: 1, getPage: vi.fn(async () => ({ getViewport, render })) };
      const standalone = await openStandalonePdf(new Uint8Array([1]));
      const canvas = document.createElement("canvas");
      await expect(standalone.renderClip(1, { page: 1, x: 10, y: 20, width: 100, height: 30 }, canvas, 1.5, 2)).resolves.toBe(true);
      expect(getViewport).toHaveBeenCalledWith({ scale: 3, rotation: 0, offsetX: -30, offsetY: -60 });
      expect([canvas.width, canvas.height]).toEqual([300, 90]);
      expect([canvas.style.width, canvas.style.height]).toEqual(["150px", "45px"]);
      expect(drawImage).toHaveBeenCalled();
    } finally {
      getContext.mockRestore();
    }
  });

  it("answers null for a page whose text fails, and nothing once destroyed", async () => {
    pdf.state.document = { numPages: 2, getPage: vi.fn(async () => page(async () => Promise.reject(new Error("bad page")))) };
    const standalone = await openStandalonePdf(new Uint8Array([1]));
    expect(await standalone.pageText(1)).toBeNull();
    standalone.destroy();
    standalone.destroy();
    expect(await standalone.pageText(2)).toBeNull();
    expect(await standalone.pageSize(2)).toBeNull();
    const canvas = document.createElement("canvas");
    expect(await standalone.renderClip(2, { page: 2, x: 0, y: 0, width: 10, height: 10 }, canvas, 1, 1)).toBe(false);
  });

  it("opens the document on the main thread when the worker can't load it", async () => {
    const failed = { destroy: vi.fn(async () => Promise.reject(new Error("already gone"))) };
    pdf.state.getDocument.mockImplementationOnce(() => ({ ...failed, promise: Promise.reject(new Error("worker died")) }));
    pdf.state.document = { numPages: 3, getPage: vi.fn() };
    const standalone = await openStandalonePdf(new Uint8Array([1]));
    expect(standalone.numPages).toBe(3);
    expect(pdf.state.getDocument).toHaveBeenCalledTimes(2);
    expect(failed.destroy).toHaveBeenCalledOnce();
    expect(pdf.state.workers).toHaveLength(2);
    await vi.waitFor(() => expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce());
    expect(pdf.state.workers[1].destroy).not.toHaveBeenCalled();
    expect(pdf.installMainThread).toHaveBeenCalledOnce();
  });

  it("answers nothing for a page the document can't open", async () => {
    pdf.state.document = { numPages: 1, getPage: vi.fn(async () => Promise.reject(new Error("broken page"))) };
    const standalone = await openStandalonePdf(new Uint8Array([1]));
    expect(await standalone.pageSize(1)).toBeNull();
    const canvas = document.createElement("canvas");
    expect(await standalone.renderClip(1, { page: 1, x: 0, y: 0, width: 10, height: 10 }, canvas, 1, 1)).toBe(false);
  });

  it("reports a clip that failed to draw, or that finished after the document closed", async () => {
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    try {
      let finish: () => void = () => {};
      const render = vi
        .fn()
        .mockImplementationOnce(() => ({ promise: Promise.reject(new Error("cancelled")), cancel: vi.fn() }))
        .mockImplementationOnce(() => ({ promise: new Promise<void>((resolve) => (finish = resolve)), cancel: vi.fn() }));
      const getViewport = (params: Record<string, number>) => params;
      pdf.state.document = { numPages: 1, getPage: vi.fn(async () => ({ getViewport, render })) };
      const standalone = await openStandalonePdf(new Uint8Array([1]));
      const rect = { page: 1, x: 0, y: 0, width: 10, height: 10 };
      await expect(standalone.renderClip(1, rect, document.createElement("canvas"), 1, 1)).resolves.toBe(false);
      const late = document.createElement("canvas");
      const drawing = standalone.renderClip(1, rect, late, 1, 2);
      await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
      standalone.destroy();
      finish();
      await expect(drawing).resolves.toBe(false);
      expect(late.style.width).toBe("");
    } finally {
      getContext.mockRestore();
    }
  });

  it("closes quietly even when its loading task fails to, and keeps the worker for the next document", async () => {
    const destroy = vi.fn(async () => Promise.reject(new Error("worker gone")));
    pdf.state.document = { numPages: 1, getPage: vi.fn() };
    pdf.state.getDocument.mockImplementationOnce(() => ({ promise: Promise.resolve(pdf.state.document), destroy }));
    const standalone = await openStandalonePdf(new Uint8Array([1]));
    standalone.destroy();
    expect(destroy).toHaveBeenCalledOnce();
    const next = await openStandalonePdf(new Uint8Array([2]));
    expect(pdf.state.workers).toHaveLength(1);
    next.destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.hasSharedPdfWorker()).toBe(true);
    expect(pdf.state.workers[0].destroy).not.toHaveBeenCalled();
    runtime.disposeIdlePdfWorker();
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();
  });
});
