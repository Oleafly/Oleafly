import { createContext, useContext, useSyncExternalStore } from "react";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import {
  MAIN_PREVIEW_WORKSPACE,
  type PreviewWorkspace,
  type PreviewWorkspaceCommand,
  WINDOW_PREVIEW_WORKSPACE,
} from "@/store/preview-workspace";

export interface PreviewHost {
  window: boolean;
  send: (command: PreviewWorkspaceCommand) => void;
  ask: (command: PreviewWorkspaceCommand, timeoutMs?: number) => Promise<unknown>;
}

async function runHere(command: PreviewWorkspaceCommand): Promise<unknown> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return null;
  const { runPreviewCommand } = await import("@/lib/preview-commands");
  return runPreviewCommand(projectId, command, false);
}

export const MAIN_PREVIEW_HOST: PreviewHost = {
  window: false,
  send: (command) => {
    runHere(command).catch((error: unknown) => logError(`preview command ${command.action}`, error));
  },
  ask: runHere,
};

export const PreviewHostContext = createContext<PreviewHost>(MAIN_PREVIEW_HOST);

export function usePreviewHost(): PreviewHost {
  return useContext(PreviewHostContext);
}

export function useWorkspace<T>(select: (workspace: PreviewWorkspace | null) => T): T {
  const source = usePreviewHost().window ? WINDOW_PREVIEW_WORKSPACE : MAIN_PREVIEW_WORKSPACE;
  return useSyncExternalStore(source.subscribe, () => select(source.get()));
}
