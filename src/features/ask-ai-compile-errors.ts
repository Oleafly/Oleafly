import { CircleAlert } from "lucide-react";
import { i18n } from "@/i18n";
import {
  ensureAiProviderOrOpenSettings,
  handoffToAssistant,
} from "@/features/assistant-handoff";
import { COMPILE_ERRORS_CONTEXT } from "@/lib/assistant-profile";
import { countUse, trackEvent } from "@/lib/app-usage";
import { formatCompileErrorDetails } from "@/lib/compile-error-excerpt";
import { type ComposerContextItem, registerComposerContextKind } from "@/lib/composer-context";
import { sourceHash } from "@/lib/project-intelligence/source";
import { type CompileError, readFileContent } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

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

function projectPath(file: string | null | undefined): string | null {
  if (!file) return null;
  const normalized = file.replaceAll("\\", "/");
  if (/^[a-zA-Z]:/.test(normalized)) return null;
  const path = normalized.replace(/^(?:\.\/)+/, "");
  if (!path || path.startsWith("/") || path === ".." || path.startsWith("../") || path.includes("/../")) {
    return null;
  }
  return path;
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

const REFERENCED_LINE = /\bon input line (\d+)\b/i;

function lineWindow(
  lines: readonly string[],
  first: number,
  last: number,
  width: number,
  mark: number,
  error: CompileError | null,
): string[] {
  const rows: string[] = [];
  for (let number = first; number <= last; number += 1) {
    const text = (lines[number - 1] ?? "").replace(/\r$/, "");
    const gutter = `${number === mark ? ">" : " "} ${String(number).padStart(width)} | `;
    rows.push(`${gutter}${clipped(text)}`);
    const caret = error && number === mark ? caretLine(error, text) : null;
    if (caret) rows.push(`${" ".repeat(gutter.length - 2)}| ${caret}`);
  }
  return rows;
}

function referencedLine(error: CompileError, totalLines: number, first: number, last: number): number | null {
  const match = REFERENCED_LINE.exec(error.message);
  if (!match) return null;
  const number = Number(match[1]);
  if (!Number.isInteger(number) || number < 1 || number > totalLines) return null;
  if (number >= first && number <= last) return null;
  return number;
}

export function sourceLines(content: string, error: CompileError): string | null {
  const line = error.line;
  const lines = content.split("\n");
  if (line == null || line < 1 || line > lines.length) return null;
  const first = Math.max(1, line - BEFORE);
  const last = Math.min(lines.length, line + AFTER);
  const ref = referencedLine(error, lines.length, first, last);
  const refFirst = ref === null ? 0 : Math.max(1, ref - 1);
  const refLast = ref === null ? 0 : Math.min(lines.length, ref + 1);
  const width = String(Math.max(last, refLast)).length;
  const mainRows = lineWindow(lines, first, last, width, line, error);
  if (ref === null) return mainRows.join("\n");
  const refRows = lineWindow(lines, refFirst, refLast, width, ref, null);
  return ref < first ? [...refRows, "...", ...mainRows].join("\n") : [...mainRows, "...", ...refRows].join("\n");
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

function errorFilePath(file: string | null | undefined, fallback: string | null): string | null {
  return file?.trim() ? projectPath(file) : fallback;
}

export function compileErrorsText(
  errors: readonly CompileError[],
  sources: ReadonlyMap<string, string>,
  fallbackFile?: string | null,
): string {
  if (errors.length === 0) {
    return `${COMPILE_FIX_REQUEST}\nThe compile failed without a parsed error. Read the log with get_log.`;
  }
  const fallback = projectPath(fallbackFile);
  const blocks = errors.map((error) => {
    const path = errorFilePath(error.file, fallback);
    return compileErrorBlock(error, path === null ? null : (sources.get(path) ?? null));
  });
  return `${COMPILE_FIX_REQUEST}\n${blocks.join("\n")}`;
}

function defaultCompileFile(): string | null {
  return projectPath(
    useCompileStore.getState().lastAttemptIdentity?.mainDocument ?? useFilesStore.getState().mainDoc,
  );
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

async function sourcesFor(
  projectId: string,
  errors: readonly CompileError[],
  fallbackFile: string | null,
): Promise<Map<string, string>> {
  const paths = new Set<string>();
  for (const error of errors) {
    const path = errorFilePath(error.file, fallbackFile);
    if (path !== null && error.line != null) paths.add(path);
  }
  const found = await Promise.all([...paths].map(async (path) => [path, await sourceOf(projectId, path)] as const));
  const sources = new Map<string, string>();
  for (const [path, content] of found) if (content !== null) sources.set(path, content);
  return sources;
}

export async function compileErrorsWithSources(
  projectId: string,
  errors: readonly CompileError[],
): Promise<string> {
  const fallback = defaultCompileFile();
  return compileErrorsText(errors, await sourcesFor(projectId, errors, fallback), fallback);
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
      text: await compileErrorsWithSources(projectId, errors),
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
    .slice(0, 8);
  countUse("ai.ask_compile_error");
  trackEvent("ai.ask_compile_error", "ai");
  handoffToAssistant("", { autoSend: false, context: [compileErrorsItem(errors)] });
}

registerComposerContextKind(COMPILE_ERRORS_CONTEXT, {
  expand: expandCompileErrors,
  icon: CircleAlert,
  preview: previewCompileErrors,
});
