import { RangeSet, StateEffect } from "@codemirror/state";
import { type EditorView, gutter, GutterMarker, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { EditorView as View } from "@codemirror/view";

export interface BookmarkHost {
  path(): string | null;
  lines(path: string): readonly number[];
  save(path: string, lines: readonly number[]): void;
  otherFile(path: string, direction: 1 | -1): boolean;
}

const NO_HOST: BookmarkHost = { path: () => null, lines: () => [], save: () => {}, otherFile: () => false };
const SVG = "http://www.w3.org/2000/svg";
const refreshBookmarks = StateEffect.define<null>();

let host = NO_HOST;

export function setBookmarkHost(next: BookmarkHost): void {
  host = next;
}

class Ribbon extends GutterMarker {
  override eq(): boolean {
    return true;
  }

  override toDOM(): Node {
    const icon = document.createElementNS(SVG, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("class", "cm-oleaflyBookmark");
    icon.setAttribute("aria-hidden", "true");
    const shape = document.createElementNS(SVG, "path");
    shape.setAttribute("d", "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z");
    icon.append(shape);
    return icon;
  }
}

const ribbon = new Ribbon();

function marksAt(view: EditorView, lines: readonly number[]): RangeSet<GutterMarker> {
  const { doc } = view.state;
  const starts = [...new Set(lines.filter((line) => line >= 1 && line <= doc.lines))].sort((left, right) => left - right);
  return RangeSet.of(starts.map((line) => ribbon.range(doc.line(line).from)));
}

class BookmarkView {
  path: string | null;
  marks: RangeSet<GutterMarker>;

  constructor(view: EditorView) {
    this.path = host.path();
    this.marks = this.path ? marksAt(view, host.lines(this.path)) : RangeSet.empty;
  }

  update(update: ViewUpdate): void {
    const path = host.path();
    const asked = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(refreshBookmarks)));
    let replaced = false;
    update.changes.iterChanges((from, to) => {
      if (from === 0 && to === update.startState.doc.length && to > 0) replaced = true;
    });
    if (path !== this.path || asked || replaced) {
      this.path = path;
      this.marks = path ? marksAt(update.view, host.lines(path)) : RangeSet.empty;
      return;
    }
    if (!update.docChanged || !path || this.marks.size === 0) return;
    this.marks = this.marks.map(update.changes);
    const lines = this.lines(update.view);
    this.marks = marksAt(update.view, lines);
    host.save(path, lines);
  }

  lines(view: EditorView): number[] {
    const lines: number[] = [];
    this.marks.between(0, view.state.doc.length, (from) => {
      lines.push(view.state.doc.lineAt(from).number);
    });
    return [...new Set(lines)];
  }
}

const bookmarkView = ViewPlugin.fromClass(BookmarkView);

export function bookmarksOf(view: EditorView): readonly number[] {
  return view.plugin(bookmarkView)?.lines(view) ?? [];
}

export function toggleBookmark(view: EditorView): boolean {
  const path = host.path();
  if (!path || !view.plugin(bookmarkView)) return false;
  const line = view.state.doc.lineAt(view.state.selection.main.head).number;
  const lines = bookmarksOf(view);
  host.save(path, lines.includes(line) ? lines.filter((other) => other !== line) : [...lines, line].sort((a, b) => a - b));
  view.dispatch({ effects: refreshBookmarks.of(null) });
  return true;
}

export function showBookmarkAgain(view: EditorView): void {
  view.dispatch({ effects: refreshBookmarks.of(null) });
}

export function goToBookmark(view: EditorView, direction: 1 | -1): boolean {
  const path = host.path();
  if (!path) return false;
  const here = view.state.doc.lineAt(view.state.selection.main.head).number;
  const lines = [...bookmarksOf(view)];
  const next = direction === 1 ? lines.find((line) => line > here) : lines.reverse().find((line) => line < here);
  if (next === undefined && host.otherFile(path, direction)) return true;
  const target = next ?? lines[0];
  if (target === undefined) return false;
  const { from } = view.state.doc.line(target);
  view.dispatch({ selection: { anchor: from }, effects: View.scrollIntoView(from, { y: "center" }), userEvent: "select" });
  view.focus();
  return true;
}

const theme = View.baseTheme({
  ".cm-oleaflyBookmarks": { minWidth: "0" },
  ".cm-oleaflyBookmarks .cm-gutterElement": { display: "flex", alignItems: "center", padding: "0 1px 0 3px" },
  ".cm-oleaflyBookmark": { width: "0.8em", height: "0.8em", fill: "var(--primary)" },
});

export function bookmarkGutter() {
  return [
    bookmarkView,
    gutter({
      class: "cm-oleaflyBookmarks",
      markers: (view) => view.plugin(bookmarkView)?.marks ?? RangeSet.empty,
      lineMarkerChange: (update) => update.docChanged || update.transactions.some((transaction) => transaction.effects.length > 0),
    }),
    theme,
  ];
}

