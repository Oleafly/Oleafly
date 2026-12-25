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

export function variableNamed(name: string): ActionVariable | null {
  const known = ACTION_VARIABLES.find((variable) => variable === name);
  return known ?? (Object.hasOwn(ALIASES, name) ? ALIASES[name] : null);
}

type TokenBody =
  | { kind: "variable"; name: ActionVariable }
  | { kind: "question"; question: Question }
  | { kind: "files"; pattern: string }
  | { kind: "unknown"; name: string };

/** `${1}`, `${1:text}`, `${1|a,b|}` or `${1@file}`, without the `${` and `}`. */
function questionToken(body: string, digits: string): TokenBody | null {
  const rest = body.slice(digits.length + 1);
  const question = (kind: QuestionKind, fallback: string, options: string[] = []): TokenBody => ({ kind: "question", question: { number: String(Number(digits)), kind, fallback, options } });
  const unknown: TokenBody = { kind: "unknown", name: `\${${body}}` };
  switch (body[digits.length]) {
    case undefined:
      return question("text", "");
    case ":":
      return question("text", rest);
    case "|": {
      if (!rest.endsWith("|")) return null;
      const options = rest.slice(0, -1).split(",").map((option) => option.trim()).filter(Boolean);
      return options.length > 0 ? question("choice", options[0], options) : unknown;
    }
    case "@": {
      const kind = PROJECT_QUESTIONS.find((candidate) => candidate === rest);
      if (kind) return question(kind, "");
      return /^[a-z]+$/u.test(rest) ? unknown : null;
    }
    default:
      return null;
  }
}

function tokenOf(body: string): TokenBody | null {
  const digits = /^\d{1,2}/u.exec(body)?.[0];
  if (digits !== undefined) return questionToken(body, digits);
  if (body.startsWith("FILES:") && body.length > 6) return { kind: "files", pattern: body.slice(6).trim() };
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(body)) return null;
  const name = variableNamed(body);
  return name ? { kind: "variable", name } : { kind: "unknown", name: body };
}

export function templateTokens(text: string): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  let close = -1;
  let from = text.indexOf("${");
  while (from >= 0) {
    // Nothing in a token holds a `}`, so each one ends at the next. Many starts can share it.
    if (close < from) close = text.indexOf("}", from);
    if (close < 0) break;
    const token = tokenOf(text.slice(from + 2, close));
    if (token) tokens.push({ ...token, from, to: close + 1 });
    from = text.indexOf("${", token ? close + 1 : from + 1);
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
