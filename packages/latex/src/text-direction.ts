export type TextDirection = "ltr" | "rtl";

// Hebrew to Arabic Extended-A, the presentation forms, and the two planes Unicode reserves
// for right-to-left scripts such as Adlam and Hanifi Rohingya.
const RTL = String.raw`\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}`;
const RTL_WORD = String.raw`[${RTL}][${RTL}\p{M}\u200c\u200d]*`;
const RTL_TEXT = new RegExp(`[${RTL}]`, "u");
const RTL_RUN = new RegExp(String.raw`${RTL_WORD}(?:[ \u00a0]+${RTL_WORD})*`, "gu");
const STRONG_CHARACTER = /[\u061c\u200e\u200f]|\p{L}/u;
const DIRECTION_MARK = /[\u061c\u200e\u200f]/;
const WORD_OR_RTL_STOP = /\p{L}[\p{L}\p{M}\u200c\u200d]*|[\u060c\u061b\u061f\u06d4]/gu;

export function hasRtlText(text: string): boolean {
  return RTL_TEXT.test(text);
}

/** Each stretch of right-to-left words, with the spaces between them but nothing from another script. */
export function* rtlRuns(text: string): Generator<{ from: number; to: number; text: string }> {
  for (const run of text.matchAll(RTL_RUN)) yield { from: run.index, to: run.index + run[0].length, text: run[0] };
}

export function firstStrongDirection(text: string): TextDirection | null {
  const strong = STRONG_CHARACTER.exec(text);
  if (!strong) return null;
  return hasRtlText(strong[0]) ? "rtl" : "ltr";
}

/** The words read so far, by the side their script starts on. */
export interface WordCount {
  readonly first: TextDirection | null;
  readonly marked: boolean;
  readonly ltr: number;
  readonly rtl: number;
}

export const NO_WORDS: WordCount = { first: null, marked: false, ltr: 0, rtl: 0 };

export function countWords(text: string): WordCount {
  const strong = STRONG_CHARACTER.exec(text);
  if (!strong) return NO_WORDS;
  const marked = DIRECTION_MARK.test(strong[0]);
  const first = hasRtlText(strong[0]) ? "rtl" : "ltr";
  let ltr = 0;
  let rtl = 0;
  for (const [word] of text.matchAll(WORD_OR_RTL_STOP)) {
    if (hasRtlText(word)) rtl += 1;
    else ltr += 1;
  }
  return { first, marked, ltr, rtl };
}

export function addWords(before: WordCount, after: WordCount): WordCount {
  if (before.first === null) return after;
  if (after.first === null) return before;
  return { ...before, ltr: before.ltr + after.ltr, rtl: before.rtl + after.rtl };
}

/**
 * A direction mark decides, then a first word in a right-to-left script. Text that opens with a
 * Latin name still reads from the right when most of its words do.
 */
export function wordsDirection({ first, marked, ltr, rtl }: WordCount): TextDirection | null {
  return first === "ltr" && !marked && rtl > ltr ? "rtl" : first;
}
