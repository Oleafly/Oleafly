import {
  buildStandaloneDoc,
  slugifyFigureName,
  bytesToBase64,
  normalizeFigureCode,
} from "@oleafly/latex";
import { pickPagesToVerify } from "./pick-pages";
import { projectMapFromIndex } from "./project-map";
import type { TypstFigureRender } from "./typst-figure";

export type FigureEngine = "latex" | "typst";
export type FigurePreview = { pdfBytes: Uint8Array } | { pngDataUrl: string };

export interface IndexDefView {
  kind: string;
  name: string;
  level?: number;
  file?: string;
  line?: number;
}

export interface IndexUseView {
  kind: string;
  name: string;
  file?: string;
  target?: string;
}

export interface ProjectIndexView {
  defs: IndexDefView[];
  uses: IndexUseView[];
  definitionFor(use: IndexUseView): unknown;
}

export interface RevealLocationTarget {
  path?: string;
  line?: number;
  page?: number;
}

export interface RevealLocationResult {
  revealed: boolean;
  note?: string;
}

export interface CompileToolOutcome {
  ok?: boolean;
  errors?: unknown[];
  diagnostics?: readonly { readonly severity?: string }[] | null;
  has_pdf?: boolean;
  log?: string | null;
  stopped?: boolean;
  reason?: string | null;
  offer?: string | null;
  document?: string | null;
}

export interface LastCompileFailure {
  readonly reason: string | null;
  readonly ran: boolean;
}

export interface AiToolsHost {
  getProjectId(): string | null;
  readFileContent(projectId: string, path: string): Promise<string>;
  writeFileContent(
    projectId: string,
    path: string,
    content: string,
    expectedGeneration?: number,
  ): Promise<unknown>;
  createFile(
    projectId: string,
    path: string,
    isDir: boolean,
    expectedGeneration?: number,
  ): Promise<unknown>;
  deleteFile(projectId: string, path: string, expectedGeneration?: number): Promise<unknown>;
  renameFile(
    projectId: string,
    from: string,
    to: string,
    expectedGeneration?: number,
  ): Promise<unknown>;
  setMainDoc(projectId: string, path: string): Promise<{ main_doc: string }>;
  listFiles(projectId: string): Promise<unknown[]>;
  searchProject(projectId: string, query: string): Promise<unknown[]>;
  readProjectBytes(projectId: string, path: string): Promise<ArrayBuffer | ArrayLike<number>>;
  writeProjectBytes(
    projectId: string,
    relPath: string,
    dataBase64: string,
    expectedGeneration?: number,
  ): Promise<unknown>;
  prepareExternalMutation(projectId: string): Promise<number>;
  applyExternalWrite(projectId: string, path: string, content: string): boolean;
  applyExternalRename(projectId: string, from: string, to: string): boolean;
  applyExternalDelete(projectId: string, path: string): boolean;
  refreshTree(projectId: string): Promise<void>;
  refreshOpenFiles?(projectId: string): void;
  recompile(): Promise<CompileToolOutcome | null | undefined>;
  getLastCompileFailure?(): LastCompileFailure | null;
  getCompileLog(): string | null;
  getPdfBytes(): Uint8Array | null;
  extractPdfText(bytes: Uint8Array): Promise<{ pages: string[]; numPages: number }>;
  getPdfCursorPage?(): number | null | undefined;
  getProjectIndex(): Promise<ProjectIndexView | null>;
  compileIsolated(
    projectId: string,
    source: string,
  ): Promise<{
    ok: boolean;
    errors: unknown[];
    has_pdf: boolean;
    log?: string | null;
    stopped?: boolean;
  }>;
  readIsolatedPdf(projectId: string): Promise<ArrayBuffer | ArrayLike<number>>;
  pdfToPng(bytes: Uint8Array, page: number, scale: number): Promise<string>;
  setLastFigurePreview(v: FigurePreview | null): void;
  getLastFigurePreview(): FigurePreview | null;
  getFigureInsertTarget(): { from: number; to: number } | null;
  getFigureEngine?(): FigureEngine | null;
  renderTypstFigure?(projectId: string, source: string): Promise<TypstFigureRender>;
  insertAtCursor(
    projectId: string,
    text: string,
    mutationAllowed?: () => boolean,
  ): boolean | Promise<boolean>;
  replaceRange(
    projectId: string,
    from: number,
    to: number,
    text: string,
    mutationAllowed?: () => boolean,
  ): boolean | Promise<boolean>;
  insertTargetPath?(projectId: string): string | null;
  getAgentTodos(): { id: string; content: string; status: string }[];
  setAgentTodos(todos: { id: string; content: string; status: string }[]): void;
  getAiPdfCaptureEnabled(): boolean;
  revealLocation?(target: RevealLocationTarget): Promise<RevealLocationResult>;
  rememberNote(content: string): { id: string; content: string } | { error: string };
  forgetNote(id: string): { success: boolean; error?: string };
  listNotes(): { id: string; content: string }[];
}

type RawSchema = {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: boolean;
};

type RawToolDef = {
  description: string;
  inputSchema: RawSchema;
  execute: (input: Record<string, unknown>, context?: { toolCallId?: string }) => Promise<unknown>;
};

export interface ToolApprovalRequest {
  tool: string;
  summary: string;
  projectId?: string;
  command?: string;
  cwd?: string;
  path?: string;
  diff?: { path: string; oldText: string; newText: string };
  image?: string;
}

export type ConfirmFn = (req: ToolApprovalRequest) => Promise<boolean>;

export interface ExecAuthorization {
  approvalToken: string;
  runId: string;
}

const MAX_MUTATION_BYTES = 16 * 1024 * 1024;
const MAX_REPLACEMENTS = 100_000;
const textEncoder = new TextEncoder();

function mutationSizeError(content: string): string | null {
  if (content.length > MAX_MUTATION_BYTES || textEncoder.encode(content).byteLength > MAX_MUTATION_BYTES) {
    return `File content exceeds the ${MAX_MUTATION_BYTES / (1024 * 1024)} MiB write limit.`;
  }
  return null;
}

function occurrenceCount(text: string, needle: string, replaceAll: boolean): number {
  const first = text.indexOf(needle);
  if (first < 0) return 0;
  if (!replaceAll) return 1;
  let count = 0;
  let at = first;
  while (at >= 0) {
    count += 1;
    at = text.indexOf(needle, at + needle.length);
  }
  return count;
}

function collapsedBackslashes(text: string): string {
  return text.replaceAll("\\\\", "\\");
}

function withLineEndingsOf(original: string, text: string): string {
  return original.includes("\r\n") ? text.replace(/\r?\n/gu, "\r\n") : text;
}

function matchedEdit(
  original: string,
  asked: string,
  given: string,
  replaceAll: boolean,
): { find: string; replace: string; count: number } | null {
  const replace = withLineEndingsOf(original, given);
  for (const find of [asked, withLineEndingsOf(original, asked)]) {
    const count = occurrenceCount(original, find, replaceAll);
    if (count > 0) return { find, replace, count };
  }
  const collapsed = collapsedBackslashes(asked);
  const find = withLineEndingsOf(original, collapsed);
  if (collapsed === asked || occurrenceCount(original, find, true) !== 1) return null;
  return { find, replace: collapsedBackslashes(replace), count: 1 };
}

export const declined = (tool: string, message = "The user declined this change.") => ({
  message,
  declined: true as const,
  status: "declined" as const,
  tool,
});

function compileFindings(result: CompileToolOutcome | null | undefined): Record<string, unknown> {
  const findings: Record<string, unknown> = {};
  const diagnostics = (result?.diagnostics ?? []).filter((entry) => entry.severity !== "info");
  if (diagnostics.length > 0) findings.diagnostics = diagnostics;
  if (result?.stopped) findings.stopped = true;
  if (result?.reason) findings.reason = result.reason;
  if (result?.offer) findings.offer = result.offer;
  if (result?.document) findings.document = result.document;
  return findings;
}

function withoutLogExcerpts(errors: readonly unknown[]): unknown[] {
  return errors.map((error) => {
    if (typeof error !== "object" || error === null || !("log_excerpt" in error)) return error;
    const { log_excerpt: _logExcerpt, ...rest } = error;
    return rest;
  });
}

function stalePdfNote(failure: LastCompileFailure | null | undefined): Record<string, unknown> {
  if (!failure) return {};
  const stale_reason = failure.reason ?? "The last compile failed.";
  return { stale: true, stale_reason };
}

function positiveInteger(
  value: unknown,
  name: string,
): number | { error: string } | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return { error: `${name} must be a whole number of 1 or more` };
  }
  return value;
}

function mutationGuards(host: AiToolsHost, mutationAllowedOpt?: () => boolean) {
  const pid = () => host.getProjectId();
  const mutationAllowed = () => mutationAllowedOpt?.() ?? true;
  const assertMutationAllowed = (projectId: string) => {
    if (pid() !== projectId || !mutationAllowed()) {
      throw new Error("Project changed or the external request was cancelled before mutation.");
    }
  };
  const prepareMutation = async (projectId: string) => {
    assertMutationAllowed(projectId);
    const generation = await host.prepareExternalMutation(projectId);
    assertMutationAllowed(projectId);
    return generation;
  };
  return { pid, mutationAllowed, assertMutationAllowed, prepareMutation };
}

export function createOleaflyTools(
  host: AiToolsHost,
  opts?: {
    confirm?: ConfirmFn;
    onImage?: (dataUrl: string) => void;
    mutationAllowed?: () => boolean;
    resolveExecCwd?: (projectId: string) => Promise<string>;
    authorizeExec?: (
      projectId: string,
      command: string,
      runIdOverride?: string,
      callId?: string,
    ) => Promise<ExecAuthorization>;
    execCommand?: (
      projectId: string,
      command: string,
      authorization: ExecAuthorization,
    ) => Promise<{
      command: string;
      output: string;
      exit_code: number | null;
      status: string;
      truncated: boolean;
      timed_out: boolean;
    }>;
  },
) {
  const confirm = opts?.confirm;
  const onImage = opts?.onImage;
  const {
    readFileContent,
    writeFileContent,
    createFile: apiCreateFile,
    deleteFile: apiDeleteFile,
    renameFile: apiRenameFile,
    setMainDoc: setMainDocCmd,
    listFiles,
    searchProject,
    extractPdfText,
  } = host;
  const { pid, mutationAllowed, assertMutationAllowed, prepareMutation } = mutationGuards(
    host,
    opts?.mutationAllowed,
  );
  const approveStateMutation = async (tool: string, summary: string): Promise<boolean> => {
    if (!opts?.mutationAllowed) return true;
    const projectId = pid();
    if (!projectId) throw new Error("No project open");
    if (confirm && !(await confirm({ tool, summary }))) return false;
    assertMutationAllowed(projectId);
    return true;
  };

  const tools: Record<string, RawToolDef> = {
    spawn_agent: {
      description:
        "Delegate a task to a background agent. Task names form paths such as /root/task1/task_3. Built-in agents inherit your provider and model. Set providerId or modelId when a different selection is requested. For an ACP agent, set runtime to acp and use its configured agentId. ACP modelId must be offered by that agent. Built-in children share project tools and approval gates. ACP agents receive scoped research tools and request their own permissions. Delegation follows the configured depth limit. Use wait_agent to collect the answer.",
      inputSchema: {
        type: "object",
        properties: {
          task_name: {
            type: "string",
            description: "Short unique name for the task (alphanumeric, _ and -)",
          },
          prompt: {
            type: "string",
            description: "Complete, self-contained instructions for the subagent",
          },
          label: {
            type: "string",
            description: "Optional display name shown while it works",
          },
          runtime: {
            type: "string",
            enum: ["built-in", "acp"],
            description: "Agent runtime. Defaults to built-in",
          },
          providerId: {
            type: "string",
            description: "Configured provider for a built-in agent",
          },
          modelId: {
            type: "string",
            description: "Enabled provider model or a model offered by the ACP agent",
          },
          agentId: {
            type: "string",
            description: "Configured ACP agent ID. Required when runtime is acp",
          },
        },
        required: ["task_name", "prompt"],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    send_message: {
      description:
        "Send a message to a running built-in agent at its next message boundary. ACP agents must finish their current turn before receiving a followup_task.",
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: "Agent id or canonical task name" },
          message: { type: "string", description: "The message text" },
        },
        required: ["agent", "message"],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    followup_task: {
      description:
        "Continue an agent with a new task in the same session, keeping its runtime, provider and model. A running built-in agent receives the message at its next boundary. Wait for a running ACP agent to finish before continuing it.",
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: "Agent id or canonical task name" },
          message: { type: "string", description: "The new task" },
        },
        required: ["agent", "message"],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    wait_agent: {
      description:
        "Wait for the listed agents and return whichever finishes first, with a bounded view of its final answer. Prefer longer waits (minutes) over busy polling. Pass multiple ids to wait on whichever finishes first.",
      inputSchema: {
        type: "object",
        properties: {
          ids: {
            type: "array",
            items: { type: "string" },
            description: "Agent ids to wait on (omitting waits on all)",
          },
          timeout_ms: { type: "number", description: "Optional wait window in milliseconds" },
          max_output_chars: {
            type: "number",
            description: "Optional character budget for the returned answer",
          },
        },
        required: [],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    interrupt_agent: {
      description:
        "Interrupt an agent's current turn, if any. The agent stays available for messages and follow-up tasks.",
      inputSchema: {
        type: "object",
        properties: { agent: { type: "string" } },
        required: ["agent"],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    list_agents: {
      description:
        "List the live agents in this run with their canonical task paths and statuses. Optionally filter by task-path prefix.",
      inputSchema: {
        type: "object",
        properties: {
          path_prefix: { type: "string", description: "Canonical path prefix filter" },
        },
        required: [],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    close_agent: {
      description:
        "Close an agent when its work is done. Completed agents stay open and count toward the concurrency limit until closed, so close agents you no longer need.",
      inputSchema: {
        type: "object",
        properties: { agent: { type: "string" } },
        required: ["agent"],
        additionalProperties: false,
      },
      execute: () => Promise.resolve({ error: "subagents are only available in agentic runs" }),
    },
    read_file: {
      description:
        "Read a file in the current project. Prefer offset/limit for large files. Returns truncated content when over the size cap. Read another slice if needed. A PDF comes back as its text, with a [p. N] line before each page. Pass page to start at a given page.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative file path, e.g. 'main.tex', 'main.typ', or 'sections/intro.tex'" },
          offset: {
            type: "number",
            description: "1-based line number to start reading (default 1)",
          },
          limit: {
            type: "number",
            description: "Max number of lines to return (default: all remaining, hard-capped)",
          },
          page: {
            type: "integer",
            description: "For a PDF, the page to start at, from 1. Used instead of offset.",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const path = input.path as string;
        const offset = Math.max(1, Math.floor(Number(input.offset) || 1));
        const limitRaw = input.limit != null ? Math.floor(Number(input.limit)) : null;
        const id = pid();
        if (!id) return { error: "No project open" };
        try {
          const full = await readFileContent(id, path);
          const lines = full.split("\n");
          const start = Math.min(offset - 1, lines.length);
          const maxLines = 800;
          const take = Math.min(limitRaw != null && limitRaw > 0 ? limitRaw : maxLines, maxLines);
          const slice = lines.slice(start, start + take);
          let content = slice.join("\n");
          const MAX_CHARS = 40_000;
          let truncated = start + slice.length < lines.length;
          if (content.length > MAX_CHARS) {
            content = content.slice(0, MAX_CHARS);
            truncated = true;
          }
          const legacy = content.includes("\uFFFD");
          return {
            path,
            offset,
            lines_returned: slice.length,
            total_lines: lines.length,
            truncated,
            ...(legacy
              ? {
                  encoding: "lossy-utf8" as const,
                  encoding_note:
                    "This file contains bytes outside UTF-8 (likely a legacy encoding like Latin-1); unreadable characters appear as \uFFFD. Do not rewrite the whole file from this read — edit only the exact lines you must change.",
                }
              : {}),
            content,
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    write_file: {
      description:
        "Write or overwrite a file in the current project. Use for editing document source, adding content, or fixing issues.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative file path" },
          content: {
            type: "string",
            maxLength: MAX_MUTATION_BYTES,
            description: "The full file content to write",
          },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { path, content } = input as { path: string; content: string };
        const id = pid();
        if (!id) return { error: "No project open" };
        try {
          const sizeError = mutationSizeError(content);
          if (sizeError) return { error: sizeError };
          let expectedGeneration: number;
          if (confirm) {
            await prepareMutation(id);
            const oldText = await readFileContent(id, path).catch(() => "");
            if (!(await confirm({
              tool: "write_file",
              summary: `Write ${path}`,
              path,
              diff: { path, oldText, newText: content },
            }))) {
              return declined("write_file");
            }
            expectedGeneration = await prepareMutation(id);
            const latest = await readFileContent(id, path).catch(() => "");
            if (latest !== oldText) {
              return { error: `${path} changed while approval was pending. Review and retry.` };
            }
            assertMutationAllowed(id);
          } else {
            expectedGeneration = await prepareMutation(id);
          }
          await writeFileContent(id, path, content, expectedGeneration);
          if (!host.applyExternalWrite(id, path, content)) {
            return {
              error: `${path} changed locally while the external write was running. The local edit was preserved. Review and retry.`,
              conflict: true,
            };
          }
          return { success: true, path, bytes: content.length };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    replace_in_file: {
      description:
        "Replace occurrences of an exact string in a file. Prefer this over write_file for small, precise source fixes. Set replace_all=true to replace every occurrence. Fails if the find string is not present.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative file path" },
          find: {
            type: "string",
            minLength: 1,
            description: "Exact string to search for (verbatim, including backslashes)",
          },
          replace: {
            type: "string",
            maxLength: MAX_MUTATION_BYTES,
            description: "String to replace it with",
          },
          replace_all: { type: "boolean", description: "Replace every occurrence (default: false - first only)", default: false },
        },
        required: ["path", "find", "replace"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { path, find: asked, replace: given, replace_all } = input as {
          path: string; find: string; replace: string; replace_all?: boolean;
        };
        const id = pid();
        if (!id) return { error: "No project open" };
        if (!asked) return { error: "find must not be empty" };
        try {
          await prepareMutation(id);
          const original = await readFileContent(id, path);
          const edit = matchedEdit(original, asked, given, !!replace_all);
          if (!edit) {
            return { error: "find string not found in file", path };
          }
          const { find, replace, count } = edit;
          const outputChars = original.length + count * (replace.length - find.length);
          if (!Number.isSafeInteger(outputChars) || outputChars > MAX_MUTATION_BYTES) {
            return { error: `Replacement output exceeds the ${MAX_MUTATION_BYTES / (1024 * 1024)} MiB write limit.` };
          }
          if (count > MAX_REPLACEMENTS) {
            return { error: `Replacement count exceeds the ${MAX_REPLACEMENTS.toLocaleString("en-US")} operation limit.` };
          }
          const idx = original.indexOf(find);
          const updated = replace_all
            ? original.replaceAll(find, () => replace)
            : original.slice(0, idx) + replace + original.slice(idx + find.length);
          if (updated === original) return { error: "replace is the same as find, so nothing changed", path };
          const sizeError = mutationSizeError(updated);
          if (sizeError) return { error: sizeError };
          if (confirm && !(await confirm({
            tool: "replace_in_file",
            summary: `Edit ${path}`,
            path,
            diff: { path, oldText: original, newText: updated },
          }))) {
            return declined("replace_in_file");
          }
          const expectedGeneration = await prepareMutation(id);
          const latest = await readFileContent(id, path);
          if (latest !== original) {
            return { error: `${path} changed while approval was pending. Review and retry.` };
          }
          assertMutationAllowed(id);
          await writeFileContent(id, path, updated, expectedGeneration);
          if (!host.applyExternalWrite(id, path, updated)) {
            return {
              error: `${path} changed locally while the external edit was running. The local edit was preserved. Review and retry.`,
              conflict: true,
            };
          }
          return { success: true, path, replacements: count };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    create_file: {
      description:
        "Create a new file or folder in the current project. For a file, pass its full text as content to write it in the same call. Fails if the path already exists: use write_file to change an existing file.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative path for the new file or folder" },
          is_dir: { type: "boolean", description: "True to create a folder", default: false },
          content: {
            type: "string",
            maxLength: MAX_MUTATION_BYTES,
            description: "The full text of the new file. Leave it out for a folder or an empty file.",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { path, is_dir, content } = input as { path: string; is_dir?: boolean; content?: string };
        const id = pid();
        if (!id) return { error: "No project open" };
        const text = typeof content === "string" && content.length > 0 ? content : null;
        if (is_dir && text !== null) {
          return { error: "content is only for files. Create the folder without content." };
        }
        if (text !== null) {
          const sizeError = mutationSizeError(text);
          if (sizeError) return { error: sizeError };
        }
        const summary = is_dir ? `Create folder ${path}` : `Create file ${path}`;
        const diff = text === null ? {} : { diff: { path, oldText: "", newText: text } };
        if (confirm && !(await confirm({ tool: "create_file", summary, path, ...diff }))) {
          return declined("create_file");
        }
        try {
          const expectedGeneration = await prepareMutation(id);
          await apiCreateFile(id, path, is_dir ?? false, expectedGeneration);
          if (text !== null) {
            const writeGeneration = await prepareMutation(id);
            await writeFileContent(id, path, text, writeGeneration);
            if (!host.applyExternalWrite(id, path, text)) {
              await host.refreshTree(id);
              return {
                error: `${path} changed locally while the external write was running. The local edit was preserved. Review and retry.`,
                conflict: true,
              };
            }
          }
          await host.refreshTree(id);
          return { success: true, path, is_dir: is_dir ?? false, ...(text === null ? {} : { bytes: text.length }) };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    rename_file: {
      description: "Rename or move a file/folder to a new path.",
      inputSchema: {
        type: "object",
        properties: {
          from: { type: "string", description: "Current project-relative path" },
          to: { type: "string", description: "New project-relative path" },
        },
        required: ["from", "to"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { from, to } = input as { from: string; to: string };
        const id = pid();
        if (!id) return { error: "No project open" };
        if (confirm && !(await confirm({ tool: "rename_file", summary: `Rename ${from} → ${to}`, path: from }))) {
          return declined("rename_file");
        }
        try {
          const expectedGeneration = await prepareMutation(id);
          await apiRenameFile(id, from, to, expectedGeneration);
          if (!host.applyExternalRename(id, from, to)) {
            return { error: "Project changed while the rename was running.", conflict: true };
          }
          return { success: true, from, to };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    delete_file: {
      description: "Delete a file or folder from the current project.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative path of the file/folder to delete" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const path = input.path as string;
        const id = pid();
        if (!id) return { error: "No project open" };
        if (confirm && !(await confirm({ tool: "delete_file", summary: `Delete ${path}`, path }))) {
          return declined("delete_file");
        }
        try {
          const expectedGeneration = await prepareMutation(id);
          await apiDeleteFile(id, path, expectedGeneration);
          if (!host.applyExternalDelete(id, path)) {
            return {
              error: `${path} changed locally while deletion was running. Unsaved local edits were restored. Review and retry.`,
              conflict: true,
            };
          }
          return { success: true, path };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    compile: {
      description:
        "Compile the current document project to PDF with its selected engine. Persists the active editor file first, runs the build, and returns the outcome. Always check `success`, `errors` and `reason`. If errors remain, read them, fix the file, then compile again until success is true. If `reason` is set, the build could not run or needs something outside the source (`offer` names the fix the app offers): tell the user and do not edit the source for it. `diagnostics` lists warnings from a finished build. `stopped` means the compile was stopped on request. `document` names the file that was built: when the compile target follows the open file, that is the open document rather than the main document, so check it before you trust a result for the file you changed.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        try {
          const result = await host.recompile();
          const log = result?.log ?? "";
          return {
            success: result?.ok ?? false,
            errors: withoutLogExcerpts(result?.errors ?? []),
            has_pdf: result?.has_pdf ?? false,
            log_tail: log.slice(-4000),
            ...compileFindings(result),
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    get_log: {
      description:
        "Return the full document-engine compile log from the last compile. Use this when `compile` reports errors and you need surrounding context to diagnose them.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        const log = host.getCompileLog();
        const failure = host.getLastCompileFailure?.();
        const notRun = failure && !failure.ran ? failure : null;
        if (!log) return { error: notRun?.reason ?? "No compile log yet. Run compile first." };
        if (!notRun) return { log: log.slice(-20000) };
        return {
          log: log.slice(-20000),
          stale: true,
          stale_reason: notRun.reason ?? "The last compile did not run, so this log is from an earlier one.",
        };
      },
    },

    get_pdf_text: {
      description:
        "Extract and return the text content of the last compiled PDF, page by page. Use to verify the rendered output (e.g. confirm a section, name, or link appears correctly). `stale` means the last compile failed, so this PDF is from an earlier compile or is a partial one from the failed compile. For any other PDF in the project, such as a paper, use read_file.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        const bytes = host.getPdfBytes();
        if (!bytes) return { error: "No PDF available. Run compile first." };
        try {
          const { pages, numPages } = await extractPdfText(bytes);
          const body = pages
            .map((t, i) => `--- Page ${i + 1}/${numPages} ---\n${t.slice(0, 2000)}`)
            .join("\n\n");
          return {
            numPages,
            text: body.slice(0, 20000),
            ...stalePdfNote(host.getLastCompileFailure?.()),
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    set_main_doc: {
      description: "Set the project's main document (the compile entry point, e.g. main.tex, main.typ, or main.md). Execution follows the active approval policy.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative path of the new main document" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const path = input.path as string;
        const id = pid();
        if (!id) return { error: "No project open" };
        if (confirm && !(await confirm({
          tool: "set_main_doc",
          summary: `Set main document to ${path}`,
          path,
        }))) {
          return declined("set_main_doc");
        }
        try {
          await prepareMutation(id);
          const meta = await setMainDocCmd(id, path);
          return { success: true, main_doc: meta.main_doc };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    search_project: {
      description:
        "Search the CURRENT project's documents for a query string. Returns matching lines with file paths and line numbers. For broader topical retrieval of source chunks, relevant excerpts are also auto-injected each turn via project RAG.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "The text to search for" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const query = input.query as string;
        const id = pid();
        if (!id) return { error: "No project open" };
        try {
          const hits = await searchProject(id, query);
          return { results: hits, total: hits.length };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    list_files: {
      description: "List all files in the current project tree (read fresh from disk).",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        const id = pid();
        if (!id) return { error: "No project open" };
        try {
          const files = await listFiles(id);
          return { files };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    toggle_theme: {
      description: "Toggle the app between light and dark mode.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        try {
          if (!(await approveStateMutation("toggle_theme", "Toggle the application theme"))) {
            return declined("toggle_theme");
          }
          if (!mutationAllowed()) return { error: "The external request was cancelled before mutation." };
          window.dispatchEvent(new CustomEvent("oleafly:toggle-theme"));
          return { success: true };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    show_location: {
      description:
        "Reveal a project file at a line in the editor and, when SyncTeX is available, move the PDF preview to that spot. With only a page number, jump the PDF preview to that page.",
      inputSchema: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Project-relative path of the file to reveal",
          },
          line: {
            type: "integer",
            minimum: 1,
            description: "1-based line in that file",
          },
          page: {
            type: "integer",
            minimum: 1,
            description: "1-based PDF page to show",
          },
        },
        required: [],
        additionalProperties: false,
      },
      execute: async (input) => {
        try {
          const rawPath = input.path;
          const rawLine = input.line;
          const rawPage = input.page;
          if (rawPath !== undefined && typeof rawPath !== "string") {
            return { error: "path must be a string" };
          }
          const path = typeof rawPath === "string" ? rawPath.trim() : undefined;
          const line = positiveInteger(rawLine, "line");
          if (line !== undefined && typeof line !== "number") return line;
          const page = positiveInteger(rawPage, "page");
          if (page !== undefined && typeof page !== "number") return page;
          if (!path && page === undefined) {
            return { error: "Pass a path to reveal in the editor, a page to show in the PDF, or both." };
          }
          if (!host.revealLocation) {
            return { error: "This window has no editor or preview to reveal a location in." };
          }
          const target: RevealLocationTarget = {
            ...(path ? { path } : {}),
            ...(typeof line === "number" ? { line } : {}),
            ...(typeof page === "number" ? { page } : {}),
          };
          const result = await host.revealLocation(target);
          if (!result.revealed) {
            return { error: result.note ?? "Could not reveal that location." };
          }
          return {
            success: true,
            revealed: true,
            ...target,
            ...(result.note ? { note: result.note } : {}),
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    project_map: {
      description:
        "Get a structural map of the whole project: the section outline, labels, citation keys, macros, theorem and glossary names, included/imported files, and unresolved links. Typst @key uses are reported as ambiguous because the syntax can mean either a label reference or a citation. Call this before cross-cutting edits.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => {
        const index = await host.getProjectIndex();
        if (!index) return { error: "No project open" };
        return projectMapFromIndex(index);
      },
    },

    update_todos: {
      description:
        "Create or replace the agent's plan checklist for this session. Use for multi-step work: set items to pending, mark the current one in_progress, complete items as you go. Keeps the user oriented.",
      inputSchema: {
        type: "object",
        properties: {
          todos: {
            type: "array",
            description: "Full replacement list of todo items",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Stable id for this item" },
                content: { type: "string", description: "Short task description" },
                status: {
                  type: "string",
                  description: "pending | in_progress | completed | cancelled",
                },
              },
              required: ["id", "content", "status"],
            },
          },
        },
        required: ["todos"],
        additionalProperties: false,
      },
      execute: async (input) => {
        if (!(await approveStateMutation("update_todos", "Replace the agent checklist"))) {
          return declined("update_todos");
        }
        const raw = (input.todos as { id: string; content: string; status: string }[]) ?? [];
        const allowed = new Set(["pending", "in_progress", "completed", "cancelled"]);
        const todos = raw
          .filter((t) => t?.id && t.content)
          .slice(0, 30)
          .map((t) => ({
            id: String(t.id).slice(0, 64),
            content: String(t.content).slice(0, 240),
            status: allowed.has(t.status) ? t.status : "pending",
          }));
        host.setAgentTodos(todos);
        return { success: true, count: todos.length, todos };
      },
    },

    get_todos: {
      description: "Read the current agent plan checklist (from update_todos).",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => ({ todos: host.getAgentTodos() }),
    },

    remember_note: {
      description:
        "Save a short sticky note about this project for future agent turns (conventions, decisions, preferences). Use sparingly for durable facts the user would want remembered.",
      inputSchema: {
        type: "object",
        properties: {
          content: { type: "string", description: "Note text for short, durable project knowledge" },
        },
        required: ["content"],
        additionalProperties: false,
      },
      execute: async (input) => {
        if (!(await approveStateMutation("remember_note", "Save a project memory note"))) {
          return declined("remember_note");
        }
        return host.rememberNote(String((input.content as string | undefined) ?? ""));
      },
    },

    forget_note: {
      description: "Remove a sticky project note by id (from remember_note / list_notes).",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "string", description: "Note id" },
        },
        required: ["id"],
        additionalProperties: false,
      },
      execute: async (input) => {
        if (!(await approveStateMutation("forget_note", "Remove a project memory note"))) {
          return declined("forget_note");
        }
        return host.forgetNote(String((input.id as string | undefined) ?? ""));
      },
    },

    list_notes: {
      description: "List sticky project memory notes saved with remember_note.",
      inputSchema: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      execute: async () => ({ notes: host.listNotes() }),
    },

    verify_pdf_pages: {
      description:
        "After a successful compile, inspect rendered PDF pages for layout issues (overflow, cut-off text, empty regions). Vision models receive page PNGs. Text-only models get page text excerpts. Prefer after structural edits. Respects the user setting that allows PDF page capture.",
      inputSchema: {
        type: "object",
        properties: {
          pages: {
            type: "array",
            items: { type: "number" },
            description: "Optional 1-based page numbers (default: first, last, and a few middle pages, max 4)",
          },
          max_pages: {
            type: "number",
            description: "Max pages to capture when pages is omitted (default 4, max 6)",
          },
        },
        required: [],
        additionalProperties: false,
      },
      execute: async (input) => {
        if (!host.getAiPdfCaptureEnabled()) {
          return {
            error:
              "PDF page capture is disabled in Settings → AI Assistant. Enable “Allow PDF page capture for AI” or use get_pdf_text instead.",
            capture_disabled: true,
          };
        }
        const bytes = host.getPdfBytes();
        if (!bytes) return { error: "No PDF available. Run compile first (and ensure it succeeds)." };
        try {
          const { pages: pageTexts, numPages } = await extractPdfText(bytes);
          if (!numPages) return { error: "PDF has no pages." };
          const maxPages = Math.min(6, Math.max(1, Math.floor(Number(input.max_pages) || 4)));
          let selected: number[];
          if (Array.isArray(input.pages) && input.pages.length) {
            selected = [
              ...new Set(
                (input.pages as number[])
                  .map((p) => Math.floor(Number(p)))
                  .filter((p) => p >= 1 && p <= numPages),
              ),
            ]
              .sort((a, b) => a - b)
              .slice(0, maxPages);
          } else {
            const cursorPage = host.getPdfCursorPage?.() ?? undefined;
            selected = pickPagesToVerify(numPages, {
              cursorPage: cursorPage ?? undefined,
              maxPages,
            });
          }
          const images: { page: number; dataUrl: string }[] = [];
          for (const page of selected) {
            try {
              const dataUrl = await host.pdfToPng(bytes, page, 1.5);
              images.push({ page, dataUrl });
            } catch {
              /* skip failed page raster */
            }
          }
          if (onImage) {
            for (const img of images) onImage(img.dataUrl);
          }
          const text = selected
            .map((p) => {
              const t = pageTexts[p - 1] ?? "";
              return `--- Page ${p}/${numPages} ---\n${t.slice(0, 1500)}`;
            })
            .join("\n\n");
          return {
            success: true,
            numPages,
            pages: selected,
            images_captured: images.length,
            text: text.slice(0, 12000),
            note:
              images.length > 0
                ? "Page images were attached for vision models. Inspect for overflow, cut-off text, and empty regions."
                : "No images captured. Inspect text excerpts only.",
            ...stalePdfNote(host.getLastCompileFailure?.()),
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },
  };

  if (opts?.execCommand && opts.resolveExecCwd && opts.authorizeExec) {
    const execCommand = opts.execCommand;
    const resolveExecCwd = opts.resolveExecCwd;
    const authorizeExec = opts.authorizeExec;
    tools.run_command = {
      description:
        "Run a shell command in the current project directory and return its output and exit status. Use for build tooling, git, file inspection, or scripts the dedicated tools do not cover. Execution follows the active approval policy.",
      inputSchema: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "A single shell command line, run from the project root",
          },
        },
        required: ["command"],
        additionalProperties: false,
      },
      execute: async (input, context) => {
        const command = String((input.command as string | undefined) ?? "").trim();
        if (!command) return { error: "command is required" };
        const projectId = pid();
        if (!projectId) return { error: "No project open" };
        if (!confirm) return { ...declined("run_command"), command };
        const ownerOverride =
          typeof input.__execOwner === "string" ? input.__execOwner : undefined;
        try {
          const cwd = await resolveExecCwd(projectId);
          assertMutationAllowed(projectId);
          if (!(await confirm({
            tool: "run_command",
            summary: `$ ${command}`,
            projectId,
            command,
            cwd,
          }))) {
            return { ...declined("run_command"), command };
          }
          await prepareMutation(projectId);
          const authorization = await authorizeExec(projectId, command, ownerOverride, context?.toolCallId);
          assertMutationAllowed(projectId);
          let result: Awaited<ReturnType<typeof execCommand>>;
          try {
            result = await execCommand(projectId, command, authorization);
          } finally {
            host.refreshOpenFiles?.(projectId);
          }
          return {
            exec: true,
            command: result.command,
            exit_code: result.exit_code,
            status: result.status,
            timed_out: result.timed_out,
            truncated: result.truncated,
            output: result.output,
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    };
  }

  return tools;
}

function pngDataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

const NO_FIGURE_ENGINE = "Figure tools work only in LaTeX and Typst projects.";
const TYPST_RENDERER_MISSING = "Typst figure previews are not available in this app.";

async function previewImage(
  preview: FigurePreview | null,
  pdfToPng: AiToolsHost["pdfToPng"],
): Promise<string | null> {
  if (!preview) return null;
  if ("pngDataUrl" in preview) return preview.pngDataUrl;
  try {
    return await pdfToPng(preview.pdfBytes, 1, 2);
  } catch {
    return null;
  }
}

function figureLatex(code: string, caption?: string, label?: string, raw?: boolean): string {
  const normalizedCode = normalizeFigureCode(code);
  const captionLine = caption ? `\\caption{${caption}}\n` : "";
  const labelLine = label ? `\\label{${label}}\n` : "";
  return raw
    ? normalizedCode
    : `\\begin{figure}[htbp]\n\\centering\n${normalizedCode}\n${captionLine}${labelLine}\\end{figure}`;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 32_000_000;
type ImageDimensions = {
  mime: "image/png" | "image/jpeg" | "image/gif";
  width: number;
  height: number;
};

function imageTypeAndDimensions(bytes: Uint8Array): ImageDimensions | null {
  return pngDimensions(bytes) ?? gifDimensions(bytes) ?? jpegDimensions(bytes);
}

function pngDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 24 || !hasBytePrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { mime: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
}

function gifDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 10 || !hasBytePrefix(bytes, [0x47, 0x49, 0x46])) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { mime: "image/gif", width: view.getUint16(6, true), height: view.getUint16(8, true) };
}

function jpegDimensions(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 4 || !hasBytePrefix(bytes, [0xff, 0xd8])) return null;
  const startOfFrame = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
    0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
  ]);
  let offset = 2;
  while (offset + 8 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    const length = jpegSegmentLength(bytes, offset, marker);
    if (length === null) break;
    const dimensions = jpegFrameDimensions(bytes, offset, marker, length, startOfFrame);
    if (dimensions) return dimensions;
    offset += length;
  }
  return null;
}

function hasBytePrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte);
}

function jpegSegmentLength(bytes: Uint8Array, offset: number, marker: number): number | null {
  if (marker === 0xd9 || marker === 0xda || offset + 1 >= bytes.length) return null;
  const length = (bytes[offset] << 8) | bytes[offset + 1];
  return length >= 2 && offset + length <= bytes.length ? length : null;
}

function jpegFrameDimensions(
  bytes: Uint8Array,
  offset: number,
  marker: number,
  length: number,
  startOfFrame: ReadonlySet<number>,
): ImageDimensions | null {
  if (!startOfFrame.has(marker) || length < 7) return null;
  const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
  const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
  return { mime: "image/jpeg", width, height };
}

export function createFigureTools(
  host: AiToolsHost,
  opts?: {
    confirm?: ConfirmFn;
    onImage?: (dataUrl: string) => void;
    mutationAllowed?: () => boolean;
  },
) {
  const confirm = opts?.confirm;
  const onImage = opts?.onImage;
  const {
    compileIsolated,
    readIsolatedPdf,
    readProjectBytes,
    writeProjectBytes,
    pdfToPng: pdfPageToPng,
    setLastFigurePreview,
    getLastFigurePreview,
    getFigureInsertTarget,
    insertAtCursor,
    replaceRange,
  } = host;
  const insertTargetPath = (projectId: string) => host.insertTargetPath?.(projectId) ?? null;
  const { pid, mutationAllowed, prepareMutation } = mutationGuards(host, opts?.mutationAllowed);
  const figureEngine = (): FigureEngine | null =>
    host.getFigureEngine ? host.getFigureEngine() : "latex";

  const previewTypst = async (id: string, code: string) => {
    if (!host.renderTypstFigure) return { error: TYPST_RENDERER_MISSING };
    try {
      const { typstPreviewOutcome, typstPreviewSource } = await import("./typst-figure");
      const render = await host.renderTypstFigure(id, typstPreviewSource(code));
      const { pngDataUrl, result } = typstPreviewOutcome(render);
      setLastFigurePreview(pngDataUrl ? { pngDataUrl } : null);
      if (pngDataUrl && onImage) onImage(pngDataUrl);
      return result;
    } catch (e) {
      return { error: String(e) };
    }
  };

  const typstFigureText = async (
    id: string,
    input: { code: string; caption?: string; label?: string; raw?: boolean },
  ) => {
    const { typstFigureMarkup } = await import("./typst-figure");
    const path = insertTargetPath(id);
    let existingSource = "";
    if (path) {
      try {
        existingSource = await host.readFileContent(id, path);
      } catch {
        existingSource = "";
      }
    }
    return typstFigureMarkup(input.code, { ...input, existingSource });
  };

  const tools: Record<string, RawToolDef> = {
    preview_figure: {
      description:
        "Render a figure on its own and return the outcome. In a LaTeX project pass `code` as a TikZ picture or other figure body, plus optional `packages` and `libraries` it needs. Returns { success, errors, log_tail }. In a Typst project pass `code` as Typst markup, such as a CeTZ canvas, a fletcher diagram, or plain content, with any #import lines it needs at the top. `packages` and `libraries` are ignored there. Returns { success, errors, warnings }. The figure is rendered alone, so it cannot read other project files. Iterate: fix errors and call again until success is true. `stopped` means the compile was stopped on request, not that the code is wrong: do not change the code for it.",
      inputSchema: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: String.raw`The figure body, e.g. \begin{tikzpicture}...\end{tikzpicture} in LaTeX, or #import "@preview/cetz:0.4.2" followed by #cetz.canvas({ ... }) in Typst`,
          },
          packages: {
            type: "array",
            items: { type: "string" },
            description: "Extra LaTeX packages (tikz is always included). LaTeX only.",
          },
          libraries: {
            type: "array",
            items: { type: "string" },
            description: "TikZ libraries, e.g. arrows.meta, positioning. LaTeX only.",
          },
        },
        required: ["code"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { code, packages, libraries } = input as {
          code: string;
          packages?: string[];
          libraries?: string[];
        };
        const id = pid();
        if (!id) return { error: "No project open" };
        const engine = figureEngine();
        if (!engine) return { error: NO_FIGURE_ENGINE };
        if (engine === "typst") return previewTypst(id, code);
        try {
          const source = buildStandaloneDoc({ code, packages, libraries });
          const result = await compileIsolated(id, source);
          let bytes: Uint8Array | null = null;
          if (result.has_pdf) {
            bytes = new Uint8Array(await readIsolatedPdf(id));
            setLastFigurePreview({ pdfBytes: bytes });
          } else {
            setLastFigurePreview(null);
          }
          if (bytes && onImage) {
            try {
              onImage(await pdfPageToPng(bytes, 1, 2));
            } catch {
              /* rendering is best-effort; text refine still works */
            }
          }
          return {
            success: result.ok,
            errors: withoutLogExcerpts(result.errors),
            has_pdf: result.has_pdf,
            log_tail: (result.log ?? "").slice(-4000),
            ...(result.stopped ? { stopped: true } : {}),
          };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },

    insert_figure: {
      description:
        "Insert the finished figure into the document at the user's cursor (or the selected paragraph it was generated from), and save a PNG copy to figures/. Provide the final `code`, and optionally a `caption` and `label`. In LaTeX the code goes inside a figure environment. In Typst it goes inside #figure, the label follows it as <label>, and leading #import lines are placed above it. Set raw=true to insert the bare code without the figure wrapper.",
      inputSchema: {
        type: "object",
        properties: {
          code: { type: "string", description: "The final figure body" },
          caption: { type: "string", description: "Figure caption (omit for none)" },
          label: { type: "string", description: "Figure label, e.g. fig:transformer" },
          raw: {
            type: "boolean",
            description: "Insert the bare code without the figure wrapper",
            default: false,
          },
        },
        required: ["code"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { code, caption, label, raw } = input as {
          code: string;
          caption?: string;
          label?: string;
          raw?: boolean;
        };
        const id = pid();
        if (!id) return { error: "No project open" };
        const engine = figureEngine();
        if (!engine) return { error: NO_FIGURE_ENGINE };
        const figureSource =
          engine === "typst"
            ? await typstFigureText(id, { code, caption, label, raw })
            : figureLatex(code, caption, label, raw);
        const png = await previewImage(getLastFigurePreview(), pdfPageToPng);
        if (
          confirm &&
          !(await confirm({
            tool: "insert_figure",
            summary: "Insert this figure into the document",
            ...(png ? { image: png } : {}),
          }))
        ) {
          return declined("insert_figure");
        }
        try {
          await prepareMutation(id);
        } catch (e) {
          return { error: String(e) };
        }
        const target = getFigureInsertTarget();
        const documentPath = insertTargetPath(id);
        const inserted = target
          ? await replaceRange(id, target.from, target.to, figureSource, mutationAllowed)
          : await insertAtCursor(id, figureSource, mutationAllowed);
        if (!inserted) return { error: "No editable document is open" };
        let figure: string | null = null;
        try {
          if (png) {
            const name = slugifyFigureName(caption || label || "figure");
            const expectedGeneration = await prepareMutation(id);
            await writeProjectBytes(
              id,
              `figures/${name}.png`,
              pngDataUrlToBase64(png),
              expectedGeneration,
            );
            figure = `figures/${name}.png`;
            await host.refreshTree(id);
          }
        } catch {
          /* saving the raster copy is optional; the LaTeX is already inserted */
        }
        return {
          success: true,
          ...(documentPath ? { path: documentPath } : {}),
          ...(figure ? { figure } : {}),
        };
      },
    },

    load_image: {
      description:
        "Load an image already in the project (e.g. a hand-drawn sketch the user added) so you can look at it and reproduce it as a figure. Pass its project-relative path.",
      inputSchema: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Project-relative image path, e.g. sketch.png",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
      execute: async (input) => {
        const path = input.path as string;
        const id = pid();
        if (!id) return { error: "No project open" };
        try {
          const bytes = new Uint8Array(await readProjectBytes(id, path));
          if (bytes.byteLength > MAX_IMAGE_BYTES) {
            return { error: `Image exceeds the ${MAX_IMAGE_BYTES / (1024 * 1024)} MiB limit.` };
          }
          const image = imageTypeAndDimensions(bytes);
          if (!image || image.width <= 0 || image.height <= 0) {
            return { error: "Only valid PNG, JPEG, and GIF images are supported." };
          }
          if (image.width * image.height > MAX_IMAGE_PIXELS) {
            return { error: `Image dimensions exceed the ${MAX_IMAGE_PIXELS.toLocaleString("en-US")} pixel limit.` };
          }
          const b64 = bytesToBase64(bytes);
          if (onImage) onImage(`data:${image.mime};base64,${b64}`);
          return { loaded: true, path, width: image.width, height: image.height };
        } catch (e) {
          return { error: String(e) };
        }
      },
    },
  };

  return tools;
}
