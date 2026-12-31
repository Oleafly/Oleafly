import { skipInlineWhitespace } from "./latex-lexical";

const BRACKETS = "{}[]()";
const TOKEN = /\\[^\n]|[\n"%{}[\]()]/g;
const ENTRY_HEAD = /@([A-Za-z][A-Za-z0-9_-]*)[ \t]*([{(])/uy;
const BETWEEN_ENTRIES = /\\[^\n]|%[^\n]*|[{}]/gu;

export interface BibtexEntryHead {
  readonly type: string;
  readonly at: number;
  readonly bodyFrom: number;
  readonly close: "}" | ")";
}

export function bibtexEntryHead(text: string, lineStart = 0): BibtexEntryHead | null {
  const at = skipInlineWhitespace(text, lineStart);
  ENTRY_HEAD.lastIndex = at;
  const head = ENTRY_HEAD.exec(text);
  if (!head) return null;
  return {
    type: head[1].toLowerCase(),
    at,
    bodyFrom: at + head[0].length,
    close: head[2] === "(" ? ")" : "}",
  };
}

class EntryBody {
  private braces = 0;
  private parens = 0;
  private quoted = false;
  readonly freeText: boolean;
  private readonly parenComment: boolean;

  constructor(private readonly head: BibtexEntryHead) {
    this.freeText = head.type === "comment";
    this.parenComment = this.freeText && head.close === ")";
  }

  isClosedBy(token: string): boolean {
    return token === this.head.close && this.parens === 0 && this.isBare();
  }

  startsComment(token: string): boolean {
    return token === "%" && !this.freeText && this.isBare();
  }

  read(token: string): void {
    if (this.parenComment) {
      this.readBare(token);
      return;
    }
    if (token === "{") this.braces += 1;
    else if (token === "}") this.braces = Math.max(0, this.braces - 1);
    else if (this.braces === 0) this.readBare(token);
  }

  private isBare(): boolean {
    return this.braces === 0 && !this.quoted;
  }

  private readBare(token: string): void {
    if (!this.freeText) this.quoted = this.quoted !== (token === '"');
    else if (!this.parenComment) return;
    else if (token === "(") this.parens += 1;
    else if (token === ")") this.parens -= 1;
  }
}

export function bibtexEntryEnd(
  text: string,
  head: BibtexEntryHead,
  visit?: (bracket: string, at: number) => void,
): { end: number; complete: boolean } {
  const body = new EntryBody(head);
  TOKEN.lastIndex = head.bodyFrom;
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    const { 0: token, index } = match;
    if (body.isClosedBy(token)) return { end: index, complete: true };
    if (token === "\n" && !body.freeText && bibtexEntryHead(text, index + 1)) {
      return { end: index, complete: false };
    }
    if (body.startsComment(token)) {
      const newline = text.indexOf("\n", index);
      TOKEN.lastIndex = newline < 0 ? text.length : newline;
      continue;
    }
    if (BRACKETS.includes(token)) visit?.(token, index);
    body.read(token);
  }
  return { end: text.length, complete: false };
}

export interface UnmatchedBrace {
  readonly at: number;
  readonly opening: boolean;
}

function strayClosingBraces(text: string, from: number, to: number): UnmatchedBrace[] {
  const found: UnmatchedBrace[] = [];
  let depth = 0;
  for (const { 0: token, index } of text.slice(from, to).matchAll(BETWEEN_ENTRIES)) {
    if (token === "{") depth += 1;
    else if (token === "}" && depth > 0) depth -= 1;
    else if (token === "}") found.push({ at: from + index, opening: false });
  }
  return found;
}

export function unmatchedEntryBraces(text: string): UnmatchedBrace[] {
  const found: UnmatchedBrace[] = [];
  let between = 0;
  let lineStart = 0;
  while (lineStart < text.length) {
    const head = bibtexEntryHead(text, lineStart);
    if (head) {
      const { end, complete } = bibtexEntryEnd(text, head);
      found.push(...strayClosingBraces(text, between, head.at));
      if (!complete) found.push({ at: head.bodyFrom - 1, opening: true });
      between = complete ? end + 1 : end;
      if (complete && bibtexEntryHead(text, between)) {
        lineStart = between;
        continue;
      }
    }
    const newline = text.indexOf("\n", Math.max(between, lineStart));
    lineStart = newline < 0 ? text.length : newline + 1;
  }
  return [...found, ...strayClosingBraces(text, between, text.length)];
}
