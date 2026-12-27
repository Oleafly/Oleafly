import { completionStatus, selectedCompletionIndex } from "@codemirror/autocomplete";
import { isolateHistory } from "@codemirror/commands";
import { type ChangeSpec, type EditorState, type Extension, Facet, Prec } from "@codemirror/state";
import { EditorView, keymap, type ViewUpdate } from "@codemirror/view";
import { isBackslashEscaped } from "@oleafly/latex";
import { inLatexIgnoredRegion, latexMaskedSlice, mathContextAt } from "./latex-lexical";
import { vimOwnsInput } from "./latex-structure-commands";
import { paragraphStart, snippetPlaceAt } from "./snippets/place";

export type MathKeysLanguage = "latex" | "markdown" | "typst";

export interface MathKeysOptions {
  readonly language: MathKeysLanguage;
  readonly tabOut: boolean;
  readonly cells: boolean;
  readonly growBrackets: boolean;
}

const mathKeysFacet = Facet.define<MathKeysOptions, MathKeysOptions | null>({
  combine: (values) => values[0] ?? null,
});

const WINDOW = 16 * 1024;
const EDGE = /\\(begin|end)[ \t]*\{([^{}\n]*)\}/gu;
const BLANK_LINE = /\n[ \t]*\n/u;
const LETTER = /[A-Za-z]/u;

const ALIGNED = ["align", "alignat", "aligned", "alignedat", "flalign", "split", "eqnarray", "xalignat", "xxalignat", "IEEEeqnarray"];
const MATRICES = ["matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "smallmatrix", "array", "cases", "dcases", "rcases", "drcases", "numcases", "subnumcases"];
const ROWS_ONLY = ["gather", "gathered", "multline", "multlined"];
const CELL_ENVIRONMENTS: ReadonlySet<string> = new Set([...ALIGNED, ...MATRICES]);
const ROW_ENVIRONMENTS: ReadonlySet<string> = new Set([...CELL_ENVIRONMENTS, ...ROWS_ONLY]);

const OPENERS: ReadonlySet<string> = new Set(["langle", "lvert", "lVert", "lfloor", "lceil", "lbrace", "lbrack"]);
const CLOSERS: ReadonlySet<string> = new Set(["rangle", "rvert", "rVert", "rfloor", "rceil", "rbrace", "rbrack"]);
const TALL = String.raw`(?:[dtc]?frac|[dt]?binom|sum|prod|coprod|i{0,2}int|iiint|oint|big(?:cup|cap|oplus|otimes|sqcup|vee|wedge)|begin\{(?:[pbBvV]?matrix|array|cases)\*?\})`;
const TALL_CONTENT = new RegExp(String.raw`\\${TALL}(?![A-Za-z])`, "u");
const TALL_JUST_TYPED = new RegExp(String.raw`\\${TALL}[^A-Za-z]$`, "u");

function source(state: EditorState, language: MathKeysLanguage, from: number, to: number): string {
  return language === "latex" ? latexMaskedSlice(state, from, to) : state.sliceDoc(from, to);
}

function commandAt(text: string, at: number): string {
  let end = at + 1;
  while (end < text.length && LETTER.test(text[end])) end += 1;
  return text.slice(at + 1, end);
}

function commandLength(text: string, at: number, command: string): number {
  const length = Math.max(1, command.length);
  const open = at + length + 1;
  const optional = command !== "" && command !== "left" && !/^[bB]ig/u.test(command);
  if (text[open] !== "[" || (!optional && text[at + 1] !== "\\")) return length;
  const close = text.indexOf("]", open);
  return close < 0 || text.slice(open, close).includes("\n") ? length : close - at;
}

function delimiterEnd(text: string, at: number): number {
  let cursor = at;
  while (text[cursor] === " ") cursor += 1;
  if (text[cursor] !== "\\") return Math.min(text.length, cursor + 1);
  return cursor + 1 + Math.max(1, commandAt(text, cursor).length);
}

interface Row {
  readonly name: string;
  readonly from: number;
  readonly cellFrom: number;
  readonly cellCount: number;
  readonly previousBreak: number | null;
  readonly nextCell: number | null;
  readonly to: number;
  readonly endFrom: number;
  readonly endTo: number;
  readonly oneLine: boolean;
}

interface OpenEnvironment {
  readonly name: string;
  readonly bodyFrom: number;
}

function openEnvironment(text: string): OpenEnvironment | null {
  const open: OpenEnvironment[] = [];
  for (const match of text.matchAll(EDGE)) {
    const name = match[2].trim();
    if (match[1] === "begin") open.push({ name, bodyFrom: match.index + match[0].length });
    else {
      const level = open.map((entry) => entry.name).lastIndexOf(name);
      if (level >= 0) open.length = level;
    }
  }
  return open.at(-1) ?? null;
}

function argumentsEnd(text: string, name: string, bodyFrom: number): number {
  const base = name.replace(/\*$/u, "");
  const takesArguments = /^(?:array|alignat|alignedat|xalignat|xxalignat|IEEEeqnarray|numcases|subnumcases)$/u.test(base);
  const match = /^(?:[ \t]*\[[^\]\n]*\])?/u.exec(text.slice(bodyFrom));
  let cursor = bodyFrom + (match?.[0].length ?? 0);
  if (!takesArguments || text[cursor] !== "{") return cursor;
  let depth = 0;
  for (; cursor < text.length; cursor += 1) {
    if (isBackslashEscaped(text, cursor)) continue;
    if (text[cursor] === "{") depth += 1;
    else if (text[cursor] === "}" && --depth === 0) return cursor + 1;
  }
  return bodyFrom;
}

function rowAt(state: EditorState, pos: number, language: MathKeysLanguage): Row | null {
  if (language === "latex" && inLatexIgnoredRegion(state, pos)) return null;
  const from = Math.max(0, pos - WINDOW);
  const to = Math.min(state.doc.length, pos + WINDOW);
  const text = source(state, language, from, to);
  const caret = pos - from;
  const open = openEnvironment(text.slice(0, caret));
  if (!open || !ROW_ENVIRONMENTS.has(open.name.replace(/\*$/u, ""))) return null;
  const bodyFrom = argumentsEnd(text, open.name, open.bodyFrom);
  if (caret < bodyFrom) return null;
  let rowFrom = bodyFrom;
  let cellFrom = bodyFrom;
  let cellCount = 1;
  let previousBreak: number | null = null;
  let nextCell: number | null = null;
  let rowTo: number | null = null;
  let depth = 0;
  let nested = 0;
  for (let at = bodyFrom; at < text.length; at += 1) {
    if (at === caret && (depth !== 0 || nested !== 0)) return null;
    const character = text[at];
    if (character === "\\") {
      const command = commandAt(text, at);
      if (command === "begin") nested += 1;
      else if (command === "end") {
        if (nested === 0) {
          const close = text.indexOf("}", at);
          if (at < caret || close < 0) return null;
          return {
            name: open.name.replace(/\*$/u, ""),
            from: from + rowFrom,
            cellFrom: from + cellFrom,
            cellCount,
            previousBreak: previousBreak === null ? null : from + previousBreak,
            nextCell: nextCell === null ? null : from + nextCell,
            to: from + (rowTo ?? at),
            endFrom: from + at,
            endTo: from + close + 1,
            oneLine: !text.slice(open.bodyFrom, at).includes("\n"),
          };
        }
        nested -= 1;
      } else if (command === "" && text[at + 1] === "\\" && depth === 0 && nested === 0) {
        const tail = /^\*?(?:[ \t]*\[[^\]\n]*\])?/u.exec(text.slice(at + 2))?.[0].length ?? 0;
        if (at >= caret) rowTo ??= at;
        else {
          previousBreak = at;
          rowFrom = at + 2 + tail;
          cellFrom = rowFrom;
          cellCount = 1;
          if (caret < rowFrom) return null;
        }
        at += 1 + tail;
        continue;
      }
      at += Math.max(1, command.length);
      continue;
    }
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if (character === "&" && depth === 0 && nested === 0) {
      if (at < caret) {
        cellFrom = at + 1;
        cellCount += 1;
      } else if (rowTo === null) nextCell ??= at + 1;
    }
  }
  return null;
}

function onlyCursor(state: EditorState): number | null {
  const { ranges, main } = state.selection;
  return ranges.length === 1 && main.empty && !state.readOnly ? main.head : null;
}

function listIsOpen(state: EditorState): boolean {
  return completionStatus(state) === "active" && selectedCompletionIndex(state) !== null;
}

function indentAt(state: EditorState, pos: number): string {
  return /^[ \t]*/u.exec(state.doc.lineAt(pos).text)?.[0] ?? "";
}

function trimmedEnd(state: EditorState, from: number, to: number): number {
  return from + state.sliceDoc(from, to).trimEnd().length;
}

function cellStart(state: EditorState, at: number): number {
  return at + (/^[ \t]*/u.exec(state.sliceDoc(at, Math.min(state.doc.length, at + 256)))?.[0].length ?? 0);
}

function leaveCells(view: EditorView, row: Row, pos: number): boolean {
  const { state } = view;
  const changes: ChangeSpec[] = [];
  const cell = state.sliceDoc(row.cellFrom, pos).trim() === "" && state.sliceDoc(pos, row.nextCell ?? row.to).trim() === "";
  const emptyRow = state.sliceDoc(row.from, row.to).trim() === "";
  let removed = 0;
  const remove = (from: number, to: number) => {
    if (to <= from) return;
    changes.push({ from, to });
    removed += to - from;
  };
  if (emptyRow && row.previousBreak !== null && row.to === row.endFrom) {
    const from = trimmedEnd(state, row.previousBreak - Math.min(row.previousBreak, 256), row.previousBreak);
    const line = state.doc.lineAt(row.endFrom);
    const beforeEnd = state.sliceDoc(line.from, row.endFrom).trim() === "" ? Math.max(from, line.from - 1) : row.endFrom - 1;
    remove(from, Math.max(from, beforeEnd));
  } else if (cell && row.cellCount > 1 && row.nextCell === null) {
    const blank = state.sliceDoc(row.cellFrom, row.to);
    const kept = blank.includes("\n") ? blank.length - blank.indexOf("\n") : Math.min(1, blank.length);
    remove(trimmedEnd(state, row.from, row.cellFrom - 1), row.to - kept);
  }
  view.dispatch({
    changes,
    selection: { anchor: row.endTo - removed },
    scrollIntoView: true,
    userEvent: changes.length > 0 ? "delete" : "select",
  });
  return true;
}

function cellOptions(view: EditorView): MathKeysOptions | null {
  const options = view.state.facet(mathKeysFacet);
  return options?.cells && options.language !== "typst" && !vimOwnsInput(view) ? options : null;
}

function atLineIndent(state: EditorState, pos: number): boolean {
  const line = state.doc.lineAt(pos);
  return state.sliceDoc(line.from, pos).trim() === "" && line.text.trim() !== "";
}

export function nextMathCell(view: EditorView): boolean {
  const options = cellOptions(view);
  const { state } = view;
  const pos = onlyCursor(state);
  if (!options || pos === null || listIsOpen(state)) return false;
  const row = rowAt(state, pos, options.language);
  if (!row || !CELL_ENVIRONMENTS.has(row.name)) return false;
  if (atLineIndent(state, pos)) return false;
  if (row.nextCell !== null) {
    const next = cellStart(state, row.nextCell);
    view.dispatch({ selection: { anchor: next }, scrollIntoView: true, userEvent: "select" });
    return true;
  }
  const emptyCell = state.sliceDoc(row.cellFrom, row.to).trim() === "";
  if (emptyCell && row.cellCount > 1) return leaveCells(view, row, pos);
  if (state.sliceDoc(pos, row.to).trim() !== "") return false;
  const spaced = pos > 0 && /\s/u.test(state.sliceDoc(pos - 1, pos));
  const insert = `${spaced ? "" : " "}& `;
  const swallow = state.sliceDoc(pos, pos + 1) === " " ? 1 : 0;
  view.dispatch({
    changes: { from: pos, to: pos + swallow, insert: swallow && row.oneLine ? `${insert} ` : insert },
    selection: { anchor: pos + insert.length },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

export function previousMathCell(view: EditorView): boolean {
  const options = cellOptions(view);
  const { state } = view;
  const pos = onlyCursor(state);
  if (!options || pos === null || atLineIndent(state, pos)) return false;
  const row = rowAt(state, pos, options.language);
  if (!row || row.cellCount < 2 || !CELL_ENVIRONMENTS.has(row.name)) return false;
  view.dispatch({
    selection: { anchor: trimmedEnd(state, row.from, row.cellFrom - 1) },
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

export function nextMathRow(view: EditorView): boolean {
  const options = cellOptions(view);
  const { state } = view;
  const pos = onlyCursor(state);
  if (!options || pos === null || listIsOpen(state)) return false;
  const row = rowAt(state, pos, options.language);
  if (!row || row.to !== row.endFrom || state.sliceDoc(pos, row.to).trim() !== "") return false;
  const written = state.sliceDoc(row.from, pos).trim();
  if (written === "") return row.previousBreak !== null && !row.oneLine ? leaveCells(view, row, pos) : false;
  if (/\\(?:hline|toprule|midrule|bottomrule|intertext\{.*\})$/u.test(written)) return false;
  const from = trimmedEnd(state, row.from, pos);
  const insert = row.oneLine ? String.raw` \\ ` : ` \\\\\n${indentAt(state, pos)}`;
  view.dispatch({
    changes: { from, to: pos, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

export function leaveMathCells(view: EditorView): boolean {
  const options = cellOptions(view);
  const pos = onlyCursor(view.state);
  if (!options || pos === null || listIsOpen(view.state)) return false;
  const row = rowAt(view.state, pos, options.language);
  return row ? leaveCells(view, row, pos) : false;
}

function latexStep(text: string, at: number): { to: number; depth: -1 | 0 | 1; ends: boolean } {
  const next = text[at + 1];
  if (next === ")" || next === "]") return { to: at + 2, depth: 0, ends: true };
  if (next === "{") return { to: at + 2, depth: 1, ends: false };
  if (next === "}") return { to: at + 2, depth: -1, ends: false };
  const command = commandAt(text, at);
  if (command === "") return { to: at + 2, depth: 0, ends: false };
  const to = at + 1 + command.length;
  if (command === "left") return { to: delimiterEnd(text, to), depth: 1, ends: false };
  if (command === "right") return { to: delimiterEnd(text, to), depth: -1, ends: false };
  if (OPENERS.has(command)) return { to, depth: 1, ends: false };
  if (CLOSERS.has(command)) return { to, depth: -1, ends: false };
  return { to, depth: 0, ends: false };
}

function mathExit(text: string, latex: boolean): number | null {
  let depth = 0;
  let nested = 0;
  let at = 0;
  while (at < text.length) {
    const character = text[at];
    if (character === "\\") {
      const edge = latex ? /^\\(begin|end)[ \t]*\{[^{}\n]*\}/u.exec(text.slice(at, at + 80)) : null;
      if (edge) {
        if (edge[1] === "begin") nested += 1;
        else if (nested > 0) nested -= 1;
        else return text.slice(0, at).trim() === "" ? at + edge[0].length : null;
        at += edge[0].length;
        continue;
      }
      if (!latex) {
        at += 2;
        continue;
      }
      const step = latexStep(text, at);
      if (step.ends) return step.to;
      depth += step.depth;
      at = step.to;
      if (depth < 0) return at;
      continue;
    }
    if (character === "$") return at + (text[at + 1] === "$" ? 2 : 1);
    if (character === "\n" && BLANK_LINE.test(text.slice(at, at + 200)) && /^\n[ \t]*\n/u.test(text.slice(at))) return null;
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") depth -= 1;
    at += 1;
    if (depth < 0) return at;
  }
  return null;
}

export function tabOutOfMath(view: EditorView): boolean {
  const { state } = view;
  const options = state.facet(mathKeysFacet);
  const pos = onlyCursor(state);
  if (!options?.tabOut || pos === null || vimOwnsInput(view)) return false;
  const line = state.doc.lineAt(pos);
  if (state.sliceDoc(line.from, pos).trim() === "") return false;
  const place = snippetPlaceAt(state, pos, options.language);
  let target: number | null = null;
  if (place === "inline-math" || place === "display-math") {
    const text = source(state, options.language, pos, Math.min(state.doc.length, pos + WINDOW));
    const exit = mathExit(text, options.language !== "typst");
    target = exit === null ? null : pos + exit;
  } else if (options.language !== "markdown" && /[}\])]/u.test(state.sliceDoc(pos, pos + 1))) {
    target = pos + 1;
  }
  if (target === null) return false;
  view.dispatch({ selection: { anchor: target }, scrollIntoView: true, userEvent: "select" });
  return true;
}

interface OpenBracket {
  readonly glyph: "(" | "[" | "{";
  readonly from: number;
  readonly sized: boolean;
  readonly group: number;
}

const SIZED = /\\(?:left|right|middle|[bB]ig{1,2}[lrm]?)[ \t]*$/u;
const PARTNER = { ")": "(", "]": "[", "}": "{" } as const;

function mathStart(state: EditorState, pos: number, language: MathKeysLanguage): number | null {
  if (language === "latex") {
    const context = mathContextAt(state, pos);
    return context.from === null ? null : context.from + context.width;
  }
  const from = paragraphStart(state, pos);
  if (from === null) return null;
  const text = state.sliceDoc(from, pos);
  let dollar = text.lastIndexOf("$");
  while (dollar > 0 && isBackslashEscaped(text, dollar)) dollar = text.lastIndexOf("$", dollar - 1);
  return dollar < 0 ? null : from + dollar + 1;
}

export function bracketGrowth(state: EditorState, pos: number, language: MathKeysLanguage): ChangeSpec[] {
  const from = mathStart(state, pos, language);
  if (from === null) return [];
  const to = Math.min(state.doc.length, pos + WINDOW);
  const text = source(state, language, from, to);
  const caret = pos - from;
  const open: OpenBracket[] = [];
  const changes: ChangeSpec[] = [];
  let group = 0;
  const groups: number[] = [];
  let lastGroup = 0;
  const close = (glyph: ")" | "]" | "}", at: number, width = 1) => {
    let level = open.length - 1;
    while (level >= 0 && (open[level].glyph !== PARTNER[glyph] || open[level].group !== group)) level -= 1;
    if (level < 0) return;
    const opener = open[level];
    open.length = level;
    const inner = text.slice(opener.from, at);
    if (opener.sized || SIZED.test(text.slice(0, at)) || opener.from > caret || at < caret - width) return;
    if (!TALL_CONTENT.test(inner) || /(?:^|[^\\])&|\\\\/u.test(inner.replace(/\\begin\{[^{}]*\}[^]*?\\end\{[^{}]*\}/gu, ""))) return;
    const closer = text.slice(at, at + width);
    changes.push(
      { from: from + opener.from, insert: "\\left" },
      { from: from + at, to: from + at + width, insert: `\\right${closer}` },
    );
  };
  for (let at = 0; at < text.length; at += 1) {
    const character = text[at];
    if (character === "\\") {
      const next = text[at + 1];
      if (next === "{") open.push({ glyph: "{", from: at, sized: SIZED.test(text.slice(0, at)), group });
      else if (next === "}") close("}", at, 2);
      else if (next === ")" || next === "]") break;
      const command = commandAt(text, at);
      if (command === "end" && at >= caret && groups.length === 0 && open.length === 0) break;
      at += commandLength(text, at, command);
      continue;
    }
    if (character === "$") break;
    if (character === "\n" && /^\n[ \t]*\n/u.test(text.slice(at, at + 200))) break;
    if (character === "{") {
      groups.push(group);
      lastGroup += 1;
      group = lastGroup;
    } else if (character === "}") {
      if (groups.length === 0) {
        if (at >= caret) break;
        open.length = 0;
      } else group = groups.pop() ?? 0;
    } else if (character === "(" || character === "[") {
      open.push({ glyph: character, from: at, sized: SIZED.test(text.slice(0, at)), group });
    } else if (character === ")" || character === "]") close(character, at);
  }
  return changes;
}

function mayGrow(update: ViewUpdate, language: MathKeysLanguage): boolean {
  if (!update.docChanged || !update.transactions.some((transaction) => transaction.isUserEvent("input"))) return false;
  if (update.transactions.some((transaction) => transaction.isUserEvent("input.paste") || transaction.isUserEvent("input.bracket"))) return false;
  const pos = onlyCursor(update.state);
  if (pos === null) return false;
  let grew = false;
  update.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    const text = inserted.length < 2000 ? inserted.toString() : "";
    if (TALL_CONTENT.test(text) || /[)\]}]$/u.test(text)) grew = true;
  });
  grew ||= TALL_JUST_TYPED.test(source(update.state, language, Math.max(0, pos - 40), pos));
  if (!grew) return false;
  const place = snippetPlaceAt(update.state, pos, language);
  return place === "inline-math" || place === "display-math";
}

const growBrackets = EditorView.updateListener.of((update) => {
  const options = update.state.facet(mathKeysFacet);
  if (!options?.growBrackets || options.language === "typst" || update.view.composing || !mayGrow(update, options.language)) return;
  const { state } = update;
  const changes = bracketGrowth(state, state.selection.main.head, options.language);
  if (changes.length === 0) return;
  queueMicrotask(() => {
    if (update.view.state !== state) return;
    const mapped = state.changes(changes);
    update.view.dispatch({
      changes: mapped,
      selection: { anchor: mapped.mapPos(state.selection.main.head, 1) },
      userEvent: "input.bracket",
      annotations: isolateHistory.of("full"),
    });
  });
});

const cellKeymap = Prec.highest(
  keymap.of([
    { key: "Enter", run: nextMathRow },
    { key: "Shift-Enter", run: leaveMathCells },
  ]),
);

export function mathKeys(options: MathKeysOptions): Extension {
  return [
    mathKeysFacet.of(options),
    options.cells && options.language !== "typst" ? cellKeymap : [],
    options.growBrackets && options.language !== "typst" ? growBrackets : [],
  ];
}
