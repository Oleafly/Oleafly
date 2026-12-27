import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { type ChangeSpec, EditorSelection, type EditorState, type TransactionSpec } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { latexMaskedSlice } from "./latex-lexical";
import { typstHeadings } from "./typst-structure";

export type SectionLanguage = "latex" | "typst" | "markdown";
export type SectionAction = "up" | "down" | "promote" | "demote";
export type SectionProblem = "none" | "edge" | "highest" | "deepest";

export interface DocumentSection {
  readonly from: number;
  readonly blockFrom: number;
  readonly markFrom: number;
  readonly markTo: number;
  readonly level: number;
}

export interface SectionHost {
  readonly language: SectionLanguage;
  readonly chapters: boolean;
}

type SectionHostReader = (view: EditorView) => SectionHost | null;

const LATEX_LEVELS = ["part", "chapter", "section", "subsection", "subsubsection", "paragraph", "subparagraph"] as const;
const LATEX_HEADING = /\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?![A-Za-z@])\*?[ \t]*(?=[[{])/gu;
const LATEX_BLOCK_END = /^[ \t]*\\(?:end[ \t]*\{document\}|appendix\b|backmatter\b|bibliography(?:style)?[ \t]*\{|printbibliography\b|printindex\b)/gmu;
const PARSE_MS = 500;
const HEADING_LEVELS = 6;

let readHost: SectionHostReader = () => null;

export function setSectionHost(reader: SectionHostReader): void {
  readHost = reader;
}

export function sectionLanguage(view: EditorView): SectionLanguage | null {
  return readHost(view)?.language ?? null;
}

function commentsAbove(state: EditorState, from: number): number {
  let line = state.doc.lineAt(from);
  if (state.sliceDoc(line.from, from).trim() !== "") return from;
  while (line.number > 1) {
    const above = state.doc.line(line.number - 1);
    if (!/^[ \t]*%(?![ \t]*!)/u.test(above.text)) break;
    line = above;
  }
  return line.from;
}

function lineStart(state: EditorState, from: number): number {
  const line = state.doc.lineAt(from);
  return state.sliceDoc(line.from, from).trim() === "" ? line.from : from;
}

function latexSections(state: EditorState, text: string): DocumentSection[] {
  return Array.from(text.matchAll(LATEX_HEADING), (match) => ({
    from: match.index,
    blockFrom: commentsAbove(state, match.index),
    markFrom: match.index + 1,
    markTo: match.index + 1 + match[1].length,
    level: LATEX_LEVELS.indexOf(match[1] as (typeof LATEX_LEVELS)[number]),
  }));
}

function typstSections(state: EditorState): DocumentSection[] {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS) ?? syntaxTree(state);
  return typstHeadings(tree).map((heading) => ({
    from: heading.from,
    blockFrom: lineStart(state, heading.from),
    markFrom: heading.from,
    markTo: heading.from + heading.level,
    level: heading.level,
  }));
}

function markdownSections(state: EditorState): DocumentSection[] {
  const sections: DocumentSection[] = [];
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS) ?? syntaxTree(state);
  tree.iterate({
    enter(node) {
      const level = /^ATXHeading([1-6])$/u.exec(node.name);
      if (!level) return;
      const depth = Number(level[1]);
      sections.push({
        from: node.from,
        blockFrom: lineStart(state, node.from),
        markFrom: node.from,
        markTo: node.from + depth,
        level: depth,
      });
    },
  });
  return sections;
}

interface Structure {
  readonly sections: readonly DocumentSection[];
  readonly end: (index: number) => number;
}

function structureOf(state: EditorState, language: SectionLanguage): Structure {
  const text = language === "latex" ? latexMaskedSlice(state, 0, state.doc.length) : "";
  const sections = {
    latex: () => latexSections(state, text),
    typst: () => typstSections(state),
    markdown: () => markdownSections(state),
  }[language]();
  const stops = Array.from(text.matchAll(LATEX_BLOCK_END), (match) => match.index);
  const end = (index: number) => {
    const section = sections[index];
    const next = sections.slice(index + 1).find((candidate) => candidate.level <= section.level)?.blockFrom ?? state.doc.length;
    return Math.min(next, ...stops.filter((stop) => stop > section.from));
  };
  return { sections, end };
}

export function documentSections(state: EditorState, language: SectionLanguage): readonly DocumentSection[] {
  return structureOf(state, language).sections;
}

function sectionAt(sections: readonly DocumentSection[], pos: number): number {
  let index = sections.length - 1;
  while (index >= 0 && sections[index].blockFrom > pos) index -= 1;
  return index;
}

function splitGap(block: string): { text: string; gap: string } {
  const at = block.indexOf("\n", block.trimEnd().length);
  return at < 0 ? { text: block, gap: "" } : { text: block.slice(0, at), gap: block.slice(at) };
}

function moved(state: EditorState, structure: Structure, index: number, down: boolean, pos: number): TransactionSpec | SectionProblem {
  const { sections, end } = structure;
  const own = sections[index];
  const siblings = sections
    .map((section, at) => ({ section, at }))
    .filter(({ section, at }) => {
      if (section.level !== own.level) return false;
      const between = sections.slice(Math.min(at, index) + 1, Math.max(at, index));
      return between.every((other) => other.level >= own.level);
    });
  const place = siblings.findIndex(({ at }) => at === index);
  const other = siblings[place + (down ? 1 : -1)];
  if (!other) return "edge";
  const [first, second] = down ? [index, other.at] : [other.at, index];
  const from = sections[first].blockFrom;
  const middle = sections[second].blockFrom;
  const to = end(second);
  if (end(first) !== middle) return "edge";
  const upper = splitGap(state.sliceDoc(from, middle));
  const lower = splitGap(state.sliceDoc(middle, to));
  const insert = lower.text + upper.gap + upper.text + lower.gap;
  const ownFrom = down ? from + lower.text.length + upper.gap.length : from;
  const offset = Math.max(0, pos - own.blockFrom);
  return {
    changes: { from, to, insert },
    selection: EditorSelection.cursor(Math.min(ownFrom + offset, from + insert.length)),
    scrollIntoView: true,
    userEvent: "move.section",
  };
}

function latexNames(sections: readonly DocumentSection[], chapters: boolean): readonly string[] {
  const used = new Set(sections.map((section) => LATEX_LEVELS[section.level]));
  return LATEX_LEVELS.filter((name) => {
    if (name === "chapter") return chapters || used.has("chapter");
    return name !== "part" || used.has("part");
  });
}

function shifted(structure: Structure, index: number, step: -1 | 1, host: SectionHost): TransactionSpec | SectionProblem {
  const { sections, end } = structure;
  const to = end(index);
  const inside = sections.filter((section, at) => at >= index && section.from < to);
  const names = host.language === "latex" ? latexNames(sections, host.chapters) : [];
  const mark = host.language === "typst" ? "=" : "#";
  const changes: ChangeSpec[] = [];
  for (const section of inside) {
    const place = names.length > 0 ? names.indexOf(LATEX_LEVELS[section.level]) : section.level - 1;
    const next = place + step;
    if (next < 0) return "highest";
    if (next >= (names.length || HEADING_LEVELS)) return "deepest";
    changes.push({ from: section.markFrom, to: section.markTo, insert: names[next] ?? mark.repeat(next + 1) });
  }
  return { changes, scrollIntoView: true, userEvent: "input.section" };
}

export function sectionChange(
  state: EditorState,
  host: SectionHost,
  action: SectionAction,
  pos = state.selection.main.head,
): TransactionSpec | SectionProblem {
  const structure = structureOf(state, host.language);
  const index = sectionAt(structure.sections, pos);
  if (index < 0) return "none";
  if (action === "up" || action === "down") return moved(state, structure, index, action === "down", pos);
  return shifted(structure, index, action === "promote" ? -1 : 1, host);
}

export function changeSection(view: EditorView, action: SectionAction, pos?: number): SectionProblem | null {
  const host = readHost(view);
  if (!host || view.state.readOnly) return "none";
  const change = sectionChange(view.state, host, action, pos);
  if (typeof change === "string") return change;
  view.dispatch(change);
  return null;
}

let reportProblem: (problem: SectionProblem) => void = () => {};

export function setSectionProblemReporter(reporter: (problem: SectionProblem) => void): void {
  reportProblem = reporter;
}

function sectionCommand(action: SectionAction): Command {
  return (view) => {
    if (!readHost(view)) return false;
    const problem = changeSection(view, action);
    if (problem) reportProblem(problem);
    return true;
  };
}

export const moveSectionUp = sectionCommand("up");
export const moveSectionDown = sectionCommand("down");
export const promoteSection = sectionCommand("promote");
export const demoteSection = sectionCommand("demote");
