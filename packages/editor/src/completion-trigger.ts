import type {
  CompletionContext,
  CompletionSource,
} from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { isBackslashEscaped } from "@oleafly/latex";

export const COMPLETION_CONTEXT_LIMIT = 2_048;

export type CompletionSyntax =
  | "latex"
  | "markdown"
  | "typst"
  | "bibtex"
  | "generic";

const LATEX_SLASH_COMMAND = /(?<![\p{L}\p{N}\\])\/[A-Za-z]*$/u;
const LATEX_AT_SHORTCUT_CHAR = /[A-Za-z0-9()[\]{}|<>+\-*=.%&,/:;^_]/u;
const MARKDOWN_ANCHOR = /\]\(#[\p{L}\p{M}\p{N}_:.+/-]*$/u;
const AT_REFERENCE = /(?:^|[\s[(;,])@[\p{L}\p{M}\p{N}_:.+/-]*$/u;
const TYPST_CITATION =
  /#cite\s*\([^)]{0,500}(?:<|label\s*\(\s*"|")[\p{L}\p{M}\p{N}_:.+/-]*$/u;
const TYPST_REFERENCE =
  /(?:#|(?<![\p{L}\p{N}_.-]))(?:ref|link)\s*\(\s*<[\p{L}\p{M}\p{N}_:.+/-]*$/u;
const SLASH_COMMAND_AFTER_SPACE = /(?:^|\s)\/[A-Za-z]*$/u;
const TYPST_HASH_IDENTIFIER = /#[\p{L}_][\p{L}\p{M}\p{N}_-]*$/u;
const TYPST_PATH_FUNCTION =
  /(?<![\p{L}\p{N}_.-])(?:image|read|csv|json|yaml|toml|xml|cbor|plugin|bibliography)\s*\(\s*$/u;
const TYPST_PATH_LIST = /\(\s*(?:"[^"\n]*"\s*,\s*)*"[^"\n]*$/u;
const TYPST_PATH_KEYWORD = /(?<![\p{L}\p{N}_.-])(?:include|import)\s+"[^"\n]*$/u;
const BIBTEX_REFERENCE =
  /(?:crossref|xref|xdata|related|entryset)\s*=\s*["{]\s*[\p{L}\p{M}\p{N}_:.+/-]*$/iu;
const BIBTEX_ENTRY_TYPE = /(?:^|\n)[ \t]*@[A-Za-z]*$/u;
const BIBTEX_FIELD_NAME = /,[ \t\r\n]*[A-Za-z]*$/u;
const CHUNK_OPTION = /(?:^|\n)[ \t]*#\|[ \t]*[\p{L}\p{N}_-]*$/u;

export function boundedCompletionContext(
  state: EditorState,
  pos: number,
  limit = COMPLETION_CONTEXT_LIMIT,
): string {
  const safePos = Math.max(0, Math.min(pos, state.doc.length));
  const safeLimit = Math.max(0, limit);
  return state.sliceDoc(Math.max(0, safePos - safeLimit), safePos);
}

function lastUnclosedDelimiter(
  text: string,
  open: "{" | "[",
  close: "}" | "]",
): number {
  const openers: number[] = [];
  let precedingBackslashes = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === "\\") {
      precedingBackslashes++;
      continue;
    }
    const escaped = precedingBackslashes % 2 === 1;
    precedingBackslashes = 0;
    if (escaped) continue;
    if (character === open) openers.push(index);
    else if (character === close) openers.pop();
  }
  return openers.at(-1) ?? -1;
}

function hasOpenLatexArgument(before: string): boolean {
  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
  ] as const) {
    const opener = lastUnclosedDelimiter(before, open, close);
    if (opener < 0) continue;
    const commandPrefix = before.slice(
      Math.max(0, opener - 1_000),
      opener,
    );
    if (hasLatexCommandPrefix(commandPrefix)) return true;
  }
  return false;
}

function skipArgumentBackward(text: string, from: number): number | null {
  const close = text[from - 1];
  const open = close === "]" ? "[" : "{";
  let depth = 1;
  let cursor = from - 1;
  while (cursor > 0 && depth > 0) {
    cursor--;
    if (text[cursor] === close) depth++;
    else if (text[cursor] === open) depth--;
  }
  if (depth !== 0) return null;
  return trimWhitespaceBackward(text, cursor);
}

function hasLatexCommandPrefix(text: string): boolean {
  let cursor = trimWhitespaceBackward(text, text.length);
  while (cursor > 0 && (text[cursor - 1] === "]" || text[cursor - 1] === "}")) {
    const skipped = skipArgumentBackward(text, cursor);
    if (skipped === null) return false;
    cursor = skipped;
  }
  if (cursor > 0 && text[cursor - 1] === "*") cursor--;
  const commandEnd = cursor;
  while (cursor > 0 && isLatexCommandCharacter(text[cursor - 1])) cursor--;
  return commandEnd > cursor && cursor > 0 && text[cursor - 1] === "\\";
}

function trimWhitespaceBackward(text: string, cursor: number): number {
  while (cursor > 0 && text[cursor - 1].trim() === "") cursor--;
  return cursor;
}

function isLatexCommandCharacter(character: string): boolean {
  return character === "@" ||
    (character >= "A" && character <= "Z") ||
    (character >= "a" && character <= "z");
}

export function latexCommandBefore(text: string): string | null {
  let start = text.length;
  while (start > 0 && isLatexCommandCharacter(text[start - 1])) start -= 1;
  const backslash = start - 1;
  if (backslash < 0 || text[backslash] !== "\\" || isBackslashEscaped(text, backslash)) return null;
  return text.slice(backslash);
}

export function latexCommandMatch(context: CompletionContext): { from: number; to: number; text: string } | null {
  const line = context.state.doc.lineAt(context.pos);
  const typed = latexCommandBefore(context.state.sliceDoc(Math.max(line.from, context.pos - 250), context.pos));
  return typed === null ? null : { from: context.pos - typed.length, to: context.pos, text: typed };
}

export type CommandAccept = (backslash: number, name: string) => boolean;

function isAsciiLetter(character: string | undefined): boolean {
  return character !== undefined && ((character >= "A" && character <= "Z") || (character >= "a" && character <= "z"));
}

function namedCommandEndsAt(text: string, end: number, spaced: boolean, accept: CommandAccept): boolean {
  let at = spaced ? trimWhitespaceBackward(text, end) : end;
  if (text[at - 1] === "*") at -= 1;
  let start = at;
  while (isAsciiLetter(text[start - 1])) start -= 1;
  return start < at && text[start - 1] === "\\" && accept(start - 1, text.slice(start, at));
}

interface OptionGroupOpening {
  readonly command: boolean;
  readonly earlierGroup: number;
}

function optionGroupOpening(text: string, close: number, spaced: boolean, accept: CommandAccept): OptionGroupOpening {
  let earlierGroup = -1;
  for (let cursor = close - 2; cursor >= 0 && text[cursor] !== "]" && text[cursor] !== "\n"; cursor -= 1) {
    if (text[cursor] !== "[") continue;
    const before = spaced ? trimWhitespaceBackward(text, cursor) : cursor;
    if (text[before - 1] === "]") earlierGroup = cursor;
    else if (namedCommandEndsAt(text, cursor, spaced, accept)) return { command: true, earlierGroup };
  }
  return { command: false, earlierGroup };
}

export function commandWithOptionsEndsAt(text: string, end: number, spaced: boolean, accept: CommandAccept): boolean {
  let at = end;
  for (;;) {
    const close = spaced ? trimWhitespaceBackward(text, at) : at;
    if (text[close - 1] !== "]") return namedCommandEndsAt(text, at, spaced, accept);
    const opening = optionGroupOpening(text, close, spaced, accept);
    if (opening.command) return true;
    if (opening.earlierGroup < 0) return false;
    at = opening.earlierGroup;
  }
}

export function hyperrefOptionEndsAt(text: string, end: number, accept: CommandAccept): boolean {
  const at = trimWhitespaceBackward(text, end);
  return text.slice(at - 9, at) === String.raw`\hyperref` && accept(at - 9, "hyperref");
}

function endsInAtShortcut(text: string): boolean {
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const char = text[index];
    if (char === "@") return true;
    if (!LATEX_AT_SHORTCUT_CHAR.test(char)) return false;
  }
  return false;
}

function latexTriggered(before: string): boolean {
  if (
    latexCommandBefore(before) !== null ||
    LATEX_SLASH_COMMAND.test(before) ||
    endsInAtShortcut(before)
  ) {
    return true;
  }
  return before.includes("\\") && hasOpenLatexArgument(before);
}

function markdownTriggered(before: string): boolean {
  return (
    MARKDOWN_ANCHOR.test(before) ||
    AT_REFERENCE.test(before) ||
    CHUNK_OPTION.test(before) ||
    SLASH_COMMAND_AFTER_SPACE.test(before)
  );
}

function typstPathArgument(before: string): boolean {
  const quote = before.lastIndexOf('"');
  if (quote < 0 || before.includes("\n", quote)) return false;
  if (TYPST_PATH_FUNCTION.test(before.slice(0, quote)) || TYPST_PATH_KEYWORD.test(before)) return true;
  const list = TYPST_PATH_LIST.exec(before);
  return list !== null && TYPST_PATH_FUNCTION.test(before.slice(0, list.index));
}

function typstTriggered(before: string): boolean {
  return (
    AT_REFERENCE.test(before) ||
    TYPST_CITATION.test(before) ||
    TYPST_REFERENCE.test(before) ||
    SLASH_COMMAND_AFTER_SPACE.test(before) ||
    TYPST_HASH_IDENTIFIER.test(before) ||
    CHUNK_OPTION.test(before) ||
    typstPathArgument(before)
  );
}

function bibtexTriggered(before: string): boolean {
  return (
    BIBTEX_REFERENCE.test(before) ||
    BIBTEX_ENTRY_TYPE.test(before) ||
    BIBTEX_FIELD_NAME.test(before)
  );
}

export function isCompletionLexicallyTriggered(
  state: EditorState,
  pos: number,
  syntax: CompletionSyntax = "generic",
): boolean {
  const before = boundedCompletionContext(state, pos);
  return isCompletionTextLexicallyTriggered(before, syntax);
}

export function isCompletionTextLexicallyTriggered(
  before: string,
  syntax: CompletionSyntax = "generic",
): boolean {
  switch (syntax) {
    case "latex":
      return latexTriggered(before);
    case "markdown":
      return markdownTriggered(before);
    case "typst":
      return typstTriggered(before);
    case "bibtex":
      return bibtexTriggered(before);
    case "generic":
      return (
        latexTriggered(before) ||
        markdownTriggered(before) ||
        typstTriggered(before) ||
        bibtexTriggered(before)
      );
  }
}

export function shouldRunCompletionSource(
  context: CompletionContext,
  syntax: CompletionSyntax,
): boolean {
  return (
    context.explicit ||
    isCompletionLexicallyTriggered(context.state, context.pos, syntax)
  );
}

export function gateCompletionSource(
  source: CompletionSource,
  syntax: CompletionSyntax,
): CompletionSource {
  return (context) =>
    shouldRunCompletionSource(context, syntax) ? source(context) : null;
}
