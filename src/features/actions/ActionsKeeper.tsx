import { useEffect } from "react";
import { useFilesStore } from "@/store/files";
import { listenForSnippetKeys } from "@/features/snippets/keys";
import { listenForActionKeys } from "./keys";
import { startLoadingActions } from "./store";
import { watchTriggers } from "./triggers";

/** Keeps shortcuts and automatic runs working while a project is open. */
export function ActionsKeeper() {
  const projectId = useFilesStore((state) => state.projectId);
  useEffect(() => {
    if (!projectId) return;
    startLoadingActions();
    const stopKeys = listenForActionKeys();
    const stopSnippetKeys = listenForSnippetKeys();
    const stopTriggers = watchTriggers(projectId);
    return () => {
      stopKeys();
      stopSnippetKeys();
      stopTriggers();
    };
  }, [projectId]);
  return null;
}
