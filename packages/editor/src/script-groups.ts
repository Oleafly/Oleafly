import { completionStatus, pickedCompletion } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import {
  EditorSelection,
  EditorState,
  Prec,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type ChangeDesc,
  type ChangeSpec,
  type Extension,
  type SelectionRange,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { isBackslashEscaped } from "@oleafly/latex";
import { latexBalancedGroupEnd } from "./latex-lexical";
import { typedAtSelection, vimOwnsInput } from "./latex-structure-commands";
import { autoExpandYieldsTo } from "./snippets/loader";

export type ScriptMark = "^" | "_";

export interface ActiveScriptGroup {
  readonly mark: ScriptMark;
  readonly from: number;
  readonly bodyFrom: number;
  readonly caret: number;
  readonly bodyTo: number;
  readonly to: number;
  readonly head: string;
  readonly tail: string;
  readonly body: string;
  readonly innerDepth: number;
}

export interface ScriptStartPlan {
  readonly markAt: number;
  readonly requiresPair: boolean;
}

export interface ScriptCompletionPlan {
  readonly from: number;
  readonly to: number;
}

export interface ScriptGroupSyntax {
  readonly open: string;
  readonly close: string;
  innerDepth(head: string, tail: string): number | null;
  planStart(state: EditorState, pos: number, text: string): ScriptStartPlan | null;
  planCompletion?(
    state: EditorState,
    from: number,
    to: number,
  ): ScriptCompletionPlan | null;
  validBody(body: string, mark: ScriptMark): boolean;
  bodyTakes(state: EditorState, group: ActiveScriptGroup, text: string): boolean;
  splitAt?(state: EditorState, group: ActiveScriptGroup, mark: ScriptMark): number | null;
  planShrink(group: ActiveScriptGroup): string | null;
  trailingOpLength(body: string): number;
  isSimple(body: string): boolean;
}

export interface ScriptAtom<Kind extends string> {
  readonly next: number;
  readonly kind: Kind;
}

export interface ScriptSeparator {
  readonly next: number;
  readonly allowsSign: boolean;
}

export interface ParsedScriptBody<Kind extends string> {
  readonly leadingSign: boolean;
  readonly hasOperator: boolean;
  readonly trailingOp: boolean;
  readonly trailingOpAllowsSign: boolean;
  readonly lastAtom: string;
  readonly lastAtomKind: Kind;
}

const ESCAPE_WINDOW = 64;
const BASE_SCAN_LIMIT = 256;
const LETTER = /^\p{L}$/u;

export const SIMPLE_CLOSERS: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
};

export const INNER_CLOSERS: ReadonlySet<string> = new Set([")", "]", "}"]);

export function words(list: string): ReadonlySet<string> {
  return new Set(list.split(" "));
}

export function isScriptDigit(character: string | undefined): boolean {
  return character !== undefined && character >= "0" && character <= "9";
}

export function isScriptLetter(character: string | undefined): boolean {
  return character !== undefined && LETTER.test(character);
}

export function isScriptSign(character: string | undefined): boolean {
  return character === "+" || character === "-";
}

export function scriptMark(character: string | undefined): ScriptMark | null {
  return character === "^" || character === "_" ? character : null;
}

export function lastCodePointLength(text: string): number {
  if (text.length < 2) return text.length;
  return (text.codePointAt(text.length - 2) ?? 0) > 0xffff ? 2 : 1;
}

function braceUnlessSimple(syntax: ScriptGroupSyntax, body: string): string {
  return syntax.isSimple(body) ? body : `${syntax.open}${body}${syntax.close}`;
}

export type BasicAtomKind = "digit" | "letter" | "group";

export function readBasicAtom(
  body: string,
  start: number,
): ScriptAtom<BasicAtomKind> | null {
  const ch = body[start];
  const closer = SIMPLE_CLOSERS[ch];
  if (closer) {
    const end = latexBalancedGroupEnd(body, start, ch, closer);
    return end === null ? null : { next: end, kind: "group" };
  }
  if (isScriptDigit(ch)) {
    let cursor = start + 1;
    while (cursor < body.length && isScriptDigit(body[cursor])) cursor += 1;
    return { next: cursor, kind: "digit" };
  }
  if (isScriptLetter(ch)) {
    let cursor = start + 1;
    while (
      cursor < body.length &&
      (isScriptLetter(body[cursor]) || isScriptDigit(body[cursor]))
    ) {
      cursor += 1;
    }
    return { next: cursor, kind: "letter" };
  }
  return null;
}

export function parseScriptBody<Kind extends string>(
  body: string,
  readAtom: (body: string, start: number) => ScriptAtom<Kind> | null,
  readSeparator: (body: string, cursor: number) => ScriptSeparator | null,
): ParsedScriptBody<Kind> | null {
  if (body.length < 2) return null;
  const leadingSign = isScriptSign(body[0]);
  let cursor = leadingSign ? 1 : 0;
  const first = readAtom(body, cursor);
  if (!first) return null;
  let lastAtom = body.slice(cursor, first.next);
  let lastAtomKind = first.kind;
  let hasOperator = false;
  cursor = first.next;
  while (cursor < body.length) {
    const separator = readSeparator(body, cursor);
    if (!separator) return null;
    hasOperator = true;
    cursor = separator.next;
    let allowsSign = separator.allowsSign;
    if (allowsSign && isScriptSign(body[cursor])) {
      cursor += 1;
      allowsSign = false;
    }
    if (cursor === body.length) {
      return {
        leadingSign,
        hasOperator,
        trailingOp: true,
        trailingOpAllowsSign: allowsSign,
        lastAtom,
        lastAtomKind,
      };
    }
    const atom = readAtom(body, cursor);
    if (!atom) return null;
    lastAtom = body.slice(cursor, atom.next);
    lastAtomKind = atom.kind;
    cursor = atom.next;
  }
  return {
    leadingSign,
    hasOperator,
    trailingOp: false,
    trailingOpAllowsSign: false,
    lastAtom,
    lastAtomKind,
  };
}

export function operandStarts(
  parsed: ParsedScriptBody<string>,
  text: string,
): boolean {
  return (
    isScriptDigit(text) ||
    isScriptLetter(text) ||
    text === "(" ||
    text === "[" ||
    (parsed.trailingOpAllowsSign && isScriptSign(text))
  );
}

export function scalarTakes(
  group: ActiveScriptGroup,
  parsed: ParsedScriptBody<string>,
  text: string,
): boolean {
  if (isScriptDigit(text)) return true;
  if (isScriptLetter(text)) return parsed.lastAtomKind !== "digit";
  return (
    text === group.mark &&
    parsed.leadingSign &&
    !parsed.hasOperator &&
    parsed.lastAtomKind === "letter"
  );
}

export const SCRIPT_OPERATORS = words("+ - /");

export function scriptOperators(enabled: boolean): ReadonlySet<string> {
  return enabled ? SCRIPT_OPERATORS : new Set<string>();
}

export function trailingOperatorLength(
  body: string,
  ops: ReadonlySet<string>,
): number {
  const last = body.at(-1);
  if (last === undefined) return 0;
  if (isScriptSign(last) && ops.has(body.at(-2) ?? "")) return 2;
  return ops.has(last) ? 1 : 0;
}

export function operatorSplitAt(
  parsed: ParsedScriptBody<string>,
  body: string,
  ops: ReadonlySet<string>,
  sameMark: boolean,
): number | null {
  if (parsed.trailingOp || (!sameMark && parsed.lastAtomKind === "digit")) return null;
  let cut = body.length - parsed.lastAtom.length;
  if (isScriptSign(body[cut - 1]) && ops.has(body[cut - 2] ?? "")) cut -= 1;
  return ops.has(body[cut - 1] ?? "") ? cut - 1 : null;
}

export function operatorPrefixBefore(
  window: string,
  windowFrom: number,
  ops: ReadonlySet<string>,
  atomStart: (text: string, end: number) => number | null,
): number | null {
  let cursor = window.length;
  if (cursor >= 2 && isScriptSign(window[cursor - 1]) && ops.has(window[cursor - 2])) {
    cursor -= 1;
  }
  if (cursor < 3 || !ops.has(window[cursor - 1])) return null;
  const lhsStart = atomStart(window, cursor - 1);
  if (lhsStart === null || lhsStart < 1 || !scriptMark(window[lhsStart - 1])) return null;
  return windowFrom + lhsStart - 1;
}

export function limitPrefixBefore(
  state: EditorState,
  window: string,
  windowFrom: number,
  ops: ReadonlySet<string>,
  atomStart: (text: string, end: number) => number | null,
  takesLimits: (state: EditorState, markAt: number) => boolean,
): number | null {
  const markAt = operatorPrefixBefore(window, windowFrom, ops, atomStart);
  return markAt !== null && window[markAt - windowFrom] === "_" && takesLimits(state, markAt)
    ? markAt
    : null;
}

export function simpleInnerDepth(head: string, tail: string): number | null {
  const closers: string[] = [];
  for (const ch of head) {
    const closer = SIMPLE_CLOSERS[ch];
    if (closer) closers.push(closer);
    else if (INNER_CLOSERS.has(ch)) {
      if (closers.at(-1) !== ch) return null;
      closers.pop();
    }
  }
  return tail === closers.slice().reverse().join("") ? closers.length : null;
}

export function escapedAt(state: EditorState, pos: number): boolean {
  const from = Math.max(0, pos - ESCAPE_WINDOW);
  return isBackslashEscaped(state.sliceDoc(from, pos), pos - from);
}

export function markUsableAt(
  state: EditorState,
  scriptAt: (state: EditorState, at: number) => boolean,
  markAt: number,
  mark: ScriptMark,
): boolean {
  if (markAt < 0 || state.sliceDoc(markAt, markAt + 1) !== mark) return false;
  if (state.sliceDoc(Math.max(0, markAt - 1), markAt) === mark) return false;
  return !escapedAt(state, markAt) && scriptAt(state, markAt);
}

export function groupStartIn(
  text: string,
  last: number,
  open: string,
  close: string,
): number | null {
  let depth = 0;
  for (let i = last; i >= 0; i -= 1) {
    const ch = text[i];
    if (isBackslashEscaped(text, i)) continue;
    if (ch === close) depth += 1;
    if (ch !== open) continue;
    depth -= 1;
    if (depth === 0) return i;
  }
  return null;
}

function wordStartIn(text: string, last: number): number {
  if (!isScriptLetter(text[last])) return last;
  let start = last;
  while (start > 0 && isScriptLetter(text[start - 1])) start -= 1;
  const cmd =
    start > 0 && text[start - 1] === "\\" && !isBackslashEscaped(text, start - 1);
  return cmd ? start - 1 : last;
}

export function tokenStartBefore(
  state: EditorState,
  open: string,
  close: string,
  end: number,
): number | null {
  if (end <= 0) return null;
  const from = Math.max(0, end - BASE_SCAN_LIMIT);
  const text = state.sliceDoc(from, end);
  const last = text.length - 1;
  const start =
    text[last] === close && !isBackslashEscaped(text, last)
      ? groupStartIn(text, last, open, close)
      : wordStartIn(text, last);
  return start === null ? null : from + start;
}

export function baseCarries(
  state: EditorState,
  open: string,
  close: string,
  markAt: number,
  mark: ScriptMark,
): boolean {
  const start = tokenStartBefore(state, open, close, markAt);
  return (
    start !== null &&
    start > 0 &&
    state.sliceDoc(start - 1, start) === mark &&
    !escapedAt(state, start - 1)
  );
}

class ScriptGroup extends RangeValue {
  constructor(
    readonly open: string,
    readonly close: string,
  ) {
    super();
  }
}

ScriptGroup.prototype.startSide = 1;
ScriptGroup.prototype.endSide = -1;

interface ScriptGroupInsertion {
  readonly from: number;
  readonly to: number;
  readonly open: string;
  readonly close: string;
}

const trackGroup = StateEffect.define<ScriptGroupInsertion>({
  map: (value, mapping) =>
    mapping.empty
      ? value
      : {
          ...value,
          from: mapping.mapPos(value.from, 1),
          to: mapping.mapPos(value.to, -1),
        },
});

const retyping = new WeakSet<EditorView>();
const capturedChanges = new WeakMap<EditorView, ChangeDesc>();

function groupStillTracked(
  state: EditorState,
  syntax: ScriptGroupSyntax,
  from: number,
  to: number,
  value: ScriptGroup,
): boolean {
  const bodyFrom = from + value.open.length;
  const bodyTo = to - value.close.length;
  if (
    bodyFrom > bodyTo ||
    state.sliceDoc(from, bodyFrom) !== value.open ||
    state.sliceDoc(bodyTo, to) !== value.close
  ) {
    return false;
  }
  return state.selection.ranges.some(
    (range) =>
      range.empty &&
      range.head >= bodyFrom &&
      range.head <= bodyTo &&
      syntax.innerDepth(
        state.sliceDoc(bodyFrom, range.head),
        state.sliceDoc(range.head, bodyTo),
      ) !== null,
  );
}

function createScriptGroupsField(
  syntax: ScriptGroupSyntax,
): StateField<RangeSet<ScriptGroup>> {
  return StateField.define<RangeSet<ScriptGroup>>({
    create: () => RangeSet.empty,
    update(set, tr) {
      let next = set;
      if (next.size > 0) {
        next = next.map(tr.changes).update({
          filter: (from, to, value) =>
            groupStillTracked(tr.state, syntax, from, to, value),
        });
      }
      for (const effect of tr.effects) {
        if (!effect.is(trackGroup)) continue;
        const { from, to, open, close } = effect.value;
        next = next.update({
          add: [new ScriptGroup(open, close).range(from, to)],
        });
      }
      return next;
    },
  });
}

function activeGroupAt(
  state: EditorState,
  syntax: ScriptGroupSyntax,
  set: RangeSet<ScriptGroup>,
  pos: number,
): ActiveScriptGroup | null {
  let found: ActiveScriptGroup | null = null;
  set.between(pos, pos, (from, to) => {
    const bodyFrom = from + syntax.open.length;
    const bodyTo = to - syntax.close.length;
    if (
      pos < bodyFrom ||
      pos > bodyTo ||
      state.sliceDoc(from, bodyFrom) !== syntax.open ||
      state.sliceDoc(bodyTo, to) !== syntax.close
    ) {
      return;
    }
    const mark = scriptMark(state.sliceDoc(from - 1, from));
    if (!mark) return;
    const head = state.sliceDoc(bodyFrom, pos);
    const tail = state.sliceDoc(pos, bodyTo);
    const innerDepth = syntax.innerDepth(head, tail);
    if (innerDepth === null) return;
    const body = head + tail;
    if (!syntax.validBody(body, mark)) return;
    found = { mark, from, bodyFrom, caret: pos, bodyTo, to, head, tail, body, innerDepth };
    return false;
  });
  return found;
}

function activeGroups(
  state: EditorState,
  syntax: ScriptGroupSyntax,
  field: StateField<RangeSet<ScriptGroup>>,
): readonly ActiveScriptGroup[] | null {
  const set = state.field(field, false);
  if (!set || set.size === 0) return null;
  const groups: ActiveScriptGroup[] = [];
  for (const range of state.selection.ranges) {
    if (!range.empty) return null;
    const group = activeGroupAt(state, syntax, set, range.head);
    if (!group) return null;
    groups.push(group);
  }
  return groups;
}

function changeEachGroup(
  state: EditorState,
  groups: readonly ActiveScriptGroup[],
  plan: (group: ActiveScriptGroup, index: number) => {
    changes: ChangeSpec;
    range: SelectionRange;
  },
): TransactionSpec {
  let index = 0;
  return state.changeByRange(() => plan(groups[index], index++));
}

function retype(view: EditorView, text: string): ChangeDesc | null {
  const { from, to } = view.state.selection.main;
  let pending: Transaction | null = null;
  const insert = (): Transaction => {
    pending ??= view.state.update(view.state.replaceSelection(text), {
      userEvent: "input.type",
      scrollIntoView: true,
    });
    return pending;
  };
  capturedChanges.delete(view);
  retyping.add(view);
  let handled = false;
  try {
    handled = view.state
      .facet(EditorView.inputHandler)
      .some((handler) => handler(view, from, to, text, insert));
  } finally {
    retyping.delete(view);
  }
  if (!handled) {
    const tr = insert();
    view.dispatch(tr);
    return tr.changes;
  }
  const changes = capturedChanges.get(view) ?? null;
  capturedChanges.delete(view);
  return changes;
}

function startGroups(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  text: string,
): boolean {
  const state = view.state;
  const plans: { bodyFrom: number; pos: number; requiresPair: boolean }[] = [];
  for (const range of state.selection.ranges) {
    if (!range.empty) return false;
    const plan = syntax.planStart(state, range.head, text);
    if (!plan) return false;
    plans.push({
      bodyFrom: plan.markAt + 1,
      pos: range.head,
      requiresPair: plan.requiresPair,
    });
  }
  let step1: ChangeDesc | null;
  if (plans.some((plan) => plan.requiresPair)) {
    step1 = retype(view, text);
  } else {
    const tr = state.update(state.replaceSelection(text), {
      userEvent: "input.type",
      scrollIntoView: true,
    });
    view.dispatch(tr);
    step1 = tr.changes;
  }
  if (!step1) return true;
  const typed = view.state;
  if (typed.selection.ranges.length !== plans.length) return true;
  const mapped = plans.map((plan, i) => ({
    from: step1.mapPos(plan.bodyFrom, -1),
    end: step1.mapPos(plan.pos, 1),
    head: typed.selection.ranges[i].head,
    requiresPair: plan.requiresPair,
  }));
  if (mapped.some((entry) => entry.requiresPair && entry.end <= entry.head)) {
    return true;
  }
  let index = 0;
  view.dispatch({
    ...typed.changeByRange((range) => {
      const entry = mapped[index++];
      return {
        changes: [
          { from: entry.from, insert: syntax.open },
          { from: entry.end, insert: syntax.close },
        ],
        range: EditorSelection.cursor(range.head + syntax.open.length),
        effects: trackGroup.of({
          from: entry.from,
          to: entry.end + syntax.open.length + syntax.close.length,
          open: syntax.open,
          close: syntax.close,
        }),
      };
    }),
    annotations: isolateHistory.of("full"),
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
}

function leaveGroups(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  groups: readonly ActiveScriptGroup[],
): void {
  const trailing = groups.map((group) =>
    group.innerDepth === 0 ? syntax.trailingOpLength(group.body) : 0,
  );
  if (trailing.some((len) => len > 0)) {
    view.dispatch({
      ...changeEachGroup(view.state, groups, (group, i) => {
        const len = trailing[i];
        if (len === 0) return { changes: [], range: EditorSelection.cursor(group.to) };
        const kept = group.body.slice(0, -len);
        const op = group.body.slice(-len);
        const insert = braceUnlessSimple(syntax, kept) + op;
        return {
          changes: [{ from: group.from, to: group.to, insert }],
          range: EditorSelection.cursor(group.from + insert.length),
        };
      }),
      scrollIntoView: true,
    });
    return;
  }
  view.dispatch({
    selection: EditorSelection.create(
      groups.map((group) => EditorSelection.cursor(group.to)),
      view.state.selection.mainIndex,
    ),
    scrollIntoView: true,
  });
}

function stepOverInnerCloser(
  view: EditorView,
  groups: readonly ActiveScriptGroup[],
  text: string,
): boolean {
  if (
    !INNER_CLOSERS.has(text) ||
    !groups.every((group) => group.innerDepth > 0 && group.tail.startsWith(text))
  ) {
    return false;
  }
  view.dispatch({
    ...changeEachGroup(view.state, groups, (group) => ({
      changes: [{ from: group.caret, to: group.caret + text.length, insert: text }],
      range: EditorSelection.cursor(group.caret + text.length),
    })),
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
}

function outerGroupUnclosed(
  state: EditorState,
  syntax: ScriptGroupSyntax,
  group: ActiveScriptGroup,
  after: string,
): boolean {
  const { open, close } = syntax;
  const before = state.sliceDoc(Math.max(0, group.from - 1 - BASE_SCAN_LIMIT), group.from - 1);
  return (
    groupStartIn(`${before}${close}`, before.length, open, close) !== null &&
    latexBalancedGroupEnd(`${open}${after}`, 0, open, close) === null
  );
}

function stepOverCloser(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  groups: readonly ActiveScriptGroup[],
): void {
  const { close } = syntax;
  const state = view.state;
  view.dispatch({
    ...changeEachGroup(state, groups, (group) => {
      const changes: ChangeSpec[] = [{ from: group.caret, to: group.to, insert: close }];
      const after = state.sliceDoc(group.to, group.to + BASE_SCAN_LIMIT);
      let head = group.to;
      if (after.startsWith(close)) {
        head += close.length;
      } else if (outerGroupUnclosed(state, syntax, group, after)) {
        changes.push({ from: group.to, insert: close });
        head += close.length;
      }
      return { changes, range: EditorSelection.cursor(head) };
    }),
    userEvent: "input.type",
    scrollIntoView: true,
  });
}

function splitGroups(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  groups: readonly ActiveScriptGroup[],
  mark: ScriptMark,
  cuts: readonly number[],
): void {
  view.dispatch({
    ...changeEachGroup(view.state, groups, (group, i) => {
      const cut = cuts[i];
      const kept = group.body.slice(0, cut);
      const insert = `${braceUnlessSimple(syntax, kept)}${group.body.slice(cut)}${mark}`;
      return {
        changes: [{ from: group.from, to: group.to, insert }],
        range: EditorSelection.cursor(group.from + insert.length),
      };
    }),
    userEvent: "input.type",
    scrollIntoView: true,
  });
}

function groupInput(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  groups: readonly ActiveScriptGroup[],
  text: string,
): boolean {
  if (groups.some((group) => group.innerDepth > 0)) {
    return stepOverInnerCloser(view, groups, text);
  }
  if (groups.every((group) => syntax.bodyTakes(view.state, group, text))) {
    return false;
  }
  if (text === syntax.close) {
    stepOverCloser(view, syntax, groups);
    return true;
  }
  const mark = scriptMark(text);
  const cuts = mark ? groups.map((group) => syntax.splitAt?.(view.state, group, mark) ?? null) : [];
  if (mark && cuts.every((cut): cut is number => cut !== null)) {
    splitGroups(view, syntax, groups, mark, cuts);
    return true;
  }
  leaveGroups(view, syntax, groups);
  retype(view, text);
  return true;
}

function isSingleCodePoint(text: string): boolean {
  return text.length === 1 || (text.length === 2 && (text.codePointAt(0) ?? 0) > 0xffff);
}

function scriptInput(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  field: StateField<RangeSet<ScriptGroup>>,
  text: string,
): boolean {
  if (retyping.has(view) || !isSingleCodePoint(text) || view.state.readOnly) {
    return false;
  }
  const groups = activeGroups(view.state, syntax, field);
  return groups
    ? groupInput(view, syntax, groups, text)
    : startGroups(view, syntax, text);
}

function shrinkGroups(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  field: StateField<RangeSet<ScriptGroup>>,
): boolean {
  if (view.state.readOnly || vimOwnsInput(view)) return false;
  const groups = activeGroups(view.state, syntax, field);
  if (!groups) return false;
  const inserts = groups.map((group) => syntax.planShrink(group));
  if (!inserts.every((insert): insert is string => insert !== null)) return false;
  view.dispatch({
    ...changeEachGroup(view.state, groups, (group, i) => {
      const insert = inserts[i];
      return {
        changes: [{ from: group.from, to: group.to, insert }],
        range: EditorSelection.cursor(group.from + insert.length),
      };
    }),
    userEvent: "delete.backward",
    scrollIntoView: true,
  });
  return true;
}

function leaveBeforeNewline(
  view: EditorView,
  syntax: ScriptGroupSyntax,
  field: StateField<RangeSet<ScriptGroup>>,
): void {
  if (
    view.state.readOnly ||
    vimOwnsInput(view) ||
    completionStatus(view.state) === "active"
  ) {
    return;
  }
  const groups = activeGroups(view.state, syntax, field);
  if (groups?.every((group) => group.innerDepth === 0)) {
    leaveGroups(view, syntax, groups);
  }
}

function singleChangedRange(tr: Transaction): { from: number; to: number } | null {
  let from = -1;
  let to = -1;
  let count = 0;
  tr.changes.iterChangedRanges((_a, _b, fromB, toB) => {
    from = fromB;
    to = toB;
    count += 1;
  });
  return count === 1 && to > from ? { from, to } : null;
}

function isWrappableInsert(tr: Transaction): boolean {
  if (tr.annotation(pickedCompletion) !== undefined) return true;
  if (tr.isUserEvent("input.complete")) return true;
  return tr.isUserEvent("input.type") && tr.annotation(isolateHistory) === "full";
}

function completionWrapFilter(
  syntax: ScriptGroupSyntax,
  field: StateField<RangeSet<ScriptGroup>>,
): Extension {
  const planCompletion = syntax.planCompletion;
  if (!planCompletion) return [];
  return EditorState.transactionFilter.of((tr) => {
    if (
      !tr.docChanged ||
      tr.state.readOnly ||
      tr.state.selection.ranges.length !== 1 ||
      !isWrappableInsert(tr) ||
      tr.effects.some((effect) => effect.is(trackGroup)) ||
      activeGroups(tr.startState, syntax, field) !== null
    ) {
      return tr;
    }
    const changed = singleChangedRange(tr);
    if (!changed) return tr;
    const plan = planCompletion(tr.state, changed.from, changed.to);
    const sel = tr.state.selection.main;
    if (!plan || sel.from < plan.from || sel.to > plan.to) return tr;
    const { open, close } = syntax;
    const wrapChanges = tr.state.changes([
      { from: plan.from, insert: open },
      { from: plan.to, insert: close },
    ]);
    const picked = tr.annotation(pickedCompletion);
    return {
      changes: tr.changes.compose(wrapChanges),
      selection: EditorSelection.range(
        sel.anchor + open.length,
        sel.head + open.length,
      ),
      effects: [
        ...StateEffect.mapEffects(tr.effects, wrapChanges),
        trackGroup.of({
          from: plan.from,
          to: plan.to + open.length + close.length,
          open,
          close,
        }),
      ],
      annotations: picked
        ? [pickedCompletion.of(picked), isolateHistory.of("full")]
        : [isolateHistory.of("full")],
      userEvent: tr.isUserEvent("input.type") ? "input.type" : "input.complete",
      scrollIntoView: true,
    };
  });
}

export function scriptGroups(syntax: ScriptGroupSyntax): Extension {
  const field = createScriptGroupsField(syntax);
  return [
    field,
    completionWrapFilter(syntax, field),
    EditorView.updateListener.of((update) => {
      if (retyping.has(update.view) && update.docChanged) {
        const previous = capturedChanges.get(update.view);
        capturedChanges.set(
          update.view,
          previous ? previous.composeDesc(update.changes) : update.changes,
        );
      }
    }),
    autoExpandYieldsTo.of((state) => activeGroups(state, syntax, field) !== null),
    Prec.highest(
      EditorView.inputHandler.of(
        (view, from, to, text) =>
          typedAtSelection(view, from, to) &&
          scriptInput(view, syntax, field, text),
      ),
    ),
    Prec.highest(
      keymap.of([
        { key: "Backspace", run: (view) => shrinkGroups(view, syntax, field) },
        {
          key: "Enter",
          run: (view) => {
            leaveBeforeNewline(view, syntax, field);
            return false;
          },
        },
      ]),
    ),
  ];
}
