import { useEffect, useLayoutEffect, useRef } from "react";
import { onEntryRenamed, onPathsDeleted, onPathsMoved, useFilesStore } from "@/store/files";

export const WORKING_TREE_SETTLE_MS = 300;

export function useWorkingTreeChanges(projectId: string | null, onChange: () => void): void {
  const latest = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (!projectId) return;
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => latest.current(), WORKING_TREE_SETTLE_MS);
    };
    const ours = (event: { readonly projectId: string }) => {
      if (event.projectId === projectId) settle();
    };
    const stops = [
      onEntryRenamed(ours),
      onPathsMoved(ours),
      onPathsDeleted(ours),
      useFilesStore.subscribe((state, previous) => {
        if (state.projectId !== projectId || state.files === previous.files) return;
        const saved = Object.keys(state.files).some(
          (path) => previous.files[path]?.dirty && !state.files[path]?.dirty,
        );
        if (saved) settle();
      }),
    ];
    return () => {
      for (const stop of stops) stop();
      window.clearTimeout(timer);
    };
  }, [projectId]);
}
