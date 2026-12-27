import { maskTokens } from "./command-line";
import { firstWord, onOneLine, restAfter } from "./text";
import {
  ACTION_SYSTEMS,
  APP_COMMANDS,
  isOneOf,
  programStep,
  SCRIPT_LANGUAGES,
  type ScriptLanguage,
  type Step,
  type StepFolder,
  type StepInput,
  type StepOutput,
} from "./types";

export interface RecipeNames {
  snippet: (id: string) => string | null;
  action: (id: string) => string | null;
}

export interface RecipeLookup {
  snippet: (name: string) => string | null;
  action: (name: string) => string | null;
}

export type RecipeProblemCode = "open-script" | "script-language" | "unknown-snippet" | "unknown-action" | "unknown-command" | "loose-system" | "comment";

export interface RecipeProblem {
  line: number;
  code: RecipeProblemCode;
  detail: string;
}

export interface ParsedRecipe {
  steps: Step[];
  problems: RecipeProblem[];
}

const OUTPUT_WORDS: Readonly<Record<string, StepOutput>> = {
  output: "log",
  popup: "popup",
  selection: "replace",
  cursor: "insert",
  clipboard: "clipboard",
  terminal: "terminal",
  nothing: "none",
};
const WORD_OF_OUTPUT = Object.fromEntries(Object.entries(OUTPUT_WORDS).map(([word, output]) => [output, word])) as Record<StepOutput, string>;
const FOLDER_WORDS: Readonly<Record<string, StepFolder>> = { build: "build", file: "file" };
const INPUT_WORDS: Readonly<Record<string, StepInput>> = { selection: "selection", file: "file" };

export const RECIPE_OUTPUT_WORDS = Object.keys(OUTPUT_WORDS);

function tailOf(step: Extract<Step, { kind: "program" | "script" }>): string {
  const input = step.input === "none" ? "" : ` < ${step.input}`;
  const file = step.outputFile?.trim() || "output.txt";
  const output = step.output === "log" ? "" : ` > ${step.output === "file" ? (Object.hasOwn(OUTPUT_WORDS, file) ? `./${file}` : file) : WORD_OF_OUTPUT[step.output]}`;
  return input + output;
}

function fence(code: string): string {
  const longest = Math.max(2, ...[...code.matchAll(/`+/gu)].map((match) => match[0].length));
  return "`".repeat(longest + 1);
}

export function toRecipe(steps: readonly Step[], names: RecipeNames): string {
  return steps
    .map((step) => {
      const guard = step.onlyIf ? `if ${step.onlyIf}: ` : "";
      switch (step.kind) {
        case "app":
          return `${guard}@${step.command}`;
        case "snippet":
          return `${guard}@snippet ${names.snippet(step.snippet) ?? step.snippet}`;
        case "action":
          return `${guard}@run ${names.action(step.action) ?? step.action}`;
        case "assistant":
          return `${guard}@assistant ${onOneLine(step.prompt)}`;
        case "script": {
          const marks = fence(step.code);
          const where = step.folder === "project" ? "" : `in ${step.folder}: `;
          return `${guard}${where}${step.keepGoing ? "-" : ""}${marks}${step.language}${step.args ? ` ${onOneLine(step.args)}` : ""}${tailOf(step)}\n${step.code}\n${marks}`;
        }
        case "program": {
          const where = step.folder === "project" ? "" : `in ${step.folder}: `;
          const others = ACTION_SYSTEMS.filter((system) => step.other?.[system] !== undefined).map((system) => `\n  ${system}: ${onOneLine(step.other?.[system] ?? "")}`);
          return `${guard}${where}${step.keepGoing ? "-" : ""}${onOneLine(step.command)}${tailOf(step)}${step.detached ? " &" : ""}${others.join("")}`;
        }
      }
    })
    .join("\n");
}

interface Head {
  rest: string;
  onlyIf?: string;
  folder: StepFolder;
  keepGoing: boolean;
}

function headOf(line: string): Head {
  let rest = line;
  let onlyIf: string | undefined;
  const guard = /^if\s+(\S+):\s+(?=\S)/u.exec(rest);
  if (guard) {
    onlyIf = guard[1];
    rest = rest.slice(guard[0].length);
  }
  let folder: StepFolder = "project";
  const where = /^in\s+(build|file):\s+(?=\S)/u.exec(rest);
  if (where) {
    folder = FOLDER_WORDS[where[1]];
    rest = rest.slice(where[0].length);
  }
  const keepGoing = /^-(?!-)\S|^-\s+\S/u.test(rest);
  if (keepGoing) rest = rest.slice(1).trimStart();
  return { rest, folder, keepGoing, ...(onlyIf === undefined ? {} : { onlyIf }) };
}

interface Tail {
  rest: string;
  input: StepInput;
  output: StepOutput;
  outputFile?: string;
  detached: boolean;
}

function tailFrom(line: string): Tail {
  let rest = line.trimEnd();
  const cut = (pattern: RegExp): string | null => {
    const match = pattern.exec(maskTokens(rest));
    if (!match) return null;
    const found = rest.slice(match.index).trim();
    rest = rest.slice(0, match.index).trimEnd();
    return found;
  };
  const detached = cut(/\s&$/u) !== null;
  let output: StepOutput = "log";
  let outputFile: string | undefined;
  const target = cut(/\s>\s+[^\s<>|&]+$/u)?.replace(/^>\s+/u, "");
  if (target !== undefined) {
    if (Object.hasOwn(OUTPUT_WORDS, target)) output = OUTPUT_WORDS[target];
    else {
      output = "file";
      outputFile = target;
    }
  }
  const source = cut(/\s<\s+(?:selection|file)$/u)?.replace(/^<\s+/u, "");
  return { rest, input: source ? INPUT_WORDS[source] : "none", output, detached, ...(outputFile === undefined ? {} : { outputFile }) };
}

export function fromRecipe(text: string, lookup: RecipeLookup): ParsedRecipe {
  const steps: Step[] = [];
  const problems: RecipeProblem[] = [];
  const lines = text.split("\n");
  const problem = (index: number, code: RecipeProblemCode, detail = "") => problems.push({ line: index + 1, code, detail });
  let next = 0;
  while (next < lines.length) {
    const index = next;
    next += 1;
    const line = lines[index].trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      problem(index, "comment");
      continue;
    }
    const system = /^\s/u.test(lines[index]) ? /^(windows|macos|linux):/u.exec(line) : null;
    if (system) {
      const last = steps.at(-1);
      if (last?.kind === "program") steps[steps.length - 1] = { ...last, other: { ...last.other, [system[1]]: restAfter(line, system[0].length) } };
      else problem(index, "loose-system", system[1]);
      continue;
    }
    const { rest, onlyIf, folder, keepGoing } = headOf(line);
    const guard = onlyIf === undefined ? {} : { onlyIf };
    const marks = /^`{3,}/u.exec(rest)?.[0];
    if (marks) {
      const { rest: head, input, output, outputFile } = tailFrom(rest);
      const [language, args] = firstWord(head.slice(marks.length));
      let end = index + 1;
      while (end < lines.length && lines[end].trim() !== marks) end += 1;
      if (end >= lines.length) problem(index, "open-script");
      if (!isOneOf(SCRIPT_LANGUAGES, language)) problem(index, "script-language", language);
      steps.push({
        kind: "script",
        language: isOneOf(SCRIPT_LANGUAGES, language) ? language : ("shell" satisfies ScriptLanguage),
        code: lines.slice(index + 1, end).join("\n"),
        args,
        folder,
        input,
        output,
        ...(outputFile === undefined ? {} : { outputFile }),
        keepGoing,
        ...guard,
      });
      next = end + 1;
      continue;
    }
    if (rest.startsWith("@")) {
      const word = /^@([\w-]*)/u.exec(rest)?.[1] ?? "";
      const value = restAfter(rest, word.length + 1);
      if (word === "snippet" || word === "run") {
        const kind = word === "snippet" ? "snippet" : "action";
        const id = value ? lookup[kind](value) : null;
        if (id === null) problem(index, word === "snippet" ? "unknown-snippet" : "unknown-action", value);
        steps.push(word === "snippet" ? { kind: "snippet", snippet: id ?? value, ...guard } : { kind: "action", action: id ?? value, ...guard });
      } else if (word === "assistant") steps.push({ kind: "assistant", prompt: value, ...guard });
      else if (isOneOf(APP_COMMANDS, word)) steps.push({ kind: "app", command: word, ...guard });
      else problem(index, "unknown-command", word);
      continue;
    }
    const { rest: command, input, output, outputFile, detached } = tailFrom(rest);
    steps.push(programStep(command, { folder, input, output, keepGoing, detached, ...(outputFile === undefined ? {} : { outputFile }), ...guard }));
  }
  return { steps, problems };
}
