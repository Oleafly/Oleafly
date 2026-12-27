import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import { latexBalancedGroupEnd, maskLatexIgnoredRegions } from "./latex-lexical";

export interface MathMacro {
  readonly name: string;
  readonly tex: readonly string[];
  readonly uses: readonly string[];
}

export type MathMacroEvent =
  | { readonly kind: "macro"; readonly macro: MathMacro; readonly provide: boolean }
  | { readonly kind: "file"; readonly target: string; readonly extension: ".tex" | ".sty" | ".cls" };

export interface MathPrelude {
  readonly key: string;
  readonly macros: readonly MathMacro[];
}

interface Argument {
  readonly kind: "mandatory" | "optional" | "star";
  readonly fallback?: string;
}

interface Reading {
  readonly events: readonly MathMacroEvent[];
  readonly end: number;
}

const MAX_GROUP = 4_000;
const MAX_PARAMETER_TEXT = 80;
const MAX_ARGUMENTS = 9;
const STAGES = "abcdefghij";
const NO_VALUE = String.raw`\NoValue`;
const MANDATORY: Argument = { kind: "mandatory" };
const CONTROL_WORD = /\\([A-Za-z@]+|[^\p{L}\p{M}\s])/gu;
const CONTROL_SYMBOL = /^[^A-Za-z@]$/u;
const COMMAND =
  /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|DeclareMathOperator|DeclarePairedDelimiterX?|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let|input|include|subfile|subfileinclude|InputIfFileExists|(?:sub)?import|(?:sub)?inputfrom|(?:sub)?includefrom|usepackage|RequirePackage|RequirePackageWithOptions|documentclass|LoadClass|LoadClassWithOptions)(?![A-Za-z@])(\*?)/gu;

function controlWords(tex: string): string[] {
  return Array.from(tex.matchAll(CONTROL_WORD), (match) => match[1]);
}

function matchBraces(text: string): Int32Array {
  const ends = new Int32Array(text.length);
  const stack: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 92) {
      index += 1;
      continue;
    }
    if (code === 123) {
      stack.push(index);
    } else if (code === 125 && stack.length > 0) {
      ends[stack.pop() as number] = index + 1;
    }
  }
  return ends;
}

class Cursor {
  constructor(
    private readonly text: string,
    public at: number,
    private readonly braceEnds?: Int32Array,
  ) {}

  skipSpace(): void {
    while (/\s/u.test(this.text[this.at] ?? "")) this.at += 1;
  }

  group(opening = "{", closing = "}"): string | null {
    this.skipSpace();
    if (this.text[this.at] !== opening) return null;
    if (opening === "{" && closing === "}" && this.braceEnds && this.text.charCodeAt(this.at - 1) !== 92) {
      const end = this.braceEnds[this.at];
      if (end === 0 || end - this.at > MAX_GROUP) return null;
      const start = this.at;
      this.at = end;
      return this.text.slice(start + 1, end - 1);
    }
    const window = this.text.slice(this.at, this.at + MAX_GROUP);
    const end = latexBalancedGroupEnd(window, 0, opening, closing);
    if (end === null) return null;
    this.at += end;
    return window.slice(1, end - 1);
  }

  bareName(): string | null {
    this.skipSpace();
    const match = /^\\([A-Za-z@]+(?![\p{L}\p{M}])|[^\p{L}\p{M}\s@])/u.exec(this.text.slice(this.at, this.at + MAX_PARAMETER_TEXT));
    if (!match) return null;
    this.at += match[0].length;
    return match[1];
  }

  name(): string | null {
    this.skipSpace();
    if (this.text[this.at] !== "{") return this.bareName();
    return /^\s*\\([A-Za-z@]+|[^\p{L}\p{M}\s@])\s*$/u.exec(this.group() ?? "")?.[1] ?? null;
  }

  take(pattern: RegExp): string | null {
    const match = pattern.exec(this.text.slice(this.at, this.at + MAX_PARAMETER_TEXT));
    if (match?.index !== 0) return null;
    this.at += match[0].length;
    return match[0];
  }
}

function control(name: string): string {
  return `\\${name}`;
}

function parameters(count: number): string {
  return Array.from({ length: count }, (_, index) => `#${index + 1}`).join("");
}

function passedOn(count: number): string {
  return Array.from({ length: count }, (_, index) => `{#${index + 1}}`).join("");
}

function stagesFor(name: string, args: readonly Argument[], body: string): string[] {
  const optional = args.map((argument) => argument.kind !== "mandatory").lastIndexOf(true);
  if (optional >= 0 && CONTROL_SYMBOL.test(name)) return [];
  const stage = (index: number) => control(index === 0 ? name : `${name}@@${STAGES[index]}`);
  const tex: string[] = [];
  for (let index = 0; index <= optional; index += 1) {
    const { kind, fallback = NO_VALUE } = args[index];
    const next = stage(index + 1) + passedOn(index);
    const define = String.raw`\gdef${stage(index)}`;
    if (kind === "mandatory") {
      tex.push(`${define}${parameters(index + 1)}{${stage(index + 1)}${passedOn(index + 1)}}`);
    } else if (kind === "star") {
      tex.push(String.raw`${define}${parameters(index)}{\@ifstar{${next}{\BooleanTrue}}{${next}{\BooleanFalse}}}`);
    } else {
      const read = control(`${name}@@r${STAGES[index]}`);
      tex.push(
        String.raw`${define}${parameters(index)}{\@ifnextchar[{${read}${passedOn(index)}}{${next}{${fallback}}}}`,
        String.raw`\gdef${read}${parameters(index)}[#${index + 1}]{${stage(index + 1)}${passedOn(index + 1)}}`,
      );
    }
  }
  tex.push(String.raw`\gdef${stage(optional + 1)}${parameters(args.length)}{${body}}`);
  return tex;
}

function macroEvent(name: string, tex: readonly string[], provide = false): MathMacroEvent | null {
  if (tex.length === 0) return null;
  const uses = [...new Set(tex.flatMap(controlWords))].filter((word) => word !== "gdef" && !word.startsWith(`${name}@@`));
  return { kind: "macro", macro: { name, tex, uses }, provide };
}

function classicDefinition(cursor: Cursor, provide: boolean): MathMacroEvent | null {
  const name = cursor.name();
  if (name === null) return null;
  const count = Number(cursor.group("[", "]")?.trim() ?? 0);
  const fallback = count > 0 ? cursor.group("[", "]") : null;
  const body = cursor.group();
  if (body === null || !Number.isInteger(count) || count < 0 || count > MAX_ARGUMENTS) return null;
  const args: Argument[] = Array.from({ length: count }, () => MANDATORY);
  if (fallback !== null) args[0] = { kind: "optional", fallback };
  return macroEvent(name, stagesFor(name, args, body), provide);
}

function documentCommandArguments(specification: string): Argument[] | null {
  const cursor = new Cursor(specification, 0);
  const args: Argument[] = [];
  while (cursor.at < specification.length) {
    const kind = specification[cursor.at];
    cursor.at += 1;
    if (/[\s+!]/u.test(kind)) continue;
    if (kind === "m") args.push(MANDATORY);
    else if (kind === "s") args.push({ kind: "star" });
    else if (kind === "o") args.push({ kind: "optional" });
    else if (kind === "O") {
      const fallback = cursor.group();
      if (fallback === null) return null;
      args.push({ kind: "optional", fallback });
    } else return null;
  }
  return args.length > MAX_ARGUMENTS ? null : args;
}

function documentCommandDefinition(cursor: Cursor, provide: boolean): MathMacroEvent | null {
  const name = cursor.name();
  if (name === null) return null;
  const args = documentCommandArguments(cursor.group() ?? "?");
  const body = cursor.group();
  return args === null || body === null ? null : macroEvent(name, stagesFor(name, args, body), provide);
}

function operatorDefinition(cursor: Cursor, limits: boolean): MathMacroEvent | null {
  const name = cursor.name();
  const body = cursor.group();
  if (name === null || body === null) return null;
  return macroEvent(name, [String.raw`\gdef${control(name)}{\operatorname${limits ? "*" : ""}{${body}}}`]);
}

const PAIRED_ARGUMENTS: readonly Argument[] = [{ kind: "star" }, { kind: "optional" }];

function pairedDefinition(cursor: Cursor, extended: boolean): MathMacroEvent | null {
  const name = cursor.name();
  if (name === null) return null;
  const count = extended ? Number(cursor.group("[", "]")?.trim() ?? 0) : 1;
  const left = cursor.group()?.trim();
  const right = cursor.group()?.trim();
  const inner = extended ? cursor.group() : "#1";
  if (left === undefined || right === undefined || inner === null) return null;
  if (!Number.isInteger(count) || count < 0 || count + PAIRED_ARGUMENTS.length > MAX_ARGUMENTS) return null;
  const sized = (size: string) =>
    inner
      .replace(/#(\d)/gu, (_, index: string) => `#${Number(index) + PAIRED_ARGUMENTS.length}`)
      .replace(/\\delimsize(?![A-Za-z@])/gu, () => size);
  const side = (command: string, size: string, delimiter: string) =>
    delimiter ? `${control(command)}{${size}${delimiter}}` : "";
  const grown = String.raw`\left${left || "."} ${sized(String.raw`\middle`)}\right${right || "."} `;
  const plain = side("mathopen", "", left) + sized("") + side("mathclose", "", right);
  const chosen = side("mathopen", "#2", left) + sized("#2") + side("mathclose", "#2", right);
  const args = [...PAIRED_ARGUMENTS, ...Array.from({ length: count }, () => MANDATORY)];
  const body = String.raw`\IfBooleanTF{#1}{${grown}}{\IfNoValueTF{#2}{${plain}}{${chosen}}}`;
  return macroEvent(name, stagesFor(name, args, body));
}

function primitiveDefinition(cursor: Cursor): MathMacroEvent | null {
  const name = cursor.bareName();
  if (name === null) return null;
  const pattern = cursor.take(/^[^{}]*(?=\{)/u);
  const body = pattern === null || pattern.endsWith("#") ? null : cursor.group();
  return body === null ? null : macroEvent(name, [String.raw`\gdef${control(name)}${pattern}{${body}}`]);
}

function letDefinition(cursor: Cursor): MathMacroEvent | null {
  const name = cursor.bareName();
  if (name === null) return null;
  cursor.take(/^\s*=/u);
  const target = cursor.bareName();
  return target === null ? null : macroEvent(name, [String.raw`\global\let${control(name)}=${control(target)} `]);
}

function fileEvents(cursor: Cursor, extension: ".tex" | ".sty" | ".cls"): MathMacroEvent[] {
  if (extension !== ".tex") cursor.group("[", "]");
  const names = cursor.group();
  if (names === null) return [];
  const targets = extension === ".tex" ? [names] : names.split(",");
  return targets.flatMap((name) => (name.trim() ? [{ kind: "file" as const, target: name.trim(), extension }] : []));
}

function importEvents(cursor: Cursor): MathMacroEvent[] {
  const folder = cursor.group()?.trim();
  const file = cursor.group()?.trim();
  if (folder === undefined || !file) return [];
  return [{ kind: "file", target: folder ? `${folder}/${file}` : file, extension: ".tex" }];
}

function listed(event: MathMacroEvent | null): MathMacroEvent[] {
  return event ? [event] : [];
}

function readCommand(
  text: string,
  command: string,
  starred: boolean,
  from: number,
  braceEnds?: Int32Array,
): Reading {
  const cursor = new Cursor(text, from, braceEnds);
  const provide = command.toLowerCase().startsWith("provide");
  let events: MathMacroEvent[];
  if (command === "DeclareMathOperator") events = listed(operatorDefinition(cursor, starred));
  else if (command.startsWith("DeclarePairedDelimiter")) events = listed(pairedDefinition(cursor, command.endsWith("X")));
  else if (command.endsWith("DocumentCommand")) events = listed(documentCommandDefinition(cursor, provide));
  else if (command.endsWith("command") || command === "DeclareRobustCommand") events = listed(classicDefinition(cursor, provide));
  else if (command.endsWith("def")) events = listed(primitiveDefinition(cursor));
  else if (command === "let") events = listed(letDefinition(cursor));
  else if (/import$|from$/u.test(command)) events = importEvents(cursor);
  else if (/package/iu.test(command)) events = fileEvents(cursor, ".sty");
  else if (/class/iu.test(command)) events = fileEvents(cursor, ".cls");
  else events = fileEvents(cursor, ".tex");
  return { events, end: events.length > 0 ? cursor.at : from };
}

export function mathMacroEvents(source: string): MathMacroEvent[] {
  const scanner = new RegExp(COMMAND);
  if (!scanner.test(source)) return [];
  const text = maskLatexIgnoredRegions(source);
  const braceEnds = text.length > MAX_GROUP ? matchBraces(text) : undefined;
  const events: MathMacroEvent[] = [];
  scanner.lastIndex = 0;
  for (let match = scanner.exec(text); match; match = scanner.exec(text)) {
    const reading = readCommand(text, match[1], match[2] === "*", scanner.lastIndex, braceEnds);
    events.push(...reading.events);
    scanner.lastIndex = reading.end;
  }
  return events;
}

export const NO_MATH_PRELUDE: MathPrelude = { key: "", macros: [] };

export class MathMacros {
  readonly key: string;
  private readonly byName = new Map<string, number[]>();

  constructor(private readonly macros: readonly MathMacro[]) {
    this.key = macros.map(({ tex }) => tex.join("")).join("\n");
    macros.forEach(({ name }, index) => {
      const indexes = this.byName.get(name);
      if (indexes) indexes.push(index);
      else this.byName.set(name, [index]);
    });
  }

  prelude(source: string): MathPrelude {
    if (this.byName.size === 0) return NO_MATH_PRELUDE;
    const wanted = new Set(controlWords(source));
    const indexes: number[] = [];
    for (const word of wanted) {
      for (const index of this.byName.get(word) ?? []) {
        indexes.push(index);
        for (const used of this.macros[index].uses) wanted.add(used);
      }
    }
    if (indexes.length === 0) return NO_MATH_PRELUDE;
    const macros = indexes.sort((left, right) => left - right).map((index) => this.macros[index]);
    return { key: macros.map(({ tex }) => tex.join("")).join("\n"), macros };
  }
}

export const NO_MATH_MACROS = new MathMacros([]);

export const setMathMacros = StateEffect.define<MathMacros>();

export const mathMacrosField = StateField.define<MathMacros>({
  create: () => NO_MATH_MACROS,
  update: (value, transaction) =>
    transaction.effects.reduce((latest, effect) => (effect.is(setMathMacros) ? effect.value : latest), value),
});

export function mathMacrosIn(state: EditorState): MathMacros {
  return state.field(mathMacrosField, false) ?? NO_MATH_MACROS;
}
