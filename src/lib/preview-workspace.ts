import { isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  compileLogCleared,
  useCompileStore,
  type CompiledHtmlOutput,
  type CompileState,
  type LivePreviewState,
} from "@/store/compile";
import { engineSwitchToastKey, useFilesStore } from "@/store/files";
import { useCompileRootStore } from "@/store/compile-root";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import { askAiAboutCompileErrors } from "@/features/ask-ai-compile-errors";
import { i18n } from "@/i18n";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { decodeAppError, describeError } from "@/lib/app-error";
import type { TexFlavor } from "@/lib/tauri";
import { isCompileSuccessCheckpoint, type CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { previewWindowState } from "@/lib/preview-state";
import { currentProjectStateRevision } from "@/lib/project-state-revision";
import type { PreviewWindowState } from "@/lib/preview-window";
import { mainDocumentMissing } from "@/lib/main-document";
import { effectiveMainDocMissing, insideQuartoProject, resolveCompileTarget } from "@/lib/tex-root";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { usePdfViewStore } from "@/store/pdf-view";
import { activeTypstVariant, useTypstVariantStore } from "@/store/typst-variant";
import { applyTypstCompileOptions, chooseTypstVariant } from "@/lib/typst-compile-actions";
import type { TypstOptionsUpdate } from "@/lib/typst-options";
import { applyShellEscape, offerTexSetupAfterSwitch } from "@/lib/latex-compile-actions";
import { isCalepinEngine, isNotebookEngine, shownHtmlOutput } from "@/lib/notebook-engines";
import { childWindowLabel, ownerWindowLabel } from "@/lib/child-windows";
import { listenHere } from "@/lib/window-events";

type FileState = ReturnType<typeof useFilesStore.getState>;
export interface PreviewWorkspaceSnapshot extends
  Pick<CompileState, "status" | "log" | "errors" | "diagnostics" | "compileTimeMs" |
    "autoCompile" | "compileMode" | "checkSyntaxBeforeCompile" | "stopOnFirstError">,
  Pick<FileState, "engine" | "engineLoaded" | "mainDoc"> {
  projectId: string;
  projectName?: string;
  compileRevision: number;
  noMainDocument: boolean;
  systemTexLocked: boolean;
  logCleared?: boolean;
  typstVariant?: string | null;
  livePreview?: LivePreviewState;
  previewState?: PreviewWindowState;
  htmlOutput?: CompiledHtmlOutput | null;
  pageSavable?: boolean;
}

export type PreviewWorkspaceCommand =
  | { action: "compile"; fromScratch?: boolean }
  | { action: "stop" | "ready" | "pdf-settings" | "settings" | "refresh-files" | "ask-ai" | "trust-folder" | "clear-log" }
  | { action: "export-page-pdf"; mainDocument: string }
  | { action: "preview-page"; page: number }
  | { action: "auto-compile" | "syntax-check" | "stop-on-error" | "code-execution"; value: boolean }
  | { action: "compile-mode"; value: "normal" | "fast" }
  | { action: "engine"; engine: string; flavor?: TexFlavor | null }
  | { action: "typst-version"; version: string | null }
  | ({ action: "typst-options" } & Pick<TypstOptionsUpdate, "systemFonts" | "reproducible">)
  | { action: "typst-variant"; variant: string | null }
  | { action: "source-location"; file: string | null; line: number; column?: number }
  | {
    action: "inverse";
    page: number;
    x: number;
    y: number;
    word?: string;
    wordContext?: { before: string; after: string };
    checkpoint: CompileSuccessCheckpoint;
  };

function inverseClick({ page, x, y, word, wordContext, checkpoint }: { page?: unknown; x?: unknown; y?: unknown; word?: unknown; wordContext?: unknown; checkpoint?: unknown }) {
  if (!Number.isInteger(page) || (page as number) < 1 || !Number.isFinite(x) || !Number.isFinite(y) || !isCompileSuccessCheckpoint(checkpoint)) return null;
  const { before, after } = (wordContext ?? {}) as { before?: unknown; after?: unknown };
  return {
    page: page as number,
    x: x as number,
    y: y as number,
    word: typeof word === "string" ? word : undefined,
    wordContext: typeof before === "string" && typeof after === "string" ? { before, after } : undefined,
    checkpoint,
  };
}

function typstOptionsUpdate(payload: { systemFonts?: unknown; reproducible?: unknown }): TypstOptionsUpdate | null {
  if (typeof payload.systemFonts === "boolean") return { systemFonts: payload.systemFonts };
  if (typeof payload.reproducible === "boolean") return { reproducible: payload.reproducible };
  return null;
}

export function sendPreviewCommand(projectId: string, command: PreviewWorkspaceCommand): Promise<void> {
  return emitTo(ownerWindowLabel(), "preview:command", { projectId, ...command });
}

export async function startPreviewWorkspaceBridge(): Promise<() => void> {
  if (!isTauri()) return () => {};
  const preview = childWindowLabel("preview");
  const publish = () => {
    const files = useFilesStore.getState();
    const projectId = files.projectId;
    if (!projectId || usePreviewDetachedStore.getState().projectId !== projectId) return;
    const compile = useCompileStore.getState();
    const previewState = previewWindowState(compile.status, compile.lastAttemptIdentity, compile.lastCompileCheckpoint, compile.failureReason);
    void emitTo(preview, "preview:workspace", {
      projectId, projectName: files.projectName, engine: files.engine, engineLoaded: files.engineLoaded, mainDoc: files.mainDoc,
      status: compile.status, log: compile.log, errors: compile.errors, diagnostics: compile.diagnostics,
      compileTimeMs: compile.compileTimeMs, compileRevision: compile.lastCompileCheckpoint?.outputRevision ?? 0,
      autoCompile: compile.autoCompile, compileMode: compile.compileMode,
      checkSyntaxBeforeCompile: compile.checkSyntaxBeforeCompile, stopOnFirstError: compile.stopOnFirstError,
      noMainDocument: effectiveMainDocMissing(resolveCompileTarget()),
      systemTexLocked: folderIsRestricted(useFolderAccessStore.getState(), projectId),
      typstVariant: activeTypstVariant(projectId, files.engine),
      livePreview: compile.livePreview,
      ...(compileLogCleared(compile) ? { logCleared: true } : {}),
      ...(compile.htmlOutput && shownHtmlOutput(compile.htmlOutput, files, resolveCompileTarget().mainDoc)
        ? {
            htmlOutput: compile.htmlOutput,
            pageSavable: !insideQuartoProject(files.tree, compile.htmlOutput.mainDocument),
          }
        : {}),
      previewState: previewState?.identity.projectId === projectId
        ? { ...previewState, projectStateRevision: currentProjectStateRevision() } : undefined,
    } satisfies PreviewWorkspaceSnapshot).catch(() => {});
  };
  const offRequest = await listenHere<PreviewWorkspaceCommand & { projectId?: string }>("preview:command", ({ payload }) => {
    const projectId = payload?.projectId;
    if (!projectId || projectId !== useFilesStore.getState().projectId) return;
    const run = async () => {
      const compile = useCompileStore.getState();
      const files = useFilesStore.getState();
      switch (payload.action) {
        case "compile":
          if (payload.fromScratch === true) await compile.recompile({ fromScratch: true });
          else await compile.recompile();
          break;
        case "stop": await compile.stopCompile(); break;
        case "ready": publish(); break;
        case "clear-log": compile.clearLog(); break;
        case "preview-page":
          if (Number.isInteger(payload.page) && payload.page >= 1) usePdfViewStore.getState().setPage(payload.page);
          break;
        case "auto-compile":
          if (typeof payload.value === "boolean") compile.setAutoCompile(payload.value);
          break;
        case "syntax-check":
          if (typeof payload.value === "boolean") compile.setCheckSyntaxBeforeCompile(payload.value);
          break;
        case "stop-on-error":
          if (typeof payload.value === "boolean") compile.setStopOnFirstError(payload.value);
          break;
        case "compile-mode":
          if (payload.value === "normal" || payload.value === "fast") compile.setCompileMode(payload.value);
          break;
        case "engine":
          if (payload.engine === "xetex" || (payload.engine === "latexmk" &&
            [null, undefined, "pdflatex", "xelatex", "lualatex", "uplatex", "platex"].includes(payload.flavor))) {
            await files.setEngine(payload.engine, payload.flavor);
            if (payload.engine === "latexmk") await offerTexSetupAfterSwitch();
          } else if ((payload.engine === "typst" || payload.engine === "calepin") &&
            (files.engine.id === "typst" || isCalepinEngine(files.engine))) {
            await files.setEngine(payload.engine);
          }
          break;
        case "code-execution":
          if (typeof payload.value === "boolean" && isNotebookEngine(files.engine)) {
            await applyShellEscape(payload.value, { recompile: true });
          }
          break;
        case "typst-version":
          if (payload.version === null || typeof payload.version === "string") {
            await files.setTypstVersion(payload.version);
          }
          break;
        case "typst-options": {
          const update = typstOptionsUpdate(payload);
          if (update) await applyTypstCompileOptions(update);
          break;
        }
        case "typst-variant":
          if (payload.variant === null ||
            (typeof payload.variant === "string" && files.engine.typst_options?.variants.includes(payload.variant))) {
            chooseTypstVariant(payload.variant);
          }
          break;
        case "refresh-files": await files.refreshTree(); break;
        case "trust-folder": await useFolderAccessStore.getState().grant("folder"); break;
        case "export-page-pdf": {
          if (typeof payload.mainDocument !== "string" || payload.mainDocument !== compile.htmlOutput?.mainDocument) {
            break;
          }
          await getCurrentWindow().setFocus();
          const { exportCurrentDocument } = await import("@/features/export");
          await exportCurrentDocument("pdf", payload.mainDocument);
          break;
        }
        case "pdf-settings": {
          useSettingsStore.getState().openSettingsAt("appearance", "pdf");
          await getCurrentWindow().setFocus();
          break;
        }
        case "settings": {
          if (useTourStore.getState().activeTourId) break;
          useSettingsStore.getState().setSettingsOpen(true);
          await getCurrentWindow().setFocus();
          break;
        }
        case "source-location": {
          if ((payload.file !== null && typeof payload.file !== "string") || !Number.isInteger(payload.line) || payload.line < 1) break;
          const { openFileAndGotoLine } = await import("@/features/synctex");
          const column = Number.isInteger(payload.column) && (payload.column ?? 0) >= 1 ? payload.column : undefined;
          await openFileAndGotoLine(payload.file, payload.line, column);
          await getCurrentWindow().setFocus();
          break;
        }
        case "inverse": {
          const click = inverseClick(payload);
          if (!click) break;
          const { inverseFromClick } = await import("@/features/synctex");
          if (!(await inverseFromClick(click.page, click.x, click.y, click.word, click.checkpoint, click.wordContext))) break;
          await getCurrentWindow().setFocus();
          break;
        }
        case "ask-ai": {
          await askAiAboutCompileErrors();
          await getCurrentWindow().setFocus();
          break;
        }
      }
    };
    void run().catch((error) => {
      void logError(`preview command ${payload.action}`, error);
      if (payload.action !== "engine" && payload.action !== "typst-version") return;
      const fallback = payload.action === "engine"
        ? i18n.t(($) => $.shell.enginePicker.switchFailed)
        : i18n.t(($) => $.shell.compile.typstVersion.switchFailed);
      toast.errorUnique(
        engineSwitchToastKey(projectId),
        decodeAppError(error) ? describeError(error) : fallback,
      );
    });
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => { timer = undefined; publish(); }, 100);
  };
  const offCompile = useCompileStore.subscribe(schedule);
  const offRoots = useCompileRootStore.subscribe(schedule);
  const offDetached = usePreviewDetachedStore.subscribe(schedule);
  let noMainDocument = effectiveMainDocMissing(resolveCompileTarget());
  let compileTarget = resolveCompileTarget().mainDoc;
  const offFiles = useFilesStore.subscribe((next, previous) => {
    const target = resolveCompileTarget();
    const missing = effectiveMainDocMissing(target);
    const missingChanged = missing !== noMainDocument || target.mainDoc !== compileTarget;
    noMainDocument = missing;
    compileTarget = target.mainDoc;
    if (next.engine !== previous.engine || next.engineLoaded !== previous.engineLoaded || next.mainDoc !== previous.mainDoc ||
      next.projectName !== previous.projectName || missingChanged ||
      mainDocumentMissing(next) !== mainDocumentMissing(previous)) schedule();
  });
  const offAccess = useFolderAccessStore.subscribe((next, previous) => {
    const projectId = useFilesStore.getState().projectId;
    if (folderIsRestricted(next, projectId) !== folderIsRestricted(previous, projectId)) schedule();
  });
  const offVariant = useTypstVariantStore.subscribe(schedule);
  return () => { offRequest(); offCompile(); offRoots(); offDetached(); offFiles(); offAccess(); offVariant(); clearTimeout(timer); };
}
