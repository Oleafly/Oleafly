import { language, StreamLanguage, syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec, RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { NodeProp, type SyntaxNode, type SyntaxNodeRef } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { bibtexStreamLanguage } from "./bibtex";
import { bibtexEntryEnd, bibtexEntryHead } from "./bibtex-entries";
import { bibtexEntryClose } from "./bibtex-folding";
import { BracketPairs, UNPAIRED } from "./bracket-pairs";
import { editorColor } from "./color-roles";
import { embeddedBibtexAt, embeddedBibtexIn, PASTED_ENTRY_STOP, pastedBibtexEntry } from "./embedded-bibtex";
import { inLatexIgnoredRegion, latexIgnoredRangesField, scanLatexBrackets } from "./latex-lexical";
import { visualModeActive } from "./visual/facets";

const MARGIN = 30_000;
const BRACKETS = "{}[]()";
const ENTRY_LINE = /^[ \t]*@[a-z]/gim;
const TYPST_BRACKETS: Readonly<Record<string, string>> = {
  LeftBrace: "{",
  RightBrace: "}",
  LeftBracket: "[",
  RightBracket: "]",
  LeftParen: "(",
  RightParen: ")",
};
const CLOSING_NODE: Readonly<Record<string, string>> = {
  "{": "}",
  "[": "]",
  "(": ")",
  LeftBrace: "RightBrace",
  LeftBracket: "RightBracket",
  LeftParen: "RightParen",
};

const literal = tagHighlighter([{ tag: [t.comment, t.string, t.regexp, t.escape, t.url], class: "literal" }]);

type ReadBrackets = (state: EditorState, from: number, to: number, pairs: BracketPairs) => void;

const readBibtex: ReadBrackets = (state, from, to, pairs) => {
  const text = state.sliceDoc(from, to);
  let at = 0;
  while (at < text.length) {
    const head = bibtexEntryHead(text, at);
    if (head) {
      if (head.type === "comment") {
        const { end, complete } = bibtexEntryEnd(text, head);
        at = complete ? end + 1 : end;
        if (complete && bibtexEntryHead(text, at)) continue;
      } else {
        let ended = at;
        let wasComplete = false;
        pairs.apart(() => {
          pairs.visit(text[head.bodyFrom - 1], from + head.bodyFrom - 1);
          const { end, complete } = bibtexEntryEnd(text, head, (bracket, index) => pairs.visit(bracket, from + index));
          if (complete) pairs.visit(head.close, from + end);
          ended = complete ? end + 1 : end;
          wasComplete = complete;
        });
        at = ended;
        if (wasComplete && bibtexEntryHead(text, at)) continue;
      }
    }
    const newline = text.indexOf("\n", at);
    at = newline < 0 ? text.length : newline + 1;
  }
};

function bibtexRegions(state: EditorState, from: number, to: number): { from: number; to: number }[] {
  const regions = embeddedBibtexIn(state)
    .filter((region) => region.from < to && region.to > from && !inLatexIgnoredRegion(state, region.from))
    .map((region) => ({ from: Math.max(from, region.from), to: Math.min(to, region.to) }));
  for (const { index } of state.sliceDoc(from, to).matchAll(ENTRY_LINE)) {
    const line = state.doc.lineAt(from + index);
    if (!pastedBibtexEntry(line.text)) continue;
    if (embeddedBibtexAt(state, line.from) || inLatexIgnoredRegion(state, line.from)) continue;
    const close = bibtexEntryClose(state, line.from, line.to, { stop: PASTED_ENTRY_STOP });
    if (close !== null) regions.push({ from: line.from, to: close + 1 });
  }
  return regions.sort((a, b) => a.from - b.from);
}

const readLatex: ReadBrackets = (state, from, to, pairs) => {
  let at = from;
  for (const region of bibtexRegions(state, from, to)) {
    scanLatexBrackets(state, at, region.from, pairs.visit);
    readBibtex(state, region.from, region.to, pairs);
    at = region.to;
  }
  scanLatexBrackets(state, at, to, pairs.visit);
};

const readTokens: ReadBrackets = (state, from, to, pairs) => {
  const text = state.sliceDoc(from, to);
  let at = from;
  const readCode = (end: number) => {
    for (; at < end; at += 1) if (BRACKETS.includes(text[at - from])) pairs.visit(text[at - from], at);
  };
  highlightTree(
    syntaxTree(state),
    literal,
    (start, end) => {
      readCode(start);
      at = end;
    },
    from,
    to,
  );
  readCode(to);
};

function bracketOf(name: string): string | undefined {
  return name.length === 1 && BRACKETS.includes(name) ? name : TYPST_BRACKETS[name];
}

function closingNode(node: SyntaxNode): SyntaxNode | null {
  const name = CLOSING_NODE[node.firstChild?.name ?? ""];
  if (!name) return null;
  return node.lastChild?.name === name ? node.lastChild : node.getChild(name);
}

const readTree: ReadBrackets = (state, from, to, pairs) => {
  const outer = ({ node }: SyntaxNodeRef, side: "opening" | "closing") => {
    const opening = node.firstChild;
    const closing = closingNode(node);
    if (!opening || !closing || opening.from >= to || closing.to <= from) return;
    const edge = side === "opening" ? opening : closing;
    if (edge.from < from || edge.to > to) pairs.visit(bracketOf(edge.name) as string, edge.from);
  };
  syntaxTree(state).iterate({
    from,
    to,
    enter(ref) {
      const bracket = bracketOf(ref.name);
      if (bracket) {
        if (ref.from >= from && ref.to <= to) pairs.visit(bracket, ref.from);
        return;
      }
      if (ref.from < from) outer(ref, "opening");
      for (const range of ref.tree?.prop(NodeProp.mounted)?.overlay ?? []) {
        const start = Math.max(from, ref.from + range.from);
        const end = Math.min(to, ref.from + range.to);
        if (start < end) pairs.apart(() => readTokens(state, start, end, pairs));
      }
    },
    leave(ref) {
      if (ref.to > to && !bracketOf(ref.name)) outer(ref, "closing");
    },
  });
};

function bracketReader(state: EditorState): ReadBrackets | null {
  if (state.facet(visualModeActive)) return null;
  if (state.field(latexIgnoredRangesField, false)) return readLatex;
  const current = state.facet(language);
  if (current === bibtexStreamLanguage) return readBibtex;
  if (current instanceof StreamLanguage) return readTokens;
  return current && readTree;
}

interface BracketScan {
  readonly read: ReadBrackets | null;
  readonly from: number;
  readonly to: number;
  readonly positions: readonly number[];
  readonly levels: readonly number[];
}

export function bracketsAround(state: EditorState, near: { from: number; to: number }): BracketScan {
  const read = bracketReader(state);
  const from = state.doc.lineAt(Math.max(0, near.from - MARGIN)).from;
  const to = state.doc.lineAt(Math.min(state.doc.length, near.to + MARGIN)).to;
  const pairs = new BracketPairs();
  read?.(state, from, to, pairs);
  return { read, from, to, positions: pairs.positions, levels: pairs.levels() };
}

function reaches(scan: BracketScan, state: EditorState, near: { from: number; to: number }): boolean {
  return (
    (scan.from === 0 || near.from - scan.from >= MARGIN / 2) &&
    (scan.to === state.doc.length || scan.to - near.to >= MARGIN / 2)
  );
}

const marks = [1, 2, 3].map((level) => Decoration.mark({ class: `cm-bracket-${level}` }));

function coloredBrackets(view: EditorView, { positions, levels }: BracketScan): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let index = 0;
  for (const { from, to } of view.visibleRanges) {
    while (positions[index] < from) index += 1;
    for (; positions[index] < to; index += 1) {
      const level = levels[index];
      if (level !== UNPAIRED) builder.add(positions[index], positions[index] + 1, marks[level % marks.length]);
    }
  }
  return builder.finish();
}

class BracketColors {
  decorations: DecorationSet;
  private scan: BracketScan;

  constructor(view: EditorView) {
    this.scan = bracketsAround(view.state, view.viewport);
    this.decorations = coloredBrackets(view, this.scan);
  }

  update({ view, state, startState, docChanged, viewportChanged }: ViewUpdate) {
    const nextReader = bracketReader(state);
    const treeUsed = nextReader === readTree || nextReader === readTokens;
    const tree = syntaxTree(state);
    const before = syntaxTree(startState);
    const treeChangedInWindow =
      treeUsed &&
      tree !== before &&
      !(before.length >= this.scan.to && tree.length > before.length);
    const stale =
      docChanged ||
      nextReader !== this.scan.read ||
      treeChangedInWindow ||
      !reaches(this.scan, state, view.viewport);
    if (stale) this.scan = bracketsAround(state, view.viewport);
    if (stale || viewportChanged) this.decorations = coloredBrackets(view, this.scan);
  }
}

const theme = EditorView.baseTheme({
  ".cm-bracket-1": { color: `var(--cm-theme-bracket-1, ${editorColor("name")})` },
  ".cm-bracket-2": { color: `var(--cm-theme-bracket-2, ${editorColor("symbol")})` },
  ".cm-bracket-3": { color: `var(--cm-theme-bracket-3, ${editorColor("value")})` },
});

export const bracketColors: Extension = [
  Prec.highest(ViewPlugin.fromClass(BracketColors, { decorations: (plugin) => plugin.decorations })),
  theme,
];
