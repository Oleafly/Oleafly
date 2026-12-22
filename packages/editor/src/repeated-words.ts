import type { ProofreadingFormat } from "./proofreading";
import type { SpellingWord, SpellingWordSpan } from "./spelling-words";

export const REPEATED_WORDS_RULE = "RepeatedWords";
export const REPEATED_WORDS_MESSAGE = "Did you mean to repeat this word?";

export interface RepeatedWord extends SpellingWordSpan {
  word: string;
}

const DOUBLED_ON_PURPOSE: ReadonlySet<string> = new Set([
  "blah",
  "bye",
  "chop",
  "ha",
  "hah",
  "hear",
  "knock",
  "log",
  "long",
  "tut",
  "win",
  "yada",
]);

const LINE_OF_ITS_OWN: Partial<Record<ProofreadingFormat, RegExp>> = {
  markdown: /^ {0,3}#{1,6}\s/u,
  typst: /^\s*(?:=+|[-+/]|\d+\.)\s/u,
};

const JOINED_BEFORE = /(?:[\p{L}\p{M}\p{N}_\\/@#.:=+^]|[\p{L}\p{N}]-)$/u;
const JOINED_AFTER =
  /^(?:[\p{L}\p{M}\p{N}_/@#=+^]|[.:-][\p{L}\p{N}_]|\\[_#])/u;
const INITIAL = /^\p{Lu}$/u;
const SURNAME_AFTER = /^\.?\s+\p{Lu}/u;

function foldWord(word: string): string {
  return word.normalize("NFC").toLowerCase();
}

export function isRepeatedWord(prose: string): boolean {
  const [first, ...rest] = prose.trim().split(/\s+/u).map((word) => foldWord(word));
  return rest.length > 0 && rest.every((word) => word === first);
}

function followsDirectly(
  text: string,
  from: number,
  to: number,
  format: ProofreadingFormat,
): boolean {
  const gap = text.slice(from, to);
  if (!/^\s+$/u.test(gap)) return false;
  const lineBreak = gap.indexOf("\n");
  if (lineBreak < 0) return true;
  if (gap.includes("\n", lineBreak + 1)) return false;
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  return !LINE_OF_ITS_OWN[format]?.test(text.slice(lineStart, from));
}

function isMistake(
  text: string,
  first: SpellingWord,
  last: SpellingWord,
  folded: string,
): boolean {
  if (DOUBLED_ON_PURPOSE.has(folded)) return false;
  const before = text.slice(Math.max(0, first.from - 3), first.from);
  const after = text.slice(last.to, last.to + 4);
  const initials =
    INITIAL.test(first.word) &&
    INITIAL.test(last.word) &&
    SURNAME_AFTER.test(after);
  return (
    !initials && !JOINED_BEFORE.test(before) && !JOINED_AFTER.test(after)
  );
}

export function findRepeatedWords(
  text: string,
  words: readonly SpellingWord[],
  format: ProofreadingFormat,
): RepeatedWord[] {
  const found: RepeatedWord[] = [];
  let first: SpellingWord | null = null;
  let last: SpellingWord | null = null;
  let folded = "";
  const closeRun = () => {
    if (!first || !last || first === last) return;
    if (!isMistake(text, first, last, folded)) return;
    found.push({
      from: first.from,
      to: last.to,
      word: text.slice(first.from, first.to),
    });
  };
  for (const entry of words) {
    const unit = entry.compound ?? entry;
    if (unit.from === last?.from) continue;
    const next = foldWord(unit.word);
    if (
      last &&
      next === folded &&
      followsDirectly(text, last.to, unit.from, format)
    ) {
      last = unit;
      continue;
    }
    closeRun();
    first = unit;
    last = unit;
    folded = next;
  }
  closeRun();
  return found;
}
