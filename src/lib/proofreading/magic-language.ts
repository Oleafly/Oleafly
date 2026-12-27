import { DEFAULT_REGIONS, isDictionaryLocaleId, normalizeDictionaryLocale } from "./dictionary-catalog";

const COMMENT = /^[ \t]*(?:%+|\/\/|<!--)[ \t]*(?:![ \t]*)?TeX[ \t]+spell(?:check|ing)[ \t]*=[ \t]*([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*)/imu;
const HEAD = 4096;

export function spellcheckComment(text: string | null | undefined): string | null {
  const named = text ? COMMENT.exec(text.slice(0, HEAD))?.[1] : undefined;
  if (!named) return null;
  const locale = normalizeDictionaryLocale(DEFAULT_REGIONS[named.toLowerCase()] ?? named);
  return isDictionaryLocaleId(locale) ? locale : null;
}
