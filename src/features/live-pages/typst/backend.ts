import { Channel, invoke } from "@tauri-apps/api/core";
import type { LivePlace } from "../frame";

export interface TypstOutlineItem {
  readonly title: string;
  readonly position: { readonly page_no: number; readonly x: number; readonly y: number } | null;
  readonly children: readonly TypstOutlineItem[];
}

export type TypstNotice =
  | { readonly kind: "starting" | "idle" }
  | { readonly kind: "compileStatus"; readonly status: "Compiling" | "CompileSuccess" | "CompileError" }
  | { readonly kind: "outline"; readonly items: readonly TypstOutlineItem[] };

/** Page data as Tinymist sends it: `new` replaces the document, `diff-v1` adds to it. */
export interface TypstPageData {
  readonly fresh: boolean;
  readonly bytes: Uint8Array;
}

export interface TypstSource {
  readonly path: string;
  readonly line: number;
  /** In characters, from the start of the line. */
  readonly character: number;
}

export interface TypstLiveEngine {
  /** The Tinymist version, which decides which renderer reads its page data. */
  readonly tinymist: string;
  /** Answers when the document is typeset with these texts, or can't be. */
  edit: (files: Record<string, string>, removed: readonly string[]) => Promise<"ok" | "error" | null>;
  pageOf: (path: string, text: string, line: number, column: number | null) => Promise<LivePlace | null>;
  sourceOf: (page: number, x: number, y: number) => Promise<TypstSource | null>;
  stop: () => Promise<void>;
}

type Message = ArrayBuffer | Uint8Array | readonly number[] | TypstNotice;

const COMMA = 44;
const FRESH = "new";

function isNotice(message: Message): message is TypstNotice {
  return !(message instanceof ArrayBuffer) && !ArrayBuffer.isView(message) && !Array.isArray(message);
}

export function readPageData(message: ArrayBuffer | Uint8Array | readonly number[]): TypstPageData {
  const bytes = message instanceof ArrayBuffer ? new Uint8Array(message) : Uint8Array.from(message);
  const end = bytes.indexOf(COMMA);
  return { fresh: new TextDecoder().decode(bytes.subarray(0, end)) === FRESH, bytes: bytes.subarray(end + 1) };
}

export async function startTypstLive(
  document: { projectId: string; mainDoc: string; offline: boolean; typstVariant: string | null },
  on: { pages: (data: TypstPageData) => void; notice: (notice: TypstNotice) => void },
): Promise<TypstLiveEngine> {
  const messages = new Channel<Message>();
  messages.onmessage = (message) => {
    if (isNotice(message)) on.notice(message);
    else on.pages(readPageData(message));
  };
  const { session, tinymist } = await invoke<{ session: number; tinymist: string }>("typst_live_start", {
    ...document,
    messages,
  });
  const call = { projectId: document.projectId, session };
  return {
    tinymist,
    edit: (files, removed) => invoke<"ok" | "error" | null>("typst_live_edit", { ...call, files, removed }),
    pageOf: (path, text, line, column) =>
      invoke<LivePlace | null>("typst_live_page_of", { ...call, place: { path, text, line, column } }),
    sourceOf: (page, x, y) => invoke<TypstSource | null>("typst_live_source_of", { ...call, page, x, y }),
    stop: () => invoke<void>("typst_live_stop", call),
  };
}
