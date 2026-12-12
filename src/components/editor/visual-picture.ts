import type { VisualPicture } from "@oleafly/editor/CodeMirrorEditor";
import { clipError } from "@/components/notes/native-render";
import { svgDataUrl } from "@/components/notes/svg-block";
import { latexMainDocument, readMainText } from "@/components/packages/latex-document";
import { RenderCache } from "@/components/ui/render-cache";
import { AppError, decodeAppError, describeError } from "@/lib/app-error";
import { notesRenderTikz } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

const CACHE_ENTRIES = 64;
const CACHE_CHARS = 8_000_000;
const MAX_RUNNING = 2;
const TIKZ_LINE = "notes.tikz_line";
const STATEMENT =
  /\\(usepackage|RequirePackage|usetikzlibrary|usepgfplotslibrary|usepgflibrary|usecircuitikzlibrary|pgfplotsset|tikzset|tikzstyle|definecolor|colorlet|newcommand|renewcommand|providecommand|DeclareMathOperator|pgfmathsetmacro)(?![A-Za-z@])/gu;
const PACKAGE_STATEMENT = /^\\(?:usepackage|RequirePackage)/u;
const PACKAGE_NAMES = /\{([^{}]*)\}\s*$/u;
const SAFE_PACKAGES = new Set([
  "tikz",
  "pgf",
  "pgfplots",
  "pgfplotstable",
  "circuitikz",
  "tikz-cd",
  "xcolor",
  "color",
  "amsmath",
  "amssymb",
  "amsfonts",
  "mathtools",
  "bm",
  "siunitx",
]);
const TIKZ_LOADERS = ["tikz", "pgf", "pgfplots", "circuitikz", "tikz-cd"];
const PLOT = /\\begin\s*\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot|ternaryaxis|smithchart)\}|\\addplot/u;

interface Built {
  text: string;
  bodyLine: number;
  bodyLines: number;
}

const results = new RenderCache<Promise<VisualPicture>>(CACHE_ENTRIES, CACHE_CHARS);
const waiting: (() => void)[] = [];
let running = 0;

function withoutComments(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] === "\\") index += 1;
        else if (line[index] === "%") return line.slice(0, index);
      }
      return line;
    })
    .join("\n");
}

function groupEnd(text: string, start: number): number {
  const close = text[start] === "{" ? "}" : "]";
  let depth = 0;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (char === "{") depth += 1;
    else if (char === "}" && depth > 0) depth -= 1;
    else if (char === close && depth === 0) return index + 1;
  }
  return -1;
}

function statementEnd(text: string, from: number): number {
  let index = from;
  let groups = 0;
  if (text[index] === "*") index += 1;
  for (;;) {
    let next = index;
    while (next < text.length && (text[next] === " " || text[next] === "\t" || text[next] === "\n")) next += 1;
    const char = text[next];
    if (char === "{" || char === "[") {
      const end = groupEnd(text, next);
      if (end < 0) return -1;
      index = end;
      groups += 1;
    } else if (char === "=" && groups > 0) {
      index = next + 1;
    } else if (char === "\\" && groups === 0) {
      const token = /^\\[A-Za-z@]+/u.exec(text.slice(next));
      if (!token) break;
      index = next + token[0].length;
    } else {
      break;
    }
  }
  return groups > 0 ? index : -1;
}

export function pictureStatements(preamble: string): string[] {
  const text = withoutComments(preamble);
  const statements: string[] = [];
  STATEMENT.lastIndex = 0;
  for (let match = STATEMENT.exec(text); match; match = STATEMENT.exec(text)) {
    const end = statementEnd(text, match.index + match[0].length);
    if (end < 0) continue;
    statements.push(text.slice(match.index, end).trim());
    STATEMENT.lastIndex = end;
  }
  return statements;
}

function packageNames(statement: string): string[] {
  const names = PACKAGE_NAMES.exec(statement)?.[1] ?? "";
  return names
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

function safeStatement(statement: string): boolean {
  return !PACKAGE_STATEMENT.test(statement) || packageNames(statement).every((name) => SAFE_PACKAGES.has(name));
}

function neededPackages(source: string, statements: readonly string[]): string[] {
  const loaded = new Set(statements.filter((statement) => PACKAGE_STATEMENT.test(statement)).flatMap(packageNames));
  const needed: string[] = [];
  if (!TIKZ_LOADERS.some((name) => loaded.has(name))) needed.push("tikz");
  if (PLOT.test(source) && !loaded.has("pgfplots")) needed.push("pgfplots");
  if (/\\begin\s*\{circuitikz\}/u.test(source) && !loaded.has("circuitikz")) needed.push("circuitikz");
  if (/\\begin\s*\{tikzcd\}/u.test(source) && !loaded.has("tikz-cd")) needed.push("tikz-cd");
  return needed;
}

export function pictureDocument(source: string, statements: readonly string[]): Built {
  const head = [
    "\\documentclass[border=4pt]{standalone}",
    ...statements,
    ...neededPackages(source, statements).map((name) => `\\usepackage{${name}}`),
    "\\begin{document}",
  ].join("\n");
  const body = source.replaceAll(/\r\n?/gu, "\n");
  return {
    text: `${head}\n${body}\n\\end{document}\n`,
    bodyLine: head.split("\n").length + 1,
    bodyLines: body.split("\n").length,
  };
}

function errorText(error: unknown, built: Built): string {
  const coded = decodeAppError(error);
  if (coded?.code === TIKZ_LINE) {
    const line = Number(coded.params.line) - built.bodyLine + 1;
    if (line < 1 || line > built.bodyLines) return clipError(coded.params.message ?? describeError(error));
    return clipError(describeError(new AppError(TIKZ_LINE, { ...coded.params, line: String(line) }, coded.detail)));
  }
  return clipError(describeError(error));
}

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_RUNNING) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

async function draw(source: string, statements: readonly string[]): Promise<VisualPicture> {
  const full = pictureDocument(source, statements);
  try {
    return { url: svgDataUrl(await slot(() => notesRenderTikz(full.text))) };
  } catch (error) {
    const safe = statements.filter(safeStatement);
    if (safe.length === statements.length) return { error: errorText(error, full) };
    const plain = pictureDocument(source, safe);
    try {
      return { url: svgDataUrl(await slot(() => notesRenderTikz(plain.text))) };
    } catch (second) {
      return { error: errorText(second, plain) };
    }
  }
}

async function projectPreamble(preamble: string): Promise<string> {
  if (preamble) return preamble;
  const projectId = useFilesStore.getState().projectId;
  const mainDoc = latexMainDocument();
  if (!projectId || !mainDoc) return "";
  const text = await readMainText(projectId, mainDoc).catch(() => "");
  const begin = /^\s*\\begin\s*\{document\}/mu.exec(text);
  return begin ? text.slice(0, begin.index) : "";
}

export async function renderVisualPicture(source: string, preamble: string): Promise<VisualPicture> {
  const statements = pictureStatements(await projectPreamble(preamble));
  const key = `${statements.join("\n")}\0${source}`;
  const known = results.get(key);
  if (known) return known;
  const result = draw(source, statements);
  results.set(key, result, key.length);
  return result;
}
