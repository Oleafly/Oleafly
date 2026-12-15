import { invoke } from "@tauri-apps/api/core";
import { holdBootSplash } from "@/lib/boot-telemetry";
import { logError } from "@/lib/log";

export type WindowLocation = { projectId: string; path: string | null; openTabs: string[]; line?: number | null };

export type ReloadRestore = {
  reason: "unresponsive" | "unresponsive_again" | "crashed" | "crashed_again" | "reloaded" | "reloaded_again";
  location: WindowLocation | null;
};

export const REOPENS: ReadonlySet<ReloadRestore["reason"]> = new Set(["unresponsive", "crashed", "reloaded"]);

let pending: Promise<ReloadRestore | null> | null = null;

function readRestore(): Promise<ReloadRestore | null> {
  pending ??= invoke<ReloadRestore | null>("web_process_take_restore").catch((error: unknown) => {
    void logError("read what to reopen after the window was reloaded", error);
    return null;
  });
  return pending;
}

export async function prepareReloadRestore(): Promise<void> {
  const restore = await readRestore();
  if (restore?.location && REOPENS.has(restore.reason)) holdBootSplash(null, "reload");
}

export function takeReloadRestore(): Promise<ReloadRestore | null> {
  const restore = readRestore();
  pending = null;
  return restore;
}
