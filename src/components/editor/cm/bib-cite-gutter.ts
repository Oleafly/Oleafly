import { type Extension, Prec, type Range, RangeSet, StateEffect, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  GutterMarker,
  gutter,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { badgeVariants } from "@/components/ui/badge";
import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/intl";
import { citationsByKey } from "@/lib/project-intelligence/selectors";
import { bibEntrySpans } from "@/lib/zotero/bib-text";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

const ENTRY_HEAD = /^\s*@\s*([A-Za-z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/u;
const NOT_REFERENCES = new Set(["string", "preamble", "comment"]);
const ENTRY_SCAN_LIMIT = 400;
const citesChanged = StateEffect.define<null>();
const currentEntryLine = Decoration.line({ class: "bg-primary/5" });

export function bibEntryKey(text: string): string | null {
  const head = ENTRY_HEAD.exec(text);
  return head && !NOT_REFERENCES.has(head[1].toLowerCase()) ? head[2] : null;
}

function citeCounts(): ReadonlyMap<string, number> | null {
  const projectId = useFilesStore.getState().projectId;
  const snapshot = useIndexStore.getState().intelligenceState.data;
  if (!projectId || snapshot?.identity.projectId !== projectId) return null;
  const counts = new Map<string, number>();
  for (const [key, uses] of citationsByKey(snapshot)) counts.set(key, uses.length);
  return counts;
}

class CiteMarker extends GutterMarker {
  constructor(readonly count: number) {
    super();
  }

  eq(other: GutterMarker): boolean {
    return other instanceof CiteMarker && other.count === this.count;
  }

  toDOM(): Node {
    const badge = document.createElement("span");
    badge.className = badgeVariants({
      variant: this.count === 0 ? "warning" : "countTint",
      size: "sm",
      className: "tabular-nums",
    });
    badge.textContent = formatNumber(this.count);
    badge.title =
      this.count === 0
        ? i18n.t(($) => $.editor.bibList.notCited)
        : i18n.t(($) => $.editor.bibList.cited, { count: this.count });
    return badge;
  }
}

export function bibEntryRangeAt(doc: Text, pos: number): { readonly first: number; readonly last: number } | null {
  const at = doc.lineAt(pos).number;
  const here = doc.line(at).text;
  if (here.trim().startsWith("@") && bibEntryKey(here) === null) return null;
  let first = at;
  while (first >= 1 && at - first < ENTRY_SCAN_LIMIT && bibEntryKey(doc.line(first).text) === null) {
    if (first < at && doc.line(first).text.trim().startsWith("@")) return null;
    first--;
  }
  if (first < 1 || at - first >= ENTRY_SCAN_LIMIT) return null;
  let next = at;
  while (next < doc.lines && next - at < ENTRY_SCAN_LIMIT && !doc.line(next + 1).text.trim().startsWith("@")) next++;
  let last = next;
  while (last > first && doc.line(last).text.trim() === "") last--;
  return { first, last };
}

export function bibEntryRemovalAt(doc: Text, pos: number, key: string): { from: number; to: number } | null {
  const span = bibEntrySpans(doc.sliceString(pos))[0];
  if (span?.from !== 0 || span.key !== key) return null;
  const head = doc.lineAt(pos);
  if (doc.sliceString(head.from, pos).trim() !== "") return null;
  const end = pos + span.to;
  const close = doc.lineAt(end);
  if (doc.sliceString(end, close.to).trim() !== "") return { from: pos, to: end };
  let next = close.number + 1;
  while (next <= doc.lines && doc.line(next).text.trim() === "") next++;
  if (next <= doc.lines) return { from: head.from, to: doc.line(next).from };
  let previous = head.number - 1;
  while (previous >= 1 && doc.line(previous).text.trim() === "") previous--;
  return { from: previous < 1 ? 0 : doc.line(previous + 1).from, to: doc.length };
}

class BibCites {
  counts = citeCounts();
  markers: RangeSet<GutterMarker>;
  decorations: DecorationSet;
  private readonly stop: () => void;
  private live = true;

  constructor(readonly view: EditorView) {
    this.markers = this.buildMarkers();
    this.decorations = this.buildBand();
    let seen = useIndexStore.getState().intelligenceState.data;
    this.stop = useIndexStore.subscribe((state) => {
      if (state.intelligenceState.data === seen) return;
      seen = state.intelligenceState.data;
      queueMicrotask(() => {
        if (this.live) view.dispatch({ effects: citesChanged.of(null) });
      });
    });
  }

  update(update: ViewUpdate): void {
    const refreshed = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(citesChanged)));
    if (refreshed) this.counts = citeCounts();
    if (refreshed || update.docChanged || update.viewportChanged) this.markers = this.buildMarkers();
    if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = this.buildBand();
  }

  destroy(): void {
    this.live = false;
    this.stop();
  }

  private buildMarkers(): RangeSet<GutterMarker> {
    const counts = this.counts;
    if (!counts) return RangeSet.empty;
    const doc = this.view.state.doc;
    const marks: Range<GutterMarker>[] = [];
    for (const { from, to } of this.view.visibleRanges) {
      for (let line = doc.lineAt(from); ; line = doc.line(line.number + 1)) {
        const key = bibEntryKey(line.text);
        if (key !== null) marks.push(new CiteMarker(counts.get(key) ?? 0).range(line.from));
        if (line.to >= to || line.number >= doc.lines) break;
      }
    }
    return RangeSet.of(marks, true);
  }

  private buildBand(): DecorationSet {
    const entry = bibEntryRangeAt(this.view.state.doc, this.view.state.selection.main.head);
    if (!entry) return Decoration.none;
    const doc = this.view.state.doc;
    const lines: Range<Decoration>[] = [];
    for (let number = entry.first; number <= entry.last; number++) lines.push(currentEntryLine.range(doc.line(number).from));
    return Decoration.set(lines);
  }
}

const bibCites = ViewPlugin.fromClass(BibCites, { decorations: (plugin) => plugin.decorations });

export function bibCiteGutter(): Extension {
  return [
    bibCites,
    Prec.highest(
      gutter({
        class: "px-1 [&_.cm-gutterElement]:flex [&_.cm-gutterElement]:items-center [&_.cm-gutterElement]:justify-end",
        markers: (view) => view.plugin(bibCites)?.markers ?? RangeSet.empty,
        initialSpacer: () => new CiteMarker(88),
      }),
    ),
  ];
}
