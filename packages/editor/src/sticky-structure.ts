import type { EditorState, Text } from "@codemirror/state";
import { isBackslashEscaped } from "@oleafly/latex";
import {
  closedLatexIgnoredRanges,
  latexIgnoredRangesIn,
  type LatexIgnoredRange,
} from "./latex-lexical";
import type { MarkupSyntax } from "./markup-direction";
import { typstTools } from "./typst";

export interface StickyScope {
  line: number;
  endLine: number;
}

const SECTION_LEVEL: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
};
const MACRO_DEF_RE =
  /^\s*\\(?:(?:re)?new(?:command|environment)|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)Document(?:Command|Environment)|[egx]?def(?![a-zA-Z@]))/;
const STRUCTURE_TOKEN_RE =
  /\\(?:(begin|end)\s*\{([^{}]*)\}|(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?=[[{]))/g;

const IGNORED_ENVS = new Set(["document"]);

export const STICKY_MAX_LINES = 50_000;

interface MaskedSpan {
  from: number;
  to: number;
  placeholder: string;
}

interface OpenHeading {
  line: number;
  level: number;
}

interface OpenEnvironment {
  line: number;
  env: string;
  firstHeading: number | null;
}

type CloseLine = (line: number, endLine: number) => void;
type CloseUnmatched = (entry: OpenEnvironment, fallbackEnd: number) => void;

function verbatimEnvName(doc: Text, from: number, openingLength: number): string {
  const opening = doc.sliceString(from, from + openingLength);
  const openBrace = opening.indexOf("{");
  return openBrace >= 0 && opening.endsWith("}") ? opening.slice(openBrace + 1, -1) : "";
}

function ignoredSpans(
  doc: Text,
  ignored?: readonly LatexIgnoredRange[],
): MaskedSpan[] {
  const spans: MaskedSpan[] = [];
  for (const range of closedLatexIgnoredRanges(doc, ignored)) {
    if (range.kind === "inline-verbatim") {
      spans.push({ from: range.from, to: range.to, placeholder: "_" });
      continue;
    }
    if (
      range.kind === "verbatim-environment" &&
      range.complete &&
      range.openingLength !== undefined
    ) {
      const envName = verbatimEnvName(doc, range.from, range.openingLength);
      if (envName !== "" && envName !== "comment") {
        const bodyFrom = range.from + range.openingLength;
        const bodyTo = range.to - (6 + envName.length);
        if (bodyTo > bodyFrom) spans.push({ from: bodyFrom, to: bodyTo, placeholder: " " });
        continue;
      }
    }
    spans.push({ from: range.from, to: range.to, placeholder: " " });
  }
  return spans;
}

function maskLine(
  text: string,
  lineFrom: number,
  spans: readonly MaskedSpan[],
  cursor: { index: number },
): string {
  const lineTo = lineFrom + text.length;
  while (cursor.index < spans.length && spans[cursor.index].to <= lineFrom) {
    cursor.index += 1;
  }
  if (cursor.index >= spans.length || spans[cursor.index].from >= lineTo) {
    return text;
  }
  let out = "";
  let pos = 0;
  for (let i = cursor.index; i < spans.length && spans[i].from < lineTo; i += 1) {
    const span = spans[i];
    const clipFrom = Math.max(span.from, lineFrom) - lineFrom;
    const clipTo = Math.min(span.to, lineTo) - lineFrom;
    if (clipTo > clipFrom) {
      out += text.slice(pos, clipFrom) + span.placeholder;
      pos = clipTo;
    }
    if (span.to <= lineTo) cursor.index = i + 1;
  }
  return out + text.slice(pos);
}

function closeEnvironmentScope(
  open: OpenEnvironment[],
  env: string,
  lineNumber: number,
  close: CloseLine,
  closeUnmatched: CloseUnmatched,
): void {
  for (let i = open.length - 1; i >= 0; i--) {
    if (open[i].env !== env) continue;
    for (let j = open.length - 1; j > i; j--) closeUnmatched(open[j], lineNumber - 1);
    close(open[i].line, lineNumber);
    open.length = i;
    break;
  }
}

function closeHeadingScopes(
  openHeadings: OpenHeading[],
  openEnvs: OpenEnvironment[],
  level: number,
  lineNumber: number,
  close: CloseLine,
): void {
  let top = openHeadings.at(-1);
  while (top && top.level >= level) {
    close(openHeadings.pop()!.line, lineNumber - 1);
    top = openHeadings.at(-1);
  }
  for (const env of openEnvs) {
    if (env.firstHeading === null) env.firstHeading = lineNumber;
  }
}

function advanceBraceDepth(line: string, from: number, to: number, depth: number): number {
  let next = depth;
  for (let i = from; i < to; i += 1) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < to) {
      i += 1;
      continue;
    }
    if (ch === "{") next += 1;
    else if (ch === "}" && next > 0) next -= 1;
  }
  return next;
}

function applyDocumentBoundary(
  kind: string,
  lineNumber: number,
  openHeadings: OpenHeading[],
  openEnvs: OpenEnvironment[],
  close: CloseLine,
  closeUnmatched: CloseUnmatched,
): void {
  if (kind === "end") {
    for (let i = openHeadings.length - 1; i >= 0; i--) close(openHeadings[i].line, lineNumber);
    for (let i = openEnvs.length - 1; i >= 0; i--) closeUnmatched(openEnvs[i], lineNumber);
  }
  openHeadings.length = 0;
  openEnvs.length = 0;
}

function applyLineTokens(
  line: string,
  lineNumber: number,
  openHeadings: OpenHeading[],
  openEnvs: OpenEnvironment[],
  close: CloseLine,
  closeUnmatched: CloseUnmatched,
): void {
  if (MACRO_DEF_RE.test(line)) return;
  STRUCTURE_TOKEN_RE.lastIndex = 0;
  let braceDepth = 0;
  let scanned = 0;
  for (let match = STRUCTURE_TOKEN_RE.exec(line); match; match = STRUCTURE_TOKEN_RE.exec(line)) {
    braceDepth = advanceBraceDepth(line, scanned, match.index, braceDepth);
    scanned = match.index;
    if (isBackslashEscaped(line, match.index)) continue;
    if (match[3] !== undefined) {
      if (braceDepth !== 0) continue;
      const level = SECTION_LEVEL[match[3]];
      closeHeadingScopes(openHeadings, openEnvs, level, lineNumber, close);
      openHeadings.push({ line: lineNumber, level });
      continue;
    }
    const env = match[2].trim();
    if (env.length === 0) continue;
    if (IGNORED_ENVS.has(env.replace(/\*$/, ""))) {
      applyDocumentBoundary(match[1], lineNumber, openHeadings, openEnvs, close, closeUnmatched);
      continue;
    }
    if (match[1] === "begin") {
      openEnvs.push({ line: lineNumber, env, firstHeading: null });
    } else {
      closeEnvironmentScope(openEnvs, env, lineNumber, close, closeUnmatched);
    }
  }
}

export function stickyScopes(
  doc: Text,
  ignored?: readonly LatexIgnoredRange[],
): StickyScope[] {
  if (doc.lines > STICKY_MAX_LINES) return [];

  const spans = ignoredSpans(doc, ignored);
  const cursor = { index: 0 };
  const scopes: StickyScope[] = [];
  const openHeadings: OpenHeading[] = [];
  const openEnvs: OpenEnvironment[] = [];
  const lastLine = doc.lines;

  const close: CloseLine = (line, endLine) => {
    if (endLine > line) scopes.push({ line, endLine });
  };
  const closeUnmatched: CloseUnmatched = (entry, fallbackEnd) => {
    const endLine =
      entry.firstHeading !== null
        ? Math.min(entry.firstHeading - 1, fallbackEnd)
        : fallbackEnd;
    close(entry.line, endLine);
  };

  let lineNumber = 0;
  let lineFrom = 0;
  for (const text of doc.iterLines()) {
    lineNumber++;
    const line = maskLine(text, lineFrom, spans, cursor);
    lineFrom += text.length + 1;
    if (line.includes("\\")) {
      applyLineTokens(line, lineNumber, openHeadings, openEnvs, close, closeUnmatched);
    }
  }

  for (let i = openHeadings.length - 1; i >= 0; i--) close(openHeadings[i].line, lastLine);
  for (let i = openEnvs.length - 1; i >= 0; i--) closeUnmatched(openEnvs[i], lastLine);

  scopes.sort((a, b) => a.line - b.line || b.endLine - a.endLine);
  return scopes;
}

export function scopesAtLine(
  scopes: readonly StickyScope[],
  topLine: number,
  max: number,
): StickyScope[] {
  const containing: StickyScope[] = [];
  for (const scope of scopes) {
    if (scope.line > topLine) break;
    if (
      scope.endLine >= topLine &&
      scope.line < topLine &&
      containing.at(-1)?.line !== scope.line
    ) {
      containing.push(scope);
      if (containing.length === max) break;
    }
  }
  return containing;
}

export interface StickySource {
  syntax: MarkupSyntax;
  scopes(state: EditorState): StickyScope[];
  followsTree?: boolean;
}

export const latexStickySource: StickySource = {
  syntax: "latex",
  scopes: (state) => stickyScopes(state.doc, latexIgnoredRangesIn(state)),
};

export const typstStickySource: StickySource = {
  syntax: "typst",
  scopes: (state) => typstTools()?.typstStickyScopes(state) ?? [],
  followsTree: true,
};
