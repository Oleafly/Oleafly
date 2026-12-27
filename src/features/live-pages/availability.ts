import { useEffect } from "react";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { isPreviewDetached, usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import type { LatexLiveInstall } from "./latex/backend";
import { useTexyonStore } from "./latex/install";
import type { LiveEngineId } from "./store";

/** Why a project can't show live pages. */
export type LiveObstacle = "compiler" | "document" | "computer" | "typstVersion" | "window";

export interface LiveOffer {
  /** The program that draws the pages, by its own name. */
  readonly name: string | null;
  readonly obstacle: LiveObstacle | null;
  /** What has to be downloaded first, in bytes. */
  readonly download: number | null;
}

export const LIVE_ENGINE_NAMES: Record<LiveEngineId, string> = { latex: "TeXyoN", typst: "Tinymist" };

type Engine = Pick<DocumentEngineDescriptor, "id" | "source_format" | "capabilities" | "runs_code">;

export function liveOfferFor(engine: Engine, texyon: LatexLiveInstall | null, detached: boolean): LiveOffer {
  const blocked = (obstacle: LiveObstacle): LiveOffer => ({ name: null, obstacle, download: null });
  const inWindow = detached ? "window" : null;
  if (engine.id === "typst") {
    // Tinymist answers questions about the pages from the same version on.
    if (!engine.capabilities.supports_synctex) return blocked("typstVersion");
    return { name: LIVE_ENGINE_NAMES.typst, obstacle: inWindow, download: null };
  }
  // R and Julia documents need their code run first, which only the PDF build does.
  if (engine.runs_code) return blocked("document");
  if (engine.id === "latex") {
    if (texyon && !texyon.offered) return blocked("computer");
    return {
      name: LIVE_ENGINE_NAMES.latex,
      obstacle: inWindow,
      download: texyon && !texyon.installed ? texyon.downloadBytes : null,
    };
  }
  return blocked(engine.source_format === "latex" ? "compiler" : "document");
}

export function currentLiveOffer(): LiveOffer | null {
  const { engine, engineLoaded, projectId } = useFilesStore.getState();
  if (!useSettingsStore.getState().livePages || !engineLoaded || !projectId) return null;
  return liveOfferFor(engine, useTexyonStore.getState().install, isPreviewDetached(projectId));
}

/** What Live means for the open project, or null while live pages are turned off in Settings. */
export function useLiveOffer(): LiveOffer | null {
  const on = useSettingsStore((state) => state.livePages);
  const engine = useFilesStore((state) => state.engine);
  const loaded = useFilesStore((state) => state.engineLoaded);
  const projectId = useFilesStore((state) => state.projectId);
  const detached = usePreviewDetachedStore((state) => projectId !== null && state.projectId === projectId);
  const texyon = useTexyonStore((state) => state.install);
  const latex = engine.id === "latex";
  useEffect(() => {
    if (on && latex && !useTexyonStore.getState().install) void useTexyonStore.getState().refresh();
  }, [latex, on]);
  return on && loaded && projectId ? liveOfferFor(engine, texyon, detached) : null;
}

/** Live is chosen and this project can show it, so the preview has a Live tab. */
export function useLivePagesOffered(): boolean {
  const chosen = useCompileStore((state) => state.live);
  const offer = useLiveOffer();
  return chosen && offer !== null && offer.obstacle === null;
}
