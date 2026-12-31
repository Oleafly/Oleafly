import { codeFolding, foldService } from "@codemirror/language";
import type { EditorState, Line } from "@codemirror/state";
import { bibtexEntryFold } from "./bibtex-folding";
import { embeddedBibtexAt, PASTED_ENTRY_STOP, pastedBibtexEntry } from "./embedded-bibtex";
import { PARAGRAPH_BREAK, scanLatexBrackets } from "./latex-lexical";
import { escapeRegExp } from "./regexp";
import { visualModeActive } from "./visual/facets";

const SECTION_LEVEL: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
};
const SECTION_RE = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*[[{]/;

const WINDOW = 200_000;
const FIRST_CHUNK = 2_000;
const DOCUMENT_EDGE = /\\(?:begin|end)\s*\{document\}/;
const OPTIONS_OWNER = /(\\[\p{L}@]+\*?|[}\]])[ \t]*$/u;
const DELIMITER_SIZE = /^\\(?:left|right|middle|[bB]igg?[lrm]?)\*?$/;
const BLANK_OR_COMMENT = /^\s*(?:%.*)?$/;

interface FoldRange {
  from: number;
  to: number;
}

function openEnvironment(text: string): string | null {
  const open: string[] = [];
  for (const [, edge, name] of text.matchAll(/\\(begin|end)\{([^}]*)\}/g)) {
    if (edge === "begin") open.push(name);
    else if (open.at(-1) === name) open.pop();
  }
  return open[0] ?? null;
}

function environmentFoldEnd(state: EditorState, header: Line, env: string): number | null {
  if (header.number >= state.doc.lines) return null;
  const re = new RegExp(String.raw`\\(begin|end)\{${escapeRegExp(env)}\}`, "g");
  const limit = Math.min(state.doc.length, header.to + WINDOW);
  let depth = 1;
  let from = header.to + 1;
  for (const line of state.doc.iterLines(header.number + 1)) {
    if (from > limit) break;
    const to = from + line.length;
    const text = to > limit ? line.slice(0, limit - from) : line;
    re.lastIndex = 0;
    for (let match = re.exec(text); match; match = re.exec(text)) {
      depth += match[1] === "begin" ? 1 : -1;
      if (depth === 0) return to;
    }
    from = to + 1;
  }
  return null;
}

function sectionFoldEnd(
  state: EditorState,
  startNo: number,
  level: number,
): number {
  if (startNo >= state.doc.lines) return state.doc.length;
  let previousEnd = state.doc.line(startNo).to;
  for (const line of state.doc.iterLines(startNo + 1)) {
    const match = SECTION_RE.exec(line);
    if (match && SECTION_LEVEL[match[1]] <= level) return previousEnd;
    previousEnd += line.length + 1;
  }
  return state.doc.length;
}

function blockFoldEnd(state: EditorState, header: Line): number | null {
  const environment = openEnvironment(header.text);
  if (environment !== null) return environmentFoldEnd(state, header, environment);
  const section = SECTION_RE.exec(header.text);
  return section && sectionFoldEnd(state, header.number, SECTION_LEVEL[section[1]]);
}

interface OpenGroup {
  bracket: string;
  at: number;
}

function takesOptions(before: string): boolean {
  const owner = OPTIONS_OWNER.exec(before)?.[1];
  return owner !== undefined && !DELIMITER_SIZE.test(owner);
}

class GroupFold {
  readonly open: OpenGroup[] = [];
  range: FoldRange | null = null;

  constructor(
    private readonly state: EditorState,
    private readonly lineStart: number,
    private readonly lineEnd: number,
  ) {}

  visit(bracket: string, at: number): void {
    if (bracket === "{" || bracket === "[") {
      this.open.push({ bracket, at });
    } else if (bracket === "}" || bracket === PARAGRAPH_BREAK) {
      while (this.open.at(-1)?.bracket === "[") this.open.pop();
      if (bracket === "}") this.close(this.open.pop(), at);
    } else if (bracket === "]" && this.open.at(-1)?.bracket === "[") {
      this.close(this.open.pop(), at);
    }
  }

  dropLooseBrackets(): void {
    const groups = this.open.filter(
      ({ bracket, at }) => bracket === "{" || takesOptions(this.state.sliceDoc(this.lineStart, at)),
    );
    this.open.splice(0, this.open.length, ...groups);
  }

  private close(group: OpenGroup | undefined, at: number): void {
    if (!group || group.at > this.lineEnd || at <= this.lineEnd) return;
    const opensBlock = BLANK_OR_COMMENT.test(this.state.sliceDoc(group.at + 1, this.lineEnd));
    if (group.bracket === "[" && !opensBlock && this.state.sliceDoc(at + 1, at + 2) !== "{") return;
    this.range = { from: opensBlock ? group.at + 1 : this.lineEnd, to: at };
  }
}

function groupFoldRange(state: EditorState, lineStart: number, lineEnd: number): FoldRange | null {
  const fold = new GroupFold(state, lineStart, lineEnd);
  scanLatexBrackets(state, lineStart, lineEnd, (bracket, at) => {
    fold.visit(bracket, at);
    return false;
  });
  fold.dropLooseBrackets();
  const limit = Math.min(state.doc.length, lineEnd + WINDOW);
  let from = lineEnd;
  let chunk = FIRST_CHUNK;
  while (fold.open.length > 0 && from < limit) {
    const to = state.doc.lineAt(Math.min(limit, from + chunk)).to;
    const edge = state.sliceDoc(from, to).search(DOCUMENT_EDGE);
    scanLatexBrackets(state, from, edge < 0 ? to : from + edge, (bracket, at) => {
      fold.visit(bracket, at);
      return fold.open.length === 0;
    });
    if (edge >= 0) break;
    from = to;
    chunk *= 4;
  }
  return fold.range;
}

function latexFoldRange(state: EditorState, lineStart: number, lineEnd: number): FoldRange | null {
  const to = blockFoldEnd(state, state.doc.lineAt(lineStart));
  if (to !== null && to > lineEnd) return { from: lineEnd, to };
  const embedded = embeddedBibtexAt(state, lineStart);
  if (embedded) return bibtexEntryFold(state, lineStart, lineEnd, embedded);
  if (pastedBibtexEntry(state.sliceDoc(lineStart, lineEnd))) {
    return bibtexEntryFold(state, lineStart, lineEnd, { stop: PASTED_ENTRY_STOP });
  }
  return state.facet(visualModeActive) ? null : groupFoldRange(state, lineStart, lineEnd);
}

export function latexFolding() {
  return [codeFolding(), foldService.of(latexFoldRange)];
}
