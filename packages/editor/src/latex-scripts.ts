import type { EditorState, Extension } from "@codemirror/state";
import { isBackslashEscaped } from "@oleafly/latex";
import {
  LATEX_DELIMITER_GLYPHS,
  latexDelimiterClosing,
  latexDelimiterGlyphForTrigger,
  latexDelimiterPrefixBefore,
  latexDelimiterTakesPartner,
  latexEmptyDelimiterPairAt,
} from "./latex-delimiters";
import {
  inLatexIgnoredRegion,
  latexBalancedGroupEnd,
  latexMaskedSlice,
  mathContextAt,
} from "./latex-lexical";
import {
  baseCarries,
  escapedAt,
  groupStartIn,
  INNER_CLOSERS,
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
  SIMPLE_CLOSERS,
  tokenStartBefore,
  trailingOperatorLength,
  words,
  type ActiveScriptGroup,
  type BasicAtomKind,
  type ParsedScriptBody,
  type ScriptAtom,
  type ScriptCompletionPlan,
  type ScriptGroupSyntax,
  type ScriptMark,
  type ScriptSeparator,
  type ScriptStartPlan,
} from "./script-groups";

const TEXT_ARGUMENTS = words(
  "emph mbox hbox fbox makebox framebox intertext shortintertext label tag url href begin end color colorbox fcolorbox",
);
const TRANSPOSE_LETTERS = words("T H");
const LIMIT_COMMANDS = words(
  "sum prod coprod int iint iiint iiiint idotsint oint bigcup bigcap bigsqcup bigvee bigwedge bigoplus bigotimes bigodot biguplus lim limsup liminf sup inf max min argmin argmax pr det vert rvert bigr",
);
const LIMIT_RELATIONS = words(
  "to rightarrow longrightarrow mapsto in notin le leq leqslant ge geq geqslant ne neq subset subseteq supset supseteq equiv sim approx mid",
);
const LIMIT_OPS = words(", : =");
const TWO_ARG_COMMANDS = words(
  "frac tfrac dfrac cfrac binom tbinom dbinom overset underset stackrel textcolor colorbox",
);
const STANDALONE_CLOSERS: ReadonlyMap<string, string> = new Map(
  LATEX_DELIMITER_GLYPHS.filter((glyph) => glyph.standalone).map((glyph) => [
    glyph.open,
    glyph.close,
  ]),
);

const COMMAND_BEFORE_GROUP = /\\([A-Za-z@]+)\*?\s*$/u;
const COMMAND_AT_END = /\\([A-Za-z]+)$/u;
const SIMPLE_COMMAND = /^\\[A-Za-z]+$/u;
const RELATION_TAIL = /\\([A-Za-z]+)( ?)$/u;
const LIMITS_TAIL = /\\(?:no)?limits$/u;
const SIZED_OPEN_AT = /^(\\[A-Za-z]+[ \t]*\\?)(\\[A-Za-z]+|[^A-Za-z\s\\])/u;
const CMD_START_AT = /^\\[A-Za-z]+/u;
const EMPTY_BRACES_TAIL = /^(?:\{\})+$/u;
const LETTERS = /^\p{L}{2,}$/u;
const MARK_TAIL = /[\^_]$/u;

const COMMAND_WINDOW = 64;
const ARGUMENT_SCAN_LIMIT = 1024;

type AtomKind = BasicAtomKind | "command" | "stars";

function textArgumentCommand(command: string): boolean {
  const name = command.toLowerCase();
  return (
    TEXT_ARGUMENTS.has(name) ||
    name.startsWith("text") ||
    name.endsWith("ref") ||
    name.includes("cite")
  );
}

function latexTextArgumentOpen(text: string): boolean {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if ((ch !== "{" && ch !== "}") || isBackslashEscaped(text, i)) continue;
    if (ch === "}") {
      depth += 1;
      continue;
    }
    if (depth > 0) {
      depth -= 1;
      continue;
    }
    const cmd = COMMAND_BEFORE_GROUP.exec(
      text.slice(Math.max(0, i - COMMAND_WINDOW), i),
    )?.[1];
    return cmd !== undefined && textArgumentCommand(cmd);
  }
  return false;
}

function latexScriptAt(state: EditorState, at: number): boolean {
  if (inLatexIgnoredRegion(state, at)) return false;
  const math = mathContextAt(state, at);
  if (math.from === null) return false;
  const from = Math.max(math.from + math.width, at - ARGUMENT_SCAN_LIMIT);
  return !latexTextArgumentOpen(latexMaskedSlice(state, from, at));
}

function delimiterOpenerAt(
  text: string,
  index: number,
): { length: number; closer: string } | null {
  const slice = text.slice(index);
  const sized = SIZED_OPEN_AT.exec(slice);
  const prefix = sized ? latexDelimiterPrefixBefore(sized[1]) : null;
  if (sized && prefix?.role === "open") {
    const glyph = latexDelimiterGlyphForTrigger(sized[2], prefix.escapedSlash);
    if (glyph && latexDelimiterTakesPartner(prefix.size, glyph)) {
      return { length: sized[0].length, closer: latexDelimiterClosing(prefix.size, glyph) };
    }
  }
  const cmd = CMD_START_AT.exec(slice)?.[0];
  const closer = cmd === undefined ? undefined : STANDALONE_CLOSERS.get(cmd);
  return cmd !== undefined && closer !== undefined ? { length: cmd.length, closer } : null;
}

function commandLength(text: string, index: number): number {
  return CMD_START_AT.exec(text.slice(index))?.[0].length ?? 2;
}

function skipBackslashInDepth(
  head: string,
  index: number,
  closers: string[],
): number {
  const opener = delimiterOpenerAt(head, index);
  if (opener) {
    closers.push(opener.closer);
    return index + opener.length;
  }
  const top = closers.at(-1);
  if (top?.startsWith("\\") && head.startsWith(top, index)) {
    closers.pop();
    return index + top.length;
  }
  return Math.min(head.length, index + commandLength(head, index));
}

function latexInnerDepth(head: string, tail: string): number | null {
  const closers: string[] = [];
  for (let i = 0; i < head.length; ) {
    const ch = head[i];
    if (ch === "\\") {
      i = skipBackslashInDepth(head, i, closers);
      continue;
    }
    const closer = SIMPLE_CLOSERS[ch];
    if (closer) closers.push(closer);
    else if (INNER_CLOSERS.has(ch)) {
      if (closers.at(-1) !== ch) return null;
      closers.pop();
    }
    i += 1;
  }
  const expected = closers.slice().reverse().join("");
  if (tail === expected) return closers.length;
  return closers.length > 0 &&
    tail.startsWith(expected) &&
    EMPTY_BRACES_TAIL.test(tail.slice(expected.length))
    ? closers.length
    : null;
}

function skipDelimiterGroup(body: string, start: number): number | null {
  const open = delimiterOpenerAt(body, start);
  if (!open) return null;
  let depth = 1;
  let cursor = start + open.length;
  while (cursor < body.length) {
    if (body[cursor] !== "\\") {
      cursor += 1;
      continue;
    }
    const nested = delimiterOpenerAt(body, cursor);
    if (nested?.closer === open.closer) {
      depth += 1;
      cursor += nested.length;
    } else if (body.startsWith(open.closer, cursor)) {
      depth -= 1;
      cursor += open.closer.length;
      if (depth === 0) return cursor;
    } else {
      cursor += commandLength(body, cursor);
    }
  }
  return null;
}

function baseTakesLimits(state: EditorState, markAt: number): boolean {
  let cursor = markAt;
  for (let step = 0; step < 2 && cursor > 0; step += 1) {
    const before = state.sliceDoc(Math.max(0, cursor - COMMAND_WINDOW), cursor);
    const limits = LIMITS_TAIL.exec(before);
    if (limits && !isBackslashEscaped(before, limits.index)) {
      cursor -= limits[0].length;
      continue;
    }
    const prev = tokenStartBefore(state, "{", "}", cursor);
    if (prev === null || prev < 1 || state.sliceDoc(prev - 1, prev) !== "^") break;
    if (escapedAt(state, prev - 1)) break;
    cursor = prev - 1;
  }
  if (cursor <= 0) return false;
  const tail = state.sliceDoc(Math.max(0, cursor - COMMAND_WINDOW), cursor);
  if (tail.endsWith("|")) return true;
  const match = COMMAND_AT_END.exec(tail);
  return (
    match !== null &&
    !isBackslashEscaped(tail, match.index) &&
    LIMIT_COMMANDS.has(match[1].toLowerCase())
  );
}

function takesLimits(state: EditorState, group: ActiveScriptGroup): boolean {
  return group.mark === "_" && baseTakesLimits(state, group.from - 1);
}

function isSimpleLatexToken(body: string): boolean {
  return (
    body.length > 0 &&
    (body.length === lastCodePointLength(body) || SIMPLE_COMMAND.test(body))
  );
}

function scanBackSimpleAtom(text: string, end: number): number | null {
  if (end < 2) return null;
  const start = end - 1;
  if (isScriptDigit(text[start])) return start;
  if (!isScriptLetter(text[start])) return null;
  let scan = start;
  while (scan > 0 && isScriptLetter(text[scan - 1])) scan -= 1;
  if (scan > 0 && text[scan - 1] === "\\" && !isBackslashEscaped(text, scan - 1)) {
    return scan - 1;
  }
  return scan === start ? start : null;
}

function continuedMarkAt(
  state: EditorState,
  window: string,
  windowFrom: number,
  ops: ReadonlySet<string>,
): number | null {
  return (
    limitPrefixBefore(state, window, windowFrom, LIMIT_OPS, scanBackSimpleAtom, baseTakesLimits) ??
    operatorPrefixBefore(window, windowFrom, ops, scanBackSimpleAtom)
  );
}

function relationPrefixAt(
  state: EditorState,
  window: string,
  windowFrom: number,
): { markAt: number; hasUnarySign: boolean } | null {
  const hasUnarySign = window.length > 1 && isScriptSign(window.at(-1));
  const head = hasUnarySign ? window.slice(0, -1) : window;
  const rel = COMMAND_AT_END.exec(head);
  if (!rel || !LIMIT_RELATIONS.has(rel[1]) || isBackslashEscaped(head, rel.index)) {
    return null;
  }
  const atomStart = scanBackSimpleAtom(head, rel.index);
  if (atomStart === null || atomStart < 1 || head[atomStart - 1] !== "_") {
    return null;
  }
  const markAt = windowFrom + atomStart - 1;
  return baseTakesLimits(state, markAt) ? { markAt, hasUnarySign } : null;
}

function markBeforeOptionalSign(
  window: string,
  windowFrom: number,
  end: number,
): number | null {
  let before = end;
  if (before >= 2 && isScriptSign(window[before - 1])) before -= 1;
  return before >= 1 && scriptMark(window[before - 1])
    ? windowFrom + before - 1
    : null;
}

function commandBeforeMark(window: string, windowFrom: number): number | null {
  const cmd = COMMAND_AT_END.exec(window);
  if (
    !cmd ||
    isBackslashEscaped(window, cmd.index) ||
    latexDelimiterPrefixBefore(window) !== null
  ) {
    return null;
  }
  return markBeforeOptionalSign(window, windowFrom, cmd.index);
}

function matchDelimiterStart(
  state: EditorState,
  window: string,
  windowFrom: number,
  text: string,
  ops: ReadonlySet<string>,
): number | null {
  if (window.length === 0) return null;
  const sized = latexDelimiterPrefixBefore(window);
  if (sized?.role === "open") {
    const glyph = latexDelimiterGlyphForTrigger(text, sized.escapedSlash);
    if (glyph && latexDelimiterTakesPartner(sized.size, glyph)) {
      const markAt = markBeforeOptionalSign(
        window,
        windowFrom,
        window.length - sized.length,
      );
      if (markAt !== null) return markAt;
    }
  }
  if (text === "{") return commandBeforeMark(window, windowFrom);
  return (
    markBeforeOptionalSign(window, windowFrom, window.length) ??
    (text === "[" ? commandBeforeMark(window, windowFrom) : null) ??
    continuedMarkAt(state, window, windowFrom, ops) ??
    relationPrefixAt(state, window, windowFrom)?.markAt ??
    null
  );
}

function matchTwoCharStart(
  window: string,
  windowFrom: number,
  text: string,
): number | null {
  if (window.length < 2) return null;
  const mark = scriptMark(window.at(-2));
  if (!mark) return null;
  const first = window.slice(-1);
  const at = windowFrom + window.length - 2;
  if ((text === "*" && mark === "^" && first === "*") || (text === "\\" && isScriptSign(first))) {
    return at;
  }
  if (!isScriptDigit(text) && !isScriptLetter(text)) return null;
  if (isScriptSign(first)) return at;
  if (isScriptDigit(first)) return isScriptDigit(text) ? at : null;
  if (!isScriptLetter(first)) return null;
  return mark === "^" && TRANSPOSE_LETTERS.has(first) ? null : at;
}

function matchContinuedStart(
  state: EditorState,
  window: string,
  windowFrom: number,
  text: string,
  ops: ReadonlySet<string>,
): number | null {
  const operand = isScriptDigit(text) || isScriptLetter(text) || text === "\\";
  if (operand) {
    const at = continuedMarkAt(state, window, windowFrom, ops);
    if (at !== null) return at;
  }
  const rel = relationPrefixAt(state, window, windowFrom);
  if (!rel) return null;
  if (rel.hasUnarySign) return operand ? rel.markAt : null;
  return text === " " || text === "\\" || isScriptDigit(text) ? rel.markAt : null;
}

function planLatexStart(
  state: EditorState,
  pos: number,
  text: string,
  ops: ReadonlySet<string>,
): ScriptStartPlan | null {
  if (pos < 1) return null;
  const after = state.sliceDoc(pos, pos + 1);
  if (isScriptLetter(after) || isScriptDigit(after)) return null;
  const windowFrom = Math.max(0, pos - COMMAND_WINDOW);
  const window = state.sliceDoc(windowFrom, pos);
  const opening = text === "(" || text === "[" || text === "{";
  const markAt = opening
    ? matchDelimiterStart(state, window, windowFrom, text, ops)
    : (matchTwoCharStart(window, windowFrom, text) ??
      matchContinuedStart(state, window, windowFrom, text, ops));
  if (markAt === null) return null;
  const mark = scriptMark(state.sliceDoc(markAt, markAt + 1));
  return mark && markUsableAt(state, latexScriptAt, markAt, mark)
    ? { markAt, requiresPair: opening }
    : null;
}

function completionCommandStart(state: EditorState, changedFrom: number): number {
  let cmdFrom = changedFrom;
  while (cmdFrom > 0 && isScriptLetter(state.sliceDoc(cmdFrom - 1, cmdFrom))) {
    cmdFrom -= 1;
  }
  return cmdFrom > 0 && state.sliceDoc(cmdFrom - 1, cmdFrom) === "\\"
    ? cmdFrom - 1
    : cmdFrom;
}

function completionMarkAt(
  state: EditorState,
  window: string,
  windowFrom: number,
  cmdFrom: number,
  hasGroup: boolean,
  ops: ReadonlySet<string>,
): number | null {
  if (scriptMark(window.at(-1))) return hasGroup ? cmdFrom - 1 : null;
  if (isScriptSign(window.at(-1)) && scriptMark(window.at(-2))) return cmdFrom - 2;
  return (
    continuedMarkAt(state, window, windowFrom, ops) ??
    relationPrefixAt(state, window, windowFrom)?.markAt ??
    null
  );
}

function planLatexCompletion(
  state: EditorState,
  changedFrom: number,
  changedTo: number,
  ops: ReadonlySet<string>,
): ScriptCompletionPlan | null {
  const cmdFrom = completionCommandStart(state, changedFrom);
  const inserted = state.sliceDoc(cmdFrom, changedTo);
  if (!inserted.startsWith("\\")) return null;
  const windowFrom = Math.max(0, cmdFrom - COMMAND_WINDOW);
  const window = state.sliceDoc(windowFrom, cmdFrom);
  const hasGroup = inserted.includes("{") || delimiterOpenerAt(inserted, 0) !== null;
  const markAt = completionMarkAt(state, window, windowFrom, cmdFrom, hasGroup, ops);
  if (markAt === null) return null;
  const mark = scriptMark(state.sliceDoc(markAt, markAt + 1));
  return mark && markUsableAt(state, latexScriptAt, markAt, mark)
    ? { from: markAt + 1, to: changedTo }
    : null;
}

function readCommandAtom(body: string, start: number): ScriptAtom<AtomKind> | null {
  const delimited = skipDelimiterGroup(body, start);
  if (delimited !== null) return { next: delimited, kind: "group" };
  let cursor = start + 1;
  while (cursor < body.length && isScriptLetter(body[cursor])) cursor += 1;
  while (body[cursor] === "[" || body[cursor] === "{") {
    const end = latexBalancedGroupEnd(body, cursor, body[cursor], SIMPLE_CLOSERS[body[cursor]]);
    if (end === null) return null;
    cursor = end;
  }
  return { next: cursor, kind: "command" };
}

function readLatexAtom(body: string, start: number): ScriptAtom<AtomKind> | null {
  const ch = body[start];
  if (ch === "\\") return readCommandAtom(body, start);
  if (ch === "*" && body[start + 1] === "*") return { next: start + 2, kind: "stars" };
  return readBasicAtom(body, start);
}

function readLatexSeparator(
  body: string,
  cursor: number,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): ScriptSeparator | null {
  const ch = body[cursor];
  if (ch === "^" || ch === "_" || ops.has(ch)) return { next: cursor + 1, allowsSign: true };
  if (mark !== "_") return null;
  if (LIMIT_OPS.has(ch)) return { next: cursor + 1, allowsSign: true };
  const cmd = CMD_START_AT.exec(body.slice(cursor))?.[0];
  if (!cmd || !LIMIT_RELATIONS.has(cmd.slice(1))) return null;
  const end = cursor + cmd.length;
  return { next: body[end] === " " ? end + 1 : end, allowsSign: true };
}

function parseLatexBody(
  body: string,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): ParsedScriptBody<AtomKind> | null {
  return parseScriptBody(body, readLatexAtom, (text, cursor) =>
    readLatexSeparator(text, cursor, mark, ops),
  );
}

function groupTakesNextBrace(body: string): boolean {
  const close = body.at(-1);
  if (close !== "}" && close !== "]") return false;
  const start = groupStartIn(body, body.length - 1, close === "}" ? "{" : "[", close);
  if (start === null) return false;
  const cmd = COMMAND_AT_END.exec(body.slice(0, start));
  return cmd !== null && (close === "]" || TWO_ARG_COMMANDS.has(cmd[1]));
}

function latexBodyTakes(
  state: EditorState,
  group: ActiveScriptGroup,
  text: string,
  ops: ReadonlySet<string>,
): boolean {
  const parsed = parseLatexBody(group.body, group.mark, ops);
  if (!parsed) return false;
  if (parsed.trailingOp) {
    return (
      operandStarts(parsed, text) ||
      text === "\\" ||
      (text === "{" && MARK_TAIL.test(group.body))
    );
  }
  if (parsed.lastAtomKind === "stars") return false;
  if (LIMIT_OPS.has(text) && takesLimits(state, group)) return true;
  const atom = parsed.lastAtom;
  if (ops.has(text) && atom !== "\\") return true;
  if (parsed.lastAtomKind === "group" || atom.endsWith("}") || atom.endsWith("]")) {
    if (text === "{") return groupTakesNextBrace(group.body);
    return (
      text === group.mark &&
      parsed.leadingSign &&
      !parsed.hasOperator &&
      group.body.endsWith(")")
    );
  }
  if (parsed.lastAtomKind === "command") {
    return isScriptLetter(text) || (atom !== "\\" && (text === "{" || text === "["));
  }
  return scalarTakes(group, parsed, text);
}

function latexSplitAt(
  state: EditorState,
  group: ActiveScriptGroup,
  mark: ScriptMark,
  ops: ReadonlySet<string>,
): number | null {
  const parsed = parseLatexBody(group.body, group.mark, ops);
  const atOperator = parsed ? operatorSplitAt(parsed, group.body, ops, mark === group.mark) : null;
  if (atOperator !== null) return atOperator;
  const carries = mark === group.mark || baseCarries(state, "{", "}", group.from - 1, mark);
  return LETTERS.test(group.body) && carries
    ? group.body.length - lastCodePointLength(group.body)
    : null;
}

function latexTrailingOpLength(body: string, endOps: ReadonlySet<string>): number {
  const op = trailingOperatorLength(body, endOps);
  if (op > 0) return op;
  const rel = RELATION_TAIL.exec(body);
  return rel && LIMIT_RELATIONS.has(rel[1]) && !isBackslashEscaped(body, rel.index)
    ? rel[0].length
    : 0;
}

function unwrapsAfterShrink(remaining: string, endOps: ReadonlySet<string>): boolean {
  if (remaining.length === 0) return true;
  if (remaining.endsWith(" ")) return false;
  if (isSimpleLatexToken(remaining)) return true;
  const opLen = latexTrailingOpLength(remaining, endOps);
  return opLen > 0 && isSimpleLatexToken(remaining.slice(0, -opLen));
}

function latexPlanShrink(group: ActiveScriptGroup, endOps: ReadonlySet<string>): string | null {
  if (group.innerDepth > 0) {
    const last = group.head.at(-1);
    const closer = last === undefined ? undefined : SIMPLE_CLOSERS[last];
    const pair =
      closer !== undefined &&
      group.tail.startsWith(closer) &&
      !isBackslashEscaped(group.head, group.head.length - 1)
        ? { opener: 1, closer: 1 }
        : latexEmptyDelimiterPairAt(group.head, group.tail);
    if (!pair || group.tail.length > pair.closer) return null;
    const rest = group.head.slice(0, -pair.opener);
    return unwrapsAfterShrink(rest, endOps) ? rest : null;
  }
  if (INNER_CLOSERS.has(group.body.at(-1) ?? "")) return null;
  const remaining = group.body.slice(0, -lastCodePointLength(group.body));
  return unwrapsAfterShrink(remaining, endOps) ? remaining : null;
}

function latexSyntax(ops: ReadonlySet<string>): ScriptGroupSyntax {
  const endOps = new Set([...LIMIT_OPS, ...ops]);
  return {
    open: "{",
    close: "}",
    innerDepth: latexInnerDepth,
    planStart: (state, pos, text) => planLatexStart(state, pos, text, ops),
    planCompletion: (state, from, to) => planLatexCompletion(state, from, to, ops),
    validBody: (body, mark) => parseLatexBody(body, mark, ops) !== null,
    bodyTakes: (state, group, text) => latexBodyTakes(state, group, text, ops),
    splitAt: (state, group, mark) => latexSplitAt(state, group, mark, ops),
    planShrink: (group) => latexPlanShrink(group, endOps),
    trailingOpLength: (body) => latexTrailingOpLength(body, endOps),
    isSimple: isSimpleLatexToken,
  };
}

export function latexScriptGroups(operators = false): Extension {
  return scriptGroups(latexSyntax(scriptOperators(operators)));
}
