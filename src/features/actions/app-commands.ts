import type { AppCommandId } from "@oleafly/actions";
import { i18n } from "@/i18n";
import { getEditorView } from "@/components/editor/cm/controller";
import { withoutCompileHooks } from "@/lib/compile-hooks";
import { revealPreviewForCompile, showCompileLog, showPreviewPane } from "@/lib/compile-preview";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { openCompiledPdf } from "./ipc";

const STOP_CHECK_MS = 200;

function compileIdle(stopped: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (useCompileStore.getState().status !== "compiling") {
      resolve();
      return;
    }
    const finish = () => {
      clearInterval(timer);
      unsubscribe();
      resolve();
    };
    const timer = setInterval(() => {
      if (stopped()) finish();
    }, STOP_CHECK_MS);
    const unsubscribe = useCompileStore.subscribe((state) => {
      if (state.status !== "compiling") finish();
    });
  });
}

async function recompile(fromScratch: boolean, projectId: string, stopped: () => boolean): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await compileIdle(stopped);
    if (stopped() || useFilesStore.getState().projectId !== projectId) return null;
    revealPreviewForCompile();
    const watch = setInterval(() => {
      if (!stopped()) return;
      clearInterval(watch);
      void useCompileStore.getState().stopCompile();
    }, STOP_CHECK_MS);
    const result = await withoutCompileHooks(() => useCompileStore.getState().recompile({ fromScratch })).finally(() => clearInterval(watch));
    if (result) return result.ok ? null : i18n.t(($) => $.automation.run.compileFailed);
    if (useCompileStore.getState().status !== "compiling") break;
  }
  return i18n.t(($) => $.automation.run.compileDidNotRun);
}

export async function runAppCommand(command: AppCommandId, projectId: string, stopped: () => boolean): Promise<string | null> {
  switch (command) {
    case "recompile":
    case "recompile-from-scratch":
      return recompile(command === "recompile-from-scratch", projectId, stopped);
    case "save-all":
      await useFilesStore.getState().saveAllDirty();
      return null;
    case "show-pdf":
      showPreviewPane();
      return null;
    case "go-to-pdf": {
      const { forwardFromCursor } = await import("@/features/synctex");
      await forwardFromCursor();
      return null;
    }
    case "open-pdf":
      await openCompiledPdf(projectId, useFilesStore.getState().projectName ?? "");
      return null;
    case "show-log":
      showCompileLog();
      return null;
    case "format-document": {
      const view = getEditorView();
      if (!view) return i18n.t(($) => $.automation.run.noOpenFile);
      const { formatWithLanguageService } = await import("@/components/editor/cm/language-service-format");
      const outcome = await formatWithLanguageService(view, "document", { quiet: true });
      return outcome === "formatted" || outcome === "unchanged" ? null : i18n.t(($) => $.automation.run.notFormatted);
    }
    case "save-version": {
      const { checkpointSave } = await import("@/lib/checkpoints");
      await useFilesStore.getState().saveAllDirty();
      await checkpointSave(projectId);
      return null;
    }
  }
}
