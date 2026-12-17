import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  type Line,
  Prec,
  RangeSetBuilder,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import { Decoration, type DecorationSet, Direction, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { hasRtlText, type TextDirection } from "@oleafly/latex/text-direction";
import { latexIgnoredRangesIn } from "./latex-lexical";
import { type MarkupSpan, type MarkupSyntax, markupSpans, proseDirection } from "./markup-spans";

const BLANK_LOOKBACK_LINES = 100;
const VISIBLE_WIDTH = "--cm-visible-text-width";
const MARKUP_LINE = /[\])}]|^\s*(?:`{3}|~{3}|:{3}|-{3})/;
const MATH_OPENING = /^(?:\$|\\[([])/;
const PROSE_NODES = new Set(["Markup", "TermMarkup", "ContentBlock"]);
const CODE_NODES = new Set([
  "Args",
  "BracketMath",
  "Code",
  "CodeBlock",
  "DisplayMath",
  "EquationArrayEnvironment",
  "EquationEnvironment",
  "FencedCode",
  "PandocMath",
  "ParenMath",
  "Params",
  "Raw",
  "TikzPictureEnvironment",
]);

const rtlLine = Decoration.line({ attributes: { dir: "rtl" } });
const ISOLATE_CLASS = "cm-ltr-markup";
const isolate = Decoration.mark({ class: ISOLATE_CLASS, inclusive: true, bidiIsolate: Direction.LTR });

const markupSyntax = Facet.define<MarkupSyntax, MarkupSyntax | null>({
  combine: (values) => values[0] ?? null,
});

function docHasRtl(doc: Text): boolean {
  for (const chunk of doc.iter()) if (hasRtlText(chunk)) return true;
  return false;
}

function rtlAfter(before: boolean, transaction: Transaction): boolean {
  if (!transaction.docChanged) return before;
  let inserted = false;
  let replaced = false;
  transaction.changes.iterChanges((from, to, _fromB, _toB, text) => {
    inserted ||= docHasRtl(text);
    replaced ||= from === 0 && to === transaction.startState.doc.length;
  });
  return inserted || (before && !replaced);
}

const hasRtlField = StateField.define<boolean>({
  create: (state) => docHasRtl(state.doc),
  update: rtlAfter,
  provide: (field) => EditorView.perLineTextDirection.from(field),
});

function inCode(state: EditorState, syntax: MarkupSyntax, lineFrom: number, at: number): boolean {
  if (
    syntax === "latex" &&
    latexIgnoredRangesIn(state).some(
      (range) => range.kind === "verbatim-environment" && range.from < lineFrom && range.to > at,
    )
  ) {
    return true;
  }
  let node = syntaxTree(state).resolveInner(at, 1);
  if (node.name === "math") return !MATH_OPENING.test(state.sliceDoc(at, at + 2));
  for (;;) {
    if (PROSE_NODES.has(node.name)) return false;
    if (CODE_NODES.has(node.name) && node.from < lineFrom) return true;
    if (!node.parent) return false;
    node = node.parent;
  }
}

interface DirectedLine {
  direction: TextDirection;
  spans: readonly MarkupSpan[];
}

const NO_SPANS: readonly MarkupSpan[] = [];

function directedLine(state: EditorState, syntax: MarkupSyntax, line: Line): DirectedLine | null {
  const spans = markupSpans(line.text, syntax);
  const direction = proseDirection(line.text, spans);
  if (direction === null) {
    return spans.length > 0 || MARKUP_LINE.test(line.text) ? { direction: "ltr", spans: NO_SPANS } : null;
  }
  if (direction === "ltr") return { direction, spans: hasRtlText(line.text) ? spans : NO_SPANS };
  const inside = inCode(state, syntax, line.from, line.from + line.text.search(/\S/));
  return { direction: inside ? "ltr" : "rtl", spans };
}

function directionBefore(state: EditorState, syntax: MarkupSyntax, number: number): TextDirection {
  for (let above = number - 1; above >= Math.max(1, number - BLANK_LOOKBACK_LINES); above -= 1) {
    const found = directedLine(state, syntax, state.doc.line(above));
    if (found) return found.direction;
  }
  return "ltr";
}

interface DirectionDecorations {
  lines: DecorationSet;
  isolates: DecorationSet;
}

const NO_DECORATIONS: DirectionDecorations = { lines: Decoration.none, isolates: Decoration.none };

function directionDecorations(view: EditorView, syntax: MarkupSyntax): DirectionDecorations {
  const { state } = view;
  if (!state.field(hasRtlField)) return NO_DECORATIONS;
  const lines = new RangeSetBuilder<Decoration>();
  const isolates = new RangeSetBuilder<Decoration>();
  let last = 0;
  let above: TextDirection = "ltr";
  for (const { from, to } of view.visibleRanges) {
    const first = Math.max(state.doc.lineAt(from).number, last + 1);
    const end = state.doc.lineAt(to).number;
    for (let number = first; number <= end; number += 1) {
      const line = state.doc.line(number);
      const found = directedLine(state, syntax, line);
      if (found) above = found.direction;
      else if (number !== last + 1 || last === 0) above = directionBefore(state, syntax, number);
      if (above === "rtl") lines.add(line.from, line.from, rtlLine);
      for (const span of found?.spans ?? NO_SPANS) isolates.add(line.from + span.from, line.from + span.to, isolate);
      last = number;
    }
  }
  return { lines: lines.finish(), isolates: isolates.finish() };
}

class DirectionPlugin {
  decorations: DirectionDecorations;

  constructor(view: EditorView, readonly syntax: MarkupSyntax) {
    this.decorations = directionDecorations(view, syntax);
    this.measureWidth(view);
  }

  update(update: ViewUpdate) {
    if (update.geometryChanged) this.measureWidth(update.view);
    if (
      update.docChanged ||
      update.viewportChanged ||
      syntaxTree(update.state) !== syntaxTree(update.startState)
    ) {
      this.decorations = directionDecorations(update.view, this.syntax);
    }
  }

  private measureWidth(view: EditorView) {
    if (view.lineWrapping || !view.state.field(hasRtlField)) return;
    view.requestMeasure({
      key: this,
      read: ({ scrollDOM, contentDOM }) => scrollDOM.clientWidth - contentDOM.offsetLeft,
      write: (width, { scrollDOM }) => scrollDOM.style.setProperty(VISIBLE_WIDTH, `${width}px`),
    });
  }
}

const directionTheme = EditorView.baseTheme({
  ".cm-line:where([dir=rtl])": {
    padding: "0 6px 0 2px",
  },
  ".cm-deletedLine:where([dir=rtl])": {
    paddingRight: "6px",
  },
  ".cm-content:not(.cm-lineWrapping) > .cm-line[dir=rtl]": {
    boxSizing: "border-box",
    width: "max-content",
    minWidth: `var(${VISIBLE_WIDTH}, 100%)`,
  },
  [`.${ISOLATE_CLASS}`]: {
    direction: "ltr",
    unicodeBidi: "isolate",
  },
});

function directionPlugin(syntax: MarkupSyntax): Extension {
  return ViewPlugin.define((view) => new DirectionPlugin(view, syntax), {
    decorations: (plugin) => plugin.decorations.lines,
    provide: (plugin) => {
      const isolates = (view: EditorView) => view.plugin(plugin)?.decorations.isolates ?? Decoration.none;
      return [EditorView.outerDecorations.of(isolates), Prec.lowest(EditorView.bidiIsolatedRanges.of(isolates))];
    },
  });
}

function boundaryAt(root: HTMLElement, offset: number, atEnd: boolean): [Node, number] {
  const texts = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let passed = 0;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const length = node.nodeValue?.length ?? 0;
    if (offset < passed + length || (atEnd && offset === passed + length)) return [node, offset - passed];
    passed += length;
  }
  return [root, root.childNodes.length];
}

export function directElement(element: HTMLElement, syntax: MarkupSyntax): void {
  const text = element.textContent ?? "";
  if (!hasRtlText(text)) return;
  const spans = markupSpans(text, syntax);
  if (proseDirection(text, spans) === "rtl") element.dir = "rtl";
  for (const span of spans) {
    const range = element.ownerDocument.createRange();
    range.setStart(...boundaryAt(element, span.from, false));
    range.setEnd(...boundaryAt(element, span.to, true));
    const isolated = element.ownerDocument.createElement("span");
    isolated.className = ISOLATE_CLASS;
    isolated.append(range.extractContents());
    range.insertNode(isolated);
  }
}

class DeletedLines {
  readonly directed = new WeakSet<HTMLElement>();

  constructor(view: EditorView) {
    this.direct(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged || update.geometryChanged) this.direct(update.view);
  }

  private direct(view: EditorView) {
    const syntax = view.state.facet(markupSyntax);
    if (!syntax) return;
    view.requestMeasure({
      key: this,
      read: ({ contentDOM }) =>
        [...contentDOM.querySelectorAll<HTMLElement>(".cm-deletedLine")].filter((line) => !this.directed.has(line)),
      write: (lines) => {
        for (const line of lines) {
          this.directed.add(line);
          directElement(line, syntax);
        }
      },
    });
  }
}

export const deletedLineDirection: Extension = ViewPlugin.fromClass(DeletedLines);

const directionBySyntax: Readonly<Record<MarkupSyntax, Extension>> = {
  latex: [markupSyntax.of("latex"), hasRtlField, directionPlugin("latex"), directionTheme],
  typst: [markupSyntax.of("typst"), hasRtlField, directionPlugin("typst"), directionTheme],
  markdown: [markupSyntax.of("markdown"), hasRtlField, directionPlugin("markdown"), directionTheme],
};

export function textDirection(syntax: MarkupSyntax): Extension {
  return directionBySyntax[syntax];
}
