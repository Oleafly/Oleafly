import type { EditorState, Extension } from "@codemirror/state";
import {
  isScriptDigit,
  isScriptLetter,
  isScriptSign,
  lastCodePointLength,
  limitPrefixBefore,
  markUsableAt,
  operandStarts,
  operatorPrefixBefore,
  operatorSplitAt,
  parseScriptBody,
  readBasicAtom,
  scalarTakes,
  scriptGroups,
  scriptMark,
  scriptOperators,
  simpleInnerDepth,
  trailingOperatorLength,
  words,
  type ActiveScriptGroup,
  type BasicAtomKind,
  type ParsedScriptBody,
  type ScriptGroupSyntax,
  type ScriptMark,
  type ScriptSeparator,
  type ScriptStartPlan,
} from "./script-groups";
import { typstContextAt } from "./typst-editing";

const LIMIT_BASES = words("sum product integral lim max min sup inf union inter");
const LIMIT_OPS = words(", =");
const START_WINDOW = 16;

function typstScriptAt(state: EditorState, at: number): boolean {
  return typstContextAt(state, at) === "math";
}

function baseTakesLimits(state: EditorState, markAt: number): boolean {
  const before = state.sliceDoc(Math.max(0, markAt - START_WINDOW), markAt);
  let start = before.length;
  while (start > 0 && isScriptLetter(before[start - 1])) start -= 1;
  return LIMIT_BASES.has(before.slice(start));
}

function atomStartBefore(text: string, end: number): number | null {
  const inAtom = isScriptDigit(text[end - 1]) ? isScriptDigit : isScriptLetter;
  let start = end;
  while (start > 0 && inAtom(text[start - 1])) start -= 1;
  return start < end ? start : null;
}

function isSingleToken(body: string): boolean {
  return body.length > 0 && body.length === lastCodePointLength(body);
}

function planTypstStart(
  state: EditorState,
  pos: number,
  text: string,
  ops: ReadonlySet<string>,
): ScriptStartPlan | null {
  if (pos < 2) return null;
  const after = state.sliceDoc(pos, pos + 1);
  if (isScriptLetter(after) || isScriptDigit(after)) return null;
  const opening = text === "(" || text === "[";
  if (!opening && !isScriptDigit(text) && !isScriptLetter(text)) return null;
  const windowFrom = Math.max(0, pos - START_WINDOW);
  const window = state.sliceDoc(windowFrom, pos);
  const signed = !opening && isScriptSign(window.at(-1)) && scriptMark(window.at(-2)) !== null;
  const markAt = signed
    ? pos - 2
    : (limitPrefixBefore(state, window, windowFrom, LIMIT_OPS, atomStartBefore, baseTakesLimits) ??
      operatorPrefixBefore(window, windowFrom, ops, atomStartBefore));
  if (markAt === null) return null;
  const mark = scriptMark(state.sliceDoc(markAt, markAt + 1));
  return mark && markUsableAt(state, typstScriptAt, markAt, mark)
    ? { markAt, requiresPair: opening }
    : null;
}

function readTypstSeparator(
  body: string,
  cursor: number,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): ScriptSeparator | null {
  const ch = body[cursor];
  return ch === "^" || ch === "_" || ops.has(ch) || (mark === "_" && LIMIT_OPS.has(ch))
    ? { next: cursor + 1, allowsSign: true }
    : null;
}

function parseTypstBody(
  body: string,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): ParsedScriptBody<BasicAtomKind> | null {
  return parseScriptBody(body, readBasicAtom, (text, cursor) =>
    readTypstSeparator(text, cursor, mark, ops),
  );
}

function typstBodyTakes(
  state: EditorState,
  group: ActiveScriptGroup,
  text: string,
  ops: ReadonlySet<string>,
): boolean {
  const parsed = parseTypstBody(group.body, group.mark, ops);
  if (!parsed) return false;
  if (parsed.trailingOp) return operandStarts(parsed, text);
  if (ops.has(text)) return true;
  if (group.mark === "_" && LIMIT_OPS.has(text) && baseTakesLimits(state, group.from - 1)) {
    return true;
  }
  return parsed.lastAtomKind !== "group" && scalarTakes(group, parsed, text);
}

function typstSplitAt(
  group: ActiveScriptGroup,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): number | null {
  const parsed = parseTypstBody(group.body, group.mark, ops);
  return parsed ? operatorSplitAt(parsed, group.body, ops, mark === group.mark) : null;
}

function typstPlanShrink(group: ActiveScriptGroup, endOps: ReadonlySet<string>): string | null {
  if (group.innerDepth > 0) return null;
  const rest = group.body.slice(0, -lastCodePointLength(group.body));
  if (isSingleToken(rest)) return rest;
  const op = trailingOperatorLength(rest, endOps);
  return op > 0 && isSingleToken(rest.slice(0, -op)) ? rest : null;
}

function typstSyntax(ops: ReadonlySet<string>): ScriptGroupSyntax {
  const endOps = new Set([...LIMIT_OPS, ...ops]);
  return {
    open: "(",
    close: ")",
    innerDepth: simpleInnerDepth,
    planStart: (state, pos, text) => planTypstStart(state, pos, text, ops),
    validBody: (body, mark) => parseTypstBody(body, mark, ops) !== null,
    bodyTakes: (state, group, text) => typstBodyTakes(state, group, text, ops),
    splitAt: (_state, group, mark) => typstSplitAt(group, mark, ops),
    planShrink: (group) => typstPlanShrink(group, endOps),
    trailingOpLength: (body) => trailingOperatorLength(body, endOps),
    isSimple: isSingleToken,
  };
}

export function typstScriptGroups(operators = false): Extension {
  return scriptGroups(typstSyntax(scriptOperators(operators)));
}
