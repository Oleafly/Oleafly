import * as pdfjsLib from "pdfjs-dist";
import { installMainThreadPdfWorker } from "./mainThreadWorker";
import workerSrc from "./pdf.worker?worker&url";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;

const TASK_DESTROY_GRACE_MS = 2_000;
const IDLE_WORKER_MS = 60_000;

interface SharedPdfWorker {
  readonly worker: pdfjsLib.PDFWorker;
  readonly ready: Promise<void>;
  users: number;
  retired: boolean;
}

export interface PdfWorkerLease {
  readonly worker: pdfjsLib.PDFWorker;
  retire(): void;
  release(): void;
}

let mainThreadInstall: Promise<void> | null = null;
let shared: SharedPdfWorker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function retire(entry: SharedPdfWorker): void {
  entry.retired = true;
  if (shared === entry) shared = null;
  if (entry.users === 0) destroyPdfWorker(entry.worker);
}

export async function forceMainThreadPdfWorker(): Promise<void> {
  mainThreadInstall ??= installMainThreadPdfWorker().catch((error) => {
    mainThreadInstall = null;
    throw error;
  });
  await mainThreadInstall;
  if (shared) retire(shared);
}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function destroyPdfWorker(worker: pdfjsLib.PDFWorker): void {
  try {
    worker.destroy();
  } catch {
    return;
  }
}

export function hasSharedPdfWorker(): boolean {
  return shared !== null;
}

export function disposeIdlePdfWorker(): void {
  clearTimeout(idleTimer);
  idleTimer = undefined;
  if (shared?.users === 0) retire(shared);
}

function createShared(timeoutMs: number, what: string): SharedPdfWorker {
  const worker = new pdfjsLib.PDFWorker();
  const entry: SharedPdfWorker = {
    worker,
    ready: withTimeout(worker.promise, timeoutMs, what),
    users: 0,
    retired: false,
  };
  entry.ready.catch(() => {
    if (!entry.retired) retire(entry);
  });
  return entry;
}

function untilReady(ready: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return ready;
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("PDF load cancelled", "AbortError"));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    ready.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export async function leasePdfWorker(
  timeoutMs: number,
  what: string,
  signal?: AbortSignal,
): Promise<PdfWorkerLease> {
  if (mainThreadInstall) await mainThreadInstall;
  clearTimeout(idleTimer);
  idleTimer = undefined;
  const entry = shared ?? createShared(timeoutMs, what);
  shared = entry;
  entry.users += 1;
  let released = false;
  const lease: PdfWorkerLease = {
    worker: entry.worker,
    retire: () => {
      if (!entry.retired) retire(entry);
    },
    release: () => {
      if (released) return;
      released = true;
      entry.users -= 1;
      if (entry.users > 0) return;
      if (entry.retired) destroyPdfWorker(entry.worker);
      else if (shared === entry) {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(disposeIdlePdfWorker, IDLE_WORKER_MS);
      }
    },
  };
  try {
    await untilReady(entry.ready, signal);
    return lease;
  } catch (error) {
    lease.release();
    throw error;
  }
}

export function closePdfTask(task: pdfjsLib.PDFDocumentLoadingTask | null, lease: PdfWorkerLease | null): void {
  if (!task) {
    lease?.release();
    return;
  }
  let settled = false;
  const finish = (stuck: boolean) => {
    if (settled) return;
    settled = true;
    clearTimeout(grace);
    if (stuck) lease?.retire();
    lease?.release();
  };
  const grace = setTimeout(() => finish(true), TASK_DESTROY_GRACE_MS);
  task
    .destroy()
    .catch(() => {})
    .finally(() => finish(false));
}
