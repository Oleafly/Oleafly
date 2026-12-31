import { CircleAlert } from "lucide-react";
import { i18n } from "@/i18n";
import {
  ensureAiProviderOrOpenSettings,
  handoffToAssistant,
} from "@/features/assistant-handoff";
import { COMPILE_ERRORS_CONTEXT } from "@/lib/assistant-profile";
import { countUse, trackEvent } from "@/lib/app-usage";
import { compileErrorExcerpt, formatCompileErrorDetails } from "@/lib/compile-error-excerpt";
import { type ComposerContextItem, fencedBlock, registerComposerContextKind } from "@/lib/composer-context";
import { sourceHash } from "@/lib/project-intelligence/source";
import { type CompileError, readFileContent } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";

const REQUEST = "Fix these compile errors with the smallest change, then compile to confirm.";
const NOTHING_PARSED =
  "The app has no parsed error to show. Read the log with get_log and the source with read_file.";
const MAX_SOURCE_CHARS = 6_000;
const MAX_LINE_CHARS = 400;
const MAX_QUOTE_CHARS = 200;
const LINES_AROUND = [12, 8, 5, 3, 1];
const REFERENCED_LINE = /\bon input line (\d+)\b/i;

interface ErrorFile {
  readonly path: string;
  readonly lines: readonly string[];
  readonly marks: readonly number[];
}

const snapshots = new Map<string, readonly CompileError[]>();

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

function locationPrefix({ file, line, column }: CompileError): string {
  if (!file?.trim()) return line == null ? "" : `line ${line}: `;
  const position = line == null ? [] : [line, column].filter((part) => part != null);
  return `${[projectPath(file) ?? file, ...position].join(":")}: `;
}

function clipped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")}…` : text;
}

function indented(text: string): string[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => `    ${line}`);
}

function textBefore(lines: readonly string[], line: number): string {
  let index = line - 2;
  while (index >= 0 && lines[index].trim() === "") index -= 1;
  return index < 0 ? "" : clipped(lines[index].trim(), MAX_QUOTE_CHARS);
}

function quotedLine(lines: readonly string[], line: number): string {
  const text = lines[line - 1].trim();
  const quote = clipped(text, MAX_QUOTE_CHARS);
  const before = textBefore(lines, line);
  const repeated = before !== "" && lines.filter((other) => other.trim() === text).length > 1;
  return repeated ? `${quote} (the one after this line: ${before})` : quote;
}

function errorPlace(error: CompileError, lines: readonly string[], line: number): string {
  if (lines[line - 1].trim() === "") {
    const before = textBefore(lines, line);
    return before && ` right after this line: ${before}`;
  }
  const inLine = ` in this line: ${quotedLine(lines, line)}`;
  const marked = error.end_column == null ? "" : compileErrorExcerpt(error)?.span.trim();
  return marked ? ` at "${clipped(marked, MAX_QUOTE_CHARS)}"${inLine}` : inLine;
}

function referencedLine(error: CompileError): number | null {
  const line = REFERENCED_LINE.exec(error.message)?.[1];
  return line === undefined || Number(line) === error.line ? null : Number(line);
}

function hasLine(lines: readonly string[], line: number | null): line is number {
  return line !== null && line >= 1 && line <= lines.length;
}

function errorEntry(error: CompileError, lines: readonly string[] | null): string {
  const head = `- ${locationPrefix(error)}${error.message}`;
  if (!lines) return [head, ...indented(formatCompileErrorDetails(error, "hint"))].join("\n");
  const referenced = referencedLine(error);
  return [
    `${head}${hasLine(lines, error.line) ? errorPlace(error, lines, error.line) : ""}`,
    ...(error.hints ?? []).flatMap((hint) => indented(`hint: ${hint}`)),
    ...(hasLine(lines, referenced) ? [`    line ${referenced} is: ${quotedLine(lines, referenced)}`] : []),
  ].join("\n");
}

function shownLines({ lines, marks }: ErrorFile, around: number, markedChars: number): string {
  const rows: string[] = [];
  let next = 1;
  const skipTo = (line: number) => {
    if (line > next) rows.push(`[lines ${next} to ${line - 1} are not shown]`);
    next = line + 1;
  };
  for (const [index, text] of lines.entries()) {
    const distance = Math.min(...marks.map((mark) => Math.abs(mark - index - 1)));
    if (distance > around) continue;
    skipTo(index + 1);
    rows.push(clipped(text, distance === 0 ? markedChars : MAX_LINE_CHARS));
  }
  skipTo(lines.length + 1);
  return rows.join("\n");
}

function sourceText(files: readonly ErrorFile[]): string {
  const whole = files.map(({ path, lines }) => fencedBlock(path, lines.join("\n"))).join("\n\n");
  if (whole.length <= MAX_SOURCE_CHARS) return whole;
  const markedChars = Math.max(MAX_LINE_CHARS, MAX_SOURCE_CHARS / files.flatMap(({ marks }) => marks).length);
  const windows = (around: number) =>
    files
      .map((file) =>
        file.marks.length > 0
          ? fencedBlock(file.path, shownLines(file, around, markedChars))
          : `The source of ${file.path} is not shown. Read it with read_file.`,
      )
      .join("\n\n");
  return windows(LINES_AROUND.find((around) => windows(around).length <= MAX_SOURCE_CHARS) ?? 0);
}

async function linesOf(projectId: string, path: string): Promise<string[] | null> {
  const editor = useFilesStore.getState();
  const open = editor.projectId === projectId ? editor.files[path]?.content : undefined;
  try {
    return (open ?? (await readFileContent(projectId, path))).split(/\r?\n/);
  } catch {
    return null;
  }
}

async function compileErrorsText(projectId: string, errors: readonly CompileError[]): Promise<string> {
  if (errors.length === 0) return `${REQUEST}\n${NOTHING_PARSED}`;
  const mainDocument = projectPath(
    useCompileStore.getState().lastAttemptIdentity?.mainDocument ?? useFilesStore.getState().mainDoc,
  );
  const paths = errors.map(({ file }) => (file?.trim() ? projectPath(file) : mainDocument));
  const sources = new Map(
    await Promise.all(
      [...new Set(paths)].map(async (path) => [path, path && (await linesOf(projectId, path))] as const),
    ),
  );
  const files = [...sources].flatMap(([path, lines]) => {
    if (!path || !lines) return [];
    const marks = errors
      .filter((_, index) => paths[index] === path)
      .flatMap((error) => [error.line, referencedLine(error)])
      .filter((line) => hasLine(lines, line));
    return [{ path, lines, marks }];
  });
  return [
    REQUEST,
    ...errors.map((error, index) => errorEntry(error, sources.get(paths[index]) || null)),
    ...(files.length > 0 ? ["", sourceText(files)] : []),
  ].join("\n");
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
      text: await compileErrorsText(projectId, errors),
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
