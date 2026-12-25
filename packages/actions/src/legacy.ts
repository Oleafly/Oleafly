import { type ActionVariable, templateTokens } from "./template";
import { maskTokens } from "./command-line";
import { cutWithSpaceBefore, restAfter } from "./text";
import { type AppCommandId, programStep, type Step } from "./types";

const v = (name: ActionVariable) => `\${${name}}`;

const TXS_APP: Readonly<Record<string, AppCommandId>> = {
  quick: "recompile",
  compile: "recompile",
  recompile: "recompile",
  latex: "recompile",
  pdflatex: "recompile",
  xelatex: "recompile",
  lualatex: "recompile",
  latexmk: "recompile",
  view: "show-pdf",
  "view-pdf": "show-pdf",
  "view-pdf-internal": "show-pdf",
  "internal-pdf-viewer": "show-pdf",
  "view-pdf-external": "open-pdf",
  "view-log": "show-log",
};

const TXS_PROGRAM: Readonly<Record<string, string>> = {
  bibtex: "bibtex",
  bibtex8: "bibtex8",
  biber: "biber",
  bibliography: "biber",
  makeindex: "makeindex",
  index: "makeindex",
  texindy: "texindy",
  makeglossaries: "makeglossaries",
  glossary: "makeglossaries",
  "recompile-bibliography": "biber",
};

/** Tools that read what a compile wrote, so they run in the build folder. */
const BUILD_TOOLS: ReadonlySet<string> = new Set([
  "bib2gls",
  "biber",
  "bibtex",
  "bibtex8",
  "bibtexu",
  "makeglossaries",
  "makeglossaries-lite",
  "makeindex",
  "mendex",
  "pythontex",
  "texindy",
  "upmendex",
  "xindy",
]);
const COMPILERS: ReadonlySet<string> = new Set(["latex", "pdflatex", "xelatex", "lualatex", "latexmk", "tectonic"]);
const OWN_COMPILE = /-draftmode|-shell-escape|--shell-escape|-enable-write18|\s-[cC](?:\s|$)|\s-gg(?:\s|$)/u;
const BUILD_FILES = "aux|bcf|bbl|glo|gls|acn|acr|idx|ind|ist|log|lof|lot|nlo|nls|toc";

const LEGACY =
  /(?:^|[\s"'=/\\])(?:%(?=[\s"'.]|$)|@(?=[\s"':]|$)|#(?=[\s"'.]|$)|!(?=[\s"'/\\]|$)|\?(?:c:|p\{\w+\}:)?[amre]{1,4}(?=[)".\s]|$)|\?\*\.\w)|txs:\/\/\//u;

/** Whether a command is written for Texmaker or TeXstudio. */
export function looksLegacy(command: string): boolean {
  return LEGACY.test(maskTokens(command));
}

function baseName(command: string): string {
  const first = /^\s*(?:"([^"]+)"|(\S+))/u.exec(command);
  const path = (first?.[1] ?? first?.[2] ?? "").replaceAll("\\", "/");
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.exe$/iu, "").toLowerCase();
}

const ESCAPES: readonly (readonly [RegExp, string, string])[] = [
  [/%%/gu, "\uE001", "%"],
  [/@@/gu, "\uE002", "@"],
  [/##/gu, "\uE003", "#"],
  [/!!/gu, "\uE004", "!"],
  [/\?\?/gu, "\uE005", "?"],
];

/** TeXstudio's `?[selector][parts][end]`, such as `?me)`, `?c:am.tex` or `?p{pdf}:ame"`. */
function txsFile(text: string, stem: string): string {
  return text
    .replace(/\?\*\.(\w+)/gu, "${FILES:*.$1}")
    .replace(/\?p\{(\w+)\}:[amre]{1,4}(?:\)|"|(?=[\s.]|$))/gu, (_all, ext: string) => (ext === "pdf" ? v("PDF_FILE") : `${stem}.${ext}`))
    .replace(/\?c:([amre]{1,4})(\)|"|\.(\w+)|(?=\s|$))/gu, (_all, parts: string) => (parts.includes("e") || _all.includes(".") ? v("OPEN_FILE") : v("OPEN_NAME")))
    .replace(/\?a?r?m\.pdf/gu, v("PDF_FILE"))
    .replace(/\?a?r?m\.tex/gu, v("MAIN_FILE"))
    .replace(/\?a?r?me(?:\)|"|(?=\s|$))/gu, v("MAIN_FILE"))
    .replace(/\?a?r?m(?:\)|"|(?=[\s.]|$))/gu, stem)
    .replace(/\?e(?:\)|(?=\s|$))/gu, "tex");
}

function texmakerFile(text: string, stem: string): string {
  return text
    .replace(/%\.pdf\b/gu, v("PDF_FILE"))
    .replace(/%\.tex\b/gu, v("MAIN_FILE"))
    .replace(new RegExp(`%\\.(${BUILD_FILES})\\b`, "gu"), `${v("BUILD_NAME")}.$1`)
    .replace(/%(?=[\s"'.]|$)/gu, stem)
    .replace(/(^|[\s"'])#(?=[\s"'.]|$)/gu, `$1${stem}`)
    .replace(/(^|[\s"'])!(?=[\s"'/\\]|$)/gu, `$1${v("PROJECT_FOLDER")}`);
}

/** A closing quote TeXstudio eats, as in `"?me"`, leaves the opening one behind. */
function withoutLooseQuotes(text: string): string {
  return (text.match(/"/gu) ?? []).length % 2 === 0 ? text : text.replace(/"(?=\$\{[A-Z_]+\})/u, "");
}

function convertOne(source: string): Step {
  let text = source.trim();
  let quiet = false;
  let detached = false;
  text = cutWithSpaceBefore(text, /2?>\s*(txs:\/\/\/messages|\/dev\/null|nul)(?=\s|$)/giu, ([, target]) => {
    if (!target.startsWith("txs")) quiet = true;
  });
  text = cutWithSpaceBefore(text, /2>&1(?=\s|$)/gu);
  if (/\s&$/u.test(text)) {
    detached = true;
    text = text.replace(/\s&$/u, "");
  }
  const output = quiet ? ("none" as const) : ("log" as const);
  const txs = /^txs:\/\/\/([\w-]+)(?:\/[[{][^\]}]*[\]}])*/u.exec(text);
  if (txs) {
    const args = restAfter(text, txs[0].length);
    const app = Object.hasOwn(TXS_APP, txs[1]) ? TXS_APP[txs[1]] : null;
    if (app) return { kind: "app", command: app };
    const program = Object.hasOwn(TXS_PROGRAM, txs[1]) ? TXS_PROGRAM[txs[1]] : txs[1];
    const target = program === "makeindex" || program === "texindy" ? `${v("BUILD_NAME")}.idx` : v("BUILD_NAME");
    return programStep(BUILD_TOOLS.has(program) ? `${program} ${args ? `${args} ` : ""}${target}` : `${program} ${args}`.trim(), { folder: BUILD_TOOLS.has(program) ? "build" : "project", output });
  }
  const program = baseName(text);
  if (COMPILERS.has(program) && !OWN_COMPILE.test(text)) return { kind: "app", command: "recompile" };
  const inBuild = BUILD_TOOLS.has(program);
  const stem = v(inBuild ? "BUILD_NAME" : "MAIN_NAME");
  for (const [pattern, mark] of ESCAPES) text = text.replace(pattern, mark);
  text = texmakerFile(txsFile(text, stem), stem).replace(/(^|[\s"'])@(?=[\s"':]|$)/gu, `$1${v("LINE")}`);
  text = withoutLooseQuotes(text);
  for (const [, mark, char] of ESCAPES) text = text.replaceAll(mark, char);
  return programStep(text, { folder: inBuild ? "build" : "project", output, detached });
}

/** Turns a Texmaker or TeXstudio command into steps. ` | ` separates commands there, it is not a pipe. */
export function convertLegacy(command: string): Step[] {
  const parts = templateTokens(command).length > 0 ? [command] : command.split("|");
  return parts.filter((part) => part.trim()).map(convertOne);
}
