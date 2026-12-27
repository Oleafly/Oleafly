import * as pdfjsLib from "pdfjs-dist";
import { pdfCanvasContext, pdfDocumentOptions } from "@oleafly/preview/pdfDocumentOptions";
import {
  closePdfTask,
  forceMainThreadPdfWorker,
  leasePdfWorker,
  withTimeout,
} from "@oleafly/preview/pdfWorkerRuntime";

const WORKER_SETUP_TIMEOUT_MS = 5_000;
const RENDER_TIMEOUT_MS = 30_000;

async function renderLoadedPage(
  doc: pdfjsLib.PDFDocumentProxy,
  page: number,
  scale: number,
  background?: string,
): Promise<string> {
  if (page < 1 || page > doc.numPages) {
    throw new Error(`page ${page} out of range (document has ${doc.numPages})`);
  }
  const p = await doc.getPage(page);
  try {
    const viewport = p.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = pdfCanvasContext(canvas);
    if (!ctx) throw new Error("no 2d context");
    await p.render({ canvas, canvasContext: ctx, viewport, background }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    try {
      p.cleanup();
    } catch {
      // The page may already be released after a worker failure.
    }
  }
}

function renderPage(
  doc: pdfjsLib.PDFDocumentProxy,
  page: number,
  scale: number,
  background?: string,
): Promise<string> {
  return withTimeout(renderLoadedPage(doc, page, scale, background), RENDER_TIMEOUT_MS, "pdf render");
}

async function rasterize(
  bytes: Uint8Array,
  page: number,
  scale: number,
  background?: string,
): Promise<string> {
  const loaded = await openPdf(bytes);
  let workerFailed = false;
  try {
    return await renderPage(loaded.doc, page, scale, background);
  } catch (error) {
    workerFailed = isWorkerFailure(error);
    throw error;
  } finally {
    loaded.close(workerFailed);
  }
}

function isWorkerFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /timed out|worker|messagehandler|transport/i.test(message);
}

async function withWorkerRecovery<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!isWorkerFailure(error)) throw error;
    try {
      return await attempt();
    } catch (retryError) {
      try {
        await forceMainThreadPdfWorker();
        return await attempt();
      } catch {
        throw retryError;
      }
    }
  }
}

function pdfPageToPngChain(
  bytes: Uint8Array,
  page: number,
  scale: number,
  background?: string,
): Promise<string> {
  return withWorkerRecovery(() => rasterize(bytes, page, scale, background));
}

export async function pdfPageToPng(
  bytes: Uint8Array,
  page = 1,
  scale = 2,
  background?: string,
  opts?: { overallTimeoutMs?: number },
): Promise<string> {
  const chain = pdfPageToPngChain(bytes, page, scale, background);
  return opts?.overallTimeoutMs
    ? withTimeout(chain, opts.overallTimeoutMs, "pdf thumbnail")
    : chain;
}

interface LoadedPdf {
  doc: pdfjsLib.PDFDocumentProxy;
  close: (workerFailed?: boolean) => void;
}

async function openPdf(bytes: Uint8Array): Promise<LoadedPdf> {
  const lease = await leasePdfWorker(WORKER_SETUP_TIMEOUT_MS, "pdf worker setup");
  let task: pdfjsLib.PDFDocumentLoadingTask | null = null;
  const close = (workerFailed = false) => {
    if (workerFailed) lease.retire();
    closePdfTask(task, lease);
  };
  try {
    task = pdfjsLib.getDocument(pdfDocumentOptions({ data: bytes.slice(), worker: lease.worker }));
    return { doc: await withTimeout(task.promise, RENDER_TIMEOUT_MS, "pdf load"), close };
  } catch (error) {
    close(isWorkerFailure(error));
    throw error;
  }
}

function openPdfWithRecovery(bytes: Uint8Array): Promise<LoadedPdf> {
  return withWorkerRecovery(() => openPdf(bytes));
}

export async function pdfPageCount(bytes: Uint8Array): Promise<number> {
  const { doc, close } = await openPdfWithRecovery(bytes);
  try {
    return doc.numPages;
  } finally {
    close();
  }
}

export async function* renderPages(
  bytes: Uint8Array,
  pages: readonly number[],
  scale = 2,
  background?: string,
): AsyncGenerator<string, void, undefined> {
  let loaded: LoadedPdf | null = null;
  try {
    for (const page of pages) {
      loaded ??= await openPdfWithRecovery(bytes);
      let png: string;
      try {
        png = await renderPage(loaded.doc, page, scale, background);
      } catch (error) {
        if (!isWorkerFailure(error)) throw error;
        loaded.close(true);
        loaded = null;
        loaded = await openPdfWithRecovery(bytes);
        png = await renderPage(loaded.doc, page, scale, background);
      }
      yield png;
    }
  } finally {
    loaded?.close();
  }
}
