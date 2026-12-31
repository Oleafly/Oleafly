import { countColumn, type EditorState, type Extension, type Line, RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { editorColor } from "./color-roles";
import { visualModeActive } from "./visual/facets";

const LINE_INSET = "6px";
const SPACE_WIDTH = "--cm-space-width";
const HANG_LIMIT = "--cm-hang-limit";
const HANG_SHARE = 0.4;
const MAX_LINES_UP = 5_000;
const MAX_LINES_DOWN = 200;

const CLOSING_LINE = /^\s*(?:[}\])]|\\(?:end|egroup|else|fi\b|[\])])|<\/|end\W*$)/;

export interface IndentGuide {
  readonly column: number;
  readonly line: number;
}

interface TextLine {
  readonly line: number;
  readonly column: number;
  readonly closes: boolean;
}

export class Indentation {
  private readonly comment: string | undefined;
  private ahead: { from: number; next: TextLine } | null = null;

  constructor(private readonly state: EditorState, at: number) {
    this.comment = state.languageDataAt<{ line?: string }>("commentTokens", at)[0]?.line;
  }

  of(text: string): number | null {
    const end = text.search(/\S/);
    if (end < 0 || (end === 0 && this.comment && text.startsWith(this.comment))) return null;
    return countColumn(text, this.state.tabSize, end);
  }

  private next(number: number): TextLine {
    if (this.ahead && number >= this.ahead.from && number <= this.ahead.next.line) return this.ahead.next;
    const last = Math.min(this.state.doc.lines, number + MAX_LINES_DOWN);
    let next: TextLine = { line: last, column: 0, closes: false };
    for (let line = number; line <= last; line += 1) {
      const { text } = this.state.doc.line(line);
      const column = this.of(text);
      if (column === null) continue;
      next = { line, column, closes: CLOSING_LINE.test(text) };
      break;
    }
    this.ahead = { from: number, next };
    return next;
  }

  above(number: number): IndentGuide[] {
    const lines: IndentGuide[] = [];
    let least = Number.POSITIVE_INFINITY;
    for (let line = number - 1; least > 0 && line > 0; line -= 1) {
      if (number - line > MAX_LINES_UP) {
        lines.push({ column: 0, line: 0 });
        break;
      }
      const column = this.of(this.state.doc.line(line).text);
      if (column === null || column >= least) continue;
      lines.push({ column, line });
      least = column;
    }
    return lines.reverse();
  }

  through(number: number, above: readonly IndentGuide[]): IndentGuide[] {
    const own = this.of(this.state.doc.line(number).text);
    if (own !== null) return above.filter(({ column }) => column < own);
    const { column, closes } = this.next(number + 1);
    const inside = closes && (above.at(-1)?.column ?? 0) > column;
    return above.filter((guide) => guide.column < column || (inside && guide.column === column));
  }

  activeLine(): number | undefined {
    const { number, text } = this.state.doc.lineAt(this.state.selection.main.head);
    const above = this.above(number);
    const own = this.of(text);
    if (own !== null && this.next(number + 1).column > own) return number;
    if (own !== null && CLOSING_LINE.test(text) && (above.at(-1)?.column ?? 0) > own) {
      return above.find(({ column }) => column === own)?.line;
    }
    return this.through(number, above).at(-1)?.line;
  }
}

const position = (column: number) => `calc(${LINE_INSET} + ${column} * var(${SPACE_WIDTH}, 1ch))`;

function guideLine(guides: readonly IndentGuide[], active: number | undefined): Decoration {
  const columns = guides.map(({ column }) => position(column));
  const images = guides.map(({ line }) => (line === active ? "var(--cm-guide-active)" : "var(--cm-guide)"));
  const ltr = columns.map((x) => `${x} 0`);
  const rtl = columns.map((x) => `right ${x} top 0`);
  const style = `--cm-guides:${images.join()};--cm-guides-ltr:${ltr.join()};--cm-guides-rtl:${rtl.join()}`;
  return Decoration.line({ class: "cm-guides", attributes: { style } });
}

const indentedLine = (column: number) =>
  Decoration.line({ class: "cm-indented", attributes: { style: `--cm-indent:${column}` } });

const leadingTabs = Decoration.mark({ class: "cm-indentTabs" });

function addIndent(builder: RangeSetBuilder<Decoration>, { from, text }: Line, column: number): void {
  if (column === 0) return;
  builder.add(from, from, indentedLine(column));
  const end = text.search(/\S/);
  if (text.slice(0, end).includes("\t")) builder.add(from, from + end, leadingTabs);
}

function guideDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  if (state.facet(visualModeActive)) return Decoration.none;
  const { doc } = state;
  const builder = new RangeSetBuilder<Decoration>();
  const indentation = new Indentation(state, view.viewport.from);
  const active = indentation.activeLine();
  let drawn = 0;
  for (const { from, to } of view.visibleRanges) {
    const first = Math.max(drawn + 1, doc.lineAt(from).number);
    let above = indentation.above(first);
    drawn = Math.max(drawn, doc.lineAt(to).number);
    for (let number = first; number <= drawn; number += 1) {
      const line = doc.line(number);
      const column = indentation.of(line.text);
      const guides = indentation.through(number, above);
      if (guides.length > 0 && (column !== null || !line.text.trim())) {
        builder.add(line.from, line.from, guideLine(guides, active));
      }
      if (column === null) continue;
      above = [...guides, { column, line: number }];
      addIndent(builder, line, column);
    }
  }
  return builder.finish();
}

class IndentGuides {
  decorations: DecorationSet;

  constructor(private readonly view: EditorView) {
    this.decorations = guideDecorations(view);
    this.measure(view);
  }

  update(update: ViewUpdate) {
    const { state, startState, view } = update;
    if (
      update.docChanged ||
      update.viewportChanged ||
      update.selectionSet ||
      state.tabSize !== startState.tabSize ||
      state.facet(visualModeActive) !== startState.facet(visualModeActive)
    ) {
      this.decorations = guideDecorations(view);
    }
    if (update.docChanged || update.viewportChanged || update.geometryChanged) this.measure(view);
  }

  destroy() {
    const { style } = this.view.scrollDOM;
    style.removeProperty(SPACE_WIDTH);
    style.removeProperty(HANG_LIMIT);
  }

  private measure(view: EditorView) {
    view.requestMeasure({
      key: this,
      read: () => {
        const measured = spaceWidth(view);
        const fallback = view.defaultCharacterWidth > 0 ? view.defaultCharacterWidth / view.scaleX : null;
        return { space: measured ?? fallback, room: view.contentDOM.clientWidth };
      },
      write: ({ space, room }) => {
        const { style } = view.scrollDOM;
        const set = (name: string, width: string) => {
          if (style.getPropertyValue(name) !== width) style.setProperty(name, width);
        };
        if (space) set(SPACE_WIDTH, `${space}px`);
        set(HANG_LIMIT, `${Math.round(room * HANG_SHARE)}px`);
      },
    });
  }
}

function spaceWidth(view: EditorView): number | null {
  const { state } = view;
  for (const { from, length } of view.viewportLineBlocks) {
    const end = state.sliceDoc(from, from + Math.min(length, 200)).search(/\S/);
    if (end < 1) continue;
    const start = view.coordsAtPos(from, 1);
    const stop = view.coordsAtPos(from + end, -1);
    const columns = countColumn(state.sliceDoc(from, from + end), state.tabSize);
    if (start && stop && Math.abs(start.top - stop.top) < 1) {
      return Math.abs(stop.right - start.left) / view.scaleX / columns;
    }
  }
  return null;
}

const HANG = `min(calc(var(--cm-indent) * var(${SPACE_WIDTH}, 1ch)), var(${HANG_LIMIT}, 40vw))`;
const GUIDE_COLOR = editorColor("lineNumbers");
const solid = (color: string) => `linear-gradient(${color}, ${color})`;
const faded = (share: number) => solid(`color-mix(in srgb, ${GUIDE_COLOR} ${share}%, transparent)`);

const theme = EditorView.baseTheme({
  ".cm-scroller": {
    "--cm-guide": `repeating-linear-gradient(${GUIDE_COLOR} 0 1px, transparent 1px 3px)`,
    "--cm-guide-active": solid(GUIDE_COLOR),
  },
  "@supports (color: color-mix(in srgb, red, blue))": {
    ".cm-scroller": {
      "--cm-guide": faded(32),
      "--cm-guide-active": faded(75),
    },
  },
  ".cm-line.cm-guides": {
    backgroundImage: "var(--cm-guides)",
    backgroundPosition: "var(--cm-guides-ltr)",
    backgroundRepeat: "no-repeat",
    backgroundSize: "1px 100%",
  },
  ".cm-line.cm-guides[dir=rtl]": {
    backgroundPosition: "var(--cm-guides-rtl)",
  },
  ".cm-lineWrapping > .cm-line.cm-indented": {
    paddingInlineStart: `calc(${LINE_INSET} + ${HANG})`,
    textIndent: `calc(-1 * ${HANG})`,
  },
  ".cm-line.cm-indented > *": {
    textIndent: "0",
  },
  ".cm-lineWrapping .cm-indentTabs": {
    display: "inline-block",
    whiteSpace: "pre",
  },
});

export const indentGuides: Extension = [
  ViewPlugin.fromClass(IndentGuides, { decorations: (plugin) => plugin.decorations }),
  theme,
];
