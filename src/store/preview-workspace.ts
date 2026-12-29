import { create } from "zustand";
import type { LogDiagnostic } from "@oleafly/latex";
import type { AiReviewDone, AiReviewStatus } from "@/features/pdf-review/ai-review-run";
import { canUseSyncTexForCheckpoint } from "@/features/synctex";
import { useCommentsRail } from "@/components/collab/comments-rail";
import { i18n } from "@/i18n";
import type { LanguageServiceReadiness, ProjectAnalysisStatus } from "@/lib/analysis/project-snapshot";
import { type AnalysisReason, type AnalysisReasonKey, analysisReasonText } from "@/lib/analysis/reason";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { type CompileSuccessCheckpoint, shownCheckpoint, shownPdfBytes } from "@/lib/compile-checkpoint";
import type { CompileOfferAction, CompileOfferView, compileOfferView } from "@/lib/compile-offer-view";
import { shownHtmlOutput } from "@/lib/notebook-engines";
import type { PreviewEnvelope } from "@/lib/preview-protocol";
import type { MainShortcut } from "@/lib/preview-shortcuts";
import type { PreviewWindowState } from "@/lib/preview-window";
import type { ComponentInfo, CompileError, DocumentEngineDescriptor, TexFlavor } from "@/lib/tauri";
import { effectiveMainDocMissing, insideQuartoProject, resolveCompileTarget } from "@/lib/tex-root";
import type { TypstOptionsUpdate } from "@/lib/typst-options";
import { missingTypstFont } from "@/lib/typst-font-packs";
import {
  type CompiledHtmlOutput,
  type CompilePhase,
  type CompileRequestIdentity,
  type CompileStatus,
  compileLogCleared,
  isCompileCheckpointCurrent,
  type LivePreviewState,
  useCompileStore,
} from "@/store/compile";
import { useCompileRootStore } from "@/store/compile-root";
import { useEngineStore } from "@/store/engine";
import { useFilesStore } from "@/store/files";
import { useFontPacksStore } from "@/store/font-packs";
import { useNotebookToolchainStore } from "@/store/notebook-toolchain";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { projectFilesystemEpoch, useIndexStore } from "@/store/project-index";
import { useTypstToolchainStore } from "@/store/typst-toolchain";

export interface PreviewAnalysis {
  readiness: LanguageServiceReadiness;
  languageReason: string;
  status: ProjectAnalysisStatus;
  reason: string;
  reasonKey: AnalysisReasonKey | null;
  revision: number;
}

export interface PreviewFontPacks {
  packs: ComponentInfo[];
  installing: string | null;
}

export interface PreviewWorkspace extends Partial<Omit<PreviewEnvelope, "projectId">> {
  projectId: string;
  projectName: string;
  projectKind: string;
  projectLoading: boolean;
  engine: DocumentEngineDescriptor;
  engineLoaded: boolean;
  mainDoc: string;
  compileTarget: string;
  noMainDocument: boolean;
  status: CompileStatus;
  phase: CompilePhase;
  log: string;
  logCleared: boolean;
  errors: CompileError[];
  diagnostics: LogDiagnostic[] | null;
  compileTimeMs: number | null;
  failureReason: string | null;
  lastAttemptIdentity: CompileRequestIdentity | null;
  checkpoint: CompileSuccessCheckpoint | null;
  checkpointCurrent: boolean;
  syncTex: boolean;
  hasPdf: boolean;
  autoCompile: boolean;
  compileMode: "normal" | "fast";
  compileRevision?: number;
  checkSyntaxBeforeCompile?: boolean;
  stopOnFirstError?: boolean | null;
  stopOnErrorByDefault?: boolean;
  systemTexLocked?: boolean;
  typstVariant?: string | null;
  livePreview?: LivePreviewState;
  previewState?: PreviewWindowState;
  htmlOutput: CompiledHtmlOutput | null;
  pageSavable: boolean;
  canCompose: boolean;
  aiReview?: AiReviewStatus | null;
  aiReviewDone?: AiReviewDone | null;
  offer: CompileOfferView | null;
  analysis: PreviewAnalysis;
  fontPacks: PreviewFontPacks | null;
}

export type PreviewWorkspaceCommand =
  | { action: "compile"; fromScratch?: boolean }
  | { action: "stop" | "ready" | "pdf-settings" | "compiler-options" | "refresh-files" | "ask-ai" | "trust-folder" | "clear-log" | "load-stores" }
  | { action: "shortcut"; id: MainShortcut }
  | { action: "revealed"; reveal: string; ok: boolean }
  | { action: "install-font-pack"; pack: string }
  | { action: "offer"; offer: CompileOfferAction }
  | { action: "export-page-pdf"; mainDocument: string }
  | { action: "preview-page"; page: number }
  | { action: "auto-compile" | "syntax-check" | "code-execution"; value: boolean }
  | { action: "stop-on-error"; value: boolean | null }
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

export const usePreviewWorkspace = create<{ snapshot: PreviewWorkspace | null }>(() => ({ snapshot: null }));

let offerView: typeof compileOfferView | null = null;
let offerViewLoading: Promise<void> | null = null;
let offerViewVersion = 0;

export function loadCompileOfferView(): Promise<void> {
  offerViewLoading ??= import("@/lib/compile-offer-view").then((module) => {
    offerView = module.compileOfferView;
    offerViewVersion += 1;
    notify();
  });
  return offerViewLoading;
}

function offerOf(projectId: string): CompileOfferView | null {
  if (offerView) return offerView(projectId);
  const { offer } = useCompileStore.getState();
  const { engine } = useFilesStore.getState();
  if (offer?.projectId === projectId || (engine.id === "typst" && engine.typst_missing)) void loadCompileOfferView();
  return null;
}

const GLYPH_PACK_CODE = "typst.missing_glyphs_pack";

function wantsFontPack(errors: readonly CompileError[]): boolean {
  return errors.some((error) => error.code === GLYPH_PACK_CODE || missingTypstFont(error.message) !== null);
}

function analysisOf(projectId: string): PreviewAnalysis {
  const { snapshot } = useProjectAnalysisStore.getState();
  if (snapshot.identity.projectId !== projectId) {
    return { readiness: "not_run", languageReason: "", status: "not_run", reason: "", reasonKey: null, revision: 0 };
  }
  const slot = snapshot.projectIndex;
  const failure = "failure" in slot ? slot.failure : null;
  const reason: AnalysisReason | null = failure ? (failure.reason ?? null) : "reason" in slot ? (slot.reason ?? null) : null;
  return {
    readiness: snapshot.languageService.readiness,
    languageReason: analysisReasonText(snapshot.languageService.reason ?? null) ?? "",
    status: slot.status,
    reason: analysisReasonText(reason) ?? failure?.message ?? "",
    reasonKey: reason && "key" in reason ? reason.key : null,
    revision: snapshot.identity.projectRevision,
  };
}

export function buildPreviewWorkspace(): PreviewWorkspace | null {
  const files = useFilesStore.getState();
  const projectId = files.projectId;
  if (!projectId) return null;
  const compile = useCompileStore.getState();
  const target = resolveCompileTarget();
  const checkpoint = shownCheckpoint(compile);
  const htmlOutput = shownHtmlOutput(compile.htmlOutput, files, target.mainDoc);
  const fonts = useFontPacksStore.getState();
  const logCleared = compileLogCleared(compile);
  return {
    projectId,
    projectName: files.projectName,
    projectKind: files.projectKind,
    projectLoading: files.loading,
    engine: files.engine,
    engineLoaded: files.engineLoaded,
    mainDoc: files.mainDoc,
    compileTarget: target.mainDoc,
    noMainDocument: effectiveMainDocMissing(target),
    status: compile.status,
    phase: compile.phase,
    log: compile.log,
    logCleared,
    errors: compile.errors,
    diagnostics: compile.diagnostics,
    compileTimeMs: compile.compileTimeMs,
    failureReason: compile.failureReason,
    lastAttemptIdentity: compile.lastAttemptIdentity,
    checkpoint,
    checkpointCurrent: isCompileCheckpointCurrent(checkpoint),
    syncTex: canUseSyncTexForCheckpoint(checkpoint),
    hasPdf: shownPdfBytes(compile) !== null,
    autoCompile: compile.autoCompile,
    compileMode: compile.compileMode,
    htmlOutput,
    pageSavable: htmlOutput !== null && !insideQuartoProject(files.tree, htmlOutput.mainDocument),
    canCompose: useCommentsRail.getState().canCompose,
    offer: offerOf(projectId),
    analysis: analysisOf(projectId),
    fontPacks: !logCleared && wantsFontPack(compile.errors) ? { packs: fonts.packs, installing: fonts.installing } : null,
  };
}

const SOURCES = [
  useCompileStore,
  useFilesStore,
  useCompileRootStore,
  useProjectAnalysisStore,
  useIndexStore,
  useCommentsRail,
  useEngineStore,
  useTypstToolchainStore,
  useNotebookToolchainStore,
  useCollabEditorGate,
  useFontPacksStore,
] as const;

let cached: { key: unknown[]; value: PreviewWorkspace | null } = { key: [], value: null };
const listeners = new Set<() => void>();
let unsubscribe: (() => void) | null = null;

function inputs(): unknown[] {
  return [...SOURCES.map((store) => store.getState()), projectFilesystemEpoch(), offerViewVersion, i18n.language];
}

export function mainPreviewWorkspace(): PreviewWorkspace | null {
  const key = inputs();
  if (key.length === cached.key.length && key.every((input, index) => input === cached.key[index])) return cached.value;
  const value = buildPreviewWorkspace();
  cached = { key, value };
  return value;
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function followMainPreviewWorkspace(listener: () => void): () => void {
  listeners.add(listener);
  if (!unsubscribe) {
    const offs = SOURCES.map((store) => (store as { subscribe: (listener: () => void) => () => void }).subscribe(notify));
    unsubscribe = () => {
      for (const off of offs) off();
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !unsubscribe) return;
    unsubscribe();
    unsubscribe = null;
  };
}

export const WINDOW_PREVIEW_WORKSPACE = {
  subscribe: (listener: () => void) => usePreviewWorkspace.subscribe(listener),
  get: () => usePreviewWorkspace.getState().snapshot,
};

export const MAIN_PREVIEW_WORKSPACE = {
  subscribe: followMainPreviewWorkspace,
  get: mainPreviewWorkspace,
};
