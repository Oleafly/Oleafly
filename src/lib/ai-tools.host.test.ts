import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiToolsHost } from "@oleafly/ai-tools";
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };
import { APP_ERROR_PREFIX } from "@/lib/app-error";

const mocks = vi.hoisted(() => ({
  host: null as unknown,
  coreOptions: null as unknown,
  api: {
    agentExec: vi.fn(),
    agentExecAuthorize: vi.fn(),
    agentExecCwd: vi.fn(),
    agentExecRegisterExternal: vi.fn(),
    readFileContent: vi.fn(),
    writeFileContent: vi.fn(),
    createFile: vi.fn(),
    deleteFile: vi.fn(),
    renameFile: vi.fn(),
    listFiles: vi.fn(),
    searchProject: vi.fn(),
    compileIsolated: vi.fn(),
    readIsolatedPdf: vi.fn(),
    readProjectBytes: vi.fn(),
    writeProjectBytes: vi.fn(),
    projectMutationGeneration: vi.fn(),
    renderTypstSnippet: vi.fn(),
    getConfig: vi.fn(),
  },
  files: {
    projectId: "proj" as string | null,
    activePath: null as string | null,
    mainDoc: "",
    mainDecision: "auto",
    engine: { main_document: "main.typ" } as { main_document?: string } | null,
    engineLoaded: true,
    files: {} as Record<string, { content: string }>,
    prepareExternalMutation: vi.fn(async () => 3),
    applyExternalWrite: vi.fn(() => true),
    applyExternalRename: vi.fn(() => true),
    applyExternalDelete: vi.fn(() => true),
    recordMutationGeneration: vi.fn(),
    refreshTree: vi.fn(async () => {}),
    setMainDoc: vi.fn(async () => {}),
  },
  compile: {
    log: "compile log",
    pdfBytes: null as Uint8Array | null,
    recompile: vi.fn(),
    status: "idle" as string,
    lastCompiledAt: null as number | null,
    htmlOutput: null as { path: string } | null,
    partialOutput: null as object | null,
    failureReason: null as string | null,
    offer: null as { kind: string } | null,
    errors: [] as unknown[],
    diagnostics: null as unknown[] | null,
  },
  compileBusy: vi.fn(() => false),
  index: { index: null as unknown, rebuildFromDisk: vi.fn(async () => {}) },
  editorView: null as object | null,
  insertAtCursor: vi.fn(),
  replaceRange: vi.fn(),
  notifyProjectFilesChanged: vi.fn(),
  extractPdfText: vi.fn(async () => ({ pages: ["p1"], numPages: 1 })),
  pdfPageToPng: vi.fn(async () => "data:image/png;base64,AA"),
}));

vi.mock("@oleafly/ai-tools", () => ({
  createOleaflyTools: (host: unknown, options: unknown) => {
    mocks.host = host;
    mocks.coreOptions = options;
    return {};
  },
  createFigureTools: (host: unknown) => {
    mocks.host = host;
    return {};
  },
}));
vi.mock("@/lib/tauri", () => mocks.api);
vi.mock("@/store/files", () => ({ useFilesStore: { getState: () => mocks.files } }));
vi.mock("@/store/compile", () => ({
  compileIsBusy: () => mocks.compileBusy(),
  failureOutsideSource: () =>
    mocks.compile.failureReason === enPreview.empty.compileFailed ? null : mocks.compile.failureReason,
  useCompileStore: { getState: () => mocks.compile },
}));
vi.mock("@/store/project-index", () => ({ useIndexStore: { getState: () => mocks.index } }));
vi.mock("@/components/editor/cm/controller", () => ({
  getEditorView: () => mocks.editorView,
  insertAtCursor: mocks.insertAtCursor,
  replaceRange: mocks.replaceRange,
}));
vi.mock("@/lib/cross-window", () => ({ notifyProjectFilesChanged: mocks.notifyProjectFilesChanged }));
vi.mock("@/lib/pdf-text", () => ({ extractPdfText: mocks.extractPdfText }));
vi.mock("@/lib/pdf-image", () => ({ pdfPageToPng: mocks.pdfPageToPng }));

import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import { createFigureTools, createOleaflyTools, initAiPdfCaptureFlag } from "./ai-tools";
import { invalidateConfigCache } from "./config-cache";
import { useAgentMemoryStore } from "@/store/agent-memory";
import { useAgentTodoStore } from "@/store/agent-todos";
import { useFolderAccessStore } from "@/store/folder-access";
import { usePdfViewStore } from "@/store/pdf-view";
import { useSettingsStore } from "@/store/settings";

type CoreOptions = {
  resolveExecCwd: (projectId: string) => Promise<string>;
  authorizeExec: (
    projectId: string,
    command: string,
    runId?: string,
    callId?: string,
  ) => Promise<{ approvalToken: string; runId: string }>;
  execCommand: (projectId: string, command: string, authorization: { approvalToken: string; runId: string }) => Promise<unknown>;
};

function host(): AiToolsHost {
  createOleaflyTools();
  return mocks.host as AiToolsHost;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  for (const fn of Object.values(mocks.api)) fn.mockReset();
  mocks.files.projectId = "proj";
  mocks.files.activePath = null;
  mocks.files.mainDoc = "";
  mocks.files.engine = { main_document: "main.typ" };
  mocks.files.files = {};
  mocks.files.prepareExternalMutation.mockReset().mockResolvedValue(3);
  mocks.files.applyExternalWrite.mockReset().mockReturnValue(true);
  mocks.files.applyExternalRename.mockReset().mockReturnValue(true);
  mocks.files.applyExternalDelete.mockReset().mockReturnValue(true);
  mocks.files.recordMutationGeneration.mockReset();
  mocks.files.refreshTree.mockReset().mockResolvedValue(undefined);
  mocks.editorView = null;
  mocks.insertAtCursor.mockReset();
  mocks.replaceRange.mockReset();
  mocks.notifyProjectFilesChanged.mockReset();
  mocks.index.index = null;
  mocks.index.rebuildFromDisk.mockReset();
  useFolderAccessStore.setState({ projectId: null, status: null });
  localStorage.clear();
  invalidateConfigCache();
});

describe("editing the open document without a mounted editor", () => {
  it("inserts at the cursor through the editor when it is mounted", async () => {
    mocks.editorView = {};
    await expect(host().insertAtCursor("proj", "\\cite{x}")).resolves.toBe(true);
    expect(mocks.insertAtCursor).toHaveBeenCalledWith("\\cite{x}", { byAssistant: true });
    expect(mocks.api.writeFileContent).not.toHaveBeenCalled();
  });

  it("replaces a range in the mounted editor", async () => {
    mocks.editorView = {};
    await expect(host().replaceRange?.("proj", 1, 3, "new")).resolves.toBe(true);
    expect(mocks.replaceRange).toHaveBeenCalledWith(1, 3, "new", { byAssistant: true });
  });

  it("writes a clamped replacement to disk and records the new generation", async () => {
    mocks.files.activePath = "chapter.tex";
    mocks.files.files = { "chapter.tex": { content: "abcdef" } };
    mocks.api.writeFileContent.mockResolvedValue({ generation: 9 });
    await expect(host().replaceRange?.("proj", 2, 99, "Z")).resolves.toBe(true);
    expect(mocks.api.writeFileContent).toHaveBeenCalledWith("proj", "chapter.tex", "abZ", 3);
    expect(mocks.files.recordMutationGeneration).toHaveBeenCalledWith("proj", 9);
    expect(mocks.files.applyExternalWrite).toHaveBeenCalledWith("proj", "chapter.tex", "abZ", { opener: "assistant" });

    await host().replaceRange?.("proj", -5, 1, "Y");
    expect(mocks.api.writeFileContent).toHaveBeenLastCalledWith("proj", "chapter.tex", "Ybcdef", 3);
  });

  it("reads the target from disk and falls back to the engine's main document", async () => {
    mocks.files.mainDoc = "";
    mocks.api.readFileContent.mockResolvedValue("= Title");
    mocks.api.writeFileContent.mockResolvedValue({});
    await host().replaceRange?.("proj", 0, 1, "#");
    expect(mocks.api.readFileContent).toHaveBeenCalledWith("proj", "main.typ");
    expect(mocks.files.recordMutationGeneration).not.toHaveBeenCalled();

    mocks.files.engine = null;
    await host().replaceRange?.("proj", 0, 0, "%");
    expect(mocks.api.readFileContent).toHaveBeenLastCalledWith("proj", "main.tex");
  });

  it("refuses edits for another project or once the run stops allowing them", async () => {
    await expect(host().replaceRange?.("other", 0, 0, "x")).resolves.toBe(false);
    await expect(host().replaceRange?.("proj", 0, 0, "x", () => false)).resolves.toBe(false);
    let calls = 0;
    mocks.api.readFileContent.mockResolvedValue("text");
    await expect(host().replaceRange?.("proj", 0, 0, "x", () => ++calls < 2)).resolves.toBe(false);
    expect(mocks.api.writeFileContent).not.toHaveBeenCalled();
  });

  it("refuses edits to a read-only folder", async () => {
    useFolderAccessStore.setState({ projectId: "proj", status: { read_only: true, synced_with: null } });
    await expect(host().replaceRange?.("proj", 0, 0, "x")).rejects.toThrow();
    await expect(host().insertAtCursor("proj", "x")).rejects.toThrow();
  });
});

describe("file operations", () => {
  it("renames through the backend and records the fresh generation when available", async () => {
    mocks.api.renameFile.mockResolvedValue("b.tex");
    mocks.api.projectMutationGeneration.mockResolvedValue(12);
    await expect(host().renameFile("proj", "a.tex", "b.tex", 4)).resolves.toEqual({ path: "b.tex", generation: 12 });
    expect(mocks.api.renameFile).toHaveBeenCalledWith("proj", "a.tex", "b.tex", "error", 4);
    expect(mocks.files.recordMutationGeneration).toHaveBeenCalledWith("proj", 12);

    mocks.api.projectMutationGeneration.mockRejectedValue(new Error("busy"));
    await expect(host().renameFile("proj", "b.tex", "c.tex", 5)).resolves.toEqual({ path: "b.tex" });
  });

  it("writes project bytes and records the generation", async () => {
    mocks.api.writeProjectBytes.mockResolvedValue({ generation: 2 });
    await expect(host().writeProjectBytes("proj", "fig.png", "AA", 1)).resolves.toEqual({ generation: 2 });
    expect(mocks.api.writeProjectBytes).toHaveBeenCalledWith("proj", "fig.png", "AA", 1);
    expect(mocks.files.recordMutationGeneration).toHaveBeenCalledWith("proj", 2);
  });

  it("sets the main document only for the open project", async () => {
    mocks.files.mainDoc = "thesis.tex";
    await expect(host().setMainDoc("proj", "thesis.tex")).resolves.toEqual({ main_doc: "thesis.tex" });
    expect(mocks.files.setMainDoc).toHaveBeenCalledWith("thesis.tex");
    await expect(host().setMainDoc("other", "x.tex")).rejects.toThrow("Project changed before setting main document");
  });

  it("applies renames and deletes for the open project and tells other windows", async () => {
    expect(host().applyExternalRename("proj", "a.tex", "b.tex")).toBe(true);
    await vi.waitFor(() =>
      expect(mocks.notifyProjectFilesChanged).toHaveBeenCalledWith("proj", ["a.tex", "b.tex"], { kind: "rename", from: "a.tex", to: "b.tex" }),
    );
    expect(host().applyExternalDelete("proj", "c.tex")).toBe(true);
    await vi.waitFor(() =>
      expect(mocks.notifyProjectFilesChanged).toHaveBeenCalledWith("proj", ["c.tex"], { kind: "delete", path: "c.tex" }),
    );

    mocks.files.applyExternalRename.mockReturnValue(false);
    expect(host().applyExternalRename("proj", "x", "y")).toBe(false);
    expect(host().applyExternalRename("other", "x", "y")).toBe(false);
    expect(host().applyExternalDelete("other", "x")).toBe(false);
    await flush();
    expect(mocks.notifyProjectFilesChanged).toHaveBeenCalledTimes(2);
  });

  it("refreshes the tree only for the open project", async () => {
    await host().refreshTree("other");
    expect(mocks.files.refreshTree).not.toHaveBeenCalled();
    await host().refreshTree("proj");
    expect(mocks.files.refreshTree).toHaveBeenCalledOnce();
  });
});

describe("compile and PDF access", () => {
  it("exposes the compile log, PDF bytes, text, cursor page and isolated compiles", async () => {
    const bytes = new Uint8Array([1]);
    mocks.compile.pdfBytes = bytes;
    usePdfViewStore.getState().setPage(4);
    useSettingsStore.setState({ offline: true });
    const h = host();
    expect(h.getCompileLog()).toBe("compile log");
    expect(h.getPdfBytes()).toBe(bytes);
    await expect(h.extractPdfText(bytes)).resolves.toEqual({ pages: ["p1"], numPages: 1 });
    expect(h.getPdfCursorPage?.()).toBe(4);
    await h.compileIsolated("proj", "\\documentclass{standalone}");
    expect(mocks.api.compileIsolated).toHaveBeenCalledWith("proj", "\\documentclass{standalone}", true);
    mocks.api.compileIsolated.mockRejectedValueOnce(
      `${APP_ERROR_PREFIX}${JSON.stringify({ code: "tex.latexmk_missing", params: {} })}`,
    );
    await expect(h.compileIsolated("proj", "x")).rejects.toThrow(enErrors.tex.latexmk_missing);
    mocks.api.compileIsolated.mockRejectedValueOnce("plain failure");
    await expect(h.compileIsolated("proj", "x")).rejects.toBe("plain failure");
    await h.readIsolatedPdf("proj");
    expect(mocks.api.readIsolatedPdf).toHaveBeenCalledWith("proj");
    const pdfToPng = h.pdfToPng;
    if (!pdfToPng) throw new Error("the host exposes no PDF rasterizer");
    await expect(pdfToPng(bytes, 1, 2)).resolves.toBe("data:image/png;base64,AA");
    expect(mocks.pdfPageToPng).toHaveBeenCalledWith(bytes, 1, 2);
  });

  it("builds the project index on demand", async () => {
    const index = { defs: [] };
    mocks.index.rebuildFromDisk.mockImplementation(async () => {
      mocks.index.index = index;
    });
    await expect(host().getProjectIndex()).resolves.toBe(index);
    await expect(host().getProjectIndex()).resolves.toBe(index);
    expect(mocks.index.rebuildFromDisk).toHaveBeenCalledOnce();
  });
});

describe("the agent's compile", () => {
  beforeEach(() => {
    mocks.compile.recompile.mockReset();
    mocks.compile.status = "idle";
    mocks.compile.lastCompiledAt = null;
    mocks.compile.htmlOutput = null;
    mocks.compile.partialOutput = null;
    mocks.compile.failureReason = null;
    mocks.compile.offer = null;
    mocks.compile.errors = [];
    mocks.compile.diagnostics = null;
    mocks.compile.pdfBytes = null;
    mocks.compile.log = "compile log";
    mocks.compileBusy.mockReset().mockReturnValue(false);
  });

  it("passes on what stopped a compile before it ran", async () => {
    mocks.compile.recompile.mockImplementation(async () => {
      mocks.compile.status = "unavailable";
      mocks.compile.failureReason = "TinyTeX is still installing";
      mocks.compile.offer = { kind: "tex-missing" };
      return undefined;
    });
    await expect(host().recompile()).resolves.toMatchObject({
      ok: false,
      has_pdf: false,
      reason: "TinyTeX is still installing",
      offer: "tex-missing",
    });
  });

  it("adds the store's reason to a build that returned a failure", async () => {
    mocks.compile.recompile.mockImplementation(async () => {
      mocks.compile.failureReason = "pdfLaTeX cannot read this document";
      return { ok: false, has_pdf: false, errors: [], log: "x" };
    });
    await expect(host().recompile()).resolves.toMatchObject({
      ok: false,
      log: "x",
      reason: "pdfLaTeX cannot read this document",
    });
  });

  it("gives no reason for an error in the source, so the agent fixes it", async () => {
    const errors = [{ message: "Undefined control sequence" }];
    mocks.compile.recompile.mockImplementation(async () => {
      mocks.compile.status = "error";
      mocks.compile.failureReason = enPreview.empty.compileFailed;
      return { ok: false, has_pdf: false, errors, log: "x" };
    });
    await expect(host().recompile()).resolves.toMatchObject({ ok: false, errors, reason: null });
  });

  it("gives no reason for a queued compile that failed in the source", async () => {
    const errors = [{ message: "Undefined control sequence" }];
    mocks.compile.status = "compiling";
    mocks.compile.recompile.mockResolvedValue(undefined);
    mocks.compileBusy.mockReturnValueOnce(true).mockImplementation(() => {
      mocks.compile.status = "error";
      mocks.compile.failureReason = enPreview.empty.compileFailed;
      mocks.compile.errors = errors;
      return false;
    });
    await expect(host().recompile()).resolves.toMatchObject({ ok: false, errors, reason: null });
  });

  it("counts a queued compile that built HTML as a success", async () => {
    mocks.compile.status = "compiling";
    mocks.compile.recompile.mockResolvedValue(undefined);
    mocks.compileBusy.mockReturnValueOnce(true).mockImplementation(() => {
      mocks.compile.status = "success";
      mocks.compile.htmlOutput = { path: "main.html" };
      return false;
    });
    await expect(host().recompile()).resolves.toMatchObject({ ok: true, has_pdf: false, reason: null });
  });

  it("leaves the reason out of a build that worked", async () => {
    mocks.compile.failureReason = "an old failure";
    mocks.compile.recompile.mockResolvedValue({ ok: true, has_pdf: true, errors: [], log: "x" });
    await expect(host().recompile()).resolves.toMatchObject({ ok: true, reason: null });
  });

  it("waits for a queued compile and returns how it ended", async () => {
    const pdf = new Uint8Array([1]);
    mocks.compile.status = "compiling";
    mocks.compile.recompile.mockResolvedValue(undefined);
    mocks.compileBusy.mockReturnValueOnce(true).mockImplementation(() => {
      mocks.compile.status = "success";
      mocks.compile.lastCompiledAt = 9;
      mocks.compile.pdfBytes = pdf;
      return false;
    });
    await expect(host().recompile()).resolves.toMatchObject({ ok: true, has_pdf: true, reason: null });
  });

  it.each([
    ["counts the partial PDF a queued compile made", true],
    ["leaves out a partial PDF from before", false],
  ])("%s", async (_title, isNew) => {
    mocks.compile.partialOutput = { made: "before" };
    mocks.compile.status = "error";
    mocks.compile.recompile.mockResolvedValue(undefined);
    mocks.compileBusy.mockImplementation(() => {
      if (isNew) mocks.compile.partialOutput = { made: "now" };
      return false;
    });
    await expect(host().recompile()).resolves.toMatchObject({ ok: false, has_pdf: isNew });
  });

  it("does not report an earlier success as the agent's own", async () => {
    mocks.compile.status = "success";
    mocks.compile.lastCompiledAt = 9;
    mocks.compile.pdfBytes = new Uint8Array([1]);
    mocks.compile.recompile.mockResolvedValue(undefined);
    const result = await host().recompile();
    expect(result).toMatchObject({ ok: false, has_pdf: false });
    expect(result?.reason).toContain("did not finish");
  });

  it("says which failures left the log and PDF behind", () => {
    const h = host();
    expect(h.getLastCompileFailure?.()).toBeNull();
    mocks.compile.status = "error";
    mocks.compile.failureReason = "Compile failed";
    expect(h.getLastCompileFailure?.()).toEqual({ reason: "Compile failed", ran: true });
    mocks.compile.status = "unavailable";
    expect(h.getLastCompileFailure?.()).toEqual({ reason: "Compile failed", ran: false });
    Object.assign(mocks.compile, { status: "idle", failureReason: null, partialOutput: { bytes: new Uint8Array([1]) } });
    expect(h.getLastCompileFailure?.()).toEqual({ reason: null, ran: true });
  });
});

describe("agent state", () => {
  it("stores todos, coercing unknown statuses to pending", () => {
    const h = host();
    useAgentTodoStore.getState().beginTurn("chat-1");
    h.setAgentTodos([
      { id: "1", content: "Outline", status: "completed" },
      { id: "2", content: "Draft", status: "blocked" },
    ]);
    expect(h.getAgentTodos()).toEqual([
      { id: "1", content: "Outline", status: "completed" },
      { id: "2", content: "Draft", status: "pending" },
    ]);
    expect(useAgentTodoStore.getState().todos).toHaveLength(2);
  });

  it("remembers, lists and forgets project notes", () => {
    const h = host();
    useAgentMemoryStore.setState({ projectId: null, notes: [] });
    expect(h.rememberNote("Use APA")).toEqual({ error: "No project open or empty note" });
    useAgentMemoryStore.getState().load("proj");
    const note = h.rememberNote("Use APA") as { id: string; content: string };
    expect(note.content).toBe("Use APA");
    expect(h.listNotes()).toEqual([{ id: note.id, content: "Use APA" }]);
    expect(h.forgetNote(note.id)).toEqual({ success: true });
    expect(h.listNotes()).toEqual([]);
  });

  it("reads the PDF capture preference, defaulting to on", () => {
    const h = host();
    expect(h.getAiPdfCaptureEnabled()).toBe(true);
    localStorage.setItem("oleafly:ai_pdf_capture", "0");
    expect(h.getAiPdfCaptureEnabled()).toBe(false);
    localStorage.setItem("oleafly:ai_pdf_capture", "1");
    expect(h.getAiPdfCaptureEnabled()).toBe(true);
  });

  it("primes the PDF capture preference from the app config", async () => {
    mocks.api.getConfig.mockResolvedValueOnce({ ai_pdf_capture: false });
    initAiPdfCaptureFlag();
    await vi.waitFor(() => expect(localStorage.getItem("oleafly:ai_pdf_capture")).toBe("0"));
    invalidateConfigCache();
    mocks.api.getConfig.mockResolvedValueOnce({});
    initAiPdfCaptureFlag();
    await vi.waitFor(() => expect(localStorage.getItem("oleafly:ai_pdf_capture")).toBe("1"));
    invalidateConfigCache();
    mocks.api.getConfig.mockRejectedValueOnce(new Error("no config"));
    initAiPdfCaptureFlag();
    await flush();
    expect(localStorage.getItem("oleafly:ai_pdf_capture")).toBe("1");
  });
});

describe("tool factories", () => {
  it("passes no browser surface to the core tools", () => {
    createOleaflyTools();
    expect(mocks.coreOptions as Record<string, unknown>).not.toHaveProperty("cuaSurface");
  });

  it("authorizes commands under the run's own id without registering it", async () => {
    mocks.api.agentExecAuthorize.mockResolvedValue("token");
    createOleaflyTools({ runId: () => "run-1" });
    const options = mocks.coreOptions as CoreOptions;
    await expect(options.authorizeExec("proj", "ls", undefined)).resolves.toEqual({ approvalToken: "token", runId: "run-1" });
    expect(mocks.api.agentExecRegisterExternal).not.toHaveBeenCalled();
    await options.execCommand("proj", "ls", { approvalToken: "token", runId: "run-1" });
    expect(mocks.api.agentExec).toHaveBeenCalledWith("proj", "ls", "run-1", "token");
    await options.resolveExecCwd("proj");
    expect(mocks.api.agentExecCwd).toHaveBeenCalledWith("proj");
  });

  it("names the tool call a command approval belongs to", async () => {
    mocks.api.agentExecAuthorize.mockResolvedValue("token");
    createOleaflyTools({ runId: () => "run-1" });
    const options = mocks.coreOptions as CoreOptions;
    await options.authorizeExec("proj", "ls", undefined, "tool-3-0-call_ls");
    expect(mocks.api.agentExecAuthorize).toHaveBeenCalledWith("proj", "ls", "run-1", "tool-3-0-call_ls");
    await options.authorizeExec("proj", "ls", undefined);
    expect(mocks.api.agentExecAuthorize).toHaveBeenLastCalledWith("proj", "ls", "run-1", null);
  });

  it("builds figure tools from the same host", () => {
    createFigureTools();
    expect((mocks.host as AiToolsHost).getProjectId()).toBe("proj");
  });
});
