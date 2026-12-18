import type worklogCatalog from "@/i18n/locales/en/worklog.json";
import { displayPath } from "@/lib/display-path";
import { commandProgram } from "./command-label";
import { fieldsOf, normalizedToolName, textOf, type ToolView } from "./tool-view";

export type ToolRowKind =
  | "read" | "edit" | "command" | "search" | "list" | "web" | "fetch" | "mcp" | "apps" | "agent" | "app"
  | "thought" | "literature" | "citation" | "compile" | "figure" | "subagent" | "todo";
export type ToolRowStatus = "running" | "done" | "failed" | "declined" | "stopped";

type ToolLabelSet = keyof (typeof worklogCatalog)["tool"];
type BareLabelSet = keyof (typeof worklogCatalog)["bare"];
type LabelParams = Readonly<Record<string, string>>;

export interface ToolSource {
  readonly key: string;
  readonly name: string;
}

export interface ToolIdentity {
  readonly tool: string;
  readonly kind: ToolRowKind;
  readonly labels: ToolLabelSet | null;
  readonly params: LabelParams | null;
  readonly more: number;
  readonly title?: string;
  readonly subjects: readonly string[];
  readonly source?: ToolSource;
  readonly hidden: boolean;
}

interface Subject {
  readonly params: LabelParams;
  readonly subjects?: readonly string[];
  readonly more?: number;
}

interface ToolSpec {
  readonly kind: ToolRowKind;
  readonly labels: ToolLabelSet;
  readonly subject?: (view: ToolView) => Subject | null;
  readonly hidden?: boolean;
}

const RESEARCH_SERVER = "oleafly-research";
const APPS_SERVER = "oleafly-desktop-apps";
const OWN_SERVERS = [RESEARCH_SERVER, APPS_SERVER] as const;
const BARE_SETS: ReadonlySet<string> = new Set<string>([
  "readFile", "listFolder", "searchProject", "showLocation", "changeFile", "createFile", "renameFile", "moveFile",
  "deleteFile", "setMainDoc", "compile", "verifyPdfPages", "command", "startAgent", "sendMessage", "followupTask",
  "waitAgent", "interruptAgent", "closeAgent", "insertFigure", "loadImage", "literatureSearch", "alphaxivSearch",
  "verifyCitation", "projectLibrarySearch", "researchTaskCreate", "researchTaskStatus", "openOverleafLive",
  "desktopApps", "loadSkill", "generic", "searchNotes", "listKnowledgeNotes", "readNoteById", "createNote",
  "searchRelatedProject", "webSearch", "webFetch", "arxivLookup", "fetchBibtex", "fetchArxiv", "crossrefSearch",
  "startRun", "runStatus", "readRunLog", "cancelRun", "readPaper", "desktopReadWindow", "desktopOpenApp",
  "desktopClick", "desktopType", "desktopKeys", "desktopScroll", "desktopSetValue", "desktopSteps", "desktopScript",
  "browserClick", "browserType", "browserSelect",
] satisfies BareLabelSet[]);

export function hasBareLabels(set: ToolLabelSet): set is BareLabelSet & ToolLabelSet {
  return BARE_SETS.has(set);
}

function inputText(view: ToolView, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = textOf(view.input?.[key]);
    if (value) return value;
  }
  return undefined;
}

function nestedText(view: ToolView, ...keys: readonly string[]): string | undefined {
  const args = fieldsOf(view.input?.args);
  for (const key of keys) {
    const value = textOf(args?.[key]);
    if (value) return value;
  }
  return undefined;
}

function listItem(item: unknown): string[] {
  if (typeof item === "number") return [String(item)];
  return textOf(item) ? [String(item).trim()] : [];
}

function textList(value: unknown): string[] {
  if (typeof value === "string") return textOf(value) ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => listItem(item));
}

function one(key: string, value: string | undefined): Subject | null {
  return value ? { params: { [key]: value }, subjects: [value] } : null;
}

export function webAddress(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}` || url;
  } catch {
    return url;
  }
}

function pathsOf(view: ToolView): string[] {
  const first = textOf(view.input?.path) ?? textOf(view.input?.file) ?? view.path;
  return [...new Set([...(first ? [first] : []), ...textList(view.input?.locations)])];
}

function pathSubject(view: ToolView): Subject | null {
  const paths = pathsOf(view);
  if (paths.length === 0) return null;
  return { params: { path: displayPath(paths[0]) }, subjects: paths, more: paths.length - 1 };
}

function scopedPath(scope: string | undefined, view: ToolView): Subject | null {
  const path = pathsOf(view)[0];
  if (!path) return scope ? one("path", scope) : null;
  const shown = scope ? `${scope}/${path.replace(/^\/+/, "")}` : displayPath(path);
  return { params: { path: shown }, subjects: [shown] };
}

function querySubject(view: ToolView): Subject | null {
  return one("query", inputText(view, "query", "pattern", "glob", "searchTerm", "regex"));
}

function agentSubject(view: ToolView): Subject | null {
  const ids = textList(view.input?.ids);
  return one("agent", inputText(view, "agent", "label", "task_name", "name") ?? (ids.length > 0 ? ids.join(", ") : undefined));
}

function renameSubject(view: ToolView): Subject | null {
  const from = inputText(view, "from", "path");
  const to = inputText(view, "to");
  return from && to
    ? { params: { from: displayPath(from), to: displayPath(to) }, subjects: [to] }
    : null;
}

function appName(view: ToolView): string | undefined {
  return nestedText(view, "app_name", "app", "bundle_id") ?? inputText(view, "app", "app_name");
}

function pageAddress(view: ToolView): string | undefined {
  return webAddress(nestedText(view, "url") ?? textOf(view.meta?.url));
}

function siteName(view: ToolView): string | undefined {
  return pageAddress(view)?.split("/")[0];
}

function addressSubject(view: ToolView): Subject | null {
  const address = pageAddress(view);
  return address ? { params: { address }, subjects: [address.split("/")[0]] } : null;
}

function pagesSubject(view: ToolView): Subject | null {
  const pages = textList(view.input?.pages);
  const page = inputText(view, "page");
  return one("pages", pages.length > 0 ? pages.join(", ") : page);
}

function documentSubject(view: ToolView): Subject | null {
  const path = inputText(view, "path", "file") ?? textOf(view.meta?.path);
  return path ? { params: { document: displayPath(path) }, subjects: [path] } : null;
}

const TOOLS: ReadonlyMap<string, ToolSpec> = new Map(Object.entries<ToolSpec>({
  read_file: { kind: "read", labels: "readFile", subject: pathSubject },
  read_related_project_file: { kind: "read", labels: "readFile", subject: pathSubject },
  read_linked_file: { kind: "read", labels: "readFile", subject: pathSubject },
  read_research_root_file: { kind: "read", labels: "readFile", subject: pathSubject },
  read_skill_file: {
    kind: "read",
    labels: "readFile",
    subject: (view) => scopedPath(inputText(view, "id", "skill", "name"), view),
  },
  list_files: { kind: "list", labels: "listFiles" },
  list_research_root_files: { kind: "list", labels: "listFolder", subject: pathSubject },
  list_research_roots: { kind: "list", labels: "listResearchRoots" },
  list_linked_files: { kind: "list", labels: "listLinkedFiles" },
  list_skills: { kind: "list", labels: "listSkills" },
  project_map: { kind: "list", labels: "projectMap" },
  related_project_files: { kind: "list", labels: "relatedProjectFiles" },
  list_knowledge_notes: {
    kind: "list",
    labels: "listKnowledgeNotes",
    subject: (view) => one("tag", inputText(view, "tag")),
  },
  search_project: { kind: "search", labels: "searchProject", subject: querySubject },
  project_library_search: { kind: "search", labels: "projectLibrarySearch", subject: querySubject },
  search_notes: { kind: "search", labels: "searchNotes", subject: querySubject },
  search_related_project: { kind: "search", labels: "searchRelatedProject", subject: querySubject },
  show_location: { kind: "app", labels: "showLocation", subject: pathSubject },
  write_file: { kind: "edit", labels: "changeFile", subject: pathSubject },
  replace_in_file: { kind: "edit", labels: "changeFile", subject: pathSubject },
  create_file: { kind: "edit", labels: "createFile", subject: pathSubject },
  rename_file: { kind: "edit", labels: "renameFile", subject: renameSubject },
  delete_file: { kind: "edit", labels: "deleteFile", subject: pathSubject },
  propose_note_edits: { kind: "edit", labels: "proposeNoteEdits" },
  create_note: { kind: "edit", labels: "createNote", subject: (view) => one("title", inputText(view, "title")) },
  set_main_doc: { kind: "app", labels: "setMainDoc", subject: pathSubject },
  compile: { kind: "compile", labels: "compile", subject: documentSubject },
  set_template: { kind: "compile", labels: "compile", subject: (view) => one("document", inputText(view, "name")) },
  suggest_changes: { kind: "app", labels: "generic", hidden: true },
  ask_choice: { kind: "app", labels: "generic", hidden: true },
  get_log: { kind: "read", labels: "getLog" },
  get_pdf_text: { kind: "read", labels: "getPdfText" },
  read_pdf_text: { kind: "read", labels: "getPdfText" },
  verify_pdf_pages: { kind: "read", labels: "verifyPdfPages", subject: pagesSubject },
  toggle_theme: { kind: "app", labels: "toggleTheme" },
  update_todos: { kind: "todo", labels: "updateTodos", hidden: true },
  get_todos: { kind: "todo", labels: "getTodos", hidden: true },
  remember_note: { kind: "app", labels: "rememberNote" },
  forget_note: { kind: "app", labels: "forgetNote" },
  list_notes: { kind: "app", labels: "listNotes" },
  read_note: { kind: "read", labels: "readNote" },
  read_note_by_id: { kind: "read", labels: "readNoteById", subject: (view) => one("title", inputText(view, "title", "id")) },
  run_command: { kind: "command", labels: "command" },
  exec_command: { kind: "command", labels: "command" },
  shell_command: { kind: "command", labels: "command" },
  start_run: { kind: "command", labels: "startRun", subject: (view) => one("name", inputText(view, "name", "label")) },
  wait_runs: { kind: "app", labels: "waitRuns" },
  run_status: { kind: "app", labels: "runStatus", subject: (view) => one("id", inputText(view, "id")) },
  read_run_log: { kind: "read", labels: "readRunLog", subject: (view) => one("id", inputText(view, "id")) },
  cancel_run: { kind: "app", labels: "cancelRun", subject: (view) => one("id", inputText(view, "id")) },
  spawn_agent: { kind: "subagent", labels: "startAgent", subject: agentSubject },
  spawn_subagents: { kind: "agent", labels: "spawnSubagents" },
  send_message: { kind: "agent", labels: "sendMessage", subject: agentSubject },
  send_message_to_agent: { kind: "agent", labels: "sendMessage", subject: agentSubject },
  followup_task: { kind: "agent", labels: "followupTask", subject: agentSubject },
  wait_agent: { kind: "agent", labels: "waitAgent", subject: agentSubject },
  interrupt_agent: { kind: "agent", labels: "interruptAgent", subject: agentSubject },
  list_agents: { kind: "agent", labels: "listAgents" },
  close_agent: { kind: "agent", labels: "closeAgent", subject: agentSubject },
  preview_figure: { kind: "figure", labels: "previewFigure" },
  insert_figure: { kind: "figure", labels: "insertFigure", subject: pathSubject },
  generate_artifact: { kind: "figure", labels: "createFile", subject: pathSubject },
  create_artifact: { kind: "figure", labels: "createFile", subject: pathSubject },
  load_image: { kind: "read", labels: "loadImage", subject: pathSubject },
  literature_search: { kind: "literature", labels: "literatureSearch", subject: querySubject },
  alphaxiv_search: { kind: "literature", labels: "alphaxivSearch", subject: querySubject },
  crossref_search: { kind: "literature", labels: "crossrefSearch", subject: querySubject },
  literature_arxiv_lookup: {
    kind: "literature",
    labels: "arxivLookup",
    subject: (view) => one("id", inputText(view, "id", "arxiv")),
  },
  fetch_arxiv: { kind: "literature", labels: "fetchArxiv", subject: (view) => one("id", inputText(view, "id", "arxiv")) },
  fetch_doi_bibtex: { kind: "citation", labels: "fetchBibtex", subject: (view) => one("doi", inputText(view, "doi")) },
  verify_citation: {
    kind: "citation",
    labels: "verifyCitation",
    subject: (view) => one("citation", inputText(view, "doi", "title")),
  },
  read_paper: { kind: "read", labels: "readPaper", subject: (view) => one("paper", paperOf(view)) },
  alphaxiv_paper_content: { kind: "read", labels: "readPaper", subject: (view) => one("paper", paperOf(view)) },
  research_context: { kind: "read", labels: "researchContext" },
  research_task_create: {
    kind: "app",
    labels: "researchTaskCreate",
    subject: (view) => one("title", inputText(view, "title", "name")),
  },
  research_task_status: {
    kind: "app",
    labels: "researchTaskStatus",
    subject: (view) => one("title", inputText(view, "title", "name", "id")),
  },
  ledger_append: { kind: "app", labels: "ledgerAppend" },
  results_table: { kind: "app", labels: "resultsTable" },
  list_overleaf_projects: { kind: "app", labels: "listOverleafProjects" },
  import_overleaf_projects: { kind: "app", labels: "importOverleafProjects" },
  open_overleaf_live: {
    kind: "app",
    labels: "openOverleafLive",
    subject: (view) => one("project", inputText(view, "project", "name", "title")),
  },
  load_skill: { kind: "read", labels: "loadSkill", subject: (view) => one("skill", inputText(view, "id", "name", "skill")) },
  web_search: { kind: "web", labels: "webSearch", subject: querySubject },
  web_fetch: { kind: "fetch", labels: "webFetch", subject: (view) => one("address", webAddress(inputText(view, "url") ?? view.url)) },
}));

function paperOf(view: ToolView): string | undefined {
  return inputText(view, "doi", "arxiv", "id") ?? webAddress(inputText(view, "url")) ?? inputText(view, "path");
}

function inApp(labels: ToolLabelSet): ToolSpec {
  return { kind: "apps", labels, subject: (view) => one("app", appName(view)) };
}

function onSite(labels: ToolLabelSet): ToolSpec {
  return { kind: "apps", labels, subject: (view) => one("site", siteName(view)) };
}

function aside(value: string | undefined): Subject {
  return { params: {}, subjects: value ? [value] : [] };
}

const DESKTOP_APPS: ToolSpec = {
  kind: "apps",
  labels: "desktopApps",
  subject: (view) => one("app", appName(view) ?? siteName(view)),
};

const DESKTOP_TOOLS: ReadonlyMap<string, ToolSpec> = new Map(Object.entries<ToolSpec>({
  start_session: { kind: "apps", labels: "desktopStart" },
  end_session: { kind: "apps", labels: "desktopEnd" },
  list_apps: { kind: "apps", labels: "desktopListApps" },
  list_windows: { kind: "apps", labels: "desktopListWindows", subject: (view) => aside(appName(view)) },
  get_window_state: inApp("desktopReadWindow"),
  get_browser_state: { kind: "apps", labels: "browserReadPage", subject: (view) => aside(siteName(view)) },
  launch_app: { kind: "apps", labels: "desktopOpenApp", subject: (view) => one("app", nestedText(view, "name") ?? appName(view)) },
  click: inApp("desktopClick"),
  double_click: inApp("desktopClick"),
  right_click: inApp("desktopClick"),
  type_text: inApp("desktopType"),
  press_key: inApp("desktopKeys"),
  hotkey: inApp("desktopKeys"),
  scroll: inApp("desktopScroll"),
  set_value: inApp("desktopSetValue"),
  run_steps: inApp("desktopSteps"),
  run_script: inApp("desktopScript"),
  browser_prepare: { kind: "apps", labels: "browserPrepare" },
  browser_navigate: { kind: "apps", labels: "webFetch", subject: addressSubject },
  browser_click: onSite("browserClick"),
  browser_type: onSite("browserType"),
  browser_select: onSite("browserSelect"),
}));

function desktopSpec(view: ToolView, tool?: string): ToolSpec {
  return DESKTOP_TOOLS.get(inputText(view, "tool") ?? tool ?? "") ?? DESKTOP_APPS;
}

function toolSpec(view: ToolView): ToolSpec | undefined {
  return view.name === "desktop_apps" ? desktopSpec(view) : TOOLS.get(view.name);
}

function commandSubject(view: ToolView): Subject | null {
  const program = view.command ? commandProgram(view.command) : null;
  return program ? { params: { program }, subjects: [program] } : null;
}

function spaced(name: string): string {
  return name.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function specSubject(spec: ToolSpec, view: ToolView): Subject | null {
  if (spec.labels === "command") return commandSubject(view);
  return spec.subject ? spec.subject(view) : { params: {} };
}

function identityFrom(
  tool: string,
  spec: ToolSpec,
  view: ToolView,
  extra: { readonly title?: string; readonly source?: ToolSource } = {},
): ToolIdentity {
  const subject = specSubject(spec, view);
  return {
    tool,
    kind: spec.kind,
    labels: spec.labels,
    params: subject?.params ?? null,
    more: subject?.more ?? 0,
    subjects: subject?.subjects ?? [],
    hidden: spec.hidden === true,
    ...extra,
  };
}

function mcpIdentity(view: ToolView, server: string | undefined, tool: string, title?: string): ToolIdentity {
  return {
    tool: view.name || tool,
    kind: "mcp",
    labels: "generic",
    params: { tool: spaced(tool) },
    more: 0,
    subjects: server ? [server] : [],
    hidden: false,
    title,
    ...(server ? { source: { key: `mcp:${server.toLowerCase()}`, name: server } } : {}),
  };
}

function ownServerTool(server: string, tool: string, view: ToolView, title?: string): ToolIdentity | null {
  const shown = title && !titleMcp(title) ? title : undefined;
  if (server === APPS_SERVER) return identityFrom("desktop_apps", desktopSpec(view, tool), view, { title: shown });
  const name = normalizedToolName(tool);
  const spec = server === RESEARCH_SERVER ? TOOLS.get(name) : undefined;
  return spec ? identityFrom(name, spec, view, { title: shown }) : null;
}

const MCP_SUFFIX = "MCP Server)";

function describedMcp(title: string): { server: string; tool: string } | null {
  const head = /^([^\s(]+)\s+\(/.exec(title);
  const end = title.length - MCP_SUFFIX.length;
  if (!head || !/^MCP Server\)$/i.test(title.slice(end))) return null;
  const inner = title.slice(head[0].length, end);
  const server = inner.trimEnd() || inner.slice(0, 1);
  if (server.length >= inner.length || /[\n\r\u2028\u2029]/.test(server)) return null;
  return { server, tool: head[1] };
}

function titleMcp(title: string | undefined): { server: string; tool: string } | null {
  if (!title) return null;
  const qualified = /^mcp__(.+?)__([^\s]+)/.exec(title);
  if (qualified) return { server: qualified[1], tool: qualified[2] };
  const described = describedMcp(title);
  if (described) return described;
  for (const server of OWN_SERVERS) {
    for (const separator of [".", "::", "/", "__", "_"]) {
      const prefix = `${server}${separator}`;
      if (title.startsWith(prefix)) return { server, tool: title.slice(prefix.length).split(/\s/)[0] };
    }
  }
  return null;
}

function acpMcp(view: ToolView): { server: string; tool: string } | null {
  const server = inputText(view, "server");
  const tool = inputText(view, "tool");
  if (server && tool) return { server, tool };
  return titleMcp(view.title);
}

const ACP_SPECS: ReadonlyMap<string, ToolSpec> = new Map(Object.entries<ToolSpec>({
  read: { kind: "read", labels: "readFile", subject: pathSubject },
  edit: { kind: "edit", labels: "changeFile", subject: pathSubject },
  delete: { kind: "edit", labels: "deleteFile", subject: pathSubject },
  move: { kind: "edit", labels: "moveFile", subject: renameSubject },
  execute: { kind: "command", labels: "command" },
  fetch: { kind: "fetch", labels: "webFetch", subject: (view) => one("address", webAddress(inputText(view, "url"))) },
}));

function acpSearch(view: ToolView): ToolSpec {
  if (/web\s*search|search(?:ing|ed)?\s+the\s+web/i.test(view.title ?? "")) return { kind: "web", labels: "webSearch", subject: querySubject };
  const folder = inputText(view, "folder");
  if (folder && inputText(view, "query", "glob")) {
    return {
      kind: "search",
      labels: "searchIn",
      subject: (current) => {
        const query = inputText(current, "query", "glob") ?? "";
        return { params: { query, folder }, subjects: [query] };
      },
    };
  }
  return { kind: "search", labels: "searchProject", subject: querySubject };
}

function titled(view: ToolView, kind: ToolRowKind): ToolIdentity {
  return {
    tool: view.acpKind ?? view.name,
    kind,
    labels: view.title ? null : "generic",
    params: null,
    more: 0,
    subjects: [],
    hidden: false,
    title: view.title,
  };
}

function acpIdentity(view: ToolView): ToolIdentity {
  const kind = view.acpKind ?? "";
  if (kind === "think") return titled(view, "thought");
  if (kind === "compaction" || kind === "approval") return titled(view, "app");
  const mcp = acpMcp(view);
  if (mcp) return ownServerTool(mcp.server, mcp.tool, view, view.title) ?? mcpIdentity(view, mcp.server, mcp.tool, view.title);
  const spec = kind === "search" ? acpSearch(view) : ACP_SPECS.get(kind);
  if (!spec) return titled(view, "app");
  return identityFrom(kind, spec, view, { title: view.title });
}

const MCP_PREFIX = "mcp_ext_";

function builtInMcp(view: ToolView): ToolIdentity | null {
  const stored = fieldsOf(view.input?.mcp);
  const server = textOf(stored?.server);
  const tool = textOf(stored?.tool);
  if (server && tool) return ownServerTool(server, tool, view) ?? mcpIdentity(view, server, tool);
  const named = titleMcp(view.rawName);
  if (named) return ownServerTool(named.server, named.tool, view) ?? mcpIdentity(view, named.server, named.tool);
  if (!view.name.startsWith(MCP_PREFIX)) return null;
  return mcpIdentity(view, undefined, view.name.slice(MCP_PREFIX.length).replace(/_[0-9a-f]{12}$/, ""));
}

export function toolIdentity(view: ToolView): ToolIdentity {
  if (view.acpKind) return acpIdentity(view);
  const mcp = builtInMcp(view);
  if (mcp) return mcp;
  const spec = toolSpec(view);
  if (spec) return identityFrom(view.name, spec, view);
  const shown = spaced(view.rawName);
  return {
    tool: view.name,
    kind: "app",
    labels: "generic",
    params: shown ? { tool: shown } : null,
    more: 0,
    subjects: [],
    hidden: false,
  };
}
