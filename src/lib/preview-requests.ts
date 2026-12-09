import { emitTo } from "@tauri-apps/api/event";
import { childWindowLabel } from "@/lib/child-windows";
import { PREVIEW_PROTOCOL, type PreviewEnvelope, previewEnvelope, sendToMain } from "@/lib/preview-protocol";
import { listenHere } from "@/lib/window-events";

export const PREVIEW_REPLY_EVENT = "preview:reply";
export const PREVIEW_SHOW_EVENT = "preview:show";
export const PREVIEW_REVEAL_EVENT = "preview:reveal";
const RELOADED_KEY = "oleafly.preview.protocolReload";

export interface PreviewReply {
  id: string;
  ok: boolean;
  value?: unknown;
  error?: string;
  after?: number;
}

export interface PreviewShow extends PreviewEnvelope {
  tab: "pdf" | "logs";
}

export interface PreviewReveal extends PreviewEnvelope {
  reveal: string;
  page: number;
  waitMs: number;
}

export async function showPageHere(page: unknown, waitMs: unknown): Promise<boolean> {
  if (!Number.isInteger(page) || (page as number) < 1) return false;
  const wait = typeof waitMs === "number" && Number.isFinite(waitMs) ? Math.min(10_000, Math.max(0, waitMs)) : 0;
  const { gotoPdfPage } = await import("@/components/pdf/pdfController");
  return gotoPdfPage(page as number, wait);
}

export type EnvelopeVerdict = "accept" | "reset" | "stale" | "version";

let matched = false;

function matchedProtocol(): void {
  if (matched) return;
  matched = true;
  try {
    globalThis.sessionStorage.removeItem(RELOADED_KEY);
  } catch {
    return;
  }
}

export function envelopeGate(): (payload: Partial<PreviewEnvelope>) => EnvelopeVerdict {
  let seenEpoch: string | null = null;
  let seen = 0;
  return (payload) => {
    if (payload.v !== PREVIEW_PROTOCOL) {
      reloadForProtocol();
      return "version";
    }
    matchedProtocol();
    if (typeof payload.epoch !== "string" || typeof payload.seq !== "number") return "stale";
    if (payload.epoch !== seenEpoch) {
      seenEpoch = payload.epoch;
      seen = payload.seq;
      return "reset";
    }
    if (payload.seq <= seen) return "stale";
    seen = payload.seq;
    return "accept";
  };
}

function reloadForProtocol(): void {
  try {
    if (globalThis.sessionStorage.getItem(RELOADED_KEY) === "1") return;
    globalThis.sessionStorage.setItem(RELOADED_KEY, "1");
  } catch {
    return;
  }
  globalThis.location.reload();
}

interface Waiting {
  resolve: (reply: PreviewReply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const waiting = new Map<string, Waiting>();
let replies: Promise<unknown> | null = null;

function hearReplies(): Promise<unknown> {
  replies ??= listenHere<PreviewReply>(PREVIEW_REPLY_EVENT, ({ payload }) => {
    const request = payload ? waiting.get(payload.id) : undefined;
    if (!request) return;
    waiting.delete(payload.id);
    clearTimeout(request.timer);
    if (payload.ok) request.resolve(payload);
    else request.reject(new Error(payload.error || "The main window couldn't finish this."));
  }).catch((error: unknown) => {
    replies = null;
    throw error;
  });
  return replies;
}

export async function previewRequest<Command extends { action: string }>(
  projectId: string,
  command: Command,
  timeoutMs = 30_000,
): Promise<PreviewReply> {
  await hearReplies();
  const id = globalThis.crypto.randomUUID();
  return new Promise<PreviewReply>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("The main window didn't answer in time."));
    }, timeoutMs);
    waiting.set(id, { resolve, reject, timer });
    sendToMain(projectId, { ...command, id }).catch((error: unknown) => {
      waiting.delete(id);
      clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

export function refuseOtherProtocol(payload: { v?: unknown; projectId?: unknown; id?: unknown }): boolean {
  if (payload.v === PREVIEW_PROTOCOL) return false;
  if (typeof payload.projectId === "string" && typeof payload.id === "string") {
    void replyToPreview(payload.projectId, { id: payload.id, ok: false, error: "The PDF window runs another version of Oleafly." });
  }
  return true;
}

export function replyToPreview(projectId: string, reply: PreviewReply): Promise<void> {
  return emitTo(childWindowLabel("preview"), PREVIEW_REPLY_EVENT, { ...previewEnvelope(projectId), ...reply }).catch(() => {});
}
