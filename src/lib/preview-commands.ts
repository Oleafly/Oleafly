import { getCurrentWindow } from "@tauri-apps/api/window";
import { askAiAboutCompileErrors } from "@/features/ask-ai-compile-errors";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { isCompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { type CompileOfferAction, loadOfferStores, runCompileOffer } from "@/lib/compile-offer-view";
import { applyShellEscape, offerTexSetupAfterSwitch } from "@/lib/latex-compile-actions";
import { logError } from "@/lib/log";
import { isMainShortcut, raisesMain } from "@/lib/preview-shortcuts";
import { isCalepinEngine, runsDocumentCode } from "@/lib/notebook-engines";
import { toast } from "@/lib/toast";
import { applyTypstCompileOptions, chooseTypstVariant } from "@/lib/typst-compile-actions";
import type { TypstOptionsUpdate } from "@/lib/typst-options";
import { useCompileStore } from "@/store/compile";
import { openCompilerOptionsSettings } from "@/store/compiler-options";
import { engineSwitchToastKey, useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useFontPacksStore } from "@/store/font-packs";
import { usePdfViewStore } from "@/store/pdf-view";
import { loadCompileOfferView, mainPreviewWorkspace, type PreviewWorkspace, type PreviewWorkspaceCommand } from "@/store/preview-workspace";
import { useSettingsStore } from "@/store/settings";
import { useStopOnErrorStore } from "@/store/stop-on-error";

const OFFER_KINDS = new Set([
  "accept",
  "install-typst",
  "default-typst",
  "install-tool",
  "tool-settings",
  "runtime",
  "install-tex",
  "tectonic",
  "tex-settings",
]);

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

function offerAction(value: unknown): CompileOfferAction | null {
  if (typeof value !== "object" || value === null) return null;
  const kind = (value as { kind?: unknown }).kind;
  return typeof kind === "string" && OFFER_KINDS.has(kind) ? (value as CompileOfferAction) : null;
}

async function loadPreviewWorkspaceStores(workspace: PreviewWorkspace | null): Promise<void> {
  if (!workspace) return;
  await loadCompileOfferView();
  loadOfferStores(workspace.projectId);
  if (workspace.fontPacks && useFontPacksStore.getState().status === "idle") void useFontPacksStore.getState().load();
}

async function installFontPack(pack: unknown): Promise<boolean> {
  const fonts = useFontPacksStore.getState();
  if (typeof pack !== "string" || !fonts.packs.some((entry) => entry.id === pack && !entry.installed)) return false;
  if (!(await fonts.install(pack))) return false;
  await useFilesStore.getState().refreshEngine();
  void useCompileStore.getState().recompile();
  return true;
}

async function run(projectId: string, payload: PreviewWorkspaceCommand, raise: () => Promise<void>): Promise<unknown> {
  const compile = useCompileStore.getState();
  const files = useFilesStore.getState();
  switch (payload.action) {
    case "compile":
      if (payload.fromScratch === true) await compile.recompile({ fromScratch: true });
      else await compile.recompile();
      return null;
    case "stop": await compile.stopCompile(); return null;
    case "ready": return null;
    case "clear-log": compile.clearLog(); return null;
    case "load-stores": await loadPreviewWorkspaceStores(mainPreviewWorkspace()); return null;
    case "install-font-pack": return installFontPack(payload.pack);
    case "offer": {
      const action = offerAction(payload.offer);
      if (!action) return null;
      await runCompileOffer(projectId, action);
      if (action.kind.endsWith("settings")) await raise();
      return null;
    }
    case "preview-page":
      if (Number.isInteger(payload.page) && payload.page >= 1) usePdfViewStore.getState().setPage(payload.page);
      return null;
    case "auto-compile":
      if (typeof payload.value === "boolean") compile.setAutoCompile(payload.value);
      return null;
    case "syntax-check":
      if (typeof payload.value === "boolean") compile.setCheckSyntaxBeforeCompile(payload.value);
      return null;
    case "stop-on-error":
      if (payload.value === null || typeof payload.value === "boolean") {
        useStopOnErrorStore.getState().select(projectId, payload.value);
      }
      return null;
    case "compile-mode":
      if (payload.value === "normal" || payload.value === "fast") compile.setCompileMode(payload.value);
      return null;
    case "engine":
      if (payload.engine === "xetex" || (payload.engine === "latexmk" &&
        [null, undefined, "pdflatex", "xelatex", "lualatex", "uplatex", "platex"].includes(payload.flavor))) {
        await files.setEngine(payload.engine, payload.flavor);
        if (payload.engine === "latexmk") await offerTexSetupAfterSwitch();
      } else if ((payload.engine === "typst" || payload.engine === "calepin") &&
        (files.engine.id === "typst" || isCalepinEngine(files.engine))) {
        await files.setEngine(payload.engine);
      }
      return null;
    case "code-execution":
      if (typeof payload.value === "boolean" && runsDocumentCode(files.engine)) {
        await applyShellEscape(payload.value, { recompile: true });
      }
      return null;
    case "typst-version":
      if (payload.version === null || typeof payload.version === "string") await files.setTypstVersion(payload.version);
      return null;
    case "typst-options": {
      const update = typstOptionsUpdate(payload);
      if (update) await applyTypstCompileOptions(update);
      return null;
    }
    case "typst-variant":
      if (payload.variant === null ||
        (typeof payload.variant === "string" && files.engine.typst_options?.variants.includes(payload.variant))) {
        chooseTypstVariant(payload.variant);
      }
      return null;
    case "refresh-files": await files.refreshTree(); return null;
    case "trust-folder": await useFolderAccessStore.getState().grant("folder"); return null;
    case "export-page-pdf": {
      if (typeof payload.mainDocument !== "string" || payload.mainDocument !== compile.htmlOutput?.mainDocument) return null;
      await raise();
      const { exportCurrentDocument } = await import("@/features/export");
      await exportCurrentDocument("pdf", payload.mainDocument);
      return null;
    }
    case "pdf-settings":
      useSettingsStore.getState().openSettingsAt("appearance", "pdf");
      await raise();
      return null;
    case "compiler-options":
      openCompilerOptionsSettings();
      await raise();
      return null;
    case "source-location": {
      if ((payload.file !== null && typeof payload.file !== "string") || !Number.isInteger(payload.line) || payload.line < 1) return null;
      const { openFileAndGotoLine } = await import("@/features/synctex");
      if (Number.isInteger(payload.column) && (payload.column ?? 0) >= 1) await openFileAndGotoLine(payload.file, payload.line, payload.column);
      else await openFileAndGotoLine(payload.file, payload.line);
      await raise();
      return null;
    }
    case "inverse": {
      const click = inverseClick(payload);
      if (!click) return null;
      const { inverseFromClick } = await import("@/features/synctex");
      if (await inverseFromClick(click.page, click.x, click.y, click.word, click.checkpoint, click.wordContext)) await raise();
      return null;
    }
    case "revealed": {
      const { revealedInWindow } = await import("@/lib/reveal-preview");
      revealedInWindow(payload.reveal, payload.ok);
      return null;
    }
    case "shortcut": {
      if (!isMainShortcut(payload.id)) return null;
      const { runMainShortcut } = await import("@/lib/preview-shortcut-actions");
      if ((await runMainShortcut(payload.id)) && raisesMain(payload.id)) await raise();
      return null;
    }
    case "ask-ai":
      await askAiAboutCompileErrors();
      await raise();
      return null;
  }
  return null;
}

export async function runPreviewCommand(projectId: string, payload: PreviewWorkspaceCommand, remote: boolean): Promise<unknown> {
  if (projectId !== useFilesStore.getState().projectId) return null;
  const raise = async () => {
    if (remote) await getCurrentWindow().setFocus();
  };
  try {
    return await run(projectId, payload, raise);
  } catch (error) {
    void logError(`preview command ${payload.action}`, error);
    if (payload.action === "engine" || payload.action === "typst-version") {
      const fallback = payload.action === "engine"
        ? i18n.t(($) => $.shell.enginePicker.switchFailed)
        : i18n.t(($) => $.shell.compile.typstVersion.switchFailed);
      toast.errorUnique(engineSwitchToastKey(projectId), decodeAppError(error) ? describeError(error) : fallback);
    }
    throw error;
  }
}
