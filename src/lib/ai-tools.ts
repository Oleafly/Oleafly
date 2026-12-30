import { decodeAppError, describeError } from "@/lib/app-error";
import { getConfigCached } from "@/lib/config-cache";
import {
  agentExec,
  agentExecAuthorize,
  agentExecCwd,
  agentExecRegisterExternal,
  readFileContent,
  writeFileContent,
  createFile,
  deleteFile,
  renameFile as renameFileCmd,
  listFiles,
  searchProject,
  compileIsolated,
  readIsolatedPdf,
  readProjectBytes,
  writeProjectBytes,
  projectMutationGeneration,
  renderTypstSnippet,
  compileProject,
  readCompiledPdf,
  type CompileResult,
} from "@/lib/tauri";
import {
  createOleaflyTools as createOleaflyToolsCore,
  createFigureTools as createFigureToolsCore,
  type AiToolsHost,
  type ProjectIndexView,
  type CompileToolOutcome,
  type ConfirmFn,
  type TypstFigureRender,
} from "@oleafly/ai-tools";
import { figureToolEngine } from "@/lib/document-engine";
import { useFilesStore, type OpenFileOptions } from "@/store/files";
import { codedSaveFailure } from "@/store/save-flush-error";
import { projectFolderIsReadOnly, readOnlyFolderMessageInEnglish } from "@/store/folder-access";
import { refreshOpenFilesFromDisk } from "@/lib/external-file-changes";
import { compileIsBusy, failureOutsideSource, useCompileStore } from "@/store/compile";
import { shownPdfBytes } from "@/lib/compile-checkpoint";
import { agentCompileAllowed } from "@/lib/open-compile";
import { useIndexStore } from "@/store/project-index";
import { isPreviewDetached } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { agentTodoView, useAgentTodoStore, WORKSPACE_TODO_SCOPE, type AgentTodo } from "@/store/agent-todos";
import { useAgentMemoryStore } from "@/store/agent-memory";
import { usePdfViewStore } from "@/store/pdf-view";
import {
  setLastFigurePreview,
  getLastFigurePreview,
  getFigureInsertTarget,
} from "@/lib/ai-figure";
import {
  getEditorView,
  insertAtCursor,
  replaceRange as replaceRangeInEditor,
} from "@/components/editor/cm/controller";
import { flushWysiwygPendingEdits, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { openProjectLocation } from "@/lib/open-location";
import { sharedWriteRefusal, writeSharedText } from "@/lib/shared-document-writes";

export type { ToolApprovalRequest, ConfirmFn } from "@oleafly/ai-tools";

function recordMutationResult(projectId: string, result: unknown): void {
  const generation =
    result && typeof result === "object" && "generation" in result
      ? (result as { generation?: unknown }).generation
      : undefined;
  if (typeof generation === "number" && Number.isSafeInteger(generation)) {
    useFilesStore.getState().recordMutationGeneration(projectId, generation);
  }
}

function assertFolderWritable(projectId: string): void {
  if (projectFolderIsReadOnly(projectId)) throw new Error(readOnlyFolderMessageInEnglish());
}

function assertSharedWritable(projectId: string): void {
  const refusal = sharedWriteRefusal(projectId);
  if (refusal) throw refusal;
}

const toolReads = new Map<string, string>();

function toolReadKey(projectId: string, path: string): string {
  return `${projectId}\0${path}`;
}

function forgetToolReads(projectId: string): void {
  for (const key of toolReads.keys()) {
    if (key.startsWith(`${projectId}\0`)) toolReads.delete(key);
  }
}

async function readToolFile(projectId: string, path: string): Promise<string> {
  const text = await readFileContent(projectId, path);
  toolReads.set(toolReadKey(projectId, path), text);
  return text;
}

async function prepareExternalMutation(projectId: string): Promise<number> {
  forgetToolReads(projectId);
  try {
    return await useFilesStore.getState().prepareExternalMutation(projectId);
  } catch (error) {
    throw codedSaveFailure(error) ?? error;
  }
}

function mutationAllowed(
  projectId: string,
  allowed: () => boolean,
): boolean {
  return useFilesStore.getState().projectId === projectId && allowed();
}

function currentDiskContent(projectId: string, path: string): Promise<string> {
  const cached = useFilesStore.getState().files[path]?.content;
  return Promise.resolve(cached ?? readFileContent(projectId, path));
}

function insertTargetPathFor(files: ReturnType<typeof useFilesStore.getState>): string {
  return files.activePath || files.mainDoc || files.engine?.main_document || "main.tex";
}

const ASSISTANT_OPENER: OpenFileOptions = { opener: "assistant" };

const TYPST_FIGURE_PPI = 192;
const COMPILE_SETTLE_POLL_MS = 100;
const COMPILE_SETTLE_TIMEOUT_MS = 300_000;
const COMPILE_DID_NOT_FINISH =
  "The compile did not finish because it was stopped or replaced. Run compile again.";
const COMPILE_STILL_RUNNING = "Another compile is still running. Run compile again once it finishes.";

async function compileSettled(deadline = Date.now() + COMPILE_SETTLE_TIMEOUT_MS): Promise<boolean> {
  if (!compileIsBusy()) return true;
  if (Date.now() >= deadline) return false;
  await new Promise((resolve) => setTimeout(resolve, COMPILE_SETTLE_POLL_MS));
  return compileSettled(deadline);
}

type CompileMarks = Pick<ReturnType<typeof useCompileStore.getState>, "lastCompiledAt" | "htmlOutput" | "partialOutput">;

function settledCompileOutcome(before: CompileMarks, settled: boolean): CompileToolOutcome {
  const state = useCompileStore.getState();
  const compiled =
    settled &&
    state.status === "success" &&
    (state.lastCompiledAt !== before.lastCompiledAt || state.htmlOutput !== before.htmlOutput);
  const failedInSource = settled && state.status === "error";
  const partial = failedInSource && state.partialOutput !== null && state.partialOutput !== before.partialOutput;
  const missing = settled ? COMPILE_DID_NOT_FINISH : COMPILE_STILL_RUNNING;
  const unfinished = failedInSource ? null : missing;
  return {
    ok: compiled,
    errors: state.errors,
    diagnostics: state.diagnostics,
    has_pdf: partial || (compiled && state.pdfBytes !== null),
    log: state.log,
    reason: compiled ? null : (failureOutsideSource() ?? unfinished),
    offer: state.offer?.kind ?? null,
    document: state.lastAttemptIdentity?.mainDocument ?? null,
  };
}

async function runAgentCompile(): Promise<CompileToolOutcome> {
  const compile = useCompileStore.getState();
  const { lastCompiledAt, htmlOutput, partialOutput } = compile;
  const result = await compile.recompile({ origin: "agent" });
  if (!result) {
    return settledCompileOutcome({ lastCompiledAt, htmlOutput, partialOutput }, await compileSettled());
  }
  const { offer, lastAttemptIdentity } = useCompileStore.getState();
  return {
    ...result,
    reason: result.ok ? null : failureOutsideSource(),
    offer: offer?.kind ?? null,
    document: lastAttemptIdentity?.mainDocument ?? null,
  };
}

async function renderTypstFigure(projectId: string, source: string): Promise<TypstFigureRender> {
  const { offline } = useSettingsStore.getState();
  const render = await renderTypstSnippet({
    source,
    format: "png",
    ppi: TYPST_FIGURE_PPI,
    projectId,
    ...(offline ? { offline } : {}),
  });
  if (render.status === "rendered" && render.image.format === "png") {
    return { ok: true, pngBase64: render.image.pngBase64, diagnostics: render.diagnostics };
  }
  return { ok: false, diagnostics: render.diagnostics };
}

function currentFigureEngine() {
  const { engine, engineLoaded } = useFilesStore.getState();
  return figureToolEngine(engine, engineLoaded);
}

const insertTargetPathHost: NonNullable<AiToolsHost["insertTargetPath"]> = (projectId) => {
  const files = useFilesStore.getState();
  return files.projectId === projectId ? insertTargetPathFor(files) : null;
};

function sourceEditorTakesEdits(): boolean {
  if (!isWysiwygActive()) return getEditorView() !== null;
  flushWysiwygPendingEdits();
  return false;
}

async function editOpenDocument(
  projectId: string,
  allowed: () => boolean,
  inSourceEditor: () => void,
  edited: (current: string) => string,
): Promise<boolean> {
  if (!mutationAllowed(projectId, allowed)) return false;
  assertFolderWritable(projectId);
  assertSharedWritable(projectId);
  if (sourceEditorTakesEdits()) {
    inSourceEditor();
    return true;
  }
  const path = insertTargetPathFor(useFilesStore.getState());
  const expectedGeneration = await prepareExternalMutation(projectId);
  const current = await currentDiskContent(projectId, path);
  if (!mutationAllowed(projectId, allowed)) return false;
  const next = edited(current);
  if (!(await writeSharedText(projectId, path, next, current, true))) {
    const result = await writeFileContent(projectId, path, next, expectedGeneration);
    recordMutationResult(projectId, result);
  }
  return useFilesStore.getState().applyExternalWrite(projectId, path, next, ASSISTANT_OPENER);
}

const BY_ASSISTANT = { byAssistant: true };

const insertAtCursorHost: AiToolsHost["insertAtCursor"] = (projectId, text, allowed = () => true) =>
  editOpenDocument(projectId, allowed, () => insertAtCursor(text, BY_ASSISTANT), (current) => {
    const documentEnd = current.lastIndexOf(String.raw`\end{document}`);
    const at = documentEnd >= 0 ? documentEnd : current.length;
    return `${current.slice(0, at)}${text}\n${current.slice(at)}`;
  });

const replaceRangeHost: AiToolsHost["replaceRange"] = (projectId, from, to, text, allowed = () => true) =>
  editOpenDocument(projectId, allowed, () => replaceRangeInEditor(from, to, text, BY_ASSISTANT), (current) => {
    const start = Math.max(0, Math.min(from, current.length));
    const end = Math.max(start, Math.min(to, current.length));
    return `${current.slice(0, start)}${text}${current.slice(end)}`;
  });

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function syncTexAvailable(): boolean {
  const files = useFilesStore.getState();
  if (!files.engineLoaded || files.engine?.capabilities?.supports_synctex !== true) return false;
  return shownPdfBytes(useCompileStore.getState()) !== null;
}

export async function revealEditorLine(path: string, line: number): Promise<boolean> {
  return openProjectLocation({ path, line }, { keepFocus: true, showEditor: false, opener: "assistant" });
}

function pdfInItsOwnWindow(): string | null {
  const { projectId } = useFilesStore.getState();
  return projectId !== null && isPreviewDetached(projectId) ? projectId : null;
}

async function showPreviewSurfaces(needsEditor: boolean, needsPdf: boolean): Promise<boolean> {
  if (pdfInItsOwnWindow()) return false;
  const settings = useSettingsStore.getState();
  const mode = settings.viewMode;
  let next: typeof mode | null = null;
  if (needsEditor && needsPdf && mode !== "split") next = "split";
  else if (needsEditor && !needsPdf && mode === "pdf") next = "editor";
  else if (needsPdf && !needsEditor && mode === "editor") next = "split";
  if (!next) return false;
  settings.setViewMode(next);
  await delay(60);
  return true;
}

const DETACHED_PAGE_WAIT_MS = 1500;

async function showPdfPage(page: number, waitMs: number): Promise<boolean> {
  const detached = pdfInItsOwnWindow();
  if (detached) {
    const { revealPageInWindow } = await import("@/lib/reveal-preview");
    return revealPageInWindow(detached, page, Math.max(waitMs, DETACHED_PAGE_WAIT_MS));
  }
  const { gotoPdfPage } = await import("@/components/pdf/pdfController");
  return gotoPdfPage(page, waitMs);
}

async function forwardSyncTexToRevealedLine(): Promise<void> {
  const { forwardFromCursor } = await import("@/features/synctex");
  await forwardFromCursor();
}

async function revealPdfTarget(
  page: number | undefined,
  state: {
    wantsPage: boolean;
    syncTexReady: boolean;
    editorRevealed: boolean;
    switched: boolean;
  },
  notes: string[],
): Promise<boolean> {
  const detached = pdfInItsOwnWindow() !== null;
  if (state.wantsPage) {
    const pdfRevealed = await showPdfPage(
      page as number,
      state.switched ? 1500 : 0,
    );
    if (!pdfRevealed) {
      notes.push(
        detached
          ? "The PDF is in its own window and is not showing a document there, so its page did not change. The PDF stayed in its own window."
          : "The PDF preview is not showing a document, so its page did not change.",
      );
    } else if (detached) {
      notes.push(`The PDF is in its own window, so page ${page} is shown there. It stayed in its own window.`);
    }
    return pdfRevealed;
  }
  if (state.editorRevealed && state.syncTexReady) {
    try {
      await forwardSyncTexToRevealedLine();
      if (detached) notes.push("The PDF is in its own window, and it jumps to the same spot there.");
    } catch {
      notes.push(detached ? "The PDF in its own window stayed where it was." : "The PDF preview stayed where it was.");
    }
  }
  return false;
}

const revealLocationHost = async (target: {
  path?: string;
  line?: number;
  page?: number;
}): Promise<{ revealed: boolean; note?: string }> => {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return { revealed: false, note: "No project is open." };

  const notes: string[] = [];
  const wantsPage = typeof target.page === "number";
  const wantsSyncTex = !wantsPage && !!target.path && typeof target.line === "number";
  const syncTexReady = wantsSyncTex && syncTexAvailable();
  if (wantsSyncTex && !syncTexReady && useFilesStore.getState().engine?.capabilities?.supports_synctex === true) {
    notes.push("Compile the project to move the PDF preview to the same spot.");
  }

  const switched = await showPreviewSurfaces(!!target.path, wantsPage || syncTexReady);

  let editorRevealed = false;
  if (target.path) {
    editorRevealed = await revealEditorLine(target.path, target.line ?? 1);
    if (!editorRevealed) notes.push(`Could not open ${target.path} in the editor.`);
  }

  const pdfRevealed = await revealPdfTarget(
    target.page,
    { wantsPage, syncTexReady, editorRevealed, switched },
    notes,
  );

  return {
    revealed: editorRevealed || pdfRevealed,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
};

const TODO_STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "completed", "cancelled"]);

function normalizedTodos(todos: { id: string; content: string; status: string }[]): AgentTodo[] {
  return todos.map((t) => ({
    id: t.id,
    content: t.content,
    status: (TODO_STATUSES.has(t.status) ? t.status : "pending") as AgentTodo["status"],
  }));
}

type ScopedAgentState = Pick<AiToolsHost, "getAgentTodos" | "setAgentTodos" | "rememberNote" | "forgetNote" | "listNotes">;

function scopedAgentState(scope: string): ScopedAgentState {
  return {
    getAgentTodos: () => agentTodoView(useAgentTodoStore.getState(), scope).todos,
    setAgentTodos: (todos) => useAgentTodoStore.getState().setTodos(normalizedTodos(todos), scope),
    rememberNote: (content) => {
      const note = useAgentMemoryStore.getState().add(content, scope);
      return note ? { id: note.id, content: note.content } : { error: "No project open or empty note" };
    },
    forgetNote: (id) => {
      useAgentMemoryStore.getState().remove(id, scope);
      return { success: true };
    },
    listNotes: () =>
      useAgentMemoryStore
        .getState()
        .view(scope)
        .notes.map((n) => ({ id: n.id, content: n.content })),
  };
}

const HOST: AiToolsHost = {
  getProjectId: () => useFilesStore.getState().projectId,
  readFileContent: readToolFile,
  writeFileContent: async (projectId, path, content, expectedGeneration) => {
    assertFolderWritable(projectId);
    assertSharedWritable(projectId);
    const base = toolReads.get(toolReadKey(projectId, path));
    toolReads.delete(toolReadKey(projectId, path));
    if (await writeSharedText(projectId, path, content, base, true)) return {};
    const result = await writeFileContent(projectId, path, content, expectedGeneration);
    recordMutationResult(projectId, result);
    return result;
  },
  createFile: async (projectId, path, isDir, expectedGeneration) => {
    assertFolderWritable(projectId);
    const result = await createFile(projectId, path, isDir, "error", expectedGeneration);
    recordMutationResult(projectId, result);
    return result;
  },
  deleteFile: async (projectId, path, expectedGeneration) => {
    assertFolderWritable(projectId);
    const result = await deleteFile(projectId, path, expectedGeneration);
    recordMutationResult(projectId, result);
    return result;
  },
  renameFile: async (projectId, from, to, expectedGeneration) => {
    assertFolderWritable(projectId);
    const path = await renameFileCmd(projectId, from, to, "error", expectedGeneration);
    const generation = await projectMutationGeneration(projectId).catch(() => null);
    if (generation !== null) {
      useFilesStore.getState().recordMutationGeneration(projectId, generation);
    }
    return { path, ...(generation === null ? {} : { generation }) };
  },
  setMainDoc: async (projectId, path) => {
    const files = useFilesStore.getState();
    if (files.projectId !== projectId) throw new Error("Project changed before setting main document");
    await files.setMainDoc(path);
    return { main_doc: useFilesStore.getState().mainDoc };
  },
  listFiles,
  searchProject,
  readProjectBytes: (projectId, path) => readProjectBytes(projectId, path),
  writeProjectBytes: async (projectId, relPath, b64, expectedGeneration) => {
    assertFolderWritable(projectId);
    const result = await writeProjectBytes(projectId, relPath, b64, expectedGeneration);
    recordMutationResult(projectId, result);
    return result;
  },
  prepareExternalMutation,
  applyExternalWrite: (projectId, path, content) => {
    const files = useFilesStore.getState();
    if (files.projectId !== projectId) return false;
    const applied = files.applyExternalWrite(projectId, path, content, ASSISTANT_OPENER);
    const finalContent = applied
      ? content
      : useFilesStore.getState().files[path]?.content ?? content;
    void import("@/lib/cross-window").then((m) =>
      m.notifyProjectFilesChanged(projectId, [path], {
        kind: "write",
        path,
        content: finalContent,
      }),
    );
    return applied;
  },
  applyExternalRename: (projectId, from, to) => {
    const files = useFilesStore.getState();
    if (files.projectId !== projectId) return false;
    const applied = files.applyExternalRename(projectId, from, to);
    if (!applied) return false;
    void import("@/lib/cross-window").then((m) =>
      m.notifyProjectFilesChanged(projectId, [from, to], { kind: "rename", from, to }),
    );
    return true;
  },
  applyExternalDelete: (projectId, path) => {
    const files = useFilesStore.getState();
    if (files.projectId !== projectId) return false;
    const applied = files.applyExternalDelete(projectId, path);
    void import("@/lib/cross-window").then((m) =>
      m.notifyProjectFilesChanged(projectId, [path], { kind: "delete", path }),
    );
    return applied;
  },
  refreshTree: async (projectId) => {
    const files = useFilesStore.getState();
    if (files.projectId !== projectId) return;
    await files.refreshTree();
  },
  refreshOpenFiles: refreshOpenFilesFromDisk,
  recompile: async () => {
    if (!agentCompileAllowed(useFilesStore.getState().mainDecision)) {
      throw new Error(
        "This folder has no main document yet, so compiling is off. Ask the user to pick a file and choose Set as main, then compile again.",
      );
    }
    return runAgentCompile();
  },
  getLastCompileFailure: () => {
    const { status, failureReason, partialOutput } = useCompileStore.getState();
    if (status !== "error" && status !== "unavailable" && !partialOutput) return null;
    return { reason: failureReason, ran: status !== "unavailable" };
  },
  getCompileLog: () => useCompileStore.getState().log,
  getPdfBytes: () => shownPdfBytes(useCompileStore.getState()),
  extractPdfText: async (bytes) => {
    const { extractPdfText } = await import("@/lib/pdf-text");
    return extractPdfText(bytes);
  },
  getPdfCursorPage: () => usePdfViewStore.getState().page,
  getProjectIndex: async () => {
    const idx = useIndexStore.getState();
    if (!idx.index) await idx.rebuildFromDisk();
    return (useIndexStore.getState().index ?? null) as unknown as ProjectIndexView | null;
  },
  compileIsolated: async (projectId, source) => {
    try {
      return await compileIsolated(projectId, source, useSettingsStore.getState().offline);
    } catch (error) {
      throw decodeAppError(error) ? new Error(describeError(error)) : error;
    }
  },
  readIsolatedPdf: (projectId) => readIsolatedPdf(projectId),
  pdfToPng: async (...args) => {
    const { pdfPageToPng } = await import("@/lib/pdf-image");
    return pdfPageToPng(...args);
  },
  setLastFigurePreview,
  getLastFigurePreview,
  getFigureInsertTarget,
  getFigureEngine: currentFigureEngine,
  renderTypstFigure,
  insertAtCursor: insertAtCursorHost,
  replaceRange: replaceRangeHost,
  insertTargetPath: insertTargetPathHost,
  getAiPdfCaptureEnabled: () => {
    try {
      const v = localStorage.getItem("oleafly:ai_pdf_capture");
      if (v === "0") return false;
      if (v === "1") return true;
    } catch {
      /* ignore */
    }
    return true;
  },
  revealLocation: revealLocationHost,
  ...scopedAgentState(WORKSPACE_TODO_SCOPE),
};

export function initAiPdfCaptureFlag(): void {
  void getConfigCached()
    .then((c) => {
      const on = c.ai_pdf_capture !== false;
      try {
        localStorage.setItem("oleafly:ai_pdf_capture", on ? "1" : "0");
      } catch {
        /* ignore */
      }
    })
    .catch(() => {});
}

export interface ProjectToolsHostOptions {
  projectId: () => string | null;
  scope: string;
  unavailable: string;
}

function scopedToolsHost(scope: string | undefined): AiToolsHost {
  return scope && scope !== WORKSPACE_TODO_SCOPE ? { ...HOST, ...scopedAgentState(scope) } : HOST;
}

export function createProjectToolsHost(options: ProjectToolsHostOptions): AiToolsHost {
  const refuse = () => Promise.reject(new Error(options.unavailable));
  return {
    ...scopedToolsHost(options.scope),
    getProjectId: options.projectId,
    setMainDoc: refuse,
    prepareExternalMutation: async (projectId) => {
      forgetToolReads(projectId);
      return projectMutationGeneration(projectId);
    },
    applyExternalWrite: () => true,
    applyExternalRename: () => true,
    applyExternalDelete: () => true,
    refreshTree: async () => {},
    refreshOpenFiles: () => {},
    recompile: refuse,
    getLastCompileFailure: () => null,
    getCompileLog: () => null,
    getPdfBytes: () => null,
    getPdfCursorPage: () => null,
    getProjectIndex: () => Promise.resolve(null),
    insertAtCursor: () => false,
    replaceRange: () => false,
    insertTargetPath: () => null,
    revealLocation: undefined,
  };
}

export interface TreeToolsHostOptions {
  projectId: string;
  scope: string;
  mainDoc: () => string;
}

const TREE_TOOL_UNAVAILABLE =
  "This chat works in its own copy of the project, so this tool is not available here. Edit the files directly instead.";

export function createTreeToolsHost(options: TreeToolsHostOptions): AiToolsHost {
  let last: CompileResult | null = null;
  let pdf: Uint8Array | null = null;
  const base = createProjectToolsHost({
    projectId: () => options.projectId,
    scope: options.scope,
    unavailable: TREE_TOOL_UNAVAILABLE,
  });
  return {
    ...base,
    recompile: async () => {
      const document = options.mainDoc();
      const result = await compileProject(options.projectId, document, useSettingsStore.getState().offline);
      last = result;
      pdf = result.has_pdf && !result.stopped ? new Uint8Array(await readCompiledPdf(options.projectId)) : null;
      return { ...result, has_pdf: pdf !== null, document };
    },
    getLastCompileFailure: () => (last && !last.ok ? { reason: null, ran: true } : null),
    getCompileLog: () => last?.log ?? null,
    getPdfBytes: () => pdf,
  };
}

export function createOleaflyTools(opts?: {
  confirm?: ConfirmFn;
  onImage?: (dataUrl: string) => void;
  mutationAllowed?: () => boolean;
  runId?: () => string | null;
  host?: AiToolsHost;
  toolScope?: string;
}) {
  return createOleaflyToolsCore(opts?.host ?? scopedToolsHost(opts?.toolScope), {
    ...opts,
    resolveExecCwd: agentExecCwd,
    authorizeExec: async (projectId, command, runIdOverride, callId?: string) => {
      const nativeRunId = runIdOverride ?? opts?.runId?.();
      const runId = nativeRunId ?? `external:${crypto.randomUUID()}`;
      if (!runId) throw new Error("The agent run ended before command approval.");
      if (runId.startsWith("external:")) await agentExecRegisterExternal(runId);
      const approvalToken = await agentExecAuthorize(projectId, command, runId, callId ?? null);
      return { approvalToken, runId };
    },
    execCommand: (projectId, command, authorization) =>
      agentExec(projectId, command, authorization.runId, authorization.approvalToken),
  });
}

export function createFigureTools(opts?: {
  confirm?: ConfirmFn;
  onImage?: (dataUrl: string) => void;
  mutationAllowed?: () => boolean;
  host?: AiToolsHost;
  toolScope?: string;
}) {
  return createFigureToolsCore(opts?.host ?? scopedToolsHost(opts?.toolScope), opts);
}
