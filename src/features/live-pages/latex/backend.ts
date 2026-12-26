import { Channel, invoke } from "@tauri-apps/api/core";
import { decodeFrame, decodeRasters, type LiveFrame, type LivePlace, type LiveRaster, type LiveView } from "../frame";
import type { SourceUpdate } from "./sources";

export interface LatexLiveInstall {
  readonly offered: boolean;
  readonly installed: boolean;
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly source: string;
  readonly downloadBytes: number | null;
}

export interface LatexLiveProgress {
  readonly phase: "downloading" | "verifying" | "extracting" | "done";
  readonly receivedBytes: number;
  readonly totalBytes: number;
}

export const latexLiveInstallStatus = () => invoke<LatexLiveInstall>("latex_live_status");

export function installLatexLive(onProgress: (progress: LatexLiveProgress) => void): Promise<LatexLiveInstall> {
  const channel = new Channel<LatexLiveProgress>();
  channel.onmessage = onProgress;
  return invoke<LatexLiveInstall>("latex_live_install", { onProgress: channel });
}

export const removeLatexLive = () => invoke<LatexLiveInstall>("latex_live_remove");

/** The engine reads its clock as UTC, so `\today` needs local wall-clock seconds. */
export function wallClock(now = new Date()): number {
  return Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;
}

export interface LiveEngine {
  compile: (sources: SourceUpdate, view: LiveView) => Promise<LiveFrame>;
  /** Typesets the pages past the ones in view, or answers null when none are left. */
  finish: () => Promise<LiveFrame | null>;
  pass: () => Promise<LiveFrame>;
  draw: (pages: readonly number[], scale: number) => Promise<LiveRaster[]>;
  /** The pages as a PDF, once all of them are typeset. The engine does nothing else meanwhile. */
  text: () => Promise<Uint8Array>;
  cancel: () => Promise<void>;
  pageOf: (path: string, line: number) => Promise<LivePlace | null>;
  sourceOf: (page: number, x: number, y: number) => Promise<{ path: string; line: number } | null>;
  stop: () => Promise<void>;
}

export async function startLatexLive(
  projectId: string,
  mainDoc: string,
  offline: boolean,
): Promise<{ engine: LiveEngine; bibliography: boolean }> {
  const { session, bibliography } = await invoke<{ session: number; bibliography: boolean }>("latex_live_start", {
    projectId,
    mainDoc,
    offline,
    clock: wallClock(),
  });
  const call = { projectId, session };
  return {
    bibliography,
    engine: {
      compile: async (sources, view) =>
        decodeFrame(await invoke<ArrayBuffer>("latex_live_compile", { ...call, sources, view })),
      finish: async () => {
        const reply = await invoke<ArrayBuffer>("latex_live_finish", call);
        return reply.byteLength === 0 ? null : decodeFrame(reply);
      },
      pass: async () => decodeFrame(await invoke<ArrayBuffer>("latex_live_pass", call)),
      draw: async (pages, scale) =>
        decodeRasters(await invoke<ArrayBuffer>("latex_live_draw", { ...call, pages, scale })),
      text: async () => new Uint8Array(await invoke<ArrayBuffer>("latex_live_text", call)),
      cancel: () => invoke<void>("latex_live_cancel", call),
      pageOf: (path, line) => invoke<LivePlace | null>("latex_live_page_of", { ...call, path, line }),
      sourceOf: (page, x, y) =>
        invoke<{ path: string; line: number } | null>("latex_live_source_of", { ...call, page, x, y }),
      stop: () => invoke<void>("latex_live_stop", call),
    },
  };
}
