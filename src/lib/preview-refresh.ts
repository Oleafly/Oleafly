import { isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { childWindowLabel } from "@/lib/child-windows";
import { currentProjectStateRevision } from "@/lib/project-state-revision";
import type { PreviewWindowState, PreviewWindowStateInput } from "@/lib/preview-window";

export function stampProjectStateRevision(state: PreviewWindowStateInput): PreviewWindowState {
  return {
    ...state,
    projectStateRevision: state.projectStateRevision ?? currentProjectStateRevision(),
  };
}

export function refreshPreviewWindow(state?: PreviewWindowStateInput): void {
  if (!isTauri()) return;
  void emitTo(childWindowLabel("preview"), "preview:refresh", state ? stampProjectStateRevision(state) : undefined).catch(() => {});
}
