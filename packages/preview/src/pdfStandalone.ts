import * as pdfjsLib from "pdfjs-dist";
import { installMainThreadPdfWorker } from "./mainThreadWorker";
import type { PdfTextRun, SynctexRect } from "./pdfController";
import { pdfDocumentOptions } from "./pdfDocumentOptions";
import { pdfTextRuns } from "./pdfTextRuns";
import { createReadyPdfWorker, destroyPdfWorker, withTimeout } from "./pdfWorkerRuntime";

const WORKER_SETUP_TIMEOUT_MS = 5_000;
const LOAD_TIMEOUT_MS = 30_000;
const PAGE_TIMEOUT_MS = 8_000;
const TEXT_CONTENT_PARAMS = { includeMarkedContent: true, disableNormalization: true } as const;

export interface StandalonePdf {
  readonly document: pdfjsLib.PDFDocumentProxy;
  readonly numPages: number;
  pageText(page: number): Promise<PdfTextRun[] | null>;
  pageSize(page: number): Promise<{ width: number; height: number } | null>;
  renderClip(page: number, rect: SynctexRect, canvas: HTMLCanvasElement, cssScale: number, pixelRatio: number): Promise<boolean>;
  destroy(): void;
}

interface Loaded {
  readonly document: pdfjsLib.PDFDocumentProxy;
  readonly task: pdfjsLib.PDFDocumentLoadingTask;
  readonly worker: pdfjsLib.PDFWorker;
}

async function loadWithWorker(bytes: Uint8Array): Promise<Loaded> {
  const worker = await createReadyPdfWorker(WORKER_SETUP_TIMEOUT_MS, "pdf worker setup");
  let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
  try {
    task = pdfjsLib.getDocument(pdfDocumentOptions({ data: bytes.slice(), worker }));
    const document = await withTimeout(task.promise, LOAD_TIMEOUT_MS, "pdf load");
    return { document, task, worker };
  } catch (error) {
    void task?.destroy().catch(() => {});
    destroyPdfWorker(worker);
    throw error;
  }
}

async function load(bytes: Uint8Array): Promise<Loaded> {
  try {
    return await loadWithWorker(bytes);
  } catch {
    await installMainThreadPdfWorker();
    return loadWithWorker(bytes);
  }
}

export async function openStandalonePdf(bytes: Uint8Array): Promise<StandalonePdf> {
  const { document, task: loading, worker } = await load(bytes);
  const texts = new Map<number, Promise<PdfTextRun[] | null>>();
  const renders = new WeakMap<HTMLCanvasElement, pdfjsLib.RenderTask>();
  let destroyed = false;
  const page = (number: number) =>
    number >= 1 && number <= document.numPages && !destroyed
      ? withTimeout(document.getPage(number), PAGE_TIMEOUT_MS, "pdf page")
      : Promise.resolve(null);
  return {
    document,
    numPages: document.numPages,
    pageText(number) {
      const cached = texts.get(number);
      if (cached) return cached;
      const request = page(number)
        .then(async (proxy) => {
          if (!proxy) return null;
          const content = await withTimeout(proxy.getTextContent(TEXT_CONTENT_PARAMS), PAGE_TIMEOUT_MS, "pdf page text");
          return pdfTextRuns(content, proxy.getViewport({ scale: 1, rotation: 0 }));
        })
        .catch(() => null);
      texts.set(number, request);
      return request;
    },
    async pageSize(number) {
      const proxy = await page(number).catch(() => null);
      if (!proxy) return null;
      const viewport = proxy.getViewport({ scale: 1, rotation: 0 });
      return { width: viewport.width, height: viewport.height };
    },
    async renderClip(number, rect, canvas, cssScale, pixelRatio) {
      const proxy = await page(number).catch(() => null);
      if (!proxy || destroyed) return false;
      renders.get(canvas)?.cancel();
      const scale = Math.max(0.1, cssScale * pixelRatio);
      const viewport = proxy.getViewport({ scale, rotation: 0, offsetX: -rect.x * scale, offsetY: -rect.y * scale });
      const width = Math.max(1, Math.ceil(rect.width * scale));
      const height = Math.max(1, Math.ceil(rect.height * scale));
      const scratch = window.document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const context = scratch.getContext("2d");
      if (!context) return false;
      const task = proxy.render({ canvas: scratch, canvasContext: context, viewport, background: "#ffffff" });
      renders.set(canvas, task);
      try {
        await task.promise;
      } catch {
        return false;
      } finally {
        if (renders.get(canvas) === task) renders.delete(canvas);
      }
      if (destroyed) return false;
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${Math.round(width / pixelRatio)}px`;
      canvas.style.height = `${Math.round(height / pixelRatio)}px`;
      canvas.getContext("2d")?.drawImage(scratch, 0, 0);
      scratch.width = 0;
      scratch.height = 0;
      return true;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      texts.clear();
      void loading.destroy().catch(() => {});
      worker.destroy();
    },
  };
}
