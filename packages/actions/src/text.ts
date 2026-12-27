/**
 * Small text helpers that read their input once. A pattern such as `\s*\|` tries a long run of spaces again from each
 * space in it, so a pasted command with thousands of them would freeze the window.
 */

/** Cuts out every match, with the space before it. */
export function cutWithSpaceBefore(text: string, pattern: RegExp, seen: (match: RegExpMatchArray) => void = () => {}): string {
  let kept = "";
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    seen(match);
    kept += text.slice(at, match.index).trimEnd();
    at = match.index + match[0].length;
  }
  return kept + text.slice(at);
}

/** What follows the first `length` characters, without the space in between. */
export const restAfter = (text: string, length: number): string => text.slice(length).trimStart();

/** The first word and what follows it. */
export function firstWord(text: string): [word: string, rest: string] {
  const end = text.search(/\s/u);
  return end < 0 ? [text, ""] : [text.slice(0, end), restAfter(text, end)];
}

/** Puts a text on one line. */
export const onOneLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
