import type { EditorState, Text } from "@codemirror/state";
import { isBackslashEscaped } from "@oleafly/latex";
import {
  closedLatexIgnoredRanges,
  latexIgnoredRangesIn,
  type LatexIgnoredRange,
  verbatimBody,
} from "./latex-lexical";
import type { MarkupSyntax } from "./markup-direction";
import type { StructureSource } from "./structure-reader";
import { typstTools } from "./typst";

export interface StickyScope {
  line: number;
  endLine: number;
}

export interface StructureBlock {
  readonly name: string;
  readonly from: number;
  readonly end: number | null;
  readonly to: number;
}

interface LatexStructure {
  readonly scopes: StickyScope[];
  readonly blocks: readonly StructureBlock[];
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
  from: number;
  env: string;
  firstHeading: number | null;
}

function ignoredSpans(
  doc: Text,
  ignored: readonly LatexIgnoredRange[] | undefined,
  comments: StructureBlock[],
): MaskedSpan[] {
  const spans: MaskedSpan[] = [];
  for (const range of closedLatexIgnoredRanges(doc, ignored)) {
    const { from, to, kind, complete } = range;
    const body = complete ? verbatimBody(doc, range) : null;
    const isComment = body?.name === "comment";
    if (isComment && doc.lineAt(from).to < to) comments.push({ name: body.name, from, end: body.to, to });
    const hidden = body && !isComment ? body : range;
    spans.push({ from: hidden.from, to: hidden.to, placeholder: kind === "inline-verbatim" ? "_" : " " });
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
      out += text.slice(pos, clipFrom) + span.placeholder.repeat(clipTo - clipFrom);
      pos = clipTo;
    }
    if (span.to <= lineTo) cursor.index = i + 1;
  }
  return out + text.slice(pos);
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

class LatexScan {
  readonly scopes: StickyScope[] = [];
  readonly blocks: StructureBlock[] = [];
  private readonly headings: OpenHeading[] = [];
  private readonly environments: OpenEnvironment[] = [];

  constructor(private readonly doc: Text) {}

  readLine(line: string, number: number, lineFrom: number): void {
    if (!line.includes("\\") || MACRO_DEF_RE.test(line)) return;
    STRUCTURE_TOKEN_RE.lastIndex = 0;
    let braceDepth = 0;
    let scanned = 0;
    for (let match = STRUCTURE_TOKEN_RE.exec(line); match; match = STRUCTURE_TOKEN_RE.exec(line)) {
      braceDepth = advanceBraceDepth(line, scanned, match.index, braceDepth);
      scanned = match.index;
      if (!isBackslashEscaped(line, match.index)) this.readToken(match, braceDepth, number, lineFrom + match.index);
    }
  }

  finish(): LatexStructure {
    this.closeAll(this.doc.lines);
    this.scopes.sort((a, b) => a.line - b.line || b.endLine - a.endLine);
    this.blocks.sort((a, b) => a.from - b.from);
    return this;
  }

  private readToken(token: RegExpExecArray, braceDepth: number, line: number, from: number): void {
    if (token[3] !== undefined) {
      if (braceDepth === 0) this.openHeading(SECTION_LEVEL[token[3]], line);
      return;
    }
    const env = token[2].trim();
    if (env.length === 0) return;
    if (IGNORED_ENVS.has(env.replace(/\*$/, ""))) this.crossDocumentBoundary(token[1], line);
    else if (token[1] === "begin") this.environments.push({ line, from, env, firstHeading: null });
    else this.closeEnvironment(env, line, from, from + token[0].length);
  }

  private scope(line: number, endLine: number): void {
    if (endLine > line) this.scopes.push({ line, endLine });
  }

  private openHeading(level: number, line: number): void {
    let top = this.headings.at(-1);
    while (top && top.level >= level) {
      this.scope(top.line, line - 1);
      this.headings.pop();
      top = this.headings.at(-1);
    }
    for (const environment of this.environments) environment.firstHeading ??= line;
    this.headings.push({ line, level });
  }

  private closeEnvironment(env: string, line: number, end: number, to: number): void {
    const index = this.environments.map((environment) => environment.env).lastIndexOf(env);
    if (index < 0) return;
    const [opened, ...unmatched] = this.environments.splice(index);
    for (const inner of unmatched.reverse()) this.scope(inner.line, this.leaveOpen(inner, line - 1));
    if (line === opened.line) return;
    this.scope(opened.line, line);
    this.blocks.push({ name: env, from: opened.from, end, to });
  }

  private leaveOpen({ line, from, env, firstHeading }: OpenEnvironment, fallbackEnd: number): number {
    const endLine = firstHeading === null ? fallbackEnd : Math.min(firstHeading - 1, fallbackEnd);
    this.blocks.push({ name: env, from, end: null, to: this.doc.line(Math.max(line, endLine)).to });
    return endLine;
  }

  private closeAll(line: number): void {
    for (const heading of this.headings) this.scope(heading.line, line);
    for (const environment of this.environments) this.scope(environment.line, this.leaveOpen(environment, line));
  }

  private crossDocumentBoundary(kind: string, line: number): void {
    if (kind === "end") this.closeAll(line);
    else for (const environment of this.environments) this.leaveOpen(environment, line - 1);
    this.headings.length = 0;
    this.environments.length = 0;
  }
}

export function latexStructure(doc: Text, ignored?: readonly LatexIgnoredRange[]): LatexStructure {
  const scan = new LatexScan(doc);
  if (doc.lines > STICKY_MAX_LINES) return scan;
  const spans = ignoredSpans(doc, ignored, scan.blocks);
  const cursor = { index: 0 };
  let number = 0;
  let lineFrom = 0;
  for (const text of doc.iterLines()) {
    number += 1;
    scan.readLine(maskLine(text, lineFrom, spans, cursor), number, lineFrom);
    lineFrom += text.length + 1;
  }
  return scan.finish();
}

export function stickyScopes(doc: Text, ignored?: readonly LatexIgnoredRange[]): StickyScope[] {
  return latexStructure(doc, ignored).scopes;
}

const structures = new WeakMap<Text, LatexStructure>();

function latexStructureIn(state: EditorState): LatexStructure {
  const known = structures.get(state.doc);
  if (known) return known;
  const structure = latexStructure(state.doc, latexIgnoredRangesIn(state));
  structures.set(state.doc, structure);
  return structure;
}

export function latexBlocks(state: EditorState): readonly StructureBlock[] {
  return latexStructureIn(state).blocks;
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

export interface StickySource extends StructureSource<StickyScope[]> {
  syntax: MarkupSyntax;
}

export const latexStickySource: StickySource = {
  syntax: "latex",
  read: (state) => latexStructureIn(state).scopes,
};

export const typstStickySource: StickySource = {
  syntax: "typst",
  read: (state) => typstTools()?.typstStickyScopes(state) ?? [],
  followsTree: true,
};
