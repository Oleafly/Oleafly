import {
  type ChangeDesc,
  type EditorState,
  type Extension,
  RangeSet,
  type Range,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { scrollEditorPositionLocally } from "@oleafly/editor";
import { COMMENT_RANGE_STYLES, commentCountBadge } from "@/components/ui/comments/comment-mark-styles";
import { i18n } from "@/i18n";

export interface CommentSpan {
  id: string;
  from: number;
  to: number;
  resolved: boolean;
}

export interface CommentDraftRange {
  from: number;
  to: number;
}

export interface CommentSnapshot {
  path: string | null;
  spans: readonly CommentSpan[];
  selected: string | null;
  draft: CommentDraftRange | null;
}

export type CommentOpenedFrom = "marker" | "text";

export interface AnchorChange {
  emptied: readonly string[];
  edited: boolean;
}

export interface EditorCommentsSource {
  snapshot(): CommentSnapshot;
  documentPath(): string | null;
  subscribe(listener: () => void): () => void;
  open(threadId: string, from: CommentOpenedFrom): void;
  choose(threadIds: readonly string[], marker: HTMLElement): void;
  anchorsChanged?(change: AnchorChange): void;
}

const FLASH_MS = 1_200;
const NO_SPANS: readonly CommentSpan[] = [];
const SVG = "http://www.w3.org/2000/svg";
const MESSAGE_SQUARE_REPLY = [
  "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
  "m10 8-3 3 3 3",
  "M17 14v-1a2 2 0 0 0-2-2H7",
] as const;

export const COMMENT_MARK_STYLES = {
  ...COMMENT_RANGE_STYLES,
  ".cm-comment-gutter .cm-gutterElement": {
    padding: "0 0.5rem 0 0.125rem",
  },
  ".cm-comment-marker, .cm-comment-spacer": {
    position: "relative",
    display: "block",
    width: "1em",
    height: "1em",
    marginTop: "calc((var(--cm-line-height, 1.7) * 1em - 1em) / 2)",
  },
  ".cm-comment-marker": {
    color: "var(--comment-active-underline)",
    cursor: "pointer",
  },
  ".cm-comment-marker:hover": {
    color: "var(--comment-ink)",
  },
  ".cm-comment-marker svg": {
    display: "block",
    width: "100%",
    height: "100%",
  },
};

const setSpans = StateEffect.define<readonly CommentSpan[]>();
const setSelected = StateEffect.define<string | null>();
const setDraft = StateEffect.define<CommentDraftRange | null>();
const setFlash = StateEffect.define<string | null>();

export interface Reported {
  from: number;
  to: number;
}

interface PlacedSpan extends Reported {
  id: string;
}

interface CommentField {
  spans: readonly CommentSpan[];
  reported: ReadonlyMap<string, Reported>;
  selected: string | null;
  flash: string | null;
  draft: CommentDraftRange | null;
  decorations: DecorationSet;
  markers: RangeSet<GutterMarker>;
}

export function clampPosition(doc: Text, position: number): number {
  return Math.max(0, Math.min(doc.length, Number.isFinite(position) ? Math.trunc(position) : 0));
}

function clampRange<T extends CommentDraftRange>(doc: Text, range: T): T {
  const from = clampPosition(doc, range.from);
  return { ...range, from, to: Math.max(from, clampPosition(doc, range.to)) };
}

function mapRange<T extends CommentDraftRange>(range: T, changes: ChangeDesc): T {
  const from = changes.mapPos(range.from, 1);
  return { ...range, from, to: Math.max(from, changes.mapPos(range.to, -1)) };
}

function clampedDraft(doc: Text, draft: CommentDraftRange | null): CommentDraftRange | null {
  return draft ? clampRange(doc, draft) : null;
}

function commentIcon(): SVGSVGElement {
  const icon = document.createElementNS(SVG, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "2");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  icon.setAttribute("aria-hidden", "true");
  for (const d of MESSAGE_SQUARE_REPLY) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    icon.appendChild(path);
  }
  return icon;
}

class CommentMarker extends GutterMarker {
  constructor(readonly ids: readonly string[]) {
    super();
  }

  eq(other: CommentMarker): boolean {
    return sameIds(other.ids, this.ids);
  }

  toDOM(): Node {
    const marker = document.createElement("span");
    marker.className = "cm-comment-marker";
    marker.dataset.commentIds = this.ids.join(" ");
    marker.title = i18n.t(($) => $.collab.comments.marker);
    marker.appendChild(commentIcon());
    if (this.ids.length > 1) marker.append(commentCountBadge(this.ids.length));
    return marker;
  }
}

class CommentSpacer extends GutterMarker {
  toDOM(): Node {
    const spacer = document.createElement("span");
    spacer.className = "cm-comment-spacer";
    return spacer;
  }
}

const SPACER = new CommentSpacer();

function markClass(id: string, selected: string | null, flash: string | null): string {
  if (flash === id) return "cm-comment-range cm-comment-active cm-comment-flash";
  return selected === id ? "cm-comment-range cm-comment-active" : "cm-comment-range";
}

function marksOf(value: Omit<CommentField, "decorations" | "markers">): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const span of value.spans) {
    if (span.resolved || span.from === span.to) continue;
    marks.push(
      Decoration.mark({
        class: markClass(span.id, value.selected, value.flash),
        attributes: { "data-comment-id": span.id },
      }).range(span.from, span.to),
    );
  }
  if (value.draft && value.draft.from < value.draft.to) {
    marks.push(Decoration.mark({ class: "cm-comment-draft" }).range(value.draft.from, value.draft.to));
  }
  return Decoration.set(marks, true);
}

function markersOf(doc: Text, spans: readonly CommentSpan[]): RangeSet<GutterMarker> {
  const lines = new Map<number, string[]>();
  for (const span of [...spans].sort((left, right) => left.from - right.from)) {
    if (span.resolved || span.from === span.to) continue;
    const line = doc.lineAt(span.from).from;
    lines.set(line, [...(lines.get(line) ?? []), span.id]);
  }
  const markers = [...lines.entries()]
    .sort(([left], [right]) => left - right)
    .map(([line, ids]) => new CommentMarker(ids).range(line));
  return RangeSet.of(markers);
}

function build(doc: Text, value: Omit<CommentField, "decorations" | "markers">): CommentField {
  return { ...value, decorations: marksOf(value), markers: markersOf(doc, value.spans) };
}

function linesChanged(transaction: Transaction): boolean {
  const before = transaction.startState.doc;
  let changed = false;
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (!changed && (inserted.lines > 1 || before.lineAt(fromA).number !== before.lineAt(toA).number)) changed = true;
  });
  return changed;
}

export function reportedOf(spans: readonly PlacedSpan[]): ReadonlyMap<string, Reported> {
  return new Map(spans.map((span) => [span.id, { from: span.from, to: span.to }]));
}

export function placedSpans<T extends PlacedSpan>(
  incoming: readonly T[],
  current: readonly T[],
  reported: ReadonlyMap<string, Reported>,
  clamp: (span: T) => T,
  same: (mine: T, span: T) => boolean = () => true,
): readonly T[] {
  const kept = new Map(current.map((span) => [span.id, span]));
  return incoming.map((span) => {
    const before = reported.get(span.id);
    const mine = kept.get(span.id);
    if (mine && same(mine, span) && before?.from === span.from && before.to === span.to) {
      return { ...span, from: mine.from, to: mine.to };
    }
    return clamp(span);
  });
}

export function pushSoon(subscribe: (listener: () => void) => () => void, push: () => void): () => void {
  let scheduled = false;
  let destroyed = false;
  const refresh = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!destroyed) push();
    });
  };
  const unsubscribe = subscribe(refresh);
  refresh();
  return () => {
    destroyed = true;
    unsubscribe();
  };
}

export function plainClick(event: MouseEvent, view: EditorView): boolean {
  if (event.button !== 0 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
  return view.state.selection.main.empty;
}

function newlyEmptied(before: readonly CommentSpan[], after: readonly CommentSpan[]): boolean {
  return after.some((span, index) => span.from === span.to && before[index]?.from !== before[index]?.to);
}

function emptiedIds(spans: readonly CommentSpan[]): string[] {
  return spans.filter((span) => !span.resolved && span.from === span.to).map((span) => span.id);
}

function editedInside(spans: readonly CommentSpan[], changes: ChangeDesc): boolean {
  let edited = false;
  changes.iterChangedRanges((fromA, toA) => {
    if (edited) return;
    edited = spans.some((span) => !span.resolved && span.from < span.to && fromA < span.to && toA > span.from);
  });
  return edited;
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

const commentField = StateField.define<CommentField>({
  create: (state) =>
    build(state.doc, { spans: NO_SPANS, reported: new Map(), selected: null, flash: null, draft: null }),
  update(value, transaction) {
    let { spans, reported, selected, flash, draft } = value;
    let changed = false;
    const mapped = transaction.docChanged && (spans.length > 0 || draft !== null);
    if (mapped) {
      spans = spans.map((span) => mapRange(span, transaction.changes));
      draft = draft ? mapRange(draft, transaction.changes) : null;
    }
    const doc = transaction.state.doc;
    for (const effect of transaction.effects) {
      if (effect.is(setSpans)) {
        spans = placedSpans(effect.value, spans, reported, (span) => clampRange(doc, span));
        reported = reportedOf(effect.value);
        changed = true;
      } else if (effect.is(setSelected)) {
        selected = effect.value;
        changed = true;
      } else if (effect.is(setDraft)) {
        draft = clampedDraft(doc, effect.value);
        changed = true;
      } else if (effect.is(setFlash)) {
        flash = effect.value;
        changed = true;
      }
    }
    if (changed) return build(doc, { spans, reported, selected, flash, draft });
    if (!mapped) return value;
    const rebuild = linesChanged(transaction) || newlyEmptied(value.spans, spans);
    return {
      spans,
      reported,
      selected,
      flash,
      draft,
      decorations: value.decorations.map(transaction.changes),
      markers: rebuild ? markersOf(doc, spans) : value.markers.map(transaction.changes),
    };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

function markedAt(target: EventTarget | null, attribute: string): { element: HTMLElement; ids: string[] } | null {
  const element = target instanceof Element ? target.closest<HTMLElement>(`[${attribute}]`) : null;
  const ids = (element?.getAttribute(attribute) ?? "").split(" ").filter(Boolean);
  return element && ids.length > 0 ? { element, ids } : null;
}

function commentGutter(source: EditorCommentsSource): Extension {
  return gutter({
    class: "cm-comment-gutter",
    markers: (view) => view.state.field(commentField).markers,
    initialSpacer: () => SPACER,
    domEventHandlers: {
      mousedown: (_view, _line, event) => {
        const marked = markedAt(event.target, "data-comment-ids");
        if (!marked) return false;
        if (marked.ids.length > 1) source.choose(marked.ids, marked.element);
        else source.open(marked.ids[0], "marker");
        return true;
      },
    },
  });
}

function commentClicks(source: EditorCommentsSource): Extension {
  return EditorView.domEventHandlers({
    click: (event, view) => {
      if (!plainClick(event, view)) return;
      const marked = markedAt(event.target, "data-comment-id");
      if (marked) source.open(marked.ids[0], "text");
    },
  });
}

interface Pushed {
  spans: readonly CommentSpan[];
  selected: string | null;
  draft: CommentDraftRange | null;
}

function commentSync(source: EditorCommentsSource): Extension {
  return ViewPlugin.define((view) => {
    let last: Pushed | null = null;
    const push = () => {
      const snapshot = source.snapshot();
      const own = snapshot.path !== null && snapshot.path === source.documentPath();
      const next: Pushed = {
        spans: own ? snapshot.spans : NO_SPANS,
        selected: snapshot.selected,
        draft: own ? snapshot.draft : null,
      };
      const effects: StateEffect<unknown>[] = [];
      if (last?.spans !== next.spans) effects.push(setSpans.of(next.spans));
      if (last?.selected !== next.selected) effects.push(setSelected.of(next.selected));
      if (last?.draft !== next.draft) effects.push(setDraft.of(next.draft));
      last = next;
      if (effects.length > 0) view.dispatch({ effects });
    };
    const stop = pushSoon((listener) => source.subscribe(listener), push);
    let emptied: readonly string[] = [];
    return {
      update: (update: ViewUpdate) => {
        const before = update.startState.field(commentField).spans;
        const after = update.state.field(commentField).spans;
        if (before === after || !source.anchorsChanged) return;
        const edited = update.docChanged && editedInside(before, update.changes);
        const next = emptiedIds(after);
        if (!edited && sameIds(emptied, next)) return;
        emptied = next;
        source.anchorsChanged({ emptied: next, edited });
      },
      destroy: stop,
    };
  });
}

export function editorComments(source: EditorCommentsSource): Extension {
  return [
    commentField,
    commentSync(source),
    commentGutter(source),
    commentClicks(source),
    EditorView.baseTheme(COMMENT_MARK_STYLES),
  ];
}

export function commentSpansIn(state: EditorState): readonly CommentSpan[] {
  return state.field(commentField, false)?.spans ?? NO_SPANS;
}

export function commentLinesIn(state: EditorState): number[] {
  const markers = state.field(commentField, false)?.markers;
  const lines: number[] = [];
  markers?.between(0, state.doc.length, (from) => {
    lines.push(state.doc.lineAt(from).number);
  });
  return lines;
}

export function commentDraftIn(state: EditorState): CommentDraftRange | null {
  return state.field(commentField, false)?.draft ?? null;
}

export function revealComment(view: EditorView, id: string): boolean {
  const span = commentSpansIn(view.state).find((candidate) => candidate.id === id);
  if (!span) return false;
  scrollEditorPositionLocally(view, span.from);
  view.dispatch({ effects: setFlash.of(id) });
  setTimeout(() => {
    if (view.state.field(commentField, false)?.flash === id) view.dispatch({ effects: setFlash.of(null) });
  }, FLASH_MS);
  return true;
}
