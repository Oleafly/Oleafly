import type { EditorState, Extension } from "@codemirror/state";
import {
  baseCarries,
  isScriptDigit,
  isScriptLetter,
  isScriptSign,
  lastCodePointLength,
  markUsableAt,
  readBasicAtom,
  scriptGroups,
  scriptMark,
  SIMPLE_CLOSERS,
  simpleInnerDepth,
  splitOperatorTail,
  words,
  type ActiveScriptGroup,
  type BasicAtomKind,
  type ScriptGroupSyntax,
  type ScriptMark,
  type ScriptShrinkPlan,
  type ScriptStartPlan,
} from "./script-groups";
import { typstContextAt } from "./typst-editing";

const TYPST_BIG_OPS = words(
  "sum product integral lim max min sup inf union inter",
);
const BINARY_OP = words("+ - / , =");
const UNARY_AFTER_OP = words("/ , =");
const WORD_AT_END = /([A-Za-z]+)$/u;

function typstScriptAt(state: EditorState, at: number): boolean {
  return typstContextAt(state, at) === "math";
}

function typstBaseIsBigOp(state: EditorState, markAt: number): boolean {
  const word = WORD_AT_END.exec(
    state.sliceDoc(Math.max(0, markAt - 16), markAt),
  )?.[1];
  return word !== undefined && TYPST_BIG_OPS.has(word);
}

function typstOpAllowed(
  state: EditorState,
  mark: ScriptMark,
  markAt: number,
  lhs: string,
  op: string,
): boolean {
  if (!isScriptDigit(lhs) && !isScriptLetter(lhs)) return false;
  if (op === "+" || op === "-") return !isScriptDigit(lhs);
  if (op === "/") return true;
  if (op === ",") return mark === "_";
  return mark === "_" && typstBaseIsBigOp(state, markAt);
}

function matchTypstOpStart(
  state: EditorState,
  window: string,
  windowFrom: number,
): number | null {
  let cursor = window.length;
  if (
    cursor >= 2 &&
    isScriptSign(window[cursor - 1]) &&
    UNARY_AFTER_OP.has(window[cursor - 2])
  ) {
    cursor -= 1;
  }
  if (cursor < 3 || !BINARY_OP.has(window[cursor - 1])) return null;
  const mark = scriptMark(window[cursor - 3]);
  if (!mark) return null;
  const markAt = windowFrom + cursor - 3;
  return typstOpAllowed(state, mark, markAt, window[cursor - 2], window[cursor - 1])
    ? markAt
    : null;
}

function planTypstStart(
  state: EditorState,
  pos: number,
  text: string,
): ScriptStartPlan | null {
  if (pos < 2) return null;
  const after = state.sliceDoc(pos, pos + 1);
  if (isScriptLetter(after) || isScriptDigit(after)) return null;
  const windowFrom = Math.max(0, pos - 16);
  const window = state.sliceDoc(windowFrom, pos);
  let markAt: number | null = null;
  let requiresPair = false;
  if (text === "(" || text === "[") {
    markAt = matchTypstOpStart(state, window, windowFrom);
    requiresPair = true;
  } else if (isScriptDigit(text) || isScriptLetter(text)) {
    markAt =
      isScriptSign(window.at(-1)) && scriptMark(window.at(-2))
        ? pos - 2
        : matchTypstOpStart(state, window, windowFrom);
  }
  if (markAt === null) return null;
  const mark = scriptMark(state.sliceDoc(markAt, markAt + 1));
  if (!mark || !markUsableAt(state, typstScriptAt, markAt, mark)) return null;
  return requiresPair ? { markAt, requiresPair } : { markAt };
}

interface ParsedTypstBody {
  readonly hasOp: boolean;
  readonly atomKind: BasicAtomKind;
  readonly trailingOp: boolean;
  readonly allowsSign: boolean;
}

function typstSeparatorAllowsSign(ch: string, mark: ScriptMark): boolean | null {
  if (ch === "+" || ch === "-") return false;
  if (ch === "/" || ch === "^" || ch === "_") return true;
  if (mark === "_" && (ch === "," || ch === "=")) return true;
  return null;
}

function parseTypstBody(
  body: string,
  mark: ScriptMark,
): ParsedTypstBody | null {
  if (body.length < 2) return null;
  let cursor = isScriptSign(body[0]) ? 1 : 0;
  const first = readBasicAtom(body, cursor);
  if (!first) return null;
  let atomKind = first.kind;
  let hasOp = false;
  cursor = first.next;
  while (cursor < body.length) {
    let allowsSign = typstSeparatorAllowsSign(body[cursor], mark);
    if (allowsSign === null) return null;
    hasOp = true;
    cursor += 1;
    if (allowsSign && cursor < body.length && isScriptSign(body[cursor])) {
      cursor += 1;
      allowsSign = false;
    }
    if (cursor === body.length) {
      return { hasOp, atomKind, trailingOp: true, allowsSign };
    }
    const atom = readBasicAtom(body, cursor);
    if (!atom) return null;
    atomKind = atom.kind;
    cursor = atom.next;
  }
  return { hasOp, atomKind, trailingOp: false, allowsSign: false };
}

function typstTakesAfterScalar(
  state: EditorState,
  group: ActiveScriptGroup,
  parsed: ParsedTypstBody,
  text: string,
): boolean {
  if (isScriptDigit(text) || text === "/") return true;
  if (isScriptLetter(text)) return parsed.atomKind !== "digit";
  if (text === "+" || text === "-") return parsed.hasOp || parsed.atomKind !== "digit";
  if (group.mark === "_" && text === ",") return true;
  if (group.mark === "_" && text === "=") return typstBaseIsBigOp(state, group.from - 1);
  return (
    text === group.mark &&
    isScriptSign(group.body[0]) &&
    !parsed.hasOp &&
    parsed.atomKind === "letter"
  );
}

function typstBodyTakes(
  state: EditorState,
  group: ActiveScriptGroup,
  text: string,
): boolean {
  const parsed = parseTypstBody(group.body, group.mark);
  if (!parsed) return false;
  if (parsed.trailingOp) {
    return (
      isScriptDigit(text) ||
      isScriptLetter(text) ||
      text === "(" ||
      text === "[" ||
      (parsed.allowsSign && isScriptSign(text))
    );
  }
  if (parsed.atomKind === "group") return text === "+" || text === "-" || text === "/";
  return typstTakesAfterScalar(state, group, parsed, text);
}

function typstTrailingOpLength(body: string): number {
  const last = body.at(-1);
  if (!last || !BINARY_OP.has(last)) return 0;
  const before = body.at(-2);
  return isScriptSign(last) && before && UNARY_AFTER_OP.has(before) ? 2 : 1;
}

function typstPlanShrink(group: ActiveScriptGroup): ScriptShrinkPlan | null {
  if (group.innerDepth > 0) {
    const last = group.head.at(-1);
    if (
      !last ||
      !SIMPLE_CLOSERS[last] ||
      group.tail !== SIMPLE_CLOSERS[last]
    ) {
      return null;
    }
    const rest = group.head.slice(0, -1);
    const opLen = typstTrailingOpLength(rest);
    return opLen > 0 && rest.length - opLen === 1 ? { insert: rest } : null;
  }
  const rem = group.body.slice(0, -lastCodePointLength(group.body));
  if (rem.length === 1) return { insert: rem };
  const opLen = typstTrailingOpLength(rem);
  return opLen > 0 && rem.length - opLen === 1 ? { insert: rem } : null;
}

const TYPST_SYNTAX: ScriptGroupSyntax = {
  open: "(",
  close: ")",
  innerDepth: simpleInnerDepth,
  planStart: planTypstStart,
  validBody: (_state, mark, _markAt, body) => parseTypstBody(body, mark) !== null,
  bodyTakes: typstBodyTakes,
  planSplit: (state, group, mark) =>
    group.innerDepth === 0 &&
    (mark === group.mark || baseCarries(state, "(", ")", group.from - 1, mark))
      ? splitOperatorTail(group.body, group.mark, (kept) => kept.length === 1)
      : null,
  planShrink: typstPlanShrink,
  trailingOpLength: typstTrailingOpLength,
  unwrapSimple: (body) => body.length === 1,
  scriptAt: typstScriptAt,
};

export function typstScriptGroups(): Extension {
  return scriptGroups(TYPST_SYNTAX);
}
