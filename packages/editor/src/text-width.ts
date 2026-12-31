const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;
const MARK = /\p{M}/u;
const LAST_NARROW = 0x2ff;

export function characterWidth(code: number): number {
  if (code <= LAST_NARROW) return 1;
  const character = String.fromCodePoint(code);
  if (MARK.test(character)) return 0;
  return WIDE.test(character) ? 2 : 1;
}

export function displayWidth(text: string): number {
  let width = 0;
  for (const character of text.normalize("NFC")) width += characterWidth(character.codePointAt(0) ?? 0);
  return width;
}
