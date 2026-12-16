export type TextDirection = "ltr" | "rtl";

const RTL_TEXT = /[֐-ࣿ‏יִ-﷿ﹰ-ﻼ]/;
const STRONG_CHARACTER = /[؜‎‏]|\p{L}/u;

export function hasRtlText(text: string): boolean {
  return RTL_TEXT.test(text);
}

export function firstStrongDirection(text: string): TextDirection | null {
  const strong = STRONG_CHARACTER.exec(text);
  if (!strong) return null;
  return hasRtlText(strong[0]) ? "rtl" : "ltr";
}
