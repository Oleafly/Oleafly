import type { EditorState, Extension } from "@codemirror/state";
import {
  isScriptDigit,
  isScriptLetter,
  isScriptSign,
  lastCodePointLength,
  limitPrefixBefore,
  markUsableAt,
  operandStarts,
  parseScriptBody,
  readBasicAtom,
  scalarTakes,
  scriptGroups,
  scriptMark,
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
  const start = end - 1;
  return isScriptDigit(text[start]) || isScriptLetter(text[start]) ? start : null;
}

function isSingleToken(body: string): boolean {
  return body.length > 0 && body.length === lastCodePointLength(body);
}

function planTypstStart(
  state: EditorState,
  pos: number,
  text: string,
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
    : limitPrefixBefore(state, window, windowFrom, LIMIT_OPS, atomStartBefore, baseTakesLimits);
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
): ScriptSeparator | null {
  const ch = body[cursor];
  return ch === "^" || ch === "_" || (mark === "_" && LIMIT_OPS.has(ch))
    ? { next: cursor + 1, allowsSign: true }
    : null;
}

function parseTypstBody(
  body: string,
  mark: ScriptMark,
): ParsedScriptBody<BasicAtomKind> | null {
  return parseScriptBody(body, readBasicAtom, (text, cursor) =>
    readTypstSeparator(text, cursor, mark),
  );
}

function typstBodyTakes(
  state: EditorState,
  group: ActiveScriptGroup,
  text: string,
): boolean {
  const parsed = parseTypstBody(group.body, group.mark);
  if (!parsed) return false;
  if (parsed.trailingOp) return operandStarts(parsed, text);
  if (group.mark === "_" && LIMIT_OPS.has(text) && baseTakesLimits(state, group.from - 1)) {
    return true;
  }
  return parsed.lastAtomKind !== "group" && scalarTakes(group, parsed, text);
}

function typstTrailingOpLength(body: string): number {
  return trailingOperatorLength(body, LIMIT_OPS);
}

function typstPlanShrink(group: ActiveScriptGroup): string | null {
  if (group.innerDepth > 0) return null;
  const rest = group.body.slice(0, -lastCodePointLength(group.body));
  if (isSingleToken(rest)) return rest;
  const op = typstTrailingOpLength(rest);
  return op > 0 && isSingleToken(rest.slice(0, -op)) ? rest : null;
}

const TYPST_SYNTAX: ScriptGroupSyntax = {
  open: "(",
  close: ")",
  innerDepth: simpleInnerDepth,
  planStart: planTypstStart,
  validBody: (body, mark) => parseTypstBody(body, mark) !== null,
  bodyTakes: typstBodyTakes,
  planShrink: typstPlanShrink,
  trailingOpLength: typstTrailingOpLength,
  isSimple: isSingleToken,
};

export function typstScriptGroups(): Extension {
  return scriptGroups(TYPST_SYNTAX);
}
