import { firstStrongDirection, hasRtlText, type TextDirection } from "@oleafly/latex/text-direction";
import { latexBalancedGroupEnd, latexInlineVerbatimSpan } from "./latex-lexical";
import { typstAutolinkEnd, typstIdentifierEnd, typstRawEnd, typstReferenceEnd } from "./typst-syntax";

export type MarkupSyntax = "latex" | "typst" | "markdown";

export interface MarkupSpan {
  from: number;
  to: number;
}

type SpanEnd = (text: string, at: number) => number | null;

const SCAN_LIMIT = 8_192;
const COMMAND_NAME = /\\[a-zA-Z@]+\*?/y;
const TYPST_LABEL = /<[\p{L}\p{N}_:.-]+>/uy;
const HTML_TAG = /<[a-zA-Z/!][^>]*>/y;
const CITATION_KEY = /@[\w:.#$%&+?/-]*\w/y;
const REFERENCE_BRACKET = /\[(?:-?@|\^)/y;

const LATEX_GROUPS: Readonly<Record<string, string>> = { "[": "]", "{": "}" };
const CALL_GROUPS: Readonly<Record<string, string>> = { ...LATEX_GROUPS, "(": ")" };

function matchEnd(pattern: RegExp, text: string, at: number): number | null {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : null;
}

function ltrGroupsEnd(text: string, at: number, groups: Readonly<Record<string, string>>): number {
  let end = at;
  for (;;) {
    const closing = groups[text[end]];
    const next = closing ? latexBalancedGroupEnd(text, end, text[end], closing) : null;
    if (next === null || hasRtlText(text.slice(end, next))) return end;
    end = next;
  }
}

function closingEnd(text: string, closing: string, from: number): number | null {
  for (let at = text.indexOf(closing, from); at >= 0; at = text.indexOf(closing, at + 1)) {
    if (text[at - 1] !== "\\" || closing.startsWith("\\")) return at + closing.length;
  }
  return null;
}

function dollarMathEnd(text: string, at: number): number | null {
  const width = text[at + 1] === "$" ? 2 : 1;
  const end = closingEnd(text, "$".repeat(width), at + width);
  if (end === null) return width === 2 ? at + 2 : null;
  const body = text.slice(at + width, end - width);
  return hasRtlText(body) && !/[\\"]/.test(body) ? null : end;
}

function latexCommandEnd(text: string, at: number): number {
  const next = text[at + 1];
  if (next === "(" || next === "[") {
    return closingEnd(text, next === "(" ? String.raw`\)` : String.raw`\]`, at + 2) ?? at + 2;
  }
  const verbatim = latexInlineVerbatimSpan(text, at);
  if (verbatim) return verbatim.to;
  return ltrGroupsEnd(text, matchEnd(COMMAND_NAME, text, at) ?? Math.min(at + 2, text.length), LATEX_GROUPS);
}

function typstExpressionEnd(text: string, at: number): number | null {
  let end = ltrGroupsEnd(text, typstIdentifierEnd(text, at + 1), CALL_GROUPS);
  while (text[end] === ".") {
    const field = typstIdentifierEnd(text, end + 1);
    if (field === end + 1) break;
    end = ltrGroupsEnd(text, field, CALL_GROUPS);
  }
  return end === at + 1 || hasRtlText(text.slice(at, end)) ? null : end;
}

function typstReferenceSpanEnd(text: string, at: number): number | null {
  const end = typstReferenceEnd(text, at + 1);
  return end === at + 1 || hasRtlText(text.slice(at, end)) ? null : end;
}

function codeSpanEnd(text: string, at: number): number | null {
  let width = 1;
  while (text[at + width] === "`") width += 1;
  return closingEnd(text, "`".repeat(width), at + width);
}

function linkTargetEnd(text: string, at: number): number | null {
  return text[at - 1] === "]" ? ltrGroupsEnd(text, at, CALL_GROUPS) : null;
}

function bracketReferenceEnd(text: string, at: number): number | null {
  return matchEnd(REFERENCE_BRACKET, text, at) === null ? null : ltrGroupsEnd(text, at, CALL_GROUPS);
}

const SPAN_ENDS: Readonly<Record<MarkupSyntax, Readonly<Record<string, SpanEnd>>>> = {
  latex: { "\\": latexCommandEnd, $: dollarMathEnd },
  typst: {
    "#": typstExpressionEnd,
    $: dollarMathEnd,
    "`": typstRawEnd,
    "@": typstReferenceSpanEnd,
    "<": (text, at) => matchEnd(TYPST_LABEL, text, at),
    "\\": (text, at) => Math.min(at + 2, text.length),
    h: typstAutolinkEnd,
  },
  markdown: {
    "`": codeSpanEnd,
    $: dollarMathEnd,
    "\\": latexCommandEnd,
    "<": (text, at) => matchEnd(HTML_TAG, text, at),
    "@": (text, at) => matchEnd(CITATION_KEY, text, at),
    "[": bracketReferenceEnd,
    "(": linkTargetEnd,
    "{": (text, at) => ltrGroupsEnd(text, at, LATEX_GROUPS),
    h: typstAutolinkEnd,
  },
};

export function markupSpans(line: string, syntax: MarkupSyntax): MarkupSpan[] {
  const text = line.slice(0, SCAN_LIMIT);
  const ends = SPAN_ENDS[syntax];
  const spans: MarkupSpan[] = [];
  let at = 0;
  while (at < text.length) {
    const end = ends[text[at]]?.(text, at) ?? at;
    if (end <= at) {
      at += 1;
      continue;
    }
    const last = spans.at(-1);
    if (last?.to === at) last.to = end;
    else spans.push({ from: at, to: end });
    at = end;
  }
  return spans;
}

export function proseDirection(line: string, spans: readonly MarkupSpan[]): TextDirection | null {
  let at = 0;
  for (const span of spans) {
    const direction = firstStrongDirection(line.slice(at, span.from));
    if (direction) return direction;
    at = span.to;
  }
  return firstStrongDirection(line.slice(at));
}
