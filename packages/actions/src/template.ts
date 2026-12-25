/** Values an action can use, written as `${NAME}` in a command. */
export const ACTION_VARIABLES = [
  "MAIN_FILE",
  "MAIN_NAME",
  "OPEN_FILE",
  "OPEN_NAME",
  "PDF_FILE",
  "BUILD_FOLDER",
  "BUILD_NAME",
  "LINE",
  "COLUMN",
  "WORD",
  "SELECTION",
  "CURRENT_DATE",
  "PROJECT_FOLDER",
  "PROJECT_NAME",
] as const;
export type ActionVariable = (typeof ACTION_VARIABLES)[number];

/** Snippet variables that mean the same thing, so people can type what they know. */
const ALIASES: Readonly<Record<string, ActionVariable>> = {
  TM_SELECTED_TEXT: "SELECTION",
  VISUAL: "SELECTION",
  RELATIVE_FILEPATH: "OPEN_FILE",
  TM_LINE_NUMBER: "LINE",
  TM_CURRENT_WORD: "WORD",
  WORKSPACE_NAME: "PROJECT_NAME",
};

export type QuestionKind = "text" | "choice" | "file" | "image" | "label" | "cite";
const PROJECT_QUESTIONS = ["file", "image", "label", "cite"] as const;

export interface Question {
  number: string;
  kind: QuestionKind;
  fallback: string;
  options: string[];
}

export type TemplateToken =
  | { kind: "variable"; name: ActionVariable; from: number; to: number }
  | { kind: "question"; question: Question; from: number; to: number }
  | { kind: "files"; pattern: string; from: number; to: number }
  | { kind: "unknown"; name: string; from: number; to: number };

const TOKEN =
  /\$\{(?:(?<number>\d{1,2})(?::(?<fallback>[^}]*)|\|(?<options>[^}]*)\||@(?<project>[a-z]+))?|FILES:(?<pattern>[^}]+)|(?<name>[A-Za-z_][A-Za-z0-9_]*))\}/g;

export function variableNamed(name: string): ActionVariable | null {
  const known = ACTION_VARIABLES.find((variable) => variable === name);
  return known ?? (Object.hasOwn(ALIASES, name) ? ALIASES[name] : null);
}

function questionOf(groups: Record<string, string | undefined>): Question | null {
  const number = String(Number(groups.number));
  if (groups.options !== undefined) {
    const options = groups.options.split(",").map((option) => option.trim()).filter(Boolean);
    return options.length > 0 ? { number, kind: "choice", fallback: options[0], options } : null;
  }
  if (groups.project !== undefined) {
    const kind = PROJECT_QUESTIONS.find((candidate) => candidate === groups.project);
    return kind ? { number, kind, fallback: "", options: [] } : null;
  }
  return { number, kind: "text", fallback: groups.fallback ?? "", options: [] };
}

export function templateTokens(text: string): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const groups = match.groups ?? {};
    const at = { from: match.index, to: match.index + match[0].length };
    if (groups.number !== undefined) {
      const question = questionOf(groups);
      tokens.push(question ? { kind: "question", question, ...at } : { kind: "unknown", name: match[0], ...at });
    } else if (groups.pattern !== undefined) {
      tokens.push({ kind: "files", pattern: groups.pattern.trim(), ...at });
    } else {
      const name = variableNamed(groups.name);
      tokens.push(name ? { kind: "variable", name, ...at } : { kind: "unknown", name: groups.name, ...at });
    }
  }
  return tokens;
}

/** Gives questions other numbers, so two actions can ask theirs in one run. */
export function withQuestionNumbers(template: string, numbers: ReadonlyMap<string, string>): string {
  let text = "";
  let at = 0;
  for (const token of templateTokens(template)) {
    if (token.kind !== "question") continue;
    const number = numbers.get(token.question.number);
    if (number === undefined) continue;
    text += template.slice(at, token.from) + template.slice(token.from, token.to).replace(/^\$\{\d+/u, `\${${number}`);
    at = token.to;
  }
  return text + template.slice(at);
}

/** The questions a set of templates asks, once each, in number order. `${1}` alone repeats an answer. */
export function questionsIn(templates: Iterable<string>): Question[] {
  const found = new Map<string, Question>();
  for (const template of templates) {
    for (const token of templateTokens(template)) {
      if (token.kind !== "question") continue;
      const known = found.get(token.question.number);
      const bare = token.question.kind === "text" && token.question.fallback === "";
      const knownBare = known?.kind === "text" && known.fallback === "";
      if (!known || (knownBare && !bare)) found.set(token.question.number, token.question);
    }
  }
  return [...found.values()].sort((left, right) => Number(left.number) - Number(right.number));
}

export function usesVariable(template: string, name: ActionVariable): boolean {
  return templateTokens(template).some((token) => token.kind === "variable" && token.name === name);
}
