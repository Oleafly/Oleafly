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

export const restAfter = (text: string, length: number): string => text.slice(length).trimStart();

export function firstWord(text: string): [word: string, rest: string] {
  const end = text.search(/\s/u);
  return end < 0 ? [text, ""] : [text.slice(0, end), restAfter(text, end)];
}

export const onOneLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
