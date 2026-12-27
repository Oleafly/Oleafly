import { activeContextProvider } from "@oleafly/registry";
import { useFilesStore } from "@/store/files";
import { useCompileStore } from "@/store/compile";
import { useIndexStore } from "@/store/project-index";
import { useAgentMemoryStore } from "@/store/agent-memory";
import { useSettingsStore } from "@/store/settings";
import { basename } from "@/lib/path-utils";
import { collabProjectShared } from "@/lib/collab-live-bridge";
import { isNoteProject, isSharedProject } from "@/lib/library-projects";
import { logError } from "@/lib/log";
import { type NoteFacts, noteFacts } from "@/lib/tauri";
import { getCurrentLine } from "@/components/editor/cm/controller";

const SNIPPET_CHARS = 2500;
const COMPACT_SNIPPET_CHARS = 1800;
const MAX_SECTIONS = 40;
const COMPACT_MAX_SECTIONS = 20;
const MAX_FILES = 60;
const COMPACT_MAX_FILES = 30;
const MAX_ERRORS = 12;
const COMPACT_MAX_ERRORS = 8;

export interface WorkspaceContextOptions {
  readonly compact?: boolean;
}

function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  return `${s.slice(0, n)}\n… [truncated ${s.length - n} more chars]`;
}

function clipAroundLine(content: string, line: number | null, maxChars: number): string {
  if (content.length <= maxChars || line == null || line <= 25) return clip(content, maxChars);
  const lines = content.split("\n");
  if (line > lines.length) return clip(content, maxChars);
  const start = Math.max(0, line - 20);
  let end = start;
  let chars = 0;
  while (end < lines.length && chars + lines[end].length + 1 <= maxChars) {
    chars += lines[end].length + 1;
    end += 1;
  }
  if (end === start) return clip(content, maxChars);
  const prefix = start > 0 ? `… [lines 1-${start} omitted]\n` : "";
  const suffix = end < lines.length ? `\n… [${lines.length - end} more lines omitted]` : "";
  return `${prefix}${lines.slice(start, end).join("\n")}${suffix}`;
}

async function compactProjectMap(compact = false): Promise<string> {
  try {
    const idx = useIndexStore.getState();
    if (!idx.index) await idx.rebuildFromDisk();
    const index = useIndexStore.getState().index;
    if (!index) return "(project map unavailable)";

    const defs = index.defs as { kind: string; name: string; level?: number; file?: string; line?: number }[];
    const uses = index.uses as { kind: string; name: string; file?: string; target?: string }[];
    const of = (kind: string) => defs.filter((d) => d.kind === kind);

    const sections = of("section")
      .slice(0, compact ? COMPACT_MAX_SECTIONS : MAX_SECTIONS)
      .map((d) => {
        const indent = "  ".repeat(Math.max(0, (d.level ?? 1) - 1));
        const where = d.file ? ` (${d.file}:${d.line ?? "?"})` : "";
        return `${indent}- ${d.name}${where}`;
      });

    const files = of("file").map((d) => d.name).slice(0, compact ? COMPACT_MAX_FILES : MAX_FILES);
    const unresolvedLimit = compact ? 10 : 15;
    const unresolvedRefs = [
      ...new Set(
        uses
          .filter((u) => u.kind === "ref" && !index.definitionFor(u as never))
          .map((u) => u.name),
      ),
    ].slice(0, unresolvedLimit);
    const unresolvedCites = [
      ...new Set(
        uses
          .filter((u) => u.kind === "cite" && !index.definitionFor(u as never))
          .map((u) => u.name),
      ),
    ].slice(0, unresolvedLimit);

    const lines = [
      `Files (${files.length}): ${files.join(", ") || "(none)"}`,
      sections.length ? `Outline:\n${sections.join("\n")}` : (compact ? null : "Outline: (empty)"),
      unresolvedRefs.length ? `Unresolved refs: ${unresolvedRefs.join(", ")}` : null,
      unresolvedCites.length ? `Unresolved cites: ${unresolvedCites.join(", ")}` : null,
    ].filter(Boolean);
    return lines.join("\n");
  } catch {
    return "(project map unavailable)";
  }
}

async function linkedNotesBlock(): Promise<string> {
  const { projectId, projects } = useFilesStore.getState();
  if (!projectId || !useSettingsStore.getState().notes) return "";
  if (isSharedProject(projects, projectId, collabProjectShared(projectId))) return "";
  if (!projects.some((project) => isNoteProject(project) && project.related_project === projectId)) return "";
  const facts = noteFacts({ relatedProject: projectId }).catch((error: unknown): NoteFacts[] => {
    void logError("read linked note facts for the assistant", error);
    return [];
  });
  try {
    const notes = await import("@/components/notes/project-notes");
    return notes.projectNotesPrompt(notes.projectNotes(projects, projectId, await facts));
  } catch (error) {
    void logError("list linked notes for the assistant", error);
    return "";
  }
}

export interface ActiveFileExcerpt {
  readonly path: string;
  readonly text: string;
  readonly lines: number;
}

export function activeFileExcerpt(opts?: WorkspaceContextOptions): ActiveFileExcerpt | null {
  const files = useFilesStore.getState();
  const path = files.activePath;
  const content = path ? files.files[path]?.content : null;
  if (!path || !content) return null;
  const maxChars = opts?.compact ? COMPACT_SNIPPET_CHARS : SNIPPET_CHARS;
  const line = opts?.compact ? getCurrentLine() : null;
  if (opts?.compact && content.length > maxChars && line != null && line > 25) return null;
  const whole = content.length <= maxChars;
  const lines = whole ? content.split("\n").length : content.slice(0, maxChars).split("\n").length - 1;
  return { path, text: clip(content, maxChars), lines };
}

export async function buildWorkspaceContext(opts?: WorkspaceContextOptions): Promise<string> {
  const compact = opts?.compact === true;
  const files = useFilesStore.getState();
  const compile = useCompileStore.getState();
  const activePath = files.activePath;
  const mainDoc = files.mainDoc || "main.tex";
  const line = getCurrentLine();

  const ctx = {
    projectId: files.projectId,
    projectKind: files.projectKind ?? null,
    theme: "light" as const,
  };
  const view = activeContextProvider(ctx)?.id ?? "editor";

  const activeContent = activePath ? files.files[activePath]?.content : null;
  const openSnippet = compact
    ? (activePath && activeContent ? clipAroundLine(activeContent, line, COMPACT_SNIPPET_CHARS) : "")
    : (activeFileExcerpt()?.text ?? "");

  const errLines = (compile.errors ?? [])
    .slice(0, compact ? COMPACT_MAX_ERRORS : MAX_ERRORS)
    .map((e) => {
      const loc = [e.file, e.line].filter(Boolean).join(":");
      const prefix = loc ? `${loc}: ` : "";
      const source = compact && e.source_line ? ` | ${e.source_line.trim().slice(0, 140)}` : "";
      return `- ${prefix}${e.message ?? String(e)}${source}`;
    });

  const map = await compactProjectMap(compact);
  const memory = useAgentMemoryStore.getState().asPromptBlock();
  const linkedNotes = await linkedNotesBlock();

  const cursorSuffix = line != null ? ` · cursor line ${line}` : "";
  const lastCompiledSuffix =
    !compact && compile.lastCompiledAt
      ? ` · last ${new Date(compile.lastCompiledAt).toISOString()}`
      : "";

  return [
    "### Live workspace context (auto-injected and possibly slightly stale)",
    compact ? null : `You are currently in the ${view} view.`,
    `Project: ${files.projectName ?? "?"} · kind: ${files.projectKind ?? "tex"} · main: ${mainDoc}`,
    `Active file: ${activePath ?? "(none)"}${cursorSuffix}`,
    compact && !(files.openTabs ?? []).length
      ? null
      : `Open tabs: ${(files.openTabs ?? []).slice(0, 12).map(basename).join(", ") || "(none)"}`,
    `Compile: status=${compile.status}${lastCompiledSuffix}`,
    errLines.length
      ? `Recent compile errors (${errLines.length}):\n${errLines.join("\n")}`
      : (compact ? null : "Recent compile errors: (none in UI state)"),
    activePath && openSnippet
      ? `Active file excerpt (${activePath}):\n\`\`\`\n${openSnippet}\n\`\`\``
      : (compact ? null : "Active file excerpt: (empty or binary)"),
    `Project map:\n${map}`,
    memory || null,
    linkedNotes || null,
    "Use tools to refresh anything you need to verify. Do not invent file contents beyond this context.",
  ]
    .filter(Boolean)
    .join("\n");
}
