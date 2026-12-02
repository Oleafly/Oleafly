import type { EditorState, Extension } from "@codemirror/state";
import { isBackslashEscaped } from "@oleafly/latex";
import {
  latexDelimiterCloserFor,
  latexDelimiterCloserText,
  latexDelimiterGlyphForTrigger,
  latexDelimiterPrefixBefore,
  latexDelimiterTakesPartner,
  latexEmptyDelimiterPairAt,
} from "./latex-delimiters";
import {
  inLatexIgnoredRegion,
  latexMaskedSlice,
  mathContextAt,
} from "./latex-lexical";
import {
  baseCarries,
  INNER_CLOSERS,
  isScriptDigit,
  isScriptLetter,
  isScriptSign,
  lastCodePointLength,
  markUsableAt,
  readBasicAtom,
  scriptGroups,
  scriptMark,
  SIMPLE_CLOSERS,
  skipBalancedGroup,
  splitOperatorTail,
  tokenStartBefore,
  words,
  type ActiveScriptGroup,
  type BasicAtomKind,
  type ScriptCompletionPlan,
  type ScriptGroupSyntax,
  type ScriptMark,
  type ScriptShrinkPlan,
  type ScriptSplitPlan,
  type ScriptStartPlan,
} from "./script-groups";

const TEXT_ARGUMENTS = words(
  "emph mbox hbox fbox makebox framebox intertext shortintertext label tag url href begin end color colorbox fcolorbox",
);
const TRANSPOSE_LETTERS = words("T H");
const POSTFIX_COMMANDS = words(
  "top prime dagger ddagger perp ast star circ vee wedge bot",
);
const BIG_OPERATORS = words(
  "sum prod coprod int iint iiint iiiint idotsint oint bigcup bigcap bigsqcup bigvee bigwedge bigoplus bigotimes bigodot biguplus lim limsup liminf sup inf max min argmin argmax pr det vert rvert bigr",
);
const SUBSCRIPT_RELATIONS = words(
  "to rightarrow longrightarrow mapsto in notin le leq leqslant ge geq geqslant ne neq subset subseteq supset supseteq equiv sim approx mid",
);
const TWO_ARG_COMMANDS = words(
  "frac tfrac dfrac cfrac binom tbinom dbinom overset underset stackrel textcolor colorbox",
);
const OPEN_SIZES = words("left bigl Bigl biggl Biggl big Big bigg Bigg");
const BINARY_OP = words("+ - / , : =");
const UNARY_AFTER_OP = words("/ , : =");
const STANDALONE_CLOSER: Readonly<Record<string, string>> = {
  "\\langle": "\\rangle",
  "\\lvert": "\\rvert",
  "\\lVert": "\\rVert",
  "\\lfloor": "\\rfloor",
  "\\lceil": "\\rceil",
  "\\lbrace": "\\rbrace",
  "\\lbrack": "\\rbrack",
  "\\lgroup": "\\rgroup",
  "\\lmoustache": "\\rmoustache",
  "\\ulcorner": "\\urcorner",
  "\\llcorner": "\\lrcorner",
};

const COMMAND_BEFORE_GROUP = /\\([A-Za-z@]+)\*?\s*$/u;
const COMMAND_AT_END = /\\([A-Za-z]+)$/u;
const SIMPLE_COMMAND = /^\\[A-Za-z]+$/u;
const RELATION_TAIL = /\\([A-Za-z]+)( ?)$/u;
const SEMANTIC_OPEN_AT =
  /^(\\([A-Za-z]+)[ \t]*\\?)(\\[A-Za-z]+|[^A-Za-z\s\\])/u;
const SEMANTIC_CLOSE_AT =
  /^\\(?:right|bigr|Bigr|biggr|Biggr|big|Big|bigg|Bigg)[ \t]*(?:\\[A-Za-z]+|\\[^A-Za-z\s]|[^A-Za-z\s\\])/u;
const CMD_START_AT = /^\\[A-Za-z]+/u;
const EMPTY_BRACES_TAIL = /^(?:\{\})+$/u;

const COMMAND_WINDOW = 64;
const ARGUMENT_SCAN_LIMIT = 1024;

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

function semanticOpenerAt(
  text: string,
  index: number,
): { length: number; closer: string } | null {
  const slice = text.slice(index);
  const sized = SEMANTIC_OPEN_AT.exec(slice);
  if (sized) {
    const prefix = latexDelimiterPrefixBefore(sized[1]);
    if (prefix?.role === "open") {
      const glyph = latexDelimiterGlyphForTrigger(sized[3], prefix.escapedSlash);
      if (glyph && latexDelimiterTakesPartner(prefix.size, glyph)) {
        return {
          length: sized[0].length,
          closer: latexDelimiterCloserText(
            latexDelimiterCloserFor(prefix.size, glyph),
          ),
        };
      }
    }
  }
  const cmd = CMD_START_AT.exec(slice)?.[0];
  const closer = cmd ? STANDALONE_CLOSER[cmd] : undefined;
  return cmd && closer ? { length: cmd.length, closer } : null;
}

function semanticCloserAt(
  text: string,
  index: number,
): { length: number; normalized: string } | null {
  const slice = text.slice(index);
  const sized = SEMANTIC_CLOSE_AT.exec(slice);
  if (sized) {
    return {
      length: sized[0].length,
      normalized: sized[0].replace(/[ \t]+/gu, ""),
    };
  }
  const cmd = CMD_START_AT.exec(slice)?.[0];
  return cmd ? { length: cmd.length, normalized: cmd } : null;
}

function skipBackslashInDepth(
  head: string,
  index: number,
  closers: string[],
): number {
  const opener = semanticOpenerAt(head, index);
  if (opener) {
    closers.push(opener.closer);
    return index + opener.length;
  }
  const top = closers.at(-1);
  if (top?.startsWith("\\")) {
    const closer = semanticCloserAt(head, index);
    if (closer && closer.normalized === top) {
      closers.pop();
      return index + closer.length;
    }
  }
  const cmd = CMD_START_AT.exec(head.slice(index))?.[0];
  return cmd ? index + cmd.length : Math.min(head.length, index + 2);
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
  if (
    closers.length > 0 &&
    tail.startsWith(expected) &&
    EMPTY_BRACES_TAIL.test(tail.slice(expected.length))
  ) {
    return closers.length;
  }
  return null;
}

function baseIsBigOperator(state: EditorState, markAt: number): boolean {
  let cursor = markAt;
  for (let step = 0; step < 2 && cursor > 0; step += 1) {
    const slice = state.sliceDoc(Math.max(0, cursor - 16), cursor);
    if (slice.endsWith("\\limits")) {
      cursor -= 7;
      continue;
    }
    if (slice.endsWith("\\nolimits")) {
      cursor -= 9;
      continue;
    }
    const prev = tokenStartBefore(state, "{", "}", cursor);
    if (
      prev !== null &&
      prev > 0 &&
      state.sliceDoc(prev - 1, prev) === "^" &&
      !isBackslashEscaped(
        state.sliceDoc(Math.max(0, prev - 16), prev),
        Math.min(16, prev) - 1,
      )
    ) {
      cursor = prev - 1;
      continue;
    }
    break;
  }
  if (cursor <= 0) return false;
  const tail = state.sliceDoc(Math.max(0, cursor - COMMAND_WINDOW), cursor);
  if (tail.endsWith("|")) return true;
  const match = COMMAND_AT_END.exec(tail);
  return (
    match !== null &&
    !isBackslashEscaped(tail, match.index) &&
    BIG_OPERATORS.has(match[1].toLowerCase())
  );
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

function latexOperatorAllowed(
  state: EditorState,
  mark: ScriptMark,
  markAt: number,
  lhs: string,
  op: string,
): boolean {
  const digit = isScriptDigit(lhs) && lhs.length === 1;
  const letter = isScriptLetter(lhs) && lhs.length === 1;
  const cmd = SIMPLE_COMMAND.test(lhs);
  if (!digit && !letter && !cmd) return false;
  if (mark === "^" && letter && TRANSPOSE_LETTERS.has(lhs)) return false;
  if (cmd && POSTFIX_COMMANDS.has(lhs.slice(1))) return false;
  if (op === "+" || op === "-") return !digit;
  if (op === "/") return true;
  if (op === "," || op === ":") return mark === "_";
  return op === "=" && mark === "_" && baseIsBigOperator(state, markAt);
}

function matchOperatorPrefix(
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
  const op = window[cursor - 1];
  const lhsStart = scanBackSimpleAtom(window, cursor - 1);
  if (lhsStart === null || lhsStart < 1) return null;
  const mark = scriptMark(window[lhsStart - 1]);
  if (!mark) return null;
  const markAt = windowFrom + lhsStart - 1;
  return latexOperatorAllowed(
    state,
    mark,
    markAt,
    window.slice(lhsStart, cursor - 1),
    op,
  )
    ? markAt
    : null;
}

function matchRelationPrefix(
  state: EditorState,
  window: string,
  windowFrom: number,
): { markAt: number; hasUnarySign: boolean } | null {
  let end = window.length;
  let hasUnarySign = false;
  if (end > 1 && isScriptSign(window[end - 1])) {
    hasUnarySign = true;
    end -= 1;
  }
  const head = window.slice(0, end);
  const rel = COMMAND_AT_END.exec(head);
  if (
    !rel ||
    !SUBSCRIPT_RELATIONS.has(rel[1]) ||
    isBackslashEscaped(head, rel.index)
  ) {
    return null;
  }
  const atomStart = scanBackSimpleAtom(head, rel.index);
  if (atomStart === null || atomStart < 1 || head[atomStart - 1] !== "_") {
    return null;
  }
  const markAt = windowFrom + atomStart - 1;
  return baseIsBigOperator(state, markAt) ? { markAt, hasUnarySign } : null;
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
  if (!cmd || isBackslashEscaped(window, cmd.index) || OPEN_SIZES.has(cmd[1])) {
    return null;
  }
  return markBeforeOptionalSign(window, windowFrom, cmd.index);
}

function matchDelimiterStart(
  state: EditorState,
  window: string,
  windowFrom: number,
  text: string,
): ScriptStartPlan | null {
  if (window.length === 0) return null;
  const sem = latexDelimiterPrefixBefore(window);
  if (sem?.role === "open") {
    const glyph = latexDelimiterGlyphForTrigger(text, sem.escapedSlash);
    if (glyph && latexDelimiterTakesPartner(sem.size, glyph)) {
      const markAt = markBeforeOptionalSign(
        window,
        windowFrom,
        window.length - sem.length,
      );
      if (markAt !== null) return { markAt, requiresPair: true };
    }
  }
  if (text === "{") {
    const markAt = commandBeforeMark(window, windowFrom);
    return markAt === null ? null : { markAt, requiresPair: true };
  }
  const direct =
    markBeforeOptionalSign(window, windowFrom, window.length) ??
    (text === "[" ? commandBeforeMark(window, windowFrom) : null) ??
    matchOperatorPrefix(state, window, windowFrom) ??
    matchRelationPrefix(state, window, windowFrom)?.markAt ??
    null;
  return direct === null ? null : { markAt: direct, requiresPair: true };
}

function matchTwoCharStart(
  window: string,
  windowFrom: number,
  text: string,
): number | null {
  if (window.length < 2) return null;
  const mark = scriptMark(window[window.length - 2]);
  if (!mark) return null;
  const first = window[window.length - 1];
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

function matchExpressionStart(
  state: EditorState,
  window: string,
  windowFrom: number,
  text: string,
): number | null {
  const operand = isScriptDigit(text) || isScriptLetter(text) || text === "\\";
  if (operand) {
    const opAt = matchOperatorPrefix(state, window, windowFrom);
    if (opAt !== null) return opAt;
  }
  const rel = matchRelationPrefix(state, window, windowFrom);
  if (!rel) return null;
  if (rel.hasUnarySign) return operand ? rel.markAt : null;
  return text === " " || text === "\\" || isScriptDigit(text) ? rel.markAt : null;
}

function planLatexStart(
  state: EditorState,
  pos: number,
  text: string,
): ScriptStartPlan | null {
  if (pos < 1) return null;
  const after = state.sliceDoc(pos, pos + 1);
  if (isScriptLetter(after) || isScriptDigit(after)) return null;
  const windowFrom = Math.max(0, pos - COMMAND_WINDOW);
  const window = state.sliceDoc(windowFrom, pos);
  let plan: ScriptStartPlan | null = null;
  if (text === "(" || text === "[" || text === "{") {
    plan = matchDelimiterStart(state, window, windowFrom, text);
  } else {
    const markAt =
      matchTwoCharStart(window, windowFrom, text) ??
      matchExpressionStart(state, window, windowFrom, text);
    if (markAt !== null) plan = { markAt };
  }
  if (!plan) return null;
  const mark = scriptMark(state.sliceDoc(plan.markAt, plan.markAt + 1));
  return mark && markUsableAt(state, latexScriptAt, plan.markAt, mark)
    ? plan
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
): number | null {
  if (window.length >= 1 && scriptMark(window[window.length - 1])) {
    return hasGroup ? cmdFrom - 1 : null;
  }
  if (
    window.length >= 2 &&
    isScriptSign(window[window.length - 1]) &&
    scriptMark(window[window.length - 2])
  ) {
    return cmdFrom - 2;
  }
  return (
    matchOperatorPrefix(state, window, windowFrom) ??
    matchRelationPrefix(state, window, windowFrom)?.markAt ??
    null
  );
}

function planLatexCompletion(
  state: EditorState,
  changedFrom: number,
  changedTo: number,
): ScriptCompletionPlan | null {
  const cmdFrom = completionCommandStart(state, changedFrom);
  const inserted = state.sliceDoc(cmdFrom, changedTo);
  if (!inserted.startsWith("\\")) return null;
  const windowFrom = Math.max(0, cmdFrom - COMMAND_WINDOW);
  const window = state.sliceDoc(windowFrom, cmdFrom);
  const hasGroup = inserted.includes("{") || semanticOpenerAt(inserted, 0) !== null;
  const markAt = completionMarkAt(state, window, windowFrom, cmdFrom, hasGroup);
  if (markAt === null) return null;
  const mark = scriptMark(state.sliceDoc(markAt, markAt + 1));
  return mark && markUsableAt(state, latexScriptAt, markAt, mark)
    ? { from: markAt + 1, to: changedTo }
    : null;
}

function semanticStepAt(
  body: string,
  i: number,
  closer: string,
): { next: number; delta: number } {
  const nested = semanticOpenerAt(body, i);
  if (nested && nested.closer === closer) {
    return { next: i + nested.length, delta: 1 };
  }
  const close = semanticCloserAt(body, i);
  if (close && close.normalized === closer) {
    return { next: i + close.length, delta: -1 };
  }
  const cmd = CMD_START_AT.exec(body.slice(i))?.[0];
  return { next: i + (cmd ? cmd.length : 2), delta: 0 };
}

function skipSemanticGroup(body: string, start: number): number | null {
  const open = semanticOpenerAt(body, start);
  if (!open) return null;
  let depth = 1;
  for (let i = start + open.length; i < body.length; ) {
    if (body[i] !== "\\") {
      i += 1;
      continue;
    }
    const step = semanticStepAt(body, i, open.closer);
    depth += step.delta;
    i = step.next;
    if (depth === 0) return i;
  }
  return null;
}

type AtomKind = BasicAtomKind | "command" | "stars";

interface ParsedBody {
  readonly hasOperator: boolean;
  readonly leadingSign: boolean;
  readonly trailingOp: boolean;
  readonly trailingOpAllowsSign: boolean;
  readonly lastAtom: string;
  readonly lastAtomKind: AtomKind;
}

function readCommandAtom(
  body: string,
  start: number,
): { next: number; kind: AtomKind } | null {
  const semanticEnd = skipSemanticGroup(body, start);
  if (semanticEnd !== null) return { next: semanticEnd, kind: "group" };
  let cursor = start + 1;
  while (cursor < body.length && isScriptLetter(body[cursor])) cursor += 1;
  while (cursor < body.length && (body[cursor] === "[" || body[cursor] === "{")) {
    const end = skipBalancedGroup(body, cursor);
    if (end === null) return null;
    cursor = end;
  }
  return { next: cursor, kind: "command" };
}

function readAtom(
  body: string,
  start: number,
): { next: number; kind: AtomKind } | null {
  if (start >= body.length) return null;
  const ch = body[start];
  if (ch === "\\") return readCommandAtom(body, start);
  if (ch === "*" && body[start + 1] === "*") return { next: start + 2, kind: "stars" };
  return readBasicAtom(body, start);
}

function readRelationSeparator(
  body: string,
  cursor: number,
): { next: number; allowsSign: boolean } | null {
  const cmd = CMD_START_AT.exec(body.slice(cursor))?.[0];
  if (!cmd || !SUBSCRIPT_RELATIONS.has(cmd.slice(1))) return null;
  const end = cursor + cmd.length;
  return { next: body[end] === " " ? end + 1 : end, allowsSign: true };
}

function readSeparator(
  body: string,
  cursor: number,
  mark: ScriptMark,
): { next: number; allowsSign: boolean } | null {
  const ch = body[cursor];
  if (ch === "+" || ch === "-") return { next: cursor + 1, allowsSign: false };
  if (ch === "/" || ch === "^" || ch === "_") {
    return { next: cursor + 1, allowsSign: true };
  }
  if (mark !== "_") return null;
  if (ch === "," || ch === ":" || ch === "=") {
    return { next: cursor + 1, allowsSign: true };
  }
  return ch === "\\" ? readRelationSeparator(body, cursor) : null;
}

function parseLatexBody(body: string, mark: ScriptMark): ParsedBody | null {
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
    const sep = readSeparator(body, cursor, mark);
    if (!sep) return null;
    hasOperator = true;
    cursor = sep.next;
    let allowsSign = sep.allowsSign;
    if (allowsSign && cursor < body.length && isScriptSign(body[cursor])) {
      cursor += 1;
      allowsSign = false;
    }
    if (cursor === body.length) {
      return {
        hasOperator,
        leadingSign,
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
    hasOperator,
    leadingSign,
    trailingOp: false,
    trailingOpAllowsSign: false,
    lastAtom,
    lastAtomKind,
  };
}

function groupTakesNextBrace(body: string): boolean {
  const close = body.at(-1);
  if (close !== "}" && close !== "]") return false;
  const open = close === "}" ? "{" : "[";
  let depth = 0;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    if (isBackslashEscaped(body, i)) continue;
    if (body[i] === close) depth += 1;
    else if (body[i] === open) {
      depth -= 1;
      if (depth === 0) {
        const cmd = COMMAND_AT_END.exec(body.slice(0, i));
        return cmd !== null && (close === "]" || TWO_ARG_COMMANDS.has(cmd[1]));
      }
    }
  }
  return false;
}

function bodyTakesAfterGroup(
  group: ActiveScriptGroup,
  parsed: ParsedBody,
  text: string,
): boolean {
  if (text === "{" && groupTakesNextBrace(group.body)) return true;
  if (
    text === group.mark &&
    parsed.leadingSign &&
    !parsed.hasOperator &&
    group.body.endsWith(")")
  ) {
    return true;
  }
  if (text === "/") {
    return (
      parsed.hasOperator ||
      parsed.leadingSign ||
      (group.body.endsWith(")") && /[+\-/]/u.test(parsed.lastAtom.slice(1, -1)))
    );
  }
  if (text === "+" || text === "-") return parsed.hasOperator;
  return group.mark === "_" && (text === "," || text === ":") && parsed.hasOperator;
}

function bodyTakesAfterCommand(
  state: EditorState,
  group: ActiveScriptGroup,
  parsed: ParsedBody,
  text: string,
): boolean {
  const atom = parsed.lastAtom;
  if (atom.endsWith("}") || atom.endsWith("]")) {
    return bodyTakesAfterGroup(group, parsed, text);
  }
  if (atom === "\\") return isScriptLetter(text);
  if (
    isScriptLetter(text) ||
    text === "{" ||
    text === "[" ||
    text === "+" ||
    text === "-" ||
    text === "/"
  ) {
    return true;
  }
  if (group.mark === "_" && (text === "," || text === ":")) return true;
  if (group.mark === "_" && text === "=") {
    return baseIsBigOperator(state, group.from - 1);
  }
  return (
    group.mark === "_" &&
    text === " " &&
    SUBSCRIPT_RELATIONS.has(atom.slice(1)) &&
    baseIsBigOperator(state, group.from - 1)
  );
}

function bodyTakesAfterTrailingOp(
  group: ActiveScriptGroup,
  parsed: ParsedBody,
  text: string,
): boolean {
  if (
    isScriptDigit(text) ||
    isScriptLetter(text) ||
    text === "\\" ||
    text === "(" ||
    text === "["
  ) {
    return true;
  }
  if (text === "{" && (group.body.endsWith("^") || group.body.endsWith("_"))) {
    return true;
  }
  return parsed.trailingOpAllowsSign && isScriptSign(text);
}

function bodyTakesAfterScalar(
  state: EditorState,
  group: ActiveScriptGroup,
  parsed: ParsedBody,
  text: string,
): boolean {
  if (isScriptDigit(text) || text === "/") return true;
  if (isScriptLetter(text)) return parsed.lastAtomKind !== "digit";
  if (text === "+" || text === "-") {
    return parsed.hasOperator || parsed.lastAtomKind !== "digit";
  }
  if (group.mark === "_" && (text === "," || text === ":")) return true;
  if (group.mark === "_" && text === "=") {
    return baseIsBigOperator(state, group.from - 1);
  }
  return (
    text === group.mark &&
    parsed.leadingSign &&
    !parsed.hasOperator &&
    parsed.lastAtomKind === "letter"
  );
}

function latexBodyTakes(
  state: EditorState,
  group: ActiveScriptGroup,
  text: string,
): boolean {
  const parsed = parseLatexBody(group.body, group.mark);
  if (!parsed) return false;
  if (parsed.trailingOp) return bodyTakesAfterTrailingOp(group, parsed, text);
  if (parsed.lastAtomKind === "stars") return false;
  if (parsed.lastAtomKind === "group") {
    return bodyTakesAfterGroup(group, parsed, text);
  }
  if (parsed.lastAtomKind === "command") {
    return bodyTakesAfterCommand(state, group, parsed, text);
  }
  return bodyTakesAfterScalar(state, group, parsed, text);
}

function latexPlanSplit(
  state: EditorState,
  group: ActiveScriptGroup,
  mark: ScriptMark,
): ScriptSplitPlan | null {
  if (
    group.innerDepth > 0 ||
    (mark !== group.mark && !baseCarries(state, "{", "}", group.from - 1, mark))
  ) {
    return null;
  }
  const opSplit = splitOperatorTail(group.body, group.mark, isSimpleLatexToken);
  if (opSplit) return opSplit;
  if (/^\p{L}+$/u.test(group.body) && group.body.length >= 2) {
    const kept = group.body.slice(0, -1);
    return { kept, tail: group.body.slice(-1), unwrapKept: kept.length === 1 };
  }
  return null;
}

function latexTrailingOpLength(body: string): number {
  const last = body.at(-1);
  if (last && BINARY_OP.has(last)) {
    const before = body.at(-2);
    return isScriptSign(last) && before && UNARY_AFTER_OP.has(before) ? 2 : 1;
  }
  const rel = RELATION_TAIL.exec(body);
  return rel && SUBSCRIPT_RELATIONS.has(rel[1]) && !isBackslashEscaped(body, rel.index)
    ? rel[0].length
    : 0;
}

function unwrapsAfterShrink(remaining: string): boolean {
  if (remaining.length === 0) return true;
  if (remaining.endsWith(" ")) return false;
  if (isSimpleLatexToken(remaining)) return true;
  const opLen = latexTrailingOpLength(remaining);
  return opLen > 0 && isSimpleLatexToken(remaining.slice(0, -opLen));
}

function latexPlanShrink(group: ActiveScriptGroup): ScriptShrinkPlan | null {
  if (group.innerDepth > 0) {
    const last = group.head.at(-1);
    const pair =
      last &&
      SIMPLE_CLOSERS[last] &&
      group.tail.startsWith(SIMPLE_CLOSERS[last]) &&
      !isBackslashEscaped(group.head, group.head.length - 1)
        ? { opener: 1, closer: 1 }
        : latexEmptyDelimiterPairAt(group.head, group.tail);
    if (!pair || group.tail.length > pair.closer) return null;
    const restHead = group.head.slice(0, -pair.opener);
    return unwrapsAfterShrink(restHead) ? { insert: restHead } : null;
  }
  if (INNER_CLOSERS.has(group.body.at(-1) ?? "")) return null;
  const remaining = group.body.slice(0, -lastCodePointLength(group.body));
  return unwrapsAfterShrink(remaining) ? { insert: remaining } : null;
}

const LATEX_SYNTAX: ScriptGroupSyntax = {
  open: "{",
  close: "}",
  innerDepth: latexInnerDepth,
  planStart: planLatexStart,
  planCompletion: planLatexCompletion,
  validBody: (_state, mark, _markAt, body) => parseLatexBody(body, mark) !== null,
  bodyTakes: latexBodyTakes,
  planSplit: latexPlanSplit,
  planShrink: latexPlanShrink,
  trailingOpLength: latexTrailingOpLength,
  unwrapSimple: isSimpleLatexToken,
  scriptAt: latexScriptAt,
};

export function latexScriptGroups(): Extension {
  return scriptGroups(LATEX_SYNTAX);
}
