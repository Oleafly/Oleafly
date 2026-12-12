import { useCompileStore, type RecompileOptions } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { logError } from "@/lib/log";
import { isPreviewDetached } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { useZenStore } from "@/store/zen";

export function revealPreviewForCompile(): void {
  const detached = isPreviewDetached(useFilesStore.getState().projectId);
  const settings = useSettingsStore.getState();
  if (useZenStore.getState().active && !settings.zenShowPdfOnCompile) return;
  if (settings.viewMode === "editor" && !detached) settings.setViewMode("split");
}

export function showPreviewPane(): void {
  const settings = useSettingsStore.getState();
  if (settings.workspaceHidden || settings.viewMode === "editor") {
    settings.setViewMode(settings.viewMode === "pdf" ? "pdf" : "split");
  }
}

export function canDetachPreview(projectId: string | null): boolean {
  return projectId !== null && !isPreviewDetached(projectId) && useCompileStore.getState().pdfBytes !== null;
}

export async function detachPreview(): Promise<void> {
  const { projectId, projectName } = useFilesStore.getState();
  if (!projectId) return;
  const [{ openPreviewWindow }, { mainPreviewWindowState }] = await Promise.all([
    import("@/lib/preview-window"),
    import("@/lib/preview-state"),
  ]);
  await openPreviewWindow(projectId, projectName ?? "", mainPreviewWindowState()).catch((error: unknown) =>
    logError("open preview window", error),
  );
}

export function dockPreview(): void {
  if (!isPreviewDetached(useFilesStore.getState().projectId)) return;
  void import("@/lib/preview-window")
    .then((module) => module.reattachPreviewWindow())
    .catch((error: unknown) => logError("bring the PDF preview back into the window", error));
}

export function showPreviewInWindow(): void {
  dockPreview();
  showPreviewPane();
}

export function togglePreviewPane(): boolean {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId || isPreviewDetached(projectId)) return false;
  const settings = useSettingsStore.getState();
  const shown = !settings.workspaceHidden && settings.viewMode !== "editor";
  settings.setViewMode(shown ? "editor" : "split");
  return true;
}

export function recompileWithPreview(options?: RecompileOptions) {
  revealPreviewForCompile();
  return useCompileStore.getState().recompile(options);
}
