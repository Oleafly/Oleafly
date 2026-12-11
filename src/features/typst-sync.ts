import { invoke } from "@tauri-apps/api/core";
import { i18n, loadNamespace } from "@/i18n";
import type { SynctexHit, SynctexRect } from "@/lib/tauri";
import { logError, logWarning } from "@/lib/log";
import { toast } from "@/lib/toast";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

export interface TypstForwardTarget {
  readonly projectId: string;
  readonly mainDoc: string;
  readonly file: string;
  readonly line: number;
  readonly column: number | null;
}

export interface TypstForwardLinesTarget {
  readonly projectId: string;
  readonly mainDoc: string;
  readonly file: string;
  readonly lines: readonly number[];
}

export interface TypstInverseTarget {
  readonly projectId: string;
  readonly mainDoc: string;
  readonly page: number;
  readonly x: number;
  readonly y: number;
}

function compiledTexts(): Record<string, string> {
  return { ...useCompileStore.getState().compiledSources?.texts };
}

export function typstForward(target: TypstForwardTarget): Promise<SynctexRect | null> {
  return invoke<SynctexRect | null>("typst_sync_forward", {
    request: { ...target, sources: compiledTexts() },
  });
}

export function typstForwardLines(target: TypstForwardLinesTarget): Promise<(SynctexRect | null)[]> {
  return invoke<(SynctexRect | null)[]>("typst_sync_forward_lines", {
    request: { ...target, sources: compiledTexts() },
  });
}

export function typstInverse(target: TypstInverseTarget): Promise<SynctexHit | null> {
  return invoke<SynctexHit | null>("typst_sync_inverse", {
    request: { ...target, sources: compiledTexts() },
  });
}

const START_WAIT_MS = 15_000;
const RETRY_MS = 600;
const STATUS_DELAY_MS = 400;
const answeredProjects = new Set<string>();

export interface HeldClick {
  lookup: () => Promise<SynctexHit | null>;
  answered: boolean;
  wanted: () => boolean;
  status: { show: () => () => void; missed: () => void };
  waitMs?: number;
  retryMs?: number;
  delayMs?: number;
}

export async function holdUntilAnswered({
  lookup,
  answered,
  wanted,
  status,
  waitMs = START_WAIT_MS,
  retryMs = RETRY_MS,
  delayMs = STATUS_DELAY_MS,
}: HeldClick): Promise<SynctexHit | null> {
  const shown: { hide: (() => void) | null } = { hide: null };
  const timer = answered ? null : setTimeout(() => (shown.hide = status.show()), delayMs);
  try {
    const deadline = Date.now() + waitMs;
    let hit = await lookup();
    while (!hit && !answered && wanted() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, retryMs));
      if (!wanted()) break;
      hit = await lookup();
    }
    if (!hit && !answered && wanted()) status.missed();
    return hit;
  } finally {
    if (timer) clearTimeout(timer);
    shown.hide?.();
  }
}

function clickStatus(projectId: string): HeldClick["status"] {
  const strings = loadNamespace("annotations");
  let hidden = false;
  return {
    show: () => {
      let id: number | null = null;
      void strings.then(() => {
        if (hidden) return;
        id = toast.infoUnique(`typst-inverse:${projectId}`, i18n.t(($) => $.annotations.pdfClick.starting), undefined, true);
      });
      return () => {
        hidden = true;
        if (id !== null) toast.dismiss(id);
      };
    },
    missed: () => {
      void strings.then(() => toast.info(i18n.t(($) => $.annotations.pdfClick.notFound)));
      void logWarning("typst inverse", "no source line for the click after waiting for the Typst sync service to start");
    },
  };
}

export async function typstInverseHeld(target: TypstInverseTarget, wanted: () => boolean): Promise<SynctexHit | null> {
  const hit = await holdUntilAnswered({
    lookup: () => typstInverse(target),
    answered: answeredProjects.has(target.projectId),
    wanted,
    status: clickStatus(target.projectId),
  });
  if (hit) answeredProjects.add(target.projectId);
  return hit;
}

let watchedProject: string | null = null;
let subscribed = false;

export function watchTypstSyncProject(projectId: string) {
  watchedProject = projectId;
  if (subscribed) return;
  subscribed = true;
  useFilesStore.subscribe((state) => {
    if (!watchedProject) return;
    if (state.projectId === watchedProject && (state.engine.id === "typst" || !state.engineLoaded)) return;
    const closed = watchedProject;
    watchedProject = null;
    invoke("typst_sync_stop", { projectId: closed }).catch((error: unknown) => {
      void logError("typst sync stop", error);
    });
  });
}
