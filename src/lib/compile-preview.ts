import { useCompileStore, type RecompileOptions } from "@/store/compile";
import { shownPdfBytes } from "@/lib/compile-checkpoint";
import { useFilesStore } from "@/store/files";
import { createEmitter } from "@/lib/emitter";
import { logError } from "@/lib/log";
import { type GroupPane, paneVisibility } from "@/store/pane-layout";
import { isPreviewDetached } from "@/store/preview-detached";
import { useSettingsStore, type ViewMode } from "@/store/settings";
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
  return projectId !== null && !isPreviewDetached(projectId) && shownPdfBytes(useCompileStore.getState()) !== null;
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

const compileLogRequests = createEmitter();
let compileLogWanted = false;

export const subscribeCompileLogRequests = compileLogRequests.subscribe;

export function takeCompileLogRequest(): boolean {
  const wanted = compileLogWanted;
  compileLogWanted = false;
  return wanted;
}

export function showCompileLog(): void {
  const projectId = useFilesStore.getState().projectId;
  if (projectId && isPreviewDetached(projectId)) {
    void import("@/lib/reveal-preview")
      .then((reveal) => reveal.showInPreviewWindow(projectId, "logs", true))
      .catch((error: unknown) => logError("show the compile log in the PDF window", error));
    return;
  }
  compileLogWanted = true;
  showPreviewPane();
  compileLogRequests.emit();
}

const compileOptionsRequests = createEmitter();

export const subscribeCompileOptionsRequests = compileOptionsRequests.subscribe;

export function showCompileOptions(): void {
  compileOptionsRequests.emit();
}

export function showPreviewInWindow(): void {
  dockPreview();
  showPreviewPane();
}

function documentView(editor: boolean, pdf: boolean): ViewMode | null {
  if (editor && pdf) return "split";
  if (editor) return "editor";
  return pdf ? "pdf" : null;
}

export function togglePane(pane: GroupPane): void {
  const settings = useSettingsStore.getState();
  const shown = paneVisibility(settings);
  if (pane === "assistant") {
    settings.setAssistantOpen(!shown.assistant);
    return;
  }
  if (pane === "terminal") {
    settings.setTerminalOpen(!shown.terminal);
    return;
  }
  const pdf = pane === "pdf" ? !shown.pdf : shown.pdf;
  const view = documentView(pane === "editor" ? !shown.editor : shown.editor, pdf);
  if (view) {
    if (pdf) dockPreview();
    settings.setViewMode(view);
  } else if (shown.assistant) {
    settings.setLayoutPreset("ai-only");
  }
}

export function togglePreviewPane(): boolean {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId || isPreviewDetached(projectId)) return false;
  togglePane("pdf");
  return true;
}

export function recompileWithPreview(options?: RecompileOptions) {
  revealPreviewForCompile();
  return useCompileStore.getState().recompile(options);
}
