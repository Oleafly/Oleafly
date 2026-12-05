import { clearSnippet, type Completion, pickedCompletion, startCompletion } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import {
  type Annotation,
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type StateEffect,
  Transaction,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  type BodyNode,
  bodyUses,
  parseCodeMirrorTemplate,
  type RenderEnv,
  type Rendered,
  renderBody,
  type SnippetLanguage,
  type SnippetRecord,
} from "@oleafly/snippets";
import { editorMessageOr } from "../message-keys";
import { editorMessage } from "../messages";
import { scheduleFlashEnd, snippetFlashEffect } from "./flash";
import { clearOvertyped, overtypedText } from "./overtype";
import { type SnippetPort, snippetPort } from "./port";
import {
  fieldOffersList,
  firstFieldSelection,
  needsSnippetSession,
  pushSnippetSession,
  type SnippetSession,
  snippetSessionFor,
  snippetSessionInstall,
} from "./session";

export type SnippetTriggerKind = "list" | "tab" | "auto" | "hint" | "palette";

interface SnippetInsertOptions {
  captures?: readonly string[];
  completion?: Completion;
  rangeEffect?: (from: number, to: number) => StateEffect<unknown>;
}

interface InsertPlan extends Pick<SnippetInsertOptions, "completion" | "rangeEffect"> {
  nodes: BodyNode[];
  recordId: string;
  name: string | null;
  wraps: boolean;
  captures: readonly string[];
  clipboard: string;
  userEvent: string | null;
}

const INDENT_PROBE = 256;
const LEADING_INDENT = /^[ \t]*/;

export function snippetBody(record: SnippetRecord, language: SnippetLanguage | null): BodyNode[] | null {
  const bodies = record.bodies;
  return (language ? bodies[language] : undefined) ?? bodies.default ?? Object.values(bodies).find(Boolean) ?? null;
}

export function snippetName(record: SnippetRecord): string {
  return editorMessageOr(record.nameKey, record.name);
}

export function defaultLineComment(language: SnippetLanguage | null): string {
  return language === "latex" || language === "bibtex" ? "%" : "//";
}

interface CommentTokens {
  line?: string;
  block?: { open: string; close: string };
}

const DEFAULT_BLOCK_COMMENT: Readonly<Record<SnippetLanguage, readonly [string, string] | null>> = {
  latex: null,
  bibtex: null,
  typst: ["/*", "*/"],
  markdown: ["<!--", "-->"],
};

function commentTokens(state: EditorState, at: number, language: SnippetLanguage | null) {
  const tokens = state.languageDataAt<CommentTokens>("commentTokens", at);
  const block = tokens.find((token) => token.block)?.block;
  return {
    line: tokens.find((token) => token.line)?.line || defaultLineComment(language),
    block: block ? ([block.open, block.close] as const) : language ? DEFAULT_BLOCK_COMMENT[language] : null,
  };
}

interface Trigger {
  from: number;
  to: number;
  cursor: number;
}

function selectionText(state: EditorState, range: SelectionRange, trigger: Trigger, plan: InsertPlan): string {
  if (!plan.wraps) return "";
  if (!range.empty) return state.sliceDoc(range.from, range.to);
  return overtypedText(state, trigger.from, trigger.to) ?? "";
}

function renderEnv(
  state: EditorState,
  range: SelectionRange,
  trigger: Trigger,
  plan: InsertPlan,
  port: SnippetPort | null,
): RenderEnv {
  const line = state.doc.lineAt(trigger.from);
  const head = state.sliceDoc(line.from, Math.min(line.to, line.from + INDENT_PROBE));
  const caretLine = state.doc.lineAt(range.head);
  const word = state.wordAt(range.head);
  const language = port?.language() ?? null;
  const comments = commentTokens(state, trigger.from, language);
  return {
    selection: selectionText(state, range, trigger, plan),
    clipboard: plan.clipboard,
    now: new Date(),
    fileName: port?.filePath() ?? null,
    projectName: port?.projectName() ?? null,
    lineComment: comments.line,
    blockComment: comments.block,
    line: caretLine.text,
    lineNumber: caretLine.number,
    word: word ? state.sliceDoc(word.from, word.to) : "",
    cursor: trigger.cursor,
    captures: [...plan.captures],
    indent: (LEADING_INDENT.exec(head) as RegExpExecArray)[0],
    indentUnit: state.facet(indentUnit),
  };
}

function clearedCodeMirrorSnippet(state: EditorState): StateEffect<unknown>[] {
  const effects: StateEffect<unknown>[] = [];
  clearSnippet({ state, dispatch: (tr: Transaction) => effects.push(...tr.effects) });
  return effects;
}

function annotationsFor(plan: InsertPlan): Annotation<unknown>[] {
  return [
    isolateHistory.of("full"),
    ...(plan.userEvent ? [Transaction.userEvent.of(plan.userEvent)] : []),
    ...(plan.completion ? [pickedCompletion.of(plan.completion)] : []),
  ];
}

function announced(plan: InsertPlan): StateEffect<unknown>[] {
  return plan.name ? [EditorView.announce.of(editorMessage("snippets.inserted", { name: plan.name }))] : [];
}

function restSelection(rendered: Rendered, from: number): EditorSelection {
  const exitField = rendered.fields.find((field) => field.index === 0);
  if (!exitField) return EditorSelection.single(from + rendered.exit);
  return EditorSelection.create(
    exitField.ranges.map((range) => EditorSelection.range(from + range.from, from + range.to)),
  );
}

function insertAtMain(view: EditorView, plan: InsertPlan, from: number, to: number): void {
  const state = view.state;
  const port = snippetPort(state);
  const rendered = renderBody(plan.nodes, renderEnv(state, state.selection.main, { from, to, cursor: 0 }, plan, port));
  const session = needsSnippetSession(rendered) ? snippetSessionFor(plan.recordId, rendered, from) : null;
  const end = from + rendered.text.length;
  const flash = snippetFlashEffect(from, end);
  view.dispatch({
    changes: { from, to, insert: rendered.text },
    selection: session ? firstFieldSelection(session) : restSelection(rendered, from),
    effects: [
      clearOvertyped.of(null),
      ...clearedCodeMirrorSnippet(state),
      ...snippetSessionInstall(state),
      ...(session ? [pushSnippetSession.of(session)] : []),
      ...(flash ? [flash] : []),
      ...(plan.rangeEffect ? [plan.rangeEffect(from, end)] : []),
      ...announced(plan),
    ],
    annotations: annotationsFor(plan),
    scrollIntoView: true,
  });
  scheduleFlashEnd(view, flash);
  if (session && fieldOffersList(session.fields[0])) startCompletion(view);
}

interface Piece {
  start: number;
  end: number;
  rendered: Rendered;
}

function cursorPieces(state: EditorState, plan: InsertPlan, from: number, to: number): Piece[] {
  const port = snippetPort(state);
  const main = state.selection.main;
  const fromOffset = from - main.from;
  const toOffset = to - main.from;
  const replaced = state.sliceDoc(from, to);
  const pieces: Piece[] = [];
  state.selection.ranges.forEach((range, cursor) => {
    let start = range === main ? from : range.from + fromOffset;
    let end = range === main ? to : range.from + toOffset;
    if (range !== main && (start < 0 || end > state.doc.length || state.sliceDoc(start, end) !== replaced)) {
      start = range.from;
      end = range.to;
    }
    pieces.push({ start, end, rendered: renderBody(plan.nodes, renderEnv(state, range, { from: start, to: end, cursor }, plan, port)) });
  });
  return pieces;
}

function sessionAcrossCursors(recordId: string, pieces: readonly Piece[]): SnippetSession {
  let shift = 0;
  const sessions = pieces.map((piece) => {
    const session = snippetSessionFor(recordId, piece.rendered, piece.start + shift);
    shift += piece.rendered.text.length - (piece.end - piece.start);
    return session;
  });
  const [first] = sessions;
  const fields = first.fields.map((field, order) => ({
    ...field,
    ranges: sessions.flatMap((session) => session.fields[order]?.ranges ?? []),
  }));
  if (!fields.some((field) => field.index === 0)) {
    fields.push({ index: 0, ranges: sessions.map((session) => ({ from: session.exit, to: session.exit })) });
  }
  return { recordId, fields, mirrors: sessions.flatMap((session) => session.mirrors), active: 0, exit: first.exit };
}

function insertAtEachCursor(view: EditorView, plan: InsertPlan, from: number, to: number): void {
  const state = view.state;
  const pieces = cursorPieces(state, plan, from, to);
  const changes = pieces.map((piece) => ({ from: piece.start, to: piece.end, insert: piece.rendered.text }));
  const session = pieces.length > 0 && needsSnippetSession(pieces[0].rendered) ? sessionAcrossCursors(plan.recordId, pieces) : null;
  let shift = 0;
  const exits = pieces.map((piece) => {
    const exit = piece.start + shift + piece.rendered.exit;
    shift += piece.rendered.text.length - (piece.end - piece.start);
    return EditorSelection.cursor(exit);
  });
  view.dispatch({
    changes,
    selection: session ? firstFieldSelection(session) : EditorSelection.create(exits),
    effects: [
      clearOvertyped.of(null),
      ...clearedCodeMirrorSnippet(state),
      ...snippetSessionInstall(state),
      ...(session ? [pushSnippetSession.of(session)] : []),
      ...announced(plan),
    ],
    annotations: annotationsFor(plan),
    scrollIntoView: true,
  });
  if (session && fieldOffersList(session.fields[0])) startCompletion(view);
}

function runPlan(view: EditorView, plan: InsertPlan, from: number, to: number): void {
  if (view.state.selection.ranges.length > 1) insertAtEachCursor(view, plan, from, to);
  else insertAtMain(view, plan, from, to);
}

function withClipboard(view: EditorView, port: SnippetPort, plan: InsertPlan, from: number, to: number): void {
  const doc = view.state.doc;
  const selection = view.state.selection;
  const insert = (clipboard: string) => {
    if (view.state.doc !== doc || !view.state.selection.eq(selection)) return;
    runPlan(view, { ...plan, clipboard }, from, to);
  };
  port.readClipboard().then(insert, () => insert(""));
}

export function insertSnippet(
  view: EditorView,
  record: SnippetRecord,
  from: number,
  to: number,
  kind: SnippetTriggerKind,
  options: SnippetInsertOptions = {},
): boolean {
  const state = view.state;
  if (state.readOnly) return false;
  const port = snippetPort(state);
  const nodes = snippetBody(record, port?.language() ?? null);
  if (!nodes) return false;
  const plan: InsertPlan = {
    nodes,
    recordId: record.id,
    name: snippetName(record),
    wraps: record.wraps,
    captures: options.captures ?? [],
    clipboard: "",
    userEvent: kind === "auto" ? "input.type" : "input.complete",
    completion: options.completion,
    rangeEffect: options.rangeEffect,
  };
  if (port && bodyUses(nodes, "CLIPBOARD")) withClipboard(view, port, plan, from, to);
  else runPlan(view, plan, from, to);
  port?.recordUse(record.id);
  return true;
}

function insertNodes(
  view: EditorView,
  nodes: BodyNode[],
  from: number,
  to: number,
  completion: Completion | undefined,
): void {
  const main = view.state.selection.main;
  runPlan(
    view,
    {
      nodes,
      recordId: "",
      name: null,
      wraps: false,
      captures: [],
      clipboard: "",
      userEvent: completion ? "input.complete" : null,
      ...(completion ? { completion } : {}),
    },
    from,
    to === main.from ? main.to : to,
  );
}

export function insertTemplate(
  view: EditorView,
  template: string,
  from: number,
  to: number,
  completion?: Completion,
): void {
  insertNodes(view, parseCodeMirrorTemplate(template), from, to, completion);
}

export function templateApply(
  template: string,
): (view: EditorView, completion: Completion | null, from: number, to: number) => void {
  let nodes: BodyNode[] | null = null;
  return (view, completion, from, to) => {
    nodes ??= parseCodeMirrorTemplate(template);
    insertNodes(view, nodes, from, to, completion ?? undefined);
  };
}
