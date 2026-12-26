import { type ActionVariable, type TemplateToken, templateTokens } from "./template";

export interface TemplateValues {
  variables: Readonly<Record<ActionVariable, string>>;
  answers: Readonly<Record<string, string>>;
  files: (pattern: string) => readonly string[];
}

export type CommandLineProblem = "empty" | "unclosed-quote" | "unknown-variable" | "no-files" | "too-long";

/** More than any system starts a program with. A project's file must not be able to fill the memory. */
const MAX_ARGUMENTS = 4096;
const MAX_CHARACTERS = 1_000_000;

export type CommandLine =
  | { ok: true; argv: string[] }
  | { ok: false; problem: CommandLineProblem; detail: string };

type Piece = string | TemplateToken;

/**
 * Splits a command into arguments before any value goes in. A file name with
 * spaces, quotes or `$( )` stays one argument, so a value can never add
 * arguments or run anything. No shell is involved.
 */
function wordsOf(command: string): Piece[][] | null {
  const tokens = templateTokens(command);
  const words: Piece[][] = [];
  let word: Piece[] | null = null;
  let quote: string | null = null;
  let next = 0;
  let index = 0;
  const add = (piece: Piece) => {
    word ??= [];
    const last = word.at(-1);
    if (typeof piece === "string" && typeof last === "string") word[word.length - 1] = last + piece;
    else word.push(piece);
  };
  while (index < command.length) {
    const token = tokens[next];
    if (token && token.from === index) {
      add(token);
      index = token.to;
      next += 1;
      continue;
    }
    const char = command[index];
    if (char === "\\" && command[index + 1] === '"') {
      add('"');
      index += 2;
      continue;
    }
    if (quote !== null) {
      if (char === quote) quote = null;
      else add(char);
    } else if (char === '"' || char === "'") {
      quote = char;
      add("");
    } else if (/\s/u.test(char)) {
      if (word) words.push(word);
      word = null;
    } else {
      add(char);
    }
    index += 1;
  }
  if (quote !== null) return null;
  if (word) words.push(word);
  return words;
}

function expand(word: readonly Piece[], values: TemplateValues): string[] | CommandLineProblem {
  let texts = [""];
  for (const piece of word) {
    if (typeof piece === "string") {
      texts = texts.map((text) => text + piece);
      continue;
    }
    if (piece.kind === "unknown") return "unknown-variable";
    if (piece.kind === "files") {
      const files = values.files(piece.pattern);
      if (files.length === 0) return "no-files";
      if (texts.length * files.length > MAX_ARGUMENTS) return "too-long";
      texts = texts.flatMap((text) => files.map((file) => text + file));
      continue;
    }
    const value =
      piece.kind === "variable"
        ? values.variables[piece.name]
        : (values.answers[piece.question.number] ?? piece.question.fallback);
    if (texts.length * (texts[0].length + value.length) > MAX_CHARACTERS) return "too-long";
    texts = texts.map((text) => text + value);
  }
  return texts;
}

export function commandLine(command: string, values: TemplateValues): CommandLine {
  const words = wordsOf(command);
  if (words === null) return { ok: false, problem: "unclosed-quote", detail: "" };
  const argv: string[] = [];
  for (const word of words) {
    const texts = expand(word, values);
    if (typeof texts === "string") {
      const piece = word.find((part) => typeof part !== "string" && part.kind === (texts === "no-files" ? "files" : "unknown"));
      const detail = typeof piece === "object" ? (piece.kind === "files" ? piece.pattern : piece.kind === "unknown" ? piece.name : "") : "";
      return { ok: false, problem: texts, detail };
    }
    argv.push(...texts);
    if (argv.length > MAX_ARGUMENTS) return { ok: false, problem: "too-long", detail: "" };
  }
  return argv.length > 0 && argv[0] !== "" ? { ok: true, argv } : { ok: false, problem: "empty", detail: "" };
}

/** Fills in a template that is text, not a command: a prompt, a file name, a path. */
export function fillTemplate(template: string, values: TemplateValues): string {
  let text = "";
  let at = 0;
  for (const token of templateTokens(template)) {
    text += template.slice(at, token.from);
    if (token.kind === "variable") text += values.variables[token.name];
    else if (token.kind === "question") text += values.answers[token.question.number] ?? token.question.fallback;
    else if (token.kind === "files") text += values.files(token.pattern).join(" ");
    else text += template.slice(token.from, token.to);
    at = token.to;
    if (text.length > MAX_CHARACTERS) return text.slice(0, MAX_CHARACTERS);
  }
  return text + template.slice(at);
}

const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

/** Shows characters that could make a command read as something else. */
export const plainlyShown = (text: string): string => text.replace(HIDDEN, (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`);

/** How a command reads when shown to a person. Only for display, never to run. */
export function showArgv(argv: readonly string[]): string {
  return plainlyShown(argv.map((argument) => (argument === "" || /[\s"']/u.test(argument) ? `"${argument.replaceAll('"', '\\"')}"` : argument)).join(" "));
}

/** The program a command starts, or null when a variable names it. */
export function programNamed(command: string): string | null {
  const first = wordsOf(command)?.[0];
  if (!first || first.some((piece) => typeof piece !== "string")) return null;
  return first.join("") || null;
}

const INLINE_CODE: readonly (readonly [RegExp, RegExp])[] = [
  [/^(?:ba|da|z|k|fi)?sh$/u, /^-[a-z]*c$/u],
  [/^cmd$/u, /^\/[ck]$/iu],
  [/^(?:powershell|pwsh)$/u, /^[-/](?:c|co|com|comm|comma|comman|command|e|ec|encodedcommand)$/iu],
  [/^(?:python|py|pypy)[\d.]*$/u, /^-[A-Za-z]*c$/u],
  [/^(?:node|deno|bun|perl|ruby|r|rscript|osascript|julia|lua|php)[\d.]*$/u, /^(?:-[a-zA-Z]*[eEpr]|--eval|--print|eval)$/u],
];

/**
 * True when a value picks the program, or lands inside code that an
 * interpreter reads from its arguments, as in `sh -c "wc ${OPEN_FILE}"`.
 */
export function valueAsCode(command: string): boolean {
  const words = wordsOf(command) ?? [];
  const [first, ...rest] = words;
  if (!first) return false;
  const holdsValue = (word: readonly Piece[]) => word.some((piece) => typeof piece !== "string");
  if (holdsValue(first)) return true;
  const program = (first.join("").split(/[\\/]/u).pop() ?? "").toLowerCase().replace(/\.(?:exe|cmd|bat)$/u, "");
  const flag = INLINE_CODE.find(([names]) => names.test(program))?.[1];
  if (!flag) return false;
  const at = rest.findIndex((word) => word.length === 1 && typeof word[0] === "string" && flag.test(word[0]));
  if (at < 0) return false;
  // cmd and PowerShell read everything after the switch as code, the others only the next argument.
  const code = /^(?:cmd|powershell|pwsh)$/u.test(program) ? rest.slice(at + 1) : rest.slice(at + 1, at + 2);
  return code.some(holdsValue);
}

export type ShellNeed = { kind: "script" } | { kind: "steps"; commands: string[] } | { kind: "file"; command: string; file: string };

const QUOTED = /"[^"]*"|'[^']*'/gu;

/** Shell syntax people paste. Programs start without a shell, so it needs another shape. */
export function shellNeed(command: string): ShellNeed | null {
  const masked = maskTokens(command).replace(QUOTED, (quoted) => "x".repeat(quoted.length));
  if (/\$\(|`|\|\||\s\|\s|\s>>\s|\s2>|\s<\s/u.test(masked)) return { kind: "script" };
  if (/\s&&\s/u.test(masked)) {
    const commands: string[] = [];
    let from = 0;
    for (const match of masked.matchAll(/\s&&\s/gu)) {
      commands.push(command.slice(from, match.index).trim());
      from = match.index + match[0].length;
    }
    commands.push(command.slice(from).trim());
    return { kind: "steps", commands: commands.filter(Boolean) };
  }
  const redirect = /\s>\s*(\S+)\s*$/u.exec(masked);
  if (!redirect) return null;
  const file = command.slice(redirect.index).replace(/^\s*>\s*/u, "").trim().replace(/^(["'])(.*)\1$/u, "$2");
  return { kind: "file", command: command.slice(0, redirect.index).trim(), file };
}

export function maskTokens(text: string): string {
  let masked = "";
  let at = 0;
  for (const token of templateTokens(text)) {
    masked += text.slice(at, token.from) + "x".repeat(token.to - token.from);
    at = token.to;
  }
  return masked + text.slice(at);
}
