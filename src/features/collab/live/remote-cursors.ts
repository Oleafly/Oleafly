import { type EditorState, type Extension, StateEffect, StateField, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  type ViewUpdate,
  ViewPlugin,
  WidgetType,
} from "@codemirror/view";
import { remoteChange } from "@oleafly/editor/collaboration";

import { REMOTE_PART_STYLES } from "@/lib/peer-colors";
import { createPeerNames, peerCaretElement } from "@/lib/peer-carets";
import type { PeerNameModeSource } from "@/lib/peer-name-modes";
import { lagsBehind, type LoggedChange, logChange, mapSpot, type Spot } from "./late-spots";

export interface RemoteCursor {
  id: string;
  name: string | null;
  hue: number;
  head: number;
  anchor: number;
}

export interface RemoteCursorSource {
  cursors(): readonly RemoteCursor[];
  subscribe(listener: () => void): () => void;
  names: PeerNameModeSource;
  activity?(view: EditorView): void;
}

export const REMOTE_CURSOR_STYLES = {
  ".cm-remote-selection": REMOTE_PART_STYLES.selection,
  ".cm-remote-flash": REMOTE_PART_STYLES.flash,
};

export const REMOTE_FLASH_MS = 1_200;

const setRemoteCursors = StateEffect.define<readonly RemoteCursor[]>();
const setRemoteFlash = StateEffect.define<string | null>();

function isLowSurrogate(code: number | undefined): boolean {
  return code !== undefined && code >= 0xdc00 && code <= 0xdfff;
}

function wholePosition(position: number): number {
  return Math.max(0, Number.isFinite(position) ? Math.trunc(position) : 0);
}

function clampPosition(doc: Text, position: number): number {
  const clamped = Math.min(doc.length, wholePosition(position));
  if (clamped > 0 && clamped < doc.length && isLowSurrogate(doc.sliceString(clamped, clamped + 1).codePointAt(0))) {
    return clamped - 1;
  }
  return clamped;
}

class CaretWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly name: string | null,
    readonly hue: number,
  ) {
    super();
  }

  eq(other: CaretWidget): boolean {
    return other.id === this.id && other.name === this.name && other.hue === this.hue;
  }

  toDOM(view: EditorView): HTMLElement {
    return peerCaretElement(this, "cm", view.contentDOM);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function decorationsFor(doc: Text, cursors: readonly RemoteCursor[], flash: string | null): DecorationSet {
  const ranges = [];
  for (const cursor of cursors) {
    if (cursor.id === flash) {
      ranges.push(
        Decoration.line({
          class: "cm-remote-flash",
          attributes: { style: `--remote-hue: ${cursor.hue}` },
        }).range(doc.lineAt(cursor.head).from),
      );
    }
    const from = Math.min(cursor.head, cursor.anchor);
    const to = Math.max(cursor.head, cursor.anchor);
    if (from < to) {
      ranges.push(
        Decoration.mark({
          class: "cm-remote-selection",
          attributes: { style: `--remote-hue: ${cursor.hue}` },
        }).range(from, to),
      );
    }
    ranges.push(
      Decoration.widget({ widget: new CaretWidget(cursor.id, cursor.name, cursor.hue), side: 1 }).range(cursor.head),
    );
  }
  return Decoration.set(ranges, true);
}

interface CursorField {
  cursors: readonly RemoteCursor[];
  reported: ReadonlyMap<string, Spot>;
  recent: readonly LoggedChange[];
  moved: readonly string[];
  flash: string | null;
  decorations: DecorationSet;
}

const NONE_MOVED: readonly string[] = [];

function sameSpot(left: Spot, right: Spot): boolean {
  return left.head === right.head && left.anchor === right.anchor;
}

const cursorField = StateField.define<CursorField>({
  create: () => ({
    cursors: [],
    reported: new Map(),
    recent: [],
    moved: NONE_MOVED,
    flash: null,
    decorations: Decoration.none,
  }),
  update(value, transaction) {
    let { cursors, flash, recent, reported } = value;
    let moved = NONE_MOVED;
    if (transaction.docChanged) {
      const remote = transaction.annotation(remoteChange) === true;
      recent = logChange(recent, transaction.changes, Date.now(), remote);
      if (cursors.length > 0) {
        const touched: string[] = [];
        cursors = cursors.map((cursor) => {
          if (remote && transaction.changes.touchesRange(cursor.head)) touched.push(cursor.id);
          return { ...cursor, ...mapSpot(cursor, transaction.changes, remote) };
        });
        moved = touched;
      }
    }
    for (const effect of transaction.effects) {
      if (effect.is(setRemoteFlash)) flash = effect.value;
      if (!effect.is(setRemoteCursors)) continue;
      const doc = transaction.state.doc;
      const placed = new Map(cursors.map((cursor) => [cursor.id, cursor]));
      const now = Date.now();
      const changed: string[] = [];
      const reports = new Map(
        effect.value.map((cursor) => [cursor.id, { head: wholePosition(cursor.head), anchor: wholePosition(cursor.anchor) }]),
      );
      cursors = effect.value.map((cursor) => {
        const report = reports.get(cursor.id) ?? cursor;
        const before = reported.get(cursor.id);
        const kept = placed.get(cursor.id);
        if (kept && ((before && sameSpot(before, report)) || lagsBehind(report, kept, recent, now))) {
          return { ...cursor, head: kept.head, anchor: kept.anchor };
        }
        changed.push(cursor.id);
        return { ...cursor, head: clampPosition(doc, report.head), anchor: clampPosition(doc, report.anchor) };
      });
      reported = reports;
      moved = [...moved, ...changed];
    }
    if (cursors === value.cursors && flash === value.flash && recent === value.recent) return value;
    const decorations =
      cursors === value.cursors && flash === value.flash
        ? value.decorations
        : decorationsFor(transaction.state.doc, cursors, flash);
    return { cursors, reported, recent, moved, flash, decorations };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

function cursorPlugin(source: RemoteCursorSource) {
  return ViewPlugin.define((view) => {
    let scheduled = false;
    let destroyed = false;
    const names = createPeerNames(view.contentDOM, source.names);
    const refresh = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (!destroyed) view.dispatch({ effects: setRemoteCursors.of(source.cursors()) });
      });
    };
    const unsubscribe = source.subscribe(refresh);
    refresh();
    return {
      update: (update: ViewUpdate) => {
        if (update.selectionSet) source.activity?.(update.view);
        const field = update.state.field(cursorField);
        if (field !== update.startState.field(cursorField)) for (const id of field.moved) names.touch(id);
        for (const transaction of update.transactions) {
          for (const effect of transaction.effects) {
            if (effect.is(setRemoteFlash) && effect.value !== null) names.touch(effect.value);
          }
        }
      },
      destroy: () => {
        destroyed = true;
        names.dispose();
        unsubscribe();
      },
    };
  });
}

export function remoteCursors(source: RemoteCursorSource): Extension {
  return [cursorField, cursorPlugin(source), EditorView.baseTheme(REMOTE_CURSOR_STYLES)];
}

export function remoteCursorsIn(state: EditorState): readonly RemoteCursor[] {
  return state.field(cursorField, false)?.cursors ?? [];
}

export function flashRemoteCursor(view: EditorView, id: string): boolean {
  if (!remoteCursorsIn(view.state).some((cursor) => cursor.id === id)) return false;
  view.dispatch({ effects: setRemoteFlash.of(id) });
  setTimeout(() => {
    if (view.state.field(cursorField, false)?.flash === id) view.dispatch({ effects: setRemoteFlash.of(null) });
  }, REMOTE_FLASH_MS);
  return true;
}
