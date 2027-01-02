import {
  CompletionContext,
  selectedCompletion,
  completionStatus,
  type Completion,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { firstStrongDirection, hasRtlText } from "@oleafly/latex/text-direction";
import {
  boundedCompletionContext,
  isCompletionTextLexicallyTriggered,
  type CompletionSyntax,
} from "./completion-trigger";
import { loadedSnippetRuntime, snippetHintBlocksAi } from "./snippets/loader";
import { snippetPort } from "./snippets/port";

const GHOST_CLASS = "cm-ghostCompletion";
const GHOST_TAIL_CLASS = "cm-ghostTail";
export const SNIPPET_CHIP_CLASS = "cm-ghostSnippet";

const MIN_COMMAND_LETTERS = 2;
const MIN_WORD_LETTERS = 3;
const MAX_OPTIONS_SCANNED = 2000;
const DISMISSED_WORD_LIMIT = 256;

export type GhostKind = "word" | "snippet" | "ai";

export interface GhostSuggestion {
  pos: number;
  text: string;
  kind: GhostKind;
  label?: string;
  recordId?: string;
  from?: number;
  source?: CompletionSource;
}

export type GhostHint = (state: EditorState) => Omit<GhostSuggestion, "kind"> | null;

const setGhost = StateEffect.define<GhostSuggestion | null>();
const setDismissed = StateEffect.define<number | null>();
const setDismissedHint = StateEffect.define<number>();

const dismissedField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setDismissed)) return effect.value;
    }
    if (tr.docChanged || tr.selection) return null;
    return value;
  },
});

const dismissedHintField = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setDismissedHint)) return effect.value;
    }
    if (value === null || (!tr.docChanged && !tr.selection)) return value;
    if (!tr.docChanged) return null;
    const start = tr.changes.mapPos(value, 1);
    const head = tr.state.selection.main.head;
    if (head < start || head - start > DISMISSED_WORD_LIMIT) return null;
    return /\s/u.test(tr.state.sliceDoc(start, head)) ? null : start;
  },
});

class GhostWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly label: string | null,
  ) {
    super();
  }

  eq(other: GhostWidget): boolean {
    return other.text === this.text && other.label === this.label;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = GHOST_CLASS;
    span.textContent = this.text;
    span.setAttribute("aria-hidden", "true");
    if (this.label === null) return span;
    const chip = document.createElement("span");
    chip.className = SNIPPET_CHIP_CLASS;
    chip.textContent = `⇥ ${this.label}`;
    const hint = document.createElement("span");
    hint.setAttribute("aria-hidden", "true");
    hint.append(...(this.text ? [span] : []), chip);
    return hint;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

function typedAt(tr: Transaction, pos: number): string | null {
  if (!tr.isUserEvent("input.type")) return null;
  let inserted: string | null = null;
  let single = true;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    if (inserted !== null || fromA !== pos || toA !== pos) single = false;
    else inserted = text.toString();
  });
  if (!single || !inserted) return null;
  const head = tr.newSelection.main;
  return head.empty && head.head === pos + (inserted as string).length ? inserted : null;
}

function followsLatinBesideRtl(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  return hasRtlText(line.text) && firstStrongDirection(line.text.slice(0, pos - line.from).slice(-1)) === "ltr";
}

function ghostDecorations(state: EditorState, ghost: GhostSuggestion | null): DecorationSet {
  if (!ghost) return Decoration.none;
  if (ghost.kind !== "snippet" && followsLatinBesideRtl(state, ghost.pos)) {
    const tail = Decoration.mark({ class: GHOST_TAIL_CLASS, attributes: { "data-ghost": ghost.text } });
    return Decoration.set(tail.range(ghost.pos - 1, ghost.pos));
  }
  const widget = new GhostWidget(ghost.text, ghost.kind === "snippet" ? (ghost.label ?? "") : null);
  return Decoration.set(Decoration.widget({ widget, side: 1 }).range(ghost.pos));
}

const ghostField = StateField.define<GhostSuggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setGhost)) return effect.value;
    }
    if (value && tr.docChanged) {
      const typed = typedAt(tr, value.pos);
      if (typed && value.text.startsWith(typed) && value.text.length > typed.length) {
        return { ...value, pos: value.pos + typed.length, text: value.text.slice(typed.length) };
      }
    }
    if (tr.docChanged || tr.selection) return null;
    return value;
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => ghostDecorations(state, state.field(field))),
});

function typedPrefix(before: string, length: number): string | null {
  if (length <= 0 || length > before.length) return null;
  const text = before.slice(before.length - length);
  if (text.startsWith("\\")) {
    return /^\\[A-Za-z@]+$/u.test(text) &&
      text.length >= MIN_COMMAND_LETTERS + 1
      ? text
      : null;
  }
  if (before[before.length - length - 1] === "\\") {
    return /^[A-Za-z@]+$/u.test(text) && text.length >= MIN_COMMAND_LETTERS
      ? text
      : null;
  }
  if (!/^\p{L}/u.test(text) || /\s/u.test(text)) return null;
  return text.length >= MIN_WORD_LETTERS ? text : null;
}

function overlapLength(before: string, label: string): number {
  for (let length = Math.min(before.length, label.length - 1); length > 0; length--) {
    if (before.endsWith(label.slice(0, length))) return length;
  }
  return 0;
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

export function atWordEnd(state: EditorState, pos: number): boolean {
  return !WORD_CHARACTER.test(state.sliceDoc(pos, Math.min(state.doc.length, pos + 1)));
}

export function dismissedSnippetHint(state: EditorState): number | null {
  return state.field(dismissedHintField, false) ?? null;
}

function previewLabel(option: Completion, prefix: string): string | null {
  const label = optionText(option);
  if (label.length <= prefix.length || !label.startsWith(prefix)) return null;
  return label;
}

function optionText(option: Completion): string {
  return typeof option.apply === "string" ? option.apply : option.label;
}

function bestOption(
  options: readonly Completion[],
  prefix: string,
): { option: Completion; text: string } | null {
  let best: { option: Completion; text: string } | null = null;
  let bestBoost = Number.NEGATIVE_INFINITY;
  const scanned = Math.min(options.length, MAX_OPTIONS_SCANNED);
  for (let index = 0; index < scanned; index++) {
    const text = previewLabel(options[index], prefix);
    if (!text) continue;
    const boost = options[index].boost ?? 0;
    if (
      boost > bestBoost ||
      (boost === bestBoost && best !== null && text.length < best.text.length)
    ) {
      best = { option: options[index], text };
      bestBoost = boost;
    }
  }
  return best;
}

function syncResult(
  source: CompletionSource,
  context: CompletionContext,
): CompletionResult | null {
  let result: ReturnType<CompletionSource>;
  try {
    result = source(context);
  } catch {
    return null;
  }
  return result && !(result instanceof Promise) ? result : null;
}

function ghostAnchor(view: EditorView): number | null {
  const selection = view.state.selection.main;
  if (!selection.empty || view.state.readOnly) return null;
  const pos = selection.head;
  if (view.state.field(dismissedField, false) === pos) return null;
  return atWordEnd(view.state, pos) ? pos : null;
}

function popupGhost(
  view: EditorView,
  before: string,
  pos: number,
): GhostSuggestion | null {
  const selected = selectedCompletion(view.state);
  if (!selected) return null;
  const prefix = typedPrefix(before, overlapLength(before, optionText(selected)));
  if (!prefix) return null;
  const label = previewLabel(selected, prefix);
  return label ? { pos, text: label.slice(prefix.length), kind: "word" } : null;
}

function sourceGhost(
  view: EditorView,
  sources: CompletionSource[],
  before: string,
  pos: number,
): GhostSuggestion | null {
  const context = new CompletionContext(view.state, pos, false);
  for (const source of sources) {
    const result = syncResult(source, context);
    if (!result) continue;
    const prefix = typedPrefix(before, pos - result.from);
    if (!prefix) continue;
    const best = bestOption(result.options, prefix);
    if (best) {
      return {
        pos,
        text: best.text.slice(prefix.length),
        kind: "word",
        label: best.option.label,
        source,
      };
    }
  }
  return null;
}

function applySourceOption(view: EditorView, ghost: GhostSuggestion): boolean {
  if (!ghost.source || ghost.label === undefined) return false;
  const result = syncResult(ghost.source, new CompletionContext(view.state, ghost.pos, false));
  const option = result?.options.find((candidate) => candidate.label === ghost.label);
  if (!result || typeof option?.apply !== "function") return false;
  option.apply(view, option, result.from, ghost.pos);
  return true;
}

function hintStart(ghost: Omit<GhostSuggestion, "kind">): number {
  return ghost.from ?? ghost.pos;
}

function hintGhost(state: EditorState, hint: GhostHint, pos: number): GhostSuggestion | null {
  const found = hint(state);
  if (!found || found.pos !== pos) return null;
  if (dismissedSnippetHint(state) === hintStart(found)) return null;
  return { ...found, kind: "snippet" };
}

function computeGhost(
  view: EditorView,
  sources: CompletionSource[],
  syntax: CompletionSyntax,
  hint: GhostHint | undefined,
): GhostSuggestion | null {
  const pos = ghostAnchor(view);
  if (pos === null) return null;
  const before = boundedCompletionContext(view.state, pos);
  if (!before || /\s$/u.test(before)) return null;
  const words = sources.length > 0;

  if (completionStatus(view.state) === "active") return words ? popupGhost(view, before, pos) : null;

  const snippet = hint ? hintGhost(view.state, hint, pos) : null;
  if (snippet) return snippet;

  if (!words || !isCompletionTextLexicallyTriggered(before, syntax)) return null;

  return sourceGhost(view, sources, before, pos);
}

function acceptSnippetGhost(view: EditorView, ghost: GhostSuggestion): boolean {
  const runtime = loadedSnippetRuntime();
  if (ghost.kind !== "snippet" || ghost.recordId === undefined || !runtime) return false;
  const record = snippetPort(view.state)?.library().byId(ghost.recordId);
  return record ? runtime.insertSnippet(view, record, hintStart(ghost), ghost.pos, "hint") : false;
}

export function acceptGhostSuggestion(view: EditorView, kind: "snippet" | "ai-or-word"): boolean {
  const ghost = view.state.field(ghostField, false);
  const main = view.state.selection.main;
  if (!ghost || ghost.pos !== main.head || !main.empty) return false;
  if (kind === "snippet") return acceptSnippetGhost(view, ghost);
  if (ghost.kind === "snippet") return false;
  if (applySourceOption(view, ghost)) return true;
  view.dispatch({
    changes: { from: ghost.pos, insert: ghost.text },
    selection: { anchor: ghost.pos + ghost.text.length },
    effects: setGhost.of(null),
    userEvent: "input.complete",
    scrollIntoView: true,
  });
  return true;
}

export function clearGhostCompletion(view: EditorView): boolean {
  const ghost = view.state.field(ghostField, false);
  const popupOpen = completionStatus(view.state) === "active";
  if (!ghost) {
    const caret = view.state.selection.main;
    if (popupOpen && caret.empty) {
      view.dispatch({ effects: setDismissed.of(caret.head) });
    }
    return false;
  }
  view.dispatch({
    effects: [
      setGhost.of(null),
      ghost.kind === "snippet" ? setDismissedHint.of(hintStart(ghost)) : setDismissed.of(ghost.pos),
    ],
  });
  return !popupOpen;
}

const ghostTheme = EditorView.baseTheme({
  [`.${GHOST_CLASS}, .${GHOST_TAIL_CLASS}::after`]: {
    opacity: "0.45",
    pointerEvents: "none",
    userSelect: "none",
  },
  [`.${GHOST_TAIL_CLASS}::after`]: {
    content: "attr(data-ghost)",
  },
});

const ghostCore: Extension = [
  ghostField,
  dismissedField,
  dismissedHintField,
  ghostTheme,
  Prec.highest(keymap.of([{ key: "Escape", run: clearGhostCompletion }])),
];

function sameGhost(a: GhostSuggestion | null, b: GhostSuggestion | null): boolean {
  return a?.text === b?.text && a?.pos === b?.pos && a?.kind === b?.kind && a?.recordId === b?.recordId;
}

export function ghostCompletion(
  sources: CompletionSource[],
  syntax: CompletionSyntax = "generic",
  hint?: GhostHint,
): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      private scheduled = false;
      private destroyed = false;

      constructor(readonly view: EditorView) {
        this.schedule();
      }

      update(update: ViewUpdate) {
        const previousStatus = completionStatus(update.startState);
        const nextStatus = completionStatus(update.state);
        const popupChanged =
          previousStatus !== nextStatus ||
          (nextStatus === "active" &&
            selectedCompletion(update.startState) !== selectedCompletion(update.state));
        if (update.docChanged || update.selectionSet || popupChanged) {
          this.schedule();
        }
      }

      schedule() {
        if (this.scheduled) return;
        this.scheduled = true;
        queueMicrotask(() => {
          this.scheduled = false;
          if (this.destroyed) return;
          this.refresh();
        });
      }

      refresh() {
        const view = this.view;
        if (!view.dom.isConnected) return;
        const next = computeGhost(view, sources, syntax, hint);
        const current = view.state.field(ghostField, false) ?? null;
        if (sameGhost(next, current) || (!next && current?.kind === "ai")) return;
        view.dispatch({ effects: setGhost.of(next) });
      }

      destroy() {
        this.destroyed = true;
      }
    },
  );

  return [ghostCore, plugin];
}

export interface GhostRequest {
  before: string;
  after: string;
  signal: AbortSignal;
  onText: (text: string) => void;
}

export type GhostRequester = (request: GhostRequest) => Promise<void>;

export interface RequestedGhostOptions {
  enabled?: () => boolean;
  warm?: () => void;
  delayMs?: number;
  onAccept?: () => void;
}

const REQUEST_DELAY_MS = 75;
const WARM_AFTER_MS = 30_000;
const REQUEST_BEFORE_CHARS = 4000;
const REQUEST_BEFORE_BLOCK = 1024;
const REQUEST_AFTER_CHARS = 1000;
const CACHE_SIZE = 64;
const CACHE_TAIL_CHARS = 200;
const CLOSING_TAIL = /^[\s)\]}$]*$/u;
const textEncoder = new TextEncoder();
const suggestionBytes = new Uint8Array(320);

interface CachedGhost {
  tail: string;
  after: string;
  text: string;
}

interface PendingGhost {
  controller: AbortController;
  origin: number;
  before: string;
  after: string;
  typed: string;
  raw: string;
  ahead: boolean;
}

function requestAnchor(state: EditorState): number | null {
  const selection = state.selection;
  if (selection.ranges.length > 1 || !selection.main.empty || state.readOnly) return null;
  if (completionStatus(state) === "active" || state.field(ghostField, false)) return null;
  const pos = selection.main.head;
  if (state.field(dismissedField, false) === pos) return null;
  if (dismissedSnippetHint(state) === null && snippetHintBlocksAi(state)) return null;
  const line = state.doc.lineAt(pos);
  if (!/\S/u.test(state.sliceDoc(line.from, pos))) return null;
  return CLOSING_TAIL.test(state.sliceDoc(pos, line.to)) ? pos : null;
}

function hintDismissedIn(update: ViewUpdate): boolean {
  return update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setDismissedHint)));
}

function typedEdit(transaction: Transaction): boolean {
  return (
    transaction.docChanged &&
    (transaction.isUserEvent("input") || transaction.isUserEvent("delete"))
  );
}

function firstLine(text: string): string {
  return text.split(/\r?\n/u, 1)[0] ?? "";
}

function requestWindow(state: EditorState, pos: number): { before: string; after: string } {
  const from = Math.max(0, pos - REQUEST_BEFORE_CHARS);
  const start = from - (from % REQUEST_BEFORE_BLOCK);
  const doc = state.doc;
  return {
    before: doc.sliceString(start, pos),
    after: doc.sliceString(pos, Math.min(doc.length, pos + REQUEST_AFTER_CHARS)),
  };
}

function withoutEcho(raw: string, before: string, done: boolean): string {
  let text = firstLine(raw);
  const lineBefore = before.slice(before.lastIndexOf("\n") + 1);
  if (lineBefore.trim()) {
    if (text.startsWith(lineBefore)) text = text.slice(lineBefore.length);
    else if (!done && lineBefore.startsWith(text)) return "";
  }
  return /\s$/u.test(before) ? text.trimStart() : text;
}

function shortened(text: string): string {
  const { read } = textEncoder.encodeInto(text, suggestionBytes);
  if (read === text.length) return text;
  const space = text.slice(0, read + 1).search(/\s\S*$/u);
  return text.slice(0, space > read / 2 ? space : read);
}

function answerEnded(raw: string, before: string): boolean {
  const text = withoutEcho(raw, before, false);
  return /\r?\n/u.test(raw) || shortened(text) !== text;
}

function fittedGhostText(raw: string, before: string, after: string, done: boolean): string {
  let fitted = withoutEcho(raw, before, done);
  if (!done) {
    const cut = fitted.search(/\s\S*$/u);
    return cut > 0 ? fitted.slice(0, cut) : "";
  }
  fitted = shortened(fitted).trimEnd();
  const tail = firstLine(after).trim();
  if (tail && fitted.endsWith(tail)) fitted = fitted.slice(0, -tail.length).trimEnd();
  return fitted;
}

export function requestedGhostCompletion(
  request: GhostRequester,
  options: RequestedGhostOptions = {},
): Extension {
  const delay = options.delayMs ?? REQUEST_DELAY_MS;
  const enabled = () => !options.enabled || options.enabled();
  const plugin = ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | null = null;
      private ticket = 0;
      private pending: PendingGhost | null = null;
      private ahead: PendingGhost | null = null;
      private contact = Number.NEGATIVE_INFINITY;
      private awaitingPopup = false;
      private readonly cache: CachedGhost[] = [];

      constructor(readonly view: EditorView) {}

      update(update: ViewUpdate) {
        if (this.snippetTookOver(update)) return;
        const popup = completionStatus(update.state);
        if (this.awaitingPopup && popup !== "pending") {
          this.awaitingPopup = false;
          if (popup === null) this.schedule(0);
        }
        if (!update.docChanged && !update.selectionSet) return;
        const hadAiGhost = update.startState.field(ghostField, false)?.kind === "ai";
        const accepted = update.transactions.some((tr) => tr.isUserEvent("input.complete"));
        if (accepted && hadAiGhost) options.onAccept?.();
        if (!accepted && !update.state.field(ghostField, false)) this.dropAhead();
        if (this.followTyping(update)) return;
        this.cancel();
        if (!update.transactions.some(typedEdit) || !enabled()) return;
        this.warm();
        this.schedule(accepted || this.cachedAt(update.state) ? 0 : delay);
      }

      private snippetTookOver(update: ViewUpdate): boolean {
        const before = update.startState.field(ghostField, false);
        const after = update.state.field(ghostField, false);
        if (after?.kind === "snippet" && before?.kind !== "snippet") {
          this.cancel();
          this.dropAhead();
          return true;
        }
        if (hintDismissedIn(update) && enabled()) {
          this.schedule(0);
          return true;
        }
        return false;
      }

      private cachedAt(state: EditorState): boolean {
        const pos = requestAnchor(state);
        if (pos === null) return false;
        const { before, after } = requestWindow(state, pos);
        return this.fromCache(before, after) !== null;
      }

      private warm() {
        const now = Date.now();
        if (now - this.contact < WARM_AFTER_MS) return;
        this.contact = now;
        options.warm?.();
      }

      private followTyping(update: ViewUpdate): boolean {
        const pending = this.pending;
        if (!pending) return false;
        for (const tr of update.transactions) {
          if (!tr.docChanged && !tr.selection) continue;
          const typed = typedAt(tr, pending.origin + pending.typed.length);
          if (!typed) return false;
          pending.typed += typed;
        }
        const known = fittedGhostText(pending.raw, pending.before, pending.after, false);
        return known.length >= pending.typed.length
          ? known.startsWith(pending.typed)
          : pending.typed.startsWith(known);
      }

      private schedule(wait: number) {
        const ticket = ++this.ticket;
        const run = () => {
          if (this.ticket === ticket) this.fire();
        };
        if (wait <= 0) queueMicrotask(run);
        else this.timer = setTimeout(run, wait);
      }

      private fire() {
        this.timer = null;
        const state = this.view.state;
        if (!enabled()) return;
        const pos = requestAnchor(state);
        if (pos === null) return;
        const { before, after } = requestWindow(state, pos);
        const cached = this.fromCache(before, after);
        if (cached) {
          if (this.popupHides(state)) return;
          this.view.dispatch({ effects: setGhost.of({ pos, text: cached, kind: "ai" }) });
          return;
        }
        const current = this.pending;
        if (current && sameContext(current, before, after)) {
          this.show(current, fittedGhostText(current.raw, current.before, current.after, false));
          return;
        }
        const ahead = this.ahead;
        if (ahead && sameContext(ahead, before, after)) {
          this.ahead = null;
          ahead.ahead = false;
          ahead.origin = pos;
          this.pending = ahead;
          this.show(ahead, fittedGhostText(ahead.raw, ahead.before, ahead.after, false));
          return;
        }
        this.pending = this.start(pos, before, after, false);
      }

      private start(origin: number, before: string, after: string, ahead: boolean): PendingGhost {
        this.contact = Date.now();
        const pending: PendingGhost = {
          controller: new AbortController(),
          origin,
          before,
          after,
          typed: "",
          raw: "",
          ahead,
        };
        const live = () => this.pending === pending || this.ahead === pending;
        request({
          before,
          after,
          signal: pending.controller.signal,
          onText: (text) => {
            if (!live()) return;
            pending.raw = text;
            if (answerEnded(text, before)) this.finish(pending);
            else if (!pending.ahead) this.show(pending, fittedGhostText(text, before, after, false));
          },
        }).then(
          () => {
            if (live()) this.finish(pending);
          },
          () => {
            if (this.pending === pending) this.pending = null;
            if (this.ahead === pending) this.ahead = null;
          },
        );
        return pending;
      }

      private finish(pending: PendingGhost) {
        if (this.pending === pending) this.pending = null;
        if (this.ahead === pending) this.ahead = null;
        pending.controller.abort();
        const text = fittedGhostText(pending.raw, pending.before, pending.after, true);
        if (!text) return;
        this.remember(pending.before, pending.after, text);
        if (pending.ahead) return;
        if (!this.show(pending, text)) {
          this.schedule(0);
          return;
        }
        this.lookAhead(pending, text);
      }

      private lookAhead(pending: PendingGhost, text: string) {
        if (this.ahead || !enabled() || completionStatus(this.view.state) === "active") return;
        const before = pending.before + text;
        if (this.fromCache(before, pending.after) !== null) return;
        this.ahead = this.start(pending.origin + text.length, before, pending.after, true);
      }

      private show(pending: PendingGhost, text: string): boolean {
        if (!text.startsWith(pending.typed)) return false;
        const rest = text.slice(pending.typed.length);
        const pos = pending.origin + pending.typed.length;
        const state = this.view.state;
        if (!rest || state.selection.main.head !== pos || !state.selection.main.empty) return true;
        if (this.popupHides(state)) return true;
        const shown = state.field(ghostField, false);
        if (shown?.pos === pos && shown.text === rest) return true;
        this.view.dispatch({ effects: setGhost.of({ pos, text: rest, kind: "ai" }) });
        return true;
      }

      private popupHides(state: EditorState): boolean {
        const popup = completionStatus(state);
        if (popup === "active") return true;
        if (popup !== "pending" || state.field(ghostField, false)) return false;
        this.awaitingPopup = true;
        return true;
      }

      private remember(before: string, after: string, text: string) {
        const tail = before.slice(-CACHE_TAIL_CHARS);
        const head = firstLine(after);
        const index = this.cache.findIndex((entry) => entry.tail === tail && entry.after === head);
        if (index >= 0) this.cache.splice(index, 1);
        this.cache.push({ tail, after: head, text });
        if (this.cache.length > CACHE_SIZE) this.cache.shift();
      }

      private fromCache(before: string, after: string): string | null {
        const head = firstLine(after);
        for (let index = this.cache.length - 1; index >= 0; index--) {
          const entry = this.cache[index];
          if (entry.after !== head) continue;
          for (let typed = 0; typed < entry.text.length; typed++) {
            if (before.endsWith(entry.tail + entry.text.slice(0, typed))) {
              return entry.text.slice(typed);
            }
          }
        }
        return null;
      }

      private dropAhead() {
        this.ahead?.controller.abort();
        this.ahead = null;
      }

      private cancel() {
        this.awaitingPopup = false;
        this.ticket++;
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
        this.pending?.controller.abort();
        this.pending = null;
      }

      destroy() {
        this.cancel();
        this.dropAhead();
      }
    },
  );
  return [ghostCore, plugin];
}

function sameContext(pending: PendingGhost, before: string, after: string): boolean {
  return (
    pending.before.slice(-CACHE_TAIL_CHARS) === before.slice(-CACHE_TAIL_CHARS) &&
    firstLine(pending.after) === firstLine(after)
  );
}

export function pendingGhostCompletion(view: EditorView): string | null {
  return view.state.field(ghostField, false)?.text ?? null;
}
