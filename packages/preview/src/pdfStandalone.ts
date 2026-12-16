import * as pdfjsLib from "pdfjs-dist";
import { type PdfTextRun, renderPageClip, type SynctexRect } from "./pdfController";
import { pdfDocumentOptions } from "./pdfDocumentOptions";
import { pdfTextRuns } from "./pdfTextRuns";
import {
  closePdfTask,
  forceMainThreadPdfWorker,
  leasePdfWorker,
  type PdfWorkerLease,
  withTimeout,
} from "./pdfWorkerRuntime";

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
  readonly lease: PdfWorkerLease;
}

async function loadWithWorker(bytes: Uint8Array): Promise<Loaded> {
  const lease = await leasePdfWorker(WORKER_SETUP_TIMEOUT_MS, "pdf worker setup");
  let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
  try {
    task = pdfjsLib.getDocument(pdfDocumentOptions({ data: bytes.slice(), worker: lease.worker }));
    const document = await withTimeout(task.promise, LOAD_TIMEOUT_MS, "pdf load");
    return { document, task, lease };
  } catch (error) {
    closePdfTask(task, lease);
    throw error;
  }
}

async function load(bytes: Uint8Array): Promise<Loaded> {
  try {
    return await loadWithWorker(bytes);
  } catch {
    await forceMainThreadPdfWorker();
    return loadWithWorker(bytes);
  }
}

export async function openStandalonePdf(bytes: Uint8Array): Promise<StandalonePdf> {
  const { document, task: loading, lease } = await load(bytes);
  const texts = new Map<number, Promise<PdfTextRun[] | null>>();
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
      if (!(await renderPageClip(proxy, rect, canvas, cssScale, pixelRatio)) || destroyed) return false;
      canvas.style.width = `${Math.round(canvas.width / pixelRatio)}px`;
      canvas.style.height = `${Math.round(canvas.height / pixelRatio)}px`;
      return true;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      texts.clear();
      closePdfTask(loading, lease);
    },
  };
}
