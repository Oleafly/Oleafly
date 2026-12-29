import type { AppCommandId } from "@oleafly/actions";
import { i18n } from "@/i18n";
import { getEditorView } from "@/components/editor/cm/controller";
import { withoutCompileHooks } from "@/lib/compile-hooks";
import { revealPreviewForCompile, showCompileLog, showPreviewPane } from "@/lib/compile-preview";
import type { CompileResult } from "@/lib/tauri";
import { type RecompileOptions, useCompileStore } from "@/store/compile";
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

const RECOMPILES = {
  recompile: {},
  "recompile-from-scratch": { fromScratch: true },
  "recompile-despite-errors": { despiteErrors: true },
} satisfies Partial<Record<AppCommandId, RecompileOptions>>;

const madePdf = (result: CompileResult, options: RecompileOptions): boolean =>
  result.ok || (options.despiteErrors === true && result.has_pdf);

async function recompile(options: RecompileOptions, projectId: string, stopped: () => boolean): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await compileIdle(stopped);
    if (stopped() || useFilesStore.getState().projectId !== projectId) return null;
    revealPreviewForCompile();
    const watch = setInterval(() => {
      if (!stopped()) return;
      clearInterval(watch);
      void useCompileStore.getState().stopCompile();
    }, STOP_CHECK_MS);
    const result = await withoutCompileHooks(() => useCompileStore.getState().recompile(options)).finally(() => clearInterval(watch));
    if (result) return madePdf(result, options) ? null : i18n.t(($) => $.automation.run.compileFailed);
    if (useCompileStore.getState().status !== "compiling") break;
  }
  return i18n.t(($) => $.automation.run.compileDidNotRun);
}

export async function runAppCommand(command: AppCommandId, projectId: string, stopped: () => boolean): Promise<string | null> {
  switch (command) {
    case "recompile":
    case "recompile-from-scratch":
    case "recompile-despite-errors":
      return recompile(RECOMPILES[command], projectId, stopped);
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
