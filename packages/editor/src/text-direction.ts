import { syntaxTree } from "@codemirror/language";
import {
  type ChangeDesc,
  type EditorState,
  type Extension,
  Facet,
  type Line,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import { Decoration, type DecorationSet, Direction, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { hasRtlText, type TextDirection } from "@oleafly/latex/text-direction";
import { bidiView } from "./bidi-view";
import { embeddedBibtexAt, embeddedBibtexField } from "./embedded-bibtex";
import { latexIgnoredRangesIn } from "./latex-lexical";
import { type Isolate, type MarkupSyntax, readMarkupLine } from "./markup-direction";
import { markRtlText, wrapText } from "./rtl-text";
import { editorEndRoomPx, endRoomChanged, minimapRoomChanged } from "./scroll-surface";
import { visualModeActive, visualPreambleEnd } from "./visual/facets";

const BLANK_LOOKBACK_LINES = 100;
const MAX_REDRAWS = 3;
const VISIBLE_WIDTH = "--cm-visible-text-width";
const MATH_OPENING = /^(?:\$|\\[([])/;
const PROSE_NODES = new Set(["Markup", "TermMarkup", "ContentBlock"]);
const CODE_NODES = new Set([
  "Args",
  "BracketMath",
  "Code",
  "DisplayMath",
  "EquationArrayEnvironment",
  "EquationEnvironment",
  "PandocMath",
  "ParenMath",
  "Params",
  "TikzPictureEnvironment",
]);
const VERBATIM_NODES = new Set(["CodeBlock", "FencedCode", "Raw"]);

const rtlLine = Decoration.line({ attributes: { dir: "rtl" } });
const ISOLATE_CLASS: Readonly<Record<TextDirection, string>> = { ltr: "cm-ltr-markup", rtl: "cm-rtl-markup" };
const isolateMark: Readonly<Record<TextDirection, Decoration>> = {
  ltr: Decoration.mark({ class: ISOLATE_CLASS.ltr, inclusive: true, bidiIsolate: Direction.LTR }),
  rtl: Decoration.mark({ class: ISOLATE_CLASS.rtl, inclusive: true, bidiIsolate: Direction.RTL }),
};
const commandsRewrapped = StateEffect.define<null>();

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

type Surroundings = "text" | "code" | "verbatim";

function inVerbatimEnvironment(state: EditorState, lineFrom: number, at: number): boolean {
  return latexIgnoredRangesIn(state).some(
    (range) =>
      (range.kind === "verbatim-environment" || range.kind === "code-chunk") && range.from < lineFrom && range.to > at,
  );
}

function surroundingsFrom(node: SyntaxNode, lineFrom: number): Surroundings | null {
  if (PROSE_NODES.has(node.name)) return "text";
  if (node.from >= lineFrom) return null;
  if (VERBATIM_NODES.has(node.name)) return "verbatim";
  return CODE_NODES.has(node.name) ? "code" : null;
}

function surroundings(state: EditorState, syntax: MarkupSyntax, lineFrom: number, at: number): Surroundings {
  if (syntax === "bibtex") return "text";
  if (syntax === "latex" && inVerbatimEnvironment(state, lineFrom, at)) return "verbatim";
  const innermost = syntaxTree(state).resolveInner(at, 1);
  if (innermost.name === "math") return MATH_OPENING.test(state.sliceDoc(at, at + 2)) ? "text" : "code";
  for (let node: SyntaxNode | null = innermost; node; node = node.parent) {
    const found = surroundingsFrom(node, lineFrom);
    if (found) return found;
  }
  return "text";
}

interface DirectedLine {
  direction: TextDirection;
  isolates: readonly Isolate[];
}

const NO_ISOLATES: readonly Isolate[] = [];

function syntaxAt(state: EditorState, syntax: MarkupSyntax, position: number): MarkupSyntax {
  return syntax === "latex" && embeddedBibtexAt(state, position) ? "bibtex" : syntax;
}

function directedLine(state: EditorState, language: MarkupSyntax, line: Line): DirectedLine | null {
  const syntax = syntaxAt(state, language, line.from);
  const within = hasRtlText(line.text)
    ? surroundings(state, syntax, line.from, line.from + line.text.search(/\S/))
    : "text";
  if (within === "verbatim") return { direction: "ltr", isolates: NO_ISOLATES };
  const read = readMarkupLine(line.text, syntax, {
    code: within === "code",
    argumentsAreText: state.facet(visualModeActive) && line.from >= state.facet(visualPreambleEnd),
  });
  return read.direction && { direction: read.direction, isolates: read.isolates(read.direction) };
}

function directionBefore(state: EditorState, syntax: MarkupSyntax, number: number): TextDirection {
  for (let above = number - 1; above >= Math.max(1, number - BLANK_LOOKBACK_LINES); above -= 1) {
    const found = directedLine(state, syntax, state.doc.line(above));
    if (found) return found.direction;
  }
  return "ltr";
}

interface CommandRange {
  from: number;
  to: number;
}

interface DirectionDecorations {
  lines: DecorationSet;
  isolates: DecorationSet;
  /** Commands that are drawn differently once they take more than one row. */
  commands: readonly CommandRange[];
}

const NO_DECORATIONS: DirectionDecorations = { lines: Decoration.none, isolates: Decoration.none, commands: [] };

function addIsolates(
  builder: RangeSetBuilder<Decoration>,
  commands: CommandRange[],
  wrapped: ReadonlySet<number>,
  lineFrom: number,
  isolates: readonly Isolate[],
): void {
  for (const isolate of isolates) {
    const from = lineFrom + isolate.from;
    const to = lineFrom + isolate.to;
    if (isolate.wrapped) commands.push({ from, to });
    if (isolate.wrapped && wrapped.has(from)) {
      addIsolates(builder, commands, wrapped, lineFrom, isolate.wrapped());
      continue;
    }
    builder.add(from, to, isolateMark[isolate.direction]);
    addIsolates(builder, commands, wrapped, lineFrom, isolate.inner);
  }
}

interface ReadLine extends DirectedLine {
  line: Line;
}

function* readLines(
  state: EditorState,
  syntax: MarkupSyntax,
  ranges: readonly { from: number; to: number }[],
): Generator<ReadLine> {
  let last = 0;
  let above: TextDirection = "ltr";
  for (const { from, to } of ranges) {
    const first = Math.max(state.doc.lineAt(from).number, last + 1);
    const end = state.doc.lineAt(to).number;
    for (let number = first; number <= end; number += 1) {
      const line = state.doc.line(number);
      const found = directedLine(state, syntax, line);
      if (found) above = found.direction;
      else if (number !== last + 1 || last === 0) above = directionBefore(state, syntax, number);
      last = number;
      yield { line, direction: above, isolates: found?.isolates ?? NO_ISOLATES };
    }
  }
}

export function rtlLineStarts(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
): ReadonlySet<number> {
  const syntax = state.facet(markupSyntax);
  const starts = new Set<number>();
  if (!syntax || !state.field(hasRtlField, false)) return starts;
  for (const { line, direction } of readLines(state, syntax, ranges)) if (direction === "rtl") starts.add(line.from);
  return starts;
}

function directionDecorations(
  view: EditorView,
  syntax: MarkupSyntax,
  wrapped: ReadonlySet<number>,
): DirectionDecorations {
  const { state } = view;
  if (!state.field(hasRtlField)) return NO_DECORATIONS;
  const lines = new RangeSetBuilder<Decoration>();
  const isolates = new RangeSetBuilder<Decoration>();
  const commands: CommandRange[] = [];
  for (const read of readLines(state, syntax, view.visibleRanges)) {
    if (read.direction === "rtl") lines.add(read.line.from, read.line.from, rtlLine);
    addIsolates(isolates, commands, wrapped, read.line.from, read.isolates);
  }
  return { lines: lines.finish(), isolates: isolates.finish(), commands };
}

function takesSeveralRows(view: EditorView, { from, to }: CommandRange): boolean {
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  return start !== null && end !== null && end.top > (start.top + start.bottom) / 2;
}

function mapped(positions: ReadonlySet<number>, changes: ChangeDesc): ReadonlySet<number> {
  return positions.size === 0 ? positions : new Set([...positions].map((from) => changes.mapPos(from, 1)));
}

class DirectionPlugin {
  decorations: DirectionDecorations;
  private wrapped: ReadonlySet<number> = new Set();
  private readonly rows = {};
  private redraws = 0;
  private destroyed = false;

  constructor(view: EditorView, readonly syntax: MarkupSyntax) {
    this.decorations = directionDecorations(view, syntax, this.wrapped);
    this.measureWidth(view);
    this.measureRows(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged) this.wrapped = mapped(this.wrapped, update.changes);
    if (update.docChanged || update.viewportChanged) this.redraws = 0;
    if (
      update.docChanged ||
      update.viewportChanged ||
      syntaxTree(update.state) !== syntaxTree(update.startState) ||
      update.state.facet(visualModeActive) !== update.startState.facet(visualModeActive) ||
      update.state.facet(visualPreambleEnd) !== update.startState.facet(visualPreambleEnd) ||
      update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(commandsRewrapped)))
    ) {
      this.decorations = directionDecorations(update.view, this.syntax, this.wrapped);
      this.measureRows(update.view);
    }
    const roomChanged =
      update.state.facet(EditorView.scrollMargins) !== update.startState.facet(EditorView.scrollMargins) ||
      update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(endRoomChanged) || effect.is(minimapRoomChanged)),
      );
    if (update.geometryChanged || roomChanged) {
      this.measureWidth(update.view);
      if (update.geometryChanged) this.measureRows(update.view);
    }
  }

  destroy() {
    this.destroyed = true;
  }

  /**
   * A command holding text of the other direction is drawn as one block. Split over two rows, that
   * block would put the command name after the start of its own text, so there its text joins the
   * line instead. Text breaks into rows before it is reordered, so this never moves a break.
   */
  private measureRows(view: EditorView) {
    if (!view.lineWrapping || (this.decorations.commands.length === 0 && this.wrapped.size === 0)) return;
    view.requestMeasure({
      key: this.rows,
      read: () => this.decorations.commands.filter((command) => takesSeveralRows(view, command)),
      write: (commands) => {
        const wrapped = new Set(commands.map(({ from }) => from));
        if (wrapped.size === this.wrapped.size && [...wrapped].every((from) => this.wrapped.has(from))) {
          this.redraws = 0;
          return;
        }
        // Drawing text in other pieces can change its width a little. A command right at the edge
        // could then fit one way and not the other, so stop instead of redrawing for ever.
        if (this.redraws >= MAX_REDRAWS) return;
        this.redraws += 1;
        this.wrapped = wrapped;
        queueMicrotask(() => {
          if (!this.destroyed) view.dispatch({ effects: commandsRewrapped.of(null) });
        });
      },
    });
  }

  private measureWidth(view: EditorView) {
    if (view.lineWrapping || !view.state.field(hasRtlField)) return;
    view.requestMeasure({
      key: this,
      read: ({ scrollDOM, contentDOM }) => {
        const map = scrollDOM.querySelector<HTMLElement>(".cm-minimap");
        const mapWidth = map && map.style.display !== "none" ? map.offsetWidth : 0;
        const marginRight = Math.max(
          0,
          ...view.state.facet(EditorView.scrollMargins).map((provide) => provide(view)?.right ?? 0),
        );
        const rightReserved = Math.max(mapWidth + editorEndRoomPx(view), marginRight);
        return Math.max(0, scrollDOM.clientWidth - contentDOM.offsetLeft - rightReserved);
      },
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
  ".cm-completionLabel": {
    unicodeBidi: "plaintext",
  },
  [`.${ISOLATE_CLASS.ltr}`]: {
    direction: "ltr",
    unicodeBidi: "isolate",
  },
  [`.${ISOLATE_CLASS.rtl}`]: {
    direction: "rtl",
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

function isolateElement(root: HTMLElement, isolates: readonly Isolate[]): void {
  for (const { from, to, direction, inner } of isolates) {
    wrapText(root, from, to, ISOLATE_CLASS[direction]);
    isolateElement(root, inner);
  }
}

export function directElement(element: HTMLElement, syntax: MarkupSyntax): void {
  const text = element.textContent ?? "";
  if (!hasRtlText(text)) return;
  const read = readMarkupLine(text, syntax);
  const direction = read.direction ?? "ltr";
  if (direction === "rtl") element.dir = "rtl";
  isolateElement(element, read.isolates(direction));
  markRtlText(element);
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
    view.requestMeasure({
      key: this,
      read: ({ contentDOM }) =>
        [...contentDOM.querySelectorAll<HTMLElement>(".cm-deletedLine")].filter((line) => !this.directed.has(line)),
      write: (lines) => {
        for (const line of lines) {
          this.directed.add(line);
          if (syntax) directElement(line, syntax);
          else markRtlText(line);
        }
      },
    });
  }
}

export const deletedLineDirection: Extension = ViewPlugin.fromClass(DeletedLines);

const shared: Extension = [hasRtlField, bidiView, directionTheme];

const directionBySyntax: Readonly<Record<MarkupSyntax, Extension>> = {
  latex: [markupSyntax.of("latex"), embeddedBibtexField, directionPlugin("latex"), shared],
  typst: [markupSyntax.of("typst"), directionPlugin("typst"), shared],
  markdown: [markupSyntax.of("markdown"), directionPlugin("markdown"), shared],
  bibtex: [markupSyntax.of("bibtex"), directionPlugin("bibtex"), shared],
};

export function textDirection(syntax: MarkupSyntax): Extension {
  return directionBySyntax[syntax];
}
