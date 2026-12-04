import { hasNestedQuantifier } from "./trigger";
import type { Helper, RegexTransform } from "./types";

export const HELPERS: readonly Helper[] = ["slug", "lower", "upper", "title", "initials"];

const WORD_SPLIT = /[^\p{L}\p{M}\p{N}]+/u;
const NOT_WORD = /[^\p{L}\p{M}\p{N}]+/gu;
const REGEX_FLAGS = /^[gimsu]*$/;

function words(value: string): string[] {
  return value.split(WORD_SPLIT).filter((word) => word.length > 0);
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function trimDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") start += 1;
  while (end > start && value[end - 1] === "-") end -= 1;
  return value.slice(start, end);
}

const CASE_WORD = /[\p{L}0-9]+/gu;
const KEBAB_WORD =
  /\p{Lu}{2,}(?=\p{Lu}\p{Ll}+[0-9]*|[\s_-]|$)|\p{Lu}?\p{Ll}+[0-9]*|\p{Lu}(?=\p{Lu}\p{Ll})|\p{Lu}(?=[\s_-]|$)|[0-9]+/gu;

function kebabCase(value: string): string {
  if (!/[\p{L}0-9]/u.test(value)) return value.trim().toLowerCase().replace(/^_+|_+$/gu, "").replace(/[\s_]+/gu, "-");
  const cleaned = value.trim().replace(/^_+|_+$/gu, "");
  const words = cleaned.match(KEBAB_WORD);
  if (!words) {
    return cleaned
      .split(/[\s_-]+/u)
      .filter((word) => word.length > 0)
      .map((word) => word.toLowerCase())
      .join("-");
  }
  return words.map((word) => word.toLowerCase()).join("-");
}

function joinedCase(value: string, first: (word: string) => string): string {
  const words = value.match(CASE_WORD);
  if (!words) return value;
  return words.map((word, index) => (index === 0 ? first(word) : capitalize(word))).join("");
}

export function applyHelper(helper: Helper, value: string): string {
  switch (helper) {
    case "slug":
      return trimDashes(value.toLowerCase().replace(NOT_WORD, "-"));
    case "lower":
      return value.toLowerCase();
    case "upper":
      return value.toUpperCase();
    case "title":
      return value.replace(/(^|\s)(\S)/gu, (_match, space: string, first: string) => space + first.toUpperCase());
    case "initials":
      return words(value)
        .map((word) => Array.from(word)[0])
        .join("")
        .toUpperCase();
  }
}

function transformPattern(transform: RegexTransform): RegExp | null {
  if (!REGEX_FLAGS.test(transform.flags) || hasNestedQuantifier(transform.source)) return null;
  try {
    return new RegExp(transform.source, transform.flags);
  } catch {
    return null;
  }
}

export function validRegexTransform(transform: RegexTransform): boolean {
  return transformPattern(transform) !== null;
}

type Groups = readonly (string | undefined)[];

function caseChange(value: string, change: string): string {
  if (!value) return "";
  switch (change) {
    case "upcase":
      return value.toLocaleUpperCase();
    case "downcase":
      return value.toLocaleLowerCase();
    case "capitalize":
      return value[0].toLocaleUpperCase() + value.slice(1);
    case "camelcase":
      return joinedCase(value, (word) => word.charAt(0).toLowerCase() + word.slice(1));
    case "pascalcase":
      return joinedCase(value, capitalize);
    case "kebabcase":
      return kebabCase(value);
    case "snakecase":
      return value
        .replace(/(\p{Ll})(\p{Lu})/gu, "$1_$2")
        .replace(/[\s-]+/gu, "_")
        .toLowerCase();
    default:
      return value;
  }
}

function unescape(text: string): string {
  return text.replace(/\\(.)/gu, "$1");
}

function unescapedColon(text: string): number {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\\") index += 1;
    else if (text[index] === ":") return index;
  }
  return -1;
}

function ifElse(value: string, rest: string): string {
  const colon = unescapedColon(rest);
  if (colon < 0) return value ? unescape(rest) : "";
  return unescape(value ? rest.slice(0, colon) : rest.slice(colon + 1));
}

function conditional(value: string, raw: string): string {
  const rest = raw.slice(1);
  switch (raw[0]) {
    case "/":
      return caseChange(value, unescape(rest));
    case "+":
      return value ? unescape(rest) : "";
    case "?":
      return ifElse(value, rest);
    case "-":
      return value || unescape(rest);
    default:
      return value || unescape(raw);
  }
}

const FORMAT_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t" };

function expandFormat(format: string, groups: Groups): string {
  let out = "";
  let index = 0;
  while (index < format.length) {
    const char = format[index];
    if (char === "\\" && index + 1 < format.length) {
      const next = format[index + 1];
      out += FORMAT_ESCAPES[next] ?? next;
      index += 2;
      continue;
    }
    if (char === "$") {
      const bare = /^\$(\d+)/u.exec(format.slice(index));
      if (bare) {
        out += groups[Number(bare[1])] ?? "";
        index += bare[0].length;
        continue;
      }
      const braced = /^\$\{(\d+)(?::((?:\\[\s\S]|[^}\\])*))?\}/u.exec(format.slice(index));
      if (braced) {
        const value = groups[Number(braced[1])] ?? "";
        out += braced[2] === undefined ? value : conditional(value, braced[2]);
        index += braced[0].length;
        continue;
      }
    }
    out += char;
    index += 1;
  }
  return out;
}

function elseValue(body: string): string {
  if (body.startsWith("/") || body.startsWith("+")) return "";
  if (body.startsWith("?")) {
    const colon = unescapedColon(body.slice(1));
    return colon < 0 ? "" : body.slice(colon + 2);
  }
  return body.startsWith("-") ? body.slice(1) : body;
}

function hasElseBranch(format: string): boolean {
  const opener = /\$\{\d+:/gu;
  for (let open = opener.exec(format); open; open = opener.exec(format)) {
    const start = opener.lastIndex;
    let end = start;
    while (end < format.length && format[end] !== "}") end += format[end] === "\\" ? 2 : 1;
    if (end >= format.length) return false;
    if (elseValue(format.slice(start, end))) return true;
    opener.lastIndex = end + 1;
  }
  return false;
}

export function applyRegexTransform(value: string, transform: RegexTransform): string {
  const pattern = transformPattern(transform);
  if (!pattern) return value;
  let matched = false;
  const result = value.replace(pattern, (...args: unknown[]) => {
    matched = true;
    const tail = typeof args.at(-1) === "object" ? 3 : 2;
    return expandFormat(transform.format, args.slice(0, args.length - tail) as Groups);
  });
  return matched || !hasElseBranch(transform.format) ? result : expandFormat(transform.format, []);
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DATE_TOKEN = /\[([^[\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|mm|ss/gu;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDate(now: Date, format: string): string {
  return format.replace(DATE_TOKEN, (token, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case "YYYY":
        return String(now.getFullYear());
      case "YY":
        return pad(now.getFullYear() % 100);
      case "MMMM":
        return MONTHS[now.getMonth()];
      case "MMM":
        return MONTHS[now.getMonth()].slice(0, 3);
      case "MM":
        return pad(now.getMonth() + 1);
      case "M":
        return String(now.getMonth() + 1);
      case "DD":
        return pad(now.getDate());
      case "D":
        return String(now.getDate());
      case "dddd":
        return DAYS[now.getDay()];
      case "ddd":
        return DAYS[now.getDay()].slice(0, 3);
      case "HH":
        return pad(now.getHours());
      case "mm":
        return pad(now.getMinutes());
      default:
        return pad(now.getSeconds());
    }
  });
}

export function mirrorText(source: string, mirror: { helper?: Helper; regex?: RegexTransform }): string {
  if (mirror.helper) return applyHelper(mirror.helper, source);
  if (mirror.regex) return applyRegexTransform(source, mirror.regex);
  return source;
}
