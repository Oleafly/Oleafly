import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };

const flag = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/store/research-tasks-flag", () => ({
  researchTasksEnabled: () => flag.enabled,
  primeResearchTasksFlag: () => {},
  useResearchTasksFlagStore: { subscribe: () => () => {}, getState: () => ({ enabled: flag.enabled }) },
}));

const mocks = vi.hoisted(() => ({
  events: new Map<string, (event: { payload: unknown }) => void>(),
  listen: vi.fn(
    async (name: string, handler: (event: { payload: unknown }) => void) => {
      mocks.events.set(name, handler);
      return () => mocks.events.delete(name);
    },
  ),
  api: {
    readFileContent: vi.fn(),
    writeFileContent: vi.fn(),
    createFile: vi.fn(),
    deleteFile: vi.fn(),
    renameFile: vi.fn(),
    projectMutationGeneration: vi.fn(async () => 0),
    setMainDocCmd: vi.fn(),
    listFiles: vi.fn(),
    searchProject: vi.fn(),
    appVersion: vi.fn(async () => "0.0.0"),
    listProjects: vi.fn(async (): Promise<Array<{ id: string; name: string }>> => []),
    getConfig: vi.fn(async () => ({
      mcp_enabled: false,
      mcp_port: 5323,
      mcp_read_only: false,
      mcp_approval_policy: "ask",
    })),
    mcpBeginRendererSession: vi.fn(async () => 41),
    mcpEndRendererSession: vi.fn(async () => {}),
    mcpRendererHeartbeat: vi.fn(async () => {}),
    mcpRegisterTools: vi.fn(async () => {}),
    mcpStatus: vi.fn(async () => ({ running: false, port: null, url: null, enabled: false })),
    mcpSetActiveProject: vi.fn(async () => {}),
    mcpToolResult: vi.fn(async (_callId: number, _result: unknown, _session: number) => {}),
    appendAppLog: vi.fn(async () => {}),
    readProjectBytes: vi.fn(),
    writeProjectBytes: vi.fn(),
    compileIsolated: vi.fn(),
    readIsolatedPdf: vi.fn(),
    renderTypstSnippet: vi.fn(),
    agentExecCwd: vi.fn(async () => "/library/projects/proj"),
    agentExecAuthorize: vi.fn(async () => "approval-token"),
    agentExec: vi.fn(),
    approvalsList: vi.fn(async (_projectId: string): Promise<Record<string, string>> => ({})),
  },
  filesState: {
    projectId: "proj" as string | null,
    mainDoc: "main.tex",
    engine: null as unknown,
    engineLoaded: true,
    loading: false,
    applyExternalWrite: vi.fn(() => true),
    applyExternalDelete: vi.fn(() => true),
    applyExternalRename: vi.fn(() => true),
    prepareExternalMutation: vi.fn(async () => 0),
    recordMutationGeneration: vi.fn(),
    refreshTree: vi.fn(),
    openProject: vi.fn(),
  },
  compileState: {
    recompile: vi.fn(),
    log: "",
    pdfBytes: null as Uint8Array | null,
    status: "idle",
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), isTauri: () => false }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/tauri", () => mocks.api);
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => mocks.filesState, setState: vi.fn() },
}));
vi.mock("@/store/compile", () => ({ useCompileStore: { getState: () => mocks.compileState } }));
vi.mock("@/lib/pdf-text", () => ({ extractPdfText: vi.fn() }));
vi.mock("@/lib/pdf-image", () => ({ pdfPageToPng: vi.fn() }));
const overleafHost = vi.hoisted(() => ({ findLive: vi.fn(), openLive: vi.fn() }));
vi.mock("@/features/collab/live/overleaf-ai-host", () => overleafHost);

import {
  buildMcpToolRegistry,
  confirmForPolicy,
  toMcpResult,
  rawSchemaOf,
  startMcpBridge,
  validateToolInput,
} from "@/lib/mcp-bridge";
import { summarizeMcpError, summarizeMcpResult } from "@/store/mcp-activity";
import { useHomeViewStore } from "@/store/home-view";
import { useNotesViewStore } from "@/store/notes-view";
import { useSettingsStore } from "@/store/settings";
import { invoke } from "@tauri-apps/api/core";
import type { SkillEntry } from "@/lib/skills";
import { LATEX_ENGINE, UNKNOWN_ENGINE } from "@/lib/document-engine";
import type { DocumentEngineDescriptor } from "@/lib/tauri";

const TYPST_ENGINE: DocumentEngineDescriptor = {
  ...LATEX_ENGINE,
  id: "typst",
  label: "Typst",
  source_format: "typst",
  main_document: "main.typ",
  source_extensions: ["typ"],
  capabilities: {
    ...LATEX_ENGINE.capabilities,
    supports_offline: false,
    supports_synctex: false,
    supports_isolated_compile: false,
    formatting_profile: "typst",
    source_preflight_profile: "none",
  },
};

const MARKDOWN_ENGINE: DocumentEngineDescriptor = {
  ...TYPST_ENGINE,
  id: "markdown",
  label: "Markdown",
  source_format: "markdown",
  main_document: "main.md",
  source_extensions: ["md"],
  capabilities: { ...TYPST_ENGINE.capabilities, formatting_profile: "markdown" },
};

mocks.filesState.engine = LATEX_ENGINE;

function skillFixture(overrides: Partial<SkillEntry> = {}): SkillEntry {
  return {
    id: "evidence-audit",
    name: "Evidence audit",
    description: "Check claims against sources",
    instructions: "Read the manuscript first.",
    dir: "/library/skills/evidence-audit",
    files: [
      { path: "scripts/collect.py", bytes: 200 },
      { path: "reference.md", bytes: 120 },
    ],
    allowedTools: [],
    tier: "user",
    tools: [],
    source: "user",
    updateAvailable: false,
    projectEnabled: false,
    enabled: true,
    removable: true,
    validation: { status: "valid" },
    ...overrides,
  };
}

afterEach(() => {
  mocks.filesState.engine = LATEX_ENGINE;
  mocks.filesState.engineLoaded = true;
  mocks.filesState.mainDoc = "main.tex";
});

describe("mcp tool registry", () => {
  const registry = buildMcpToolRegistry({
    confirm: async () => true,
    readOnly: false,
    onImage: () => {},
  });

  it("mirrors the in-app agent tools one to one", () => {
    for (const name of [
      "read_file",
      "write_file",
      "replace_in_file",
      "create_file",
      "rename_file",
      "delete_file",
      "compile",
      "get_log",
      "get_pdf_text",
      "set_main_doc",
      "search_project",
      "list_files",
      "toggle_theme",
      "project_map",
      "preview_figure",
      "insert_figure",
      "load_image",
      "run_command",
    ]) {
      expect(registry[name], name).toBeDefined();
    }
    expect(registry.computer_use).toBeUndefined();
  });

  it("advertises the skill tools the Rust server answers natively", () => {
    expect(registry.list_skills).toBeDefined();
    expect(registry.load_skill).toBeDefined();
    expect(registry.read_skill_file).toBeDefined();
    const ro = buildMcpToolRegistry({
      confirm: async () => true,
      readOnly: true,
      onImage: () => {},
    });
    expect(ro.list_skills).toBeDefined();
    expect(ro.load_skill).toBeDefined();
    expect(ro.read_skill_file).toBeDefined();
  });

  it("adds the Notes tools only while Notes is on, and drops their writes in read-only mode", () => {
    const reads = ["list_knowledge_notes", "search_notes", "read_note_by_id", "today_note", "list_note_tasks", "note_backlinks"];
    const writes = ["create_note", "append_to_note", "edit_note_section"];
    for (const name of [...reads, ...writes]) expect(registry[name], name).toBeUndefined();
    const notes = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage: () => {}, notes: true });
    for (const name of [...reads, ...writes]) expect(notes[name], name).toBeDefined();
    const readOnly = buildMcpToolRegistry({ confirm: async () => true, readOnly: true, onImage: () => {}, notes: true });
    for (const name of reads) expect(readOnly[name], name).toBeDefined();
    for (const name of writes) expect(readOnly[name], name).toBeUndefined();
  });

  it("advertises opening an Overleaf project live as a change, alone of the Overleaf tools, and drops it in read-only mode", async () => {
    expect(registry.open_overleaf_live).toBeDefined();
    expect(registry.list_overleaf_projects).toBeUndefined();
    expect(registry.import_overleaf_projects).toBeUndefined();
    expect(registry.open_overleaf_live.description).not.toContain("ends the current run");
    expect(validateToolInput(registry.open_overleaf_live.inputSchema, { id: "a", server: "x" })).toBe(
      "arguments.server is not allowed",
    );
    expect(buildMcpToolRegistry({ confirm: async () => true, readOnly: true, onImage: () => {} }).open_overleaf_live).toBeUndefined();

    const confirm = vi.fn(async () => true);
    const mutationAllowed = vi.fn(() => true);
    overleafHost.findLive.mockResolvedValue({ remoteId: "a", name: "Thesis", importedAs: "local-a", stops: null });
    overleafHost.openLive.mockResolvedValue({ projectId: "local-a", status: "online", role: "owner" });
    const local = buildMcpToolRegistry({ confirm, readOnly: false, onImage: () => {}, mutationAllowed });
    expect(await local.open_overleaf_live.execute({ id: "a" })).toMatchObject({ success: true, projectId: "local-a" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "open_overleaf_live" }));
    expect(overleafHost.openLive).toHaveBeenCalledWith(expect.objectContaining({ remoteId: "a" }), mutationAllowed);

    overleafHost.findLive.mockClear();
    const refusing = buildMcpToolRegistry({ confirm: async () => false, readOnly: false, onImage: () => {}, mutationAllowed });
    expect(await refusing.open_overleaf_live.execute({ id: "a" })).toMatchObject({ declined: true });
    expect(overleafHost.findLive).not.toHaveBeenCalled();
  });

  it("reports a project override as disabled and hands load_skill its script commands", async () => {
    const overridden = skillFixture({ projectDisabled: true });
    vi.mocked(invoke).mockResolvedValueOnce([overridden]);
    expect(await registry.list_skills.execute({})).toEqual({
      skills: [
        {
          id: "evidence-audit",
          name: "Evidence audit",
          description: "Check claims against sources",
          phase: null,
          tier: "user",
          enabled: false,
        },
      ],
    });

    vi.mocked(invoke).mockResolvedValueOnce([skillFixture()]);
    expect(await registry.load_skill.execute({ id: "evidence-audit" })).toMatchObject({
      id: "evidence-audit",
      dir: "/library/skills/evidence-audit",
      scripts: [
        {
          path: "scripts/collect.py",
          command: 'python3 "/library/skills/evidence-audit/scripts/collect.py"',
        },
      ],
    });
  });

  it("adds the MCP-only orientation tools", () => {
    expect(registry.get_status).toBeDefined();
    expect(registry.list_projects).toBeDefined();
    expect(registry.open_project).toBeDefined();
  });

  it("get_status reports the project's document engine", async () => {
    mocks.filesState.engine = TYPST_ENGINE;
    mocks.filesState.mainDoc = "main.typ";
    expect(await registry.get_status.execute({})).toMatchObject({
      project_id: "proj",
      main_doc: "main.typ",
      engine: "typst",
    });
    mocks.filesState.engine = UNKNOWN_ENGINE;
    mocks.filesState.engineLoaded = false;
    expect(await registry.get_status.execute({})).toMatchObject({ engine: null });
  });

  it("refuses to preview or insert a figure in a Markdown project", async () => {
    mocks.filesState.engine = MARKDOWN_ENGINE;
    const confirm = vi.fn(async () => true);
    const local = buildMcpToolRegistry({ confirm, readOnly: false, onImage: () => {} });
    for (const [name, input] of [
      ["preview_figure", { code: "x" }],
      ["insert_figure", { code: "x", caption: "c" }],
    ] as const) {
      const result = await local[name].execute(input);
      expect(result, name).toEqual({
        error: "Figure tools work only in LaTeX and Typst projects. This project uses Markdown.",
      });
    }
    expect(confirm).not.toHaveBeenCalled();
    expect(mocks.api.compileIsolated).not.toHaveBeenCalled();
    expect(mocks.api.renderTypstSnippet).not.toHaveBeenCalled();
  });

  it("loads a project image in any project", async () => {
    mocks.filesState.engine = MARKDOWN_ENGINE;
    mocks.api.readProjectBytes.mockRejectedValueOnce(new Error("missing file"));
    const local = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage: () => {} });

    const result = await local.load_image.execute({ path: "sketch.png" });

    expect(mocks.api.readProjectBytes).toHaveBeenCalledWith("proj", "sketch.png");
    expect(result).toEqual({ error: "Error: missing file" });
    expect(local.load_image.description).not.toContain("Works only in");
  });

  it("previews a figure through the Typst renderer in a Typst project", async () => {
    mocks.filesState.engine = TYPST_ENGINE;
    mocks.api.renderTypstSnippet.mockResolvedValueOnce({
      status: "rendered",
      image: { format: "png", pngBase64: "UE5H" },
      diagnostics: [],
    });
    const onImage = vi.fn();
    const local = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage });

    const result = await local.preview_figure.execute({ code: "#circle(radius: 1cm)" });

    expect(result).toEqual({ success: true, has_image: true, errors: [], warnings: [] });
    expect(onImage).toHaveBeenCalledWith("data:image/png;base64,UE5H");
    expect(mocks.api.compileIsolated).not.toHaveBeenCalled();
    expect(local.preview_figure.description).toContain("Works only in LaTeX and Typst projects.");
  });

  it("refuses the figure tools until the document engine has loaded", async () => {
    mocks.filesState.engine = UNKNOWN_ENGINE;
    mocks.filesState.engineLoaded = false;
    const result = await registry.insert_figure.execute({ code: "x" });
    expect(result).toEqual({
      error: "Figure tools are not available until the project's document engine loads.",
    });
  });

  it("runs the figure tools in a LaTeX project", async () => {
    const confirm = vi.fn(async () => false);
    const local = buildMcpToolRegistry({ confirm, readOnly: false, onImage: () => {} });
    const result = await local.insert_figure.execute({ code: "x" });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tool: "insert_figure" }));
    expect(result).toMatchObject({ declined: true });
  });

  it("read-only mode strips every mutating tool", () => {
    const ro = buildMcpToolRegistry({
      confirm: async () => true,
      readOnly: true,
      onImage: () => {},
    });
    for (const name of [
      "write_file",
      "replace_in_file",
      "create_file",
      "rename_file",
      "delete_file",
      "set_main_doc",
      "insert_figure",
      "toggle_theme",
      "open_project",
      "update_todos",
      "remember_note",
      "forget_note",
      "run_command",
    ]) {
      expect(ro[name], name).toBeUndefined();
    }
    expect(ro.read_file).toBeDefined();
    expect(ro.compile).toBeDefined();
  });

  it("is exposed through the MCP bridge while research tasks are on, and blocked in read-only mode", async () => {
    expect(registry.research_task_create).toBeDefined();
    expect(registry.research_task_status).toBeDefined();
    flag.enabled = false;
    try {
      const off = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage: () => {} });
      expect(off.research_task_create).toBeUndefined();
      expect(off.research_task_status).toBeUndefined();
      expect(off.read_file).toBeDefined();
    } finally {
      flag.enabled = true;
    }
    const ro = buildMcpToolRegistry({ confirm: async () => true, readOnly: true, onImage: () => {} });
    expect(ro.research_task_create).toBeUndefined();
    expect(ro.research_task_status).toBeDefined();

    const confirm = vi.fn(async () => false);
    const local = buildMcpToolRegistry({ confirm, readOnly: false, onImage: () => {} });
    const declined = await local.research_task_create.execute({ title: "Survey", prompt: "Find papers" });

    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        tool: "research_task_create",
        summary: expect.stringContaining('Create the research task "Survey" and start it'),
        researchTask: expect.objectContaining({ prompt: "Find papers" }),
      }),
    );
    expect(declined).toMatchObject({ declined: true, tool: "research_task_create" });
    expect(invoke).not.toHaveBeenCalledWith("research_task_create", expect.anything());

    vi.mocked(invoke).mockResolvedValueOnce([]);
    await expect(ro.research_task_status.execute({})).resolves.toEqual({ tasks: [] });
    expect(invoke).toHaveBeenCalledWith("research_task_list", { projectId: "proj" });
  });

  it("keeps the Rust fail-safe mutation list in parity with the webview registry", () => {
    const full = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage: () => {}, notes: true });
    const ro = buildMcpToolRegistry({
      confirm: async () => true,
      readOnly: true,
      onImage: () => {},
      notes: true,
    });
    const removed = Object.keys(full).filter((name) => !ro[name]).sort();
    const rust = readFileSync(
      join(process.cwd(), "src-tauri/src/mcp/native.rs"),
      "utf8",
    );
    const block = rust.slice(rust.indexOf("const MUTATING"), rust.indexOf("pub fn is_mutating"));
    const backend = [...block.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]).sort();

    expect(backend).toEqual(removed);
  });

  it("names every registered tool in the approval rules' tool list, so a correct rule never warns", () => {
    const rust = readFileSync(join(process.cwd(), "src-tauri/src/approvals.rs"), "utf8");
    const block = rust.slice(rust.indexOf("const KNOWN_TOOLS"), rust.indexOf("const MCP_TOOL_PREFIX"));
    const known = new Set([...block.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]));

    expect(known.size).toBeGreaterThan(0);
    const notes = buildMcpToolRegistry({ confirm: async () => true, readOnly: false, onImage: () => {}, notes: true });
    expect(Object.keys(notes).filter((name) => !known.has(name))).toEqual([]);
  });

  it("exposes a plain JSON schema for every tool", () => {
    for (const [name, entry] of Object.entries(registry)) {
      const schema = rawSchemaOf(entry.inputSchema) as { type?: string };
      expect(schema?.type, name).toBe("object");
    }
  });

  it("open_project verifies that the requested project actually became active", async () => {
    mocks.api.listProjects.mockResolvedValue([{ id: "next", name: "Next" }]);
    mocks.filesState.projectId = "proj";
    mocks.filesState.loading = false;
    mocks.filesState.openProject.mockResolvedValue(undefined);
    const local = buildMcpToolRegistry({
      confirm: async () => true,
      readOnly: false,
      onImage: () => {},
      mutationAllowed: () => true,
    });

    const result = await local.open_project.execute({ project_id: "next" });

    expect(result).toMatchObject({ error: expect.stringContaining("could not be opened") });
    expect(mocks.filesState.openProject).toHaveBeenCalledWith("next", expect.any(Function));
  });

  it("lists notes as projects only while Notes is off", async () => {
    const notes = useSettingsStore.getState().notes;
    mocks.api.listProjects.mockResolvedValue([
      { id: "paper", name: "Paper", kind: "document" },
      { id: "idea", name: "Idea", kind: "note" },
    ] as never);
    useSettingsStore.setState({ notes: true });
    expect(await registry.list_projects.execute({})).toEqual({
      projects: [{ id: "paper", name: "Paper", kind: "document" }],
    });
    useSettingsStore.setState({ notes: false });
    expect(await registry.list_projects.execute({})).toMatchObject({
      projects: [{ id: "paper" }, { id: "idea" }],
    });
    useSettingsStore.setState({ notes });
  });

  it("open_project opens a note in Notes and leaves the open project alone", async () => {
    const notes = useSettingsStore.getState().notes;
    useSettingsStore.setState({ notes: true });
    useHomeViewStore.setState({ page: "library" });
    useNotesViewStore.setState({ requestedNoteId: null });
    mocks.api.listProjects.mockResolvedValue([{ id: "idea", name: "Idea", kind: "note" }] as never);
    mocks.filesState.projectId = "proj";
    mocks.filesState.openProject.mockClear();
    const local = buildMcpToolRegistry({
      confirm: async () => true,
      readOnly: false,
      onImage: () => {},
      mutationAllowed: () => true,
    });

    const result = await local.open_project.execute({ project_id: "idea" });

    expect(result).toMatchObject({ success: true, project_id: "idea", opened_in: "notes" });
    expect(mocks.filesState.openProject).not.toHaveBeenCalled();
    expect(useHomeViewStore.getState().page).toBe("notes");
    expect(useNotesViewStore.getState().requestedNoteId).toBe("idea");
    useSettingsStore.setState({ notes });
    useHomeViewStore.setState({ page: "library" });
    useNotesViewStore.setState({ requestedNoteId: null });
  });

  it("validates required fields, types, bounds, and unexpected arguments", () => {
    const schema = rawSchemaOf(registry.replace_in_file.inputSchema);
    expect(validateToolInput(schema, { path: "main.tex", find: "", replace: "x" })).toContain(
      "at least 1",
    );
    expect(validateToolInput(schema, { path: "main.tex", find: "x", replace: "y" })).toBeNull();
    expect(
      validateToolInput(schema, { path: "main.tex", find: "x", replace: "y", surprise: true }),
    ).toContain("not allowed");
  });
});

describe("confirmForPolicy", () => {
  const denyingRequest = () => {
    let prompted = false;
    const fn = async () => {
      prompted = true;
      return false;
    };
    return { fn, wasPrompted: () => prompted };
  };
  const req = (tool: string) => ({ tool, summary: `${tool} x` });

  it("ask: prompts for every change, writes and deletes alike", async () => {
    const r = denyingRequest();
    const confirm = confirmForPolicy("ask", r.fn);
    expect(await confirm(req("write_file"))).toBe(false);
    expect(await confirm(req("delete_file"))).toBe(false);
    expect(r.wasPrompted()).toBe(true);
  });

  it("unknown/legacy policy falls back to ask", async () => {
    const r = denyingRequest();
    const confirm = confirmForPolicy("", r.fn);
    expect(await confirm(req("write_file"))).toBe(false);
    expect(r.wasPrompted()).toBe(true);
  });

  it("auto_writes: writes auto-approve, deletes still prompt", async () => {
    const r = denyingRequest();
    const confirm = confirmForPolicy("auto_writes", r.fn);
    expect(await confirm(req("write_file"))).toBe(true);
    expect(await confirm(req("replace_in_file"))).toBe(true);
    expect(await confirm(req("delete_file"))).toBe(false);
    expect(r.wasPrompted()).toBe(true);
  });

  it("trust: never prompts, deletes included", async () => {
    const r = denyingRequest();
    const confirm = confirmForPolicy("trust", r.fn);
    expect(await confirm(req("write_file"))).toBe(true);
    expect(await confirm(req("delete_file"))).toBe(true);
    expect(r.wasPrompted()).toBe(false);
  });

  it("trust still prompts before shell commands and research tasks", async () => {
    for (const tool of ["run_command", "research_task_create"]) {
      const r = denyingRequest();
      const confirm = confirmForPolicy("trust", r.fn);
      expect(await confirm(req(tool))).toBe(false);
      expect(r.wasPrompted()).toBe(true);
    }
  });
});

describe("MCP activity summaries", () => {
  const refused = `@oleafly/error:${JSON.stringify({
    code: "project.folder_read_only",
    params: { name: "notes.tex" },
    detail: null,
  })}`;
  const sentence =
    "Oleafly can't make this change because notes.tex or its folder is read-only. Copy the folder you opened into your library and edit it there.";
  const textOf = (result: ReturnType<typeof toMcpResult>) =>
    result.content.find((part) => part.type === "text")?.text;

  it("shows a coded tool error as its sentence instead of the envelope", () => {
    const failed = toMcpResult({ error: refused }, []);
    expect(summarizeMcpResult(textOf(failed), failed.isError)).toBe(sentence);
    expect(summarizeMcpError(refused)).toBe(sentence);
    expect(summarizeMcpError(new Error(refused))).toBe(sentence);
  });

  it("leaves plain errors and successful results as they were", () => {
    const plain = toMcpResult({ error: "No project open" }, []);
    expect(summarizeMcpResult(textOf(plain), plain.isError)).toBe('{"error":"No project open"}');
    expect(summarizeMcpError(new Error("boom"))).toBe("Error: boom");
    const read = toMcpResult({ path: "data.json", content: JSON.stringify({ error: refused }) }, []);
    const text = textOf(read) ?? "";
    expect(summarizeMcpResult(text, read.isError)).toBe(`${text.slice(0, 157)}…`);
  });
});

describe("toMcpResult", () => {
  it("wraps a plain result as text content", () => {
    const r = toMcpResult({ success: true, path: "main.tex" }, []);
    expect(r.isError).toBeUndefined();
    expect(r.content).toEqual([{ type: "text", text: '{"success":true,"path":"main.tex"}' }]);
  });

  it("flags tool-level errors with isError", () => {
    const r = toMcpResult({ error: "No project open" }, []);
    expect(r.isError).toBe(true);
  });

  it("prepends captured images as image content", () => {
    const r = toMcpResult({ success: true }, ["data:image/png;base64,QUJD"]);
    expect(r.content[0]).toEqual({ type: "image", data: "QUJD", mimeType: "image/png" });
    expect(r.content[1].type).toBe("text");
  });

  it("preserves supported image media types", () => {
    const r = toMcpResult({ success: true }, ["data:image/jpeg;base64,QUJD"]);
    expect(r.content[0]).toEqual({ type: "image", data: "QUJD", mimeType: "image/jpeg" });
  });

  it("refuses oversized text results instead of retaining an unbounded response", () => {
    const r = toMcpResult({ content: "x".repeat(2 * 1024 * 1024 + 1) }, []);
    expect(r.isError).toBe(true);
    expect(r.content.at(-1)).toMatchObject({
      type: "text",
      text: expect.stringContaining("response limit"),
    });
  });
});

describe("MCP renderer lifecycle", () => {
  it("correlates events to one leased renderer session and stops when superseded", async () => {
    const heartbeats: Array<() => void> = [];
    const clearInterval = vi.fn();
    const addEventListener = vi.fn();
    vi.stubGlobal("window", {
      setInterval: vi.fn((callback: () => void) => {
        heartbeats.push(callback);
        return 1;
      }),
      clearInterval,
      addEventListener,
    });

    await startMcpBridge();

    const listenerOrders = mocks.listen.mock.invocationCallOrder;
    expect(Math.max(...listenerOrders)).toBeLessThan(
      mocks.api.mcpBeginRendererSession.mock.invocationCallOrder[0],
    );
    expect(mocks.api.mcpRegisterTools).toHaveBeenCalledWith(expect.any(Array), 41);
    expect(mocks.api.mcpSetActiveProject).toHaveBeenCalledWith("proj");
    expect(heartbeats).toHaveLength(1);
    expect(addEventListener).toHaveBeenCalledWith("pagehide", expect.any(Function));

    const emit = (name: string, payload: unknown) => {
      const handler = mocks.events.get(name);
      expect(handler, `${name} listener`).toBeDefined();
      handler?.({ payload });
    };

    mocks.api.mcpToolResult.mockClear();
    emit("mcp:tool-call", {
      callId: 1,
      epoch: 7,
      rendererSession: 40,
      name: "not_a_tool",
      arguments: {},
    });
    await Promise.resolve();
    expect(mocks.api.mcpToolResult).not.toHaveBeenCalled();

    emit("mcp:requests-revoked", {
      epoch: 7,
      rendererSession: 41,
      reason: "tool-registry-changed",
    });
    emit("mcp:requests-revoked", {
      epoch: 8,
      rendererSession: 41,
      reason: "renderer-lease-expired",
    });
    heartbeats[0]();
    await vi.waitFor(() => expect(mocks.api.mcpRendererHeartbeat).toHaveBeenCalledWith(41));

    emit("mcp:tool-call", {
      callId: 2,
      epoch: 9,
      rendererSession: 41,
      name: "not_a_tool",
      arguments: {},
    });
    await vi.waitFor(() =>
      expect(mocks.api.mcpToolResult).toHaveBeenCalledWith(
        2,
        expect.objectContaining({ isError: true }),
        41,
      ),
    );

    emit("mcp:requests-revoked", {
      epoch: 10,
      rendererSession: 42,
      reason: "renderer-session-changed",
    });
    expect(clearInterval).toHaveBeenCalledWith(1);
    const callsBeforeStaleHeartbeat = mocks.api.mcpRendererHeartbeat.mock.calls.length;
    heartbeats[0]();
    await Promise.resolve();
    expect(mocks.api.mcpRendererHeartbeat).toHaveBeenCalledTimes(callsBeforeStaleHeartbeat);

    vi.unstubAllGlobals();
  });
});

describe("MCP tool calls that throw", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("logs a thrown coded error as its sentence and hands the client the exact envelope", async () => {
    vi.resetModules();
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      addEventListener: vi.fn(),
    });
    const bridge = await import("@/lib/mcp-bridge");
    const { useMcpActivityStore } = await import("@/store/mcp-activity");
    const { useMcpApprovalStore } = await import("@/store/mcp-approvals");
    const refused = `@oleafly/error:${JSON.stringify({
      code: "project.folder_read_only",
      params: { name: "notes.tex" },
      detail: null,
    })}`;
    useMcpApprovalStore.setState({ request: vi.fn().mockRejectedValue(refused) });

    await bridge.startMcpBridge();
    mocks.api.mcpToolResult.mockClear();
    mocks.events.get("mcp:tool-call")?.({
      payload: {
        callId: 5,
        epoch: 1,
        rendererSession: 41,
        name: "remember_note",
        arguments: { content: "Use British spelling" },
      },
    });
    await vi.waitFor(() => expect(mocks.api.mcpToolResult).toHaveBeenCalledTimes(1));

    expect(mocks.api.mcpToolResult).toHaveBeenCalledWith(
      5,
      bridge.toMcpResult({ error: refused }, []),
      41,
    );
    expect(useMcpActivityStore.getState().logs[0]).toMatchObject({
      name: "remember_note",
      status: "error",
      summary:
        "Oleafly can't make this change because notes.tex or its folder is read-only. Copy the folder you opened into your library and edit it there.",
    });
  });
});

describe("MCP tool calls and the project's deny rules", () => {
  const callTool = async (name: string, args: Record<string, unknown>) => {
    vi.resetModules();
    vi.stubGlobal("window", {
      setInterval: vi.fn(() => 1),
      clearInterval: vi.fn(),
      addEventListener: vi.fn(),
    });
    const bridge = await import("@/lib/mcp-bridge");
    await bridge.startMcpBridge();
    mocks.api.mcpToolResult.mockClear();
    mocks.events.get("mcp:tool-call")?.({
      payload: { callId: 9, epoch: 1, rendererSession: 41, name, arguments: args },
    });
    await vi.waitFor(() => expect(mocks.api.mcpToolResult).toHaveBeenCalledTimes(1));
    return { bridge, result: mocks.api.mcpToolResult.mock.calls[0][1] };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.api.approvalsList.mockReset().mockResolvedValue({});
    mocks.api.getConfig.mockReset().mockResolvedValue({
      mcp_enabled: false,
      mcp_port: 5323,
      mcp_read_only: false,
      mcp_approval_policy: "ask",
    });
  });

  it("refuses a denied tool without asking or running it, even when the policy trusts the client", async () => {
    mocks.api.getConfig.mockResolvedValue({
      mcp_enabled: true,
      mcp_port: 5323,
      mcp_read_only: false,
      mcp_approval_policy: "trust",
    });
    mocks.api.approvalsList.mockResolvedValue({ delete_file: "deny" });
    mocks.api.deleteFile.mockClear();

    const { bridge, result } = await callTool("delete_file", { path: "chapters/one.tex" });
    const { useMcpActivityStore } = await import("@/store/mcp-activity");

    expect(mocks.api.approvalsList).toHaveBeenCalledWith("proj");
    expect(mocks.api.deleteFile).not.toHaveBeenCalled();
    expect(result).toEqual(
      bridge.toMcpResult({ error: "This tool is denied for this project in approvals.toml." }, []),
    );
    expect(useMcpActivityStore.getState().logs[0]).toMatchObject({
      name: "delete_file",
      status: "error",
      summary: enCore.mcp.deniedByRules,
    });
  });

  it("refuses tools while the rules can't be read", async () => {
    mocks.api.approvalsList.mockRejectedValue(new Error("failed to parse approvals"));
    mocks.api.readFileContent.mockClear();

    const { result } = await callTool("read_file", { path: "main.tex" });
    const { useMcpActivityStore } = await import("@/store/mcp-activity");

    expect(mocks.api.readFileContent).not.toHaveBeenCalled();
    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain("couldn't read the approval rules");
    expect(useMcpActivityStore.getState().logs[0]).toMatchObject({
      name: "read_file",
      status: "error",
      summary: enCore.mcp.rulesUnreadable,
    });
  });

  it("runs a tool that no deny rule names", async () => {
    mocks.api.approvalsList.mockResolvedValue({ delete_file: "deny", read_file: "allow" });
    mocks.api.readFileContent.mockReset().mockResolvedValue("\\documentclass{article}");

    await callTool("read_file", { path: "main.tex" });

    expect(mocks.api.readFileContent).toHaveBeenCalled();
  });

  it("checks no rules when no project is open", async () => {
    mocks.filesState.projectId = null;
    try {
      await callTool("list_skills", {});
      expect(mocks.api.approvalsList).not.toHaveBeenCalled();
    } finally {
      mocks.filesState.projectId = "proj";
    }
  });
});
