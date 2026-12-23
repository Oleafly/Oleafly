import { CircleAlert } from "lucide-react";
import { i18n } from "@/i18n";
import {
  ensureAiProviderOrOpenSettings,
  handoffToAssistant,
} from "@/features/assistant-handoff";
import { COMPILE_ERRORS_CONTEXT } from "@/lib/assistant-profile";
import { formatCompileErrorDetails } from "@/lib/compile-error-excerpt";
import { type ComposerContextItem, registerComposerContextKind } from "@/lib/composer-context";
import { sourceHash } from "@/lib/project-intelligence/source";
import { type CompileError, readFileContent } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

const MAX_ERRORS = 8;
const BEFORE = 2;
const AFTER = 5;
const MAX_LINE_CHARS = 400;

export const COMPILE_FIX_REQUEST = "Fix these compile errors with the smallest change, then compile once to confirm.";

const snapshots = new Map<string, readonly CompileError[]>();

function locationPrefix(error: CompileError): string {
  const lineSuffix = error.line == null ? "" : `:${error.line}`;
  const columnSuffix = error.line != null && error.column != null ? `:${error.column}` : "";
  if (error.file) return `${error.file}${lineSuffix}${columnSuffix}: `;
  return error.line == null ? "" : `line ${error.line}: `;
}

function projectPath(file: string | null): string | null {
  if (!file) return null;
  const path = file.replace(/^(?:\.\/)+/, "");
  return path && !path.startsWith("/") && !path.startsWith("..") ? path : null;
}

function clipped(text: string): string {
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
}

function caretLine(error: CompileError, text: string): string | null {
  if (error.column == null || error.column < 1) return null;
  const start = error.column - 1;
  if (start > Math.min(text.length, MAX_LINE_CHARS)) return null;
  const end = error.end_column != null && error.end_column - 1 > start ? error.end_column - 1 : start + 1;
  const pad = Array.from(text.slice(0, start), (character) => (character === "\t" ? "\t" : " ")).join("");
  return `${pad}${"^".repeat(Math.max(1, Math.min(end, text.length + 1) - start))}`;
}

export function sourceLines(content: string, error: CompileError): string | null {
  const line = error.line;
  const lines = content.split("\n");
  if (line == null || line < 1 || line > lines.length) return null;
  const first = Math.max(1, line - BEFORE);
  const last = Math.min(lines.length, line + AFTER);
  const width = String(last).length;
  const rows: string[] = [];
  for (let number = first; number <= last; number += 1) {
    const text = (lines[number - 1] ?? "").replace(/\r$/, "");
    const gutter = `${number === line ? ">" : " "} ${String(number).padStart(width)} | `;
    rows.push(`${gutter}${clipped(text)}`);
    const caret = number === line ? caretLine(error, text) : null;
    if (caret) rows.push(`${" ".repeat(gutter.length - 2)}| ${caret}`);
  }
  return rows.join("\n");
}

function indented(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => `    ${line}`);
}

export function compileErrorBlock(error: CompileError, content: string | null): string {
  const head = `- ${locationPrefix(error)}${error.message}`;
  const source = content === null ? null : sourceLines(content, error);
  const hints = (error.hints ?? []).map((hint) => `hint: ${hint}`);
  const detail = source === null ? formatCompileErrorDetails(error, "hint") : [...hints, source].join("\n");
  return [head, ...indented(detail)].join("\n");
}

export function compileErrorsText(
  errors: readonly CompileError[],
  sources: ReadonlyMap<string, string>,
): string {
  if (errors.length === 0) {
    return `${COMPILE_FIX_REQUEST}\nThe compile failed without a parsed error. Read the log with get_log.`;
  }
  const blocks = errors.map((error) => {
    const path = projectPath(error.file);
    return compileErrorBlock(error, path === null ? null : (sources.get(path) ?? null));
  });
  return `${COMPILE_FIX_REQUEST}\n${blocks.join("\n")}`;
}

async function sourceOf(projectId: string, path: string): Promise<string | null> {
  const open = useFilesStore.getState().files[path]?.content;
  if (open != null) return open;
  try {
    return await readFileContent(projectId, path);
  } catch {
    return null;
  }
}

async function sourcesFor(projectId: string, errors: readonly CompileError[]): Promise<Map<string, string>> {
  const paths = new Set<string>();
  for (const error of errors) {
    const path = projectPath(error.file);
    if (path !== null && error.line != null) paths.add(path);
  }
  const found = await Promise.all([...paths].map(async (path) => [path, await sourceOf(projectId, path)] as const));
  const sources = new Map<string, string>();
  for (const [path, content] of found) if (content !== null) sources.set(path, content);
  return sources;
}

async function expandCompileErrors(projectId: string, refIds: readonly string[]) {
  const wanted = refIds.flatMap((refId) => {
    const errors = snapshots.get(refId);
    return errors ? [{ refId, errors }] : [];
  });
  return Promise.all(
    wanted.map(async ({ refId, errors }) => ({
      refId,
      path: null,
      heading: "Compile errors",
      text: compileErrorsText(errors, await sourcesFor(projectId, errors)),
    })),
  );
}

function previewCompileErrors(refId: string): string | null {
  const errors = snapshots.get(refId);
  if (!errors) return null;
  return errors
    .map((error) => `${locationPrefix(error)}${error.message}`)
    .join("\n");
}

export function compileErrorsItem(errors: readonly CompileError[]): ComposerContextItem {
  const refId = sourceHash(JSON.stringify(errors));
  snapshots.set(refId, errors);
  return {
    id: `${COMPILE_ERRORS_CONTEXT}:${refId}`,
    kind: COMPILE_ERRORS_CONTEXT,
    refId,
    label: i18n.t(($) => $.ai.composer.compileErrorsContext),
  };
}

export async function askAiAboutCompileErrors() {
  if (!(await ensureAiProviderOrOpenSettings())) return;
  const errors = useCompileStore
    .getState()
    .errors.filter((error) => error.kind === "error")
    .slice(0, MAX_ERRORS);
  handoffToAssistant("", { autoSend: false, context: [compileErrorsItem(errors)] });
}

registerComposerContextKind(COMPILE_ERRORS_CONTEXT, {
  expand: expandCompileErrors,
  icon: CircleAlert,
  preview: previewCompileErrors,
});
