// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => {
  const state = {
    document: null as unknown,
    getDocument: vi.fn(),
  };
  class PDFWorker {
    promise = Promise.resolve();
    destroy = vi.fn();
  }
  state.getDocument.mockImplementation(() => ({ promise: Promise.resolve(state.document), destroy: vi.fn(async () => {}) }));
  return { state, PDFWorker };
});

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  PDFWorker: pdf.PDFWorker,
  getDocument: pdf.state.getDocument,
}));
vi.mock("./pdf.worker?worker&url", () => ({ default: "pdf.worker.js" }));
vi.mock("./mainThreadWorker", () => ({ installMainThreadPdfWorker: vi.fn(async () => {}) }));

import { openStandalonePdf } from "./pdfStandalone";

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

beforeEach(() => {
  pdf.state.getDocument.mockClear();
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
});
