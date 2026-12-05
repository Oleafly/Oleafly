import { alignWords, type AlignLine, type AlignResult } from "./align";

type Reply = { id: number; result?: AlignResult; error?: string };

export class AlignClosed extends Error {}

let worker: Worker | null = null;
let broken = false;
let nextId = 0;
const pending = new Map<number, { resolve: (result: AlignResult) => void; reject: (error: Error) => void }>();

function failAll(error: Error) {
  for (const [id, request] of pending) {
    pending.delete(id);
    request.reject(error);
  }
}

function alignWorker(): Worker | null {
  if (broken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./align.worker.ts", import.meta.url), { type: "module", name: "oleafly-pdf-review" });
  } catch {
    broken = true;
    return null;
  }
  worker.addEventListener("message", (event: MessageEvent<Reply>) => {
    const request = pending.get(event.data.id);
    if (!request) return;
    pending.delete(event.data.id);
    if (event.data.result) request.resolve(event.data.result);
    else request.reject(new Error(event.data.error ?? "alignment failed"));
  });
  worker.addEventListener("error", () => {
    broken = true;
    worker?.terminate();
    worker = null;
    failAll(new Error("the alignment worker stopped"));
  });
  return worker;
}

export async function alignInBackground(before: AlignLine[], after: AlignLine[]): Promise<AlignResult> {
  const target = alignWorker();
  if (!target) return alignWords(before, after);
  const id = nextId++;
  try {
    return await new Promise<AlignResult>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      target.postMessage({ id, before, after });
    });
  } catch (error) {
    if (error instanceof AlignClosed) throw error;
    return alignWords(before, after);
  }
}

export function stopAlignWorker() {
  worker?.terminate();
  worker = null;
  failAll(new AlignClosed("the review closed"));
}
