export interface ApprovalTextRun {
  readonly text: string;
  readonly named?: string;
}

interface ApprovalTextParts {
  readonly head: readonly ApprovalTextRun[];
  readonly tail: readonly ApprovalTextRun[] | null;
  readonly hidden: number;
}

export const APPROVAL_TEXT_LIMIT = 100_000;
const HEAD_UNITS = 96_000;
const TAIL_UNITS = 4_000;
const HEAD_NAMED = 2_000;
const TAIL_NAMED = 200;
const SUMMARY_UNITS = 2_000;
const SUMMARY_NAMED = 200;

const ESCAPES: Readonly<Record<string, string>> = { "\r": "\\r", "\b": "\\b", "\u001b": "\\e" };
const INVISIBLE = /^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]$/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
const EMOJI = /^\p{Emoji}$/u;
const MODIFIER = /^\p{Emoji_Modifier}$/u;
const ZERO_WIDTH_JOINER = "\u200d";
const SELECTORS = new Set(["\ufe0e", "\ufe0f"]);
const KEYCAP = "\u20e3";
const TAG = /^[\u{e0020}-\u{e007f}]$/u;

function isTag(char: string): boolean {
  return TAG.test(char);
}

function codePointName(char: string): string {
  return `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;
}

function belongsToEmoji(char: string, previous: string | undefined, next: string | undefined, inEmoji: boolean): boolean {
  if (char === ZERO_WIDTH_JOINER) return inEmoji && next !== undefined && PICTOGRAPH.test(next);
  if (SELECTORS.has(char)) return previous !== undefined && EMOJI.test(previous);
  return isTag(char) && inEmoji;
}

function nameOf(char: string, previous: string | undefined, next: string | undefined, inEmoji: boolean): string | null {
  if (char === "\t" || char === "\n") return null;
  const escaped = ESCAPES[char];
  if (escaped) return escaped;
  if (!INVISIBLE.test(char) || belongsToEmoji(char, previous, next, inEmoji)) return null;
  return codePointName(char);
}

function continuesEmoji(char: string, named: boolean, inEmoji: boolean): boolean {
  if (named) return false;
  if (PICTOGRAPH.test(char)) return true;
  return inEmoji && (MODIFIER.test(char) || SELECTORS.has(char) || char === ZERO_WIDTH_JOINER || char === KEYCAP || isTag(char));
}

export function namedRuns(text: string, maxNamed = Number.POSITIVE_INFINITY): ApprovalTextRun[] {
  const chars = Array.from(text);
  const runs: ApprovalTextRun[] = [];
  let plain = "";
  let named = 0;
  let inEmoji = false;
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    const name = named < maxNamed ? nameOf(char, chars[index - 1], chars[index + 1], inEmoji) : null;
    inEmoji = continuesEmoji(char, name !== null, inEmoji);
    if (name === null) {
      plain += char;
      continue;
    }
    if (plain) runs.push({ text: plain });
    plain = "";
    named += 1;
    runs.push({ text: char, named: name });
  }
  if (plain) runs.push({ text: plain });
  return runs;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function endsInsidePair(text: string, end: number): boolean {
  return isHighSurrogate(text.charCodeAt(end - 1));
}

export function splitApprovalText(text: string): ApprovalTextParts {
  if (text.length <= APPROVAL_TEXT_LIMIT) return { head: namedRuns(text), tail: null, hidden: 0 };
  let headEnd = HEAD_UNITS;
  if (endsInsidePair(text, headEnd)) headEnd -= 1;
  let tailStart = text.length - TAIL_UNITS;
  if (isLowSurrogate(text.charCodeAt(tailStart))) tailStart += 1;
  return {
    head: namedRuns(text.slice(0, headEnd), HEAD_NAMED),
    tail: namedRuns(text.slice(tailStart), TAIL_NAMED),
    hidden: tailStart - headEnd,
  };
}

export function summaryRuns(text: string): ApprovalTextRun[] {
  let end = Math.min(text.length, SUMMARY_UNITS);
  if (end < text.length && endsInsidePair(text, end)) end -= 1;
  return namedRuns(text.slice(0, end), SUMMARY_NAMED);
}
