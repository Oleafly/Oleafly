import { create } from "zustand";
import { describeError } from "@/lib/app-error";
import { logError } from "@/lib/log";
import {
  installLatexLive,
  type LatexLiveInstall,
  type LatexLiveProgress,
  latexLiveInstallStatus,
  removeLatexLive,
} from "./backend";

interface TexyonState {
  readonly install: LatexLiveInstall | null;
  readonly progress: LatexLiveProgress | null;
  readonly failure: string | null;
  refresh: () => Promise<void>;
  /** Downloads the engine unless it is there. */
  ensure: () => Promise<void>;
  remove: () => Promise<void>;
}

const NO_PROGRESS: LatexLiveProgress = { phase: "downloading", receivedBytes: 0, totalBytes: 0 };

export function downloadPercent({ receivedBytes, totalBytes }: LatexLiveProgress): number {
  return totalBytes > 0 ? Math.floor((100 * receivedBytes) / totalBytes) : 0;
}

let reading: Promise<void> | null = null;
let downloading: Promise<void> | null = null;

/** TeXyoN, the engine that draws live LaTeX pages, and its download. */
export const useTexyonStore = create<TexyonState>((set, get) => ({
  install: null,
  progress: null,
  failure: null,
  refresh() {
    reading ??= latexLiveInstallStatus()
      .then((install) => set({ install }))
      .catch((error: unknown) => {
        void logError("read the live LaTeX engine's setup", error);
      })
      .finally(() => {
        reading = null;
      });
    return reading;
  },
  async ensure() {
    if (!get().install) await get().refresh();
    if (get().install?.installed) return;
    downloading ??= (async () => {
      set({ progress: NO_PROGRESS, failure: null });
      try {
        set({ install: await installLatexLive((progress) => set({ progress })) });
      } catch (error) {
        set({ failure: describeError(error) });
        throw error;
      } finally {
        set({ progress: null });
        downloading = null;
      }
    })();
    await downloading;
  },
  async remove() {
    set({ failure: null });
    try {
      set({ install: await removeLatexLive() });
    } catch (error) {
      void logError("remove the live LaTeX engine", error);
      set({ failure: describeError(error) });
    }
  },
}));
