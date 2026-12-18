import { errorStartsWith } from "@/lib/error-prefix";
import { readCompiledPdf } from "@/lib/tauri";

export const CHANGED_COMPILED_PDF = "compiled PDF changed";
const KEPT_AFTER_REPLACEMENT = 2;
const QUIET_BEFORE_FREEING_ALL_MS = 60_000;

const holds = new Map<ArrayBufferLike, number>();
const replaced: ArrayBufferLike[] = [];
let quiet: ReturnType<typeof setTimeout> | null = null;
let settled = false;

export async function readCompiledOutput(projectId: string, outputId: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readCompiledPdf(projectId, outputId));
  } catch (error) {
    if (errorStartsWith(error, CHANGED_COMPILED_PDF)) return null;
    throw error;
  }
}

function free(buffer: ArrayBufferLike): void {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0 || typeof MessageChannel === "undefined") return;
  try {
    const channel = new MessageChannel();
    channel.port1.postMessage(null, [buffer]);
    channel.port1.close();
    channel.port2.close();
  } catch {
    return;
  }
}

function sweep(): void {
  const kept = settled ? 0 : KEPT_AFTER_REPLACEMENT;
  for (let index = replaced.length - kept - 1; index >= 0; index--) {
    const buffer = replaced[index];
    if (holds.has(buffer)) continue;
    replaced.splice(index, 1);
    free(buffer);
  }
}

function settleLater(): void {
  settled = false;
  if (quiet !== null) clearTimeout(quiet);
  quiet = setTimeout(() => {
    quiet = null;
    settled = true;
    sweep();
  }, QUIET_BEFORE_FREEING_ALL_MS);
}

export function compiledBytesReplaced(previous: Uint8Array | null, current: Uint8Array | null): void {
  const kept = current?.buffer;
  const dropped = previous?.buffer;
  if (kept) {
    const index = replaced.indexOf(kept);
    if (index >= 0) replaced.splice(index, 1);
  }
  if (dropped && dropped !== kept && !replaced.includes(dropped)) replaced.push(dropped);
  settleLater();
  sweep();
}

export function holdCompiledBytes(bytes: Uint8Array): () => void {
  const buffer = bytes.buffer;
  holds.set(buffer, (holds.get(buffer) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const left = (holds.get(buffer) ?? 1) - 1;
    if (left > 0) {
      holds.set(buffer, left);
      return;
    }
    holds.delete(buffer);
    sweep();
  };
}
