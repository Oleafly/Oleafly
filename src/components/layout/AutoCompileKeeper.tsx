import { useEffect, useRef } from "react";
import { livePagesInFront, useLivePagesStore } from "@/features/live-pages/store";
import { fromCoauthor } from "@/lib/live-file-mirror";
import { resolveCompileTarget, useCompileTarget } from "@/lib/tex-root";
import {
  automaticCompileStillWanted,
  isCompileCheckpointCurrent,
  showHeldPdfOf,
  stopOutdatedAutomaticCompile,
  typstLivePreviewWanted,
  useCompileStore,
  userStopCount,
} from "@/store/compile";
import { useActiveContent, useFilesStore } from "@/store/files";

export const AUTO_COMPILE_DEBOUNCE_MS = 2500;

function livePreviewCompiles(): boolean {
  return typstLivePreviewWanted() && resolveCompileTarget().format === null;
}

function showsAnotherDocument(): boolean {
  const compile = useCompileStore.getState();
  if (compile.status === "compiling") return false;
  const shown = compile.htmlOutput?.mainDocument ?? compile.lastCompileCheckpoint?.mainDocument;
  return shown !== undefined && shown !== resolveCompileTarget().mainDoc;
}

export function AutoCompileKeeper() {
  const projectId = useFilesStore((state) => state.projectId);
  const activePath = useFilesStore((state) => state.activePath);
  const activeContent = useActiveContent();
  const autoCompile = useCompileStore((state) => state.autoCompile);
  const recompile = useCompileStore((state) => state.recompile);
  const livePagesShown = useLivePagesStore(livePagesInFront);
  const mainDoc = useCompileTarget((target) => target.mainDoc);
  const restingRef = useRef(false);
  const pathRef = useRef<string | null>(null);
  const pendingRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => showHeldPdfOf(mainDoc), [mainDoc]);

  useEffect(() => {
    const cancel = () => {
      if (pendingRef.current !== null) clearTimeout(pendingRef.current);
      pendingRef.current = null;
    };
    if (!autoCompile || !projectId || livePreviewCompiles()) {
      pathRef.current = activePath;
      cancel();
      if (autoCompile && projectId && livePreviewCompiles() && showsAnotherDocument()) {
        void recompile({ origin: "automatic" });
      }
      return;
    }
    if (livePagesShown) {
      restingRef.current = true;
      pathRef.current = activePath;
      cancel();
      return;
    }
    const rested = restingRef.current;
    restingRef.current = false;
    if (rested && isCompileCheckpointCurrent(useCompileStore.getState().lastCompileCheckpoint)) return;
    if (pathRef.current !== activePath) {
      pathRef.current = activePath;
      cancel();
      return;
    }
    if (activePath && fromCoauthor(projectId, activePath, activeContent)) return;
    cancel();
    const editedAt = Date.now();
    const stopsAtEdit = userStopCount();
    const attempt = () => {
      pendingRef.current = null;
      if (livePreviewCompiles() || !automaticCompileStillWanted(editedAt, stopsAtEdit)) return;
      if (useCompileStore.getState().status === "compiling") {
        stopOutdatedAutomaticCompile(editedAt);
        pendingRef.current = setTimeout(attempt, 500);
        return;
      }
      void recompile({ origin: "automatic" });
    };
    pendingRef.current = setTimeout(attempt, AUTO_COMPILE_DEBOUNCE_MS);
  }, [activeContent, activePath, autoCompile, livePagesShown, projectId, recompile]);

  useEffect(
    () => () => {
      if (pendingRef.current !== null) clearTimeout(pendingRef.current);
      pendingRef.current = null;
    },
    [],
  );

  return null;
}
