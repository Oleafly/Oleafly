import { highestIndex, KNOWN_VARIABLES } from "./body";
import { FormulaError, type FormulaPart, runFormula } from "./formula";
import { applyRegexTransform, formatDate, mirrorText } from "./helpers";
import type { BodyNode, Helper, ProjectFieldKind, RegexTransform } from "./types";

export interface RenderEnv {
  selection: string;
  clipboard: string;
  now: Date;
  fileName: string | null;
  projectName: string | null;
  lineComment: string;
  blockComment?: readonly [string, string] | null;
  line?: string;
  lineNumber?: number;
  word?: string;
  cursor?: number;
  captures: string[];
  indent: string;
  indentUnit: string;
}

export interface FieldSpec {
  index: number;
  ranges: { from: number; to: number }[];
  choices?: string[];
  project?: ProjectFieldKind;
}

export interface MirrorSpec {
  source: number;
  from: number;
  to: number;
  helper?: Helper;
  regex?: RegexTransform;
}

export interface Rendered {
  text: string;
  fields: FieldSpec[];
  mirrors: MirrorSpec[];
  exit: number;
  /** Where the selected text ended up. */
  selected: { from: number; to: number } | null;
}

const DATE_VARIABLES: Readonly<Record<string, string>> = {
  CURRENT_YEAR: "YYYY",
  CURRENT_YEAR_SHORT: "YY",
  CURRENT_MONTH: "MM",
  CURRENT_MONTH_NAME: "MMMM",
  CURRENT_MONTH_NAME_SHORT: "MMM",
  CURRENT_DATE: "DD",
  CURRENT_DAY_NAME: "dddd",
  CURRENT_DAY_NAME_SHORT: "ddd",
  CURRENT_HOUR: "HH",
  CURRENT_MINUTE: "mm",
  CURRENT_SECOND: "ss",
};

const PATH_SEPARATOR = /[\\/]/u;

function baseName(fileName: string | null): string {
  return fileName?.split(PATH_SEPARATOR).at(-1) ?? "";
}

function directory(fileName: string | null): string {
  const parts = fileName?.split(PATH_SEPARATOR) ?? [];
  return parts.slice(0, -1).join("/");
}

function withoutExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function randomDigits(): string {
  const bytes = new Uint8Array(16);
  let digits = "";
  while (digits.length < 6) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      for (const nibble of [byte & 0x0f, byte >> 4]) {
        if (nibble < 10 && digits.length < 6) digits += String(nibble);
      }
    }
  }
  return digits;
}

function randomHex(): string {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timezoneOffset(now: Date): string {
  const offset = now.getTimezoneOffset();
  const minutes = Math.abs(offset);
  return `${offset > 0 ? "-" : "+"}${String(Math.trunc(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function fileVariable(name: string, env: RenderEnv): string | null {
  switch (name) {
    case "TM_FILENAME":
      return baseName(env.fileName);
    case "TM_FILENAME_BASE":
      return withoutExtension(baseName(env.fileName));
    case "TM_FILEPATH":
    case "RELATIVE_FILEPATH":
      return env.fileName?.replace(/\\/gu, "/") ?? "";
    case "TM_DIRECTORY":
      return directory(env.fileName);
    case "TM_DIRECTORY_BASE":
      return directory(env.fileName).split("/").at(-1) || (env.projectName ?? "");
    case "WORKSPACE_NAME":
    case "WORKSPACE_FOLDER":
    case "PROJECT_NAME":
      return env.projectName ?? "";
    default:
      return null;
  }
}

function placeVariable(name: string, env: RenderEnv): string | null {
  switch (name) {
    case "TM_CURRENT_LINE":
      return env.line ?? "";
    case "TM_CURRENT_WORD":
      return env.word ?? "";
    case "TM_LINE_INDEX":
      return env.lineNumber === undefined ? "" : String(env.lineNumber - 1);
    case "TM_LINE_NUMBER":
      return env.lineNumber === undefined ? "" : String(env.lineNumber);
    case "CURSOR_INDEX":
      return String(env.cursor ?? 0);
    case "CURSOR_NUMBER":
      return String((env.cursor ?? 0) + 1);
    case "LINE_COMMENT":
      return env.lineComment;
    case "BLOCK_COMMENT_START":
      return env.blockComment?.[0] ?? "";
    case "BLOCK_COMMENT_END":
      return env.blockComment?.[1] ?? "";
    default:
      return null;
  }
}

function variableValue(name: string, format: string | undefined, env: RenderEnv): string {
  const dateFormat = DATE_VARIABLES[name];
  if (dateFormat) return formatDate(env.now, dateFormat);
  const fromFile = fileVariable(name, env) ?? placeVariable(name, env);
  if (fromFile !== null) return fromFile;
  switch (name) {
    case "CURRENT_SECONDS_UNIX":
      return String(Math.floor(env.now.getTime() / 1000));
    case "CURRENT_TIMEZONE_OFFSET":
      return timezoneOffset(env.now);
    case "CLIPBOARD":
      return env.clipboard;
    case "SELECTION":
      return env.selection;
    case "UUID":
      return crypto.randomUUID();
    case "RANDOM":
      return randomDigits();
    case "RANDOM_HEX":
      return randomHex();
    default:
      return formatDate(env.now, format ?? "YYYY-MM-DD");
  }
}

type Variable = Extract<BodyNode, { kind: "variable" }>;

const LEADING_SPACE = /^[ \t]*/u;

class Emitter {
  text = "";
  readonly fields = new Map<number, FieldSpec>();
  readonly mirrors: MirrorSpec[] = [];
  readonly fieldTexts = new Map<number, string>();
  selected: Rendered["selected"] = null;
  private made = 0;

  constructor(
    private readonly env: RenderEnv,
    private readonly earlier: ReadonlyMap<number, string>,
    private readonly variable: (node: Variable) => string,
    private readonly highest: number,
  ) {}

  private push(value: string): void {
    this.text += value;
  }

  private pushIndented(value: string): void {
    this.push(value.replaceAll("\t", this.env.indentUnit).replaceAll("\n", `\n${this.env.indent}`));
  }

  private pushSelection(value: string): void {
    if (!value.includes("\n")) {
      this.push(value);
      return;
    }
    const lineStart = this.text.lastIndexOf("\n") + 1;
    const before = LEADING_SPACE.exec(this.text.slice(lineStart))?.[0] ?? "";
    const own = lineStart === 0 ? this.env.indent + before : before;
    let common = 0;
    while (common < own.length && own[common] === this.env.indent[common]) common += 1;
    this.push(value.replace(/\r?\n/gu, (newline) => `${newline}${own.slice(common)}`));
  }

  private addField(index: number, from: number, extra: Omit<FieldSpec, "index" | "ranges">): void {
    const existing = this.fields.get(index);
    if (existing) {
      existing.ranges.push({ from, to: this.text.length });
      return;
    }
    this.fields.set(index, { index, ranges: [{ from, to: this.text.length }], ...extra });
    this.fieldTexts.set(index, this.text.slice(from));
  }

  private formula(source: string): void {
    let parts: FormulaPart[] = [];
    try {
      parts = runFormula(source, this.env);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
    }
    for (const part of parts) {
      const from = this.text.length;
      this.pushIndented(part.text);
      if (part.kind === "field") {
        this.made += 1;
        this.addField(this.highest + this.made, from, {});
      }
    }
  }

  emit(nodes: readonly BodyNode[]): void {
    for (const node of nodes) {
      const from = this.text.length;
      switch (node.kind) {
        case "text":
          this.pushIndented(node.text);
          break;
        case "field":
          this.emit(node.placeholder);
          this.addField(node.index, from, {});
          break;
        case "choice":
          this.pushIndented(node.options[0] ?? "");
          this.addField(node.index, from, { choices: node.options });
          break;
        case "project":
          this.pushIndented(node.placeholder);
          this.addField(node.index, from, { project: node.field });
          break;
        case "mirror": {
          const source = this.fieldTexts.get(node.index) ?? this.earlier.get(node.index) ?? "";
          const value = mirrorText(source, node);
          this.push(value);
          this.mirrors.push({
            source: node.index,
            from,
            to: this.text.length,
            ...(node.helper ? { helper: node.helper } : {}),
            ...(node.regex ? { regex: node.regex } : {}),
          });
          break;
        }
        case "variable": {
          const value = this.variable(node);
          if (value && node.name === "SELECTION" && !node.regex) {
            this.pushSelection(value);
            this.selected ??= { from, to: this.text.length };
          } else if (value) this.push(value);
          else if (node.fallback.length > 0) this.emit(node.fallback);
          break;
        }
        case "capture":
          this.push(this.env.captures[node.group - 1] ?? "");
          break;
        case "formula":
          this.formula(node.source);
          break;
      }
    }
  }
}

function fieldOrder(a: FieldSpec, b: FieldSpec): number {
  if (a.index === 0) return 1;
  if (b.index === 0) return -1;
  return a.index - b.index;
}

export function renderBody(nodes: BodyNode[], env: RenderEnv): Rendered {
  const values = new Map<string, string>();
  const variable = (node: Variable): string => {
    if (!KNOWN_VARIABLES.has(node.name)) return node.regex ? applyRegexTransform("", node.regex) : "";
    const key = `${node.name}\u0000${node.format ?? ""}`;
    let value = values.get(key);
    if (value === undefined) {
      value = variableValue(node.name, node.format, env);
      values.set(key, value);
    }
    return node.regex ? applyRegexTransform(value, node.regex) : value;
  };
  const first = new Emitter(env, new Map(), variable, highestIndex(nodes));
  first.emit(nodes);
  const emitter = new Emitter(env, first.fieldTexts, variable, highestIndex(nodes));
  emitter.emit(nodes);
  const fields = [...emitter.fields.values()].sort(fieldOrder);
  const exitField = emitter.fields.get(0);
  return {
    text: emitter.text,
    fields,
    mirrors: emitter.mirrors,
    exit: exitField ? exitField.ranges[0].from : emitter.text.length,
    selected: emitter.selected,
  };
}
