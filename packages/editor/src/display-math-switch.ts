import type { ChangeSpec, EditorState } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import { isBackslashEscaped } from "@oleafly/latex";
import { latexMaskedSlice, mathContextAt } from "./latex-lexical";

const WINDOW = 32 * 1024;
const NUMBERED: ReadonlySet<string> = new Set(["equation", "align", "gather", "multline", "flalign", "alignat", "eqnarray"]);
const EDGE = /\\(begin|end)[ \t]*\{([^{}\n]*)\}/gu;

export interface DisplayMath {
  readonly open: { from: number; to: number };
  readonly close: { from: number; to: number };
  readonly environment: string | null;
}

function environmentAround(state: EditorState, pos: number): DisplayMath | null {
  const from = Math.max(0, pos - WINDOW);
  const text = latexMaskedSlice(state, from, Math.min(state.doc.length, pos + WINDOW));
  const open: { name: string; from: number; to: number }[] = [];
  let best: DisplayMath | null = null;
  for (const match of text.matchAll(EDGE)) {
    const name = match[2].trim();
    const edge = { from: from + match.index, to: from + match.index + match[0].length };
    if (match[1] === "begin") {
      open.push({ name, ...edge });
      continue;
    }
    const level = open.map((entry) => entry.name).lastIndexOf(name);
    if (level < 0) continue;
    const start = open[level];
    open.length = level;
    if (start.from <= pos && edge.to >= pos && NUMBERED.has(name.replace(/\*$/u, ""))) {
      best = { open: { from: start.from, to: start.to }, close: edge, environment: name };
    }
  }
  return best;
}

function bracketsAround(state: EditorState, pos: number): DisplayMath | null {
  const context = mathContextAt(state, pos);
  if (context.from === null || (context.delimiter !== "\\[" && !(context.delimiter === "$" && context.width === 2))) return null;
  const start = context.from + context.width;
  const closing = context.delimiter === "$" ? "$$" : "\\]";
  const text = latexMaskedSlice(state, start, Math.min(state.doc.length, start + WINDOW));
  let at = text.indexOf(closing);
  while (at >= 0 && isBackslashEscaped(text, at)) at = text.indexOf(closing, at + 1);
  if (at < 0) return null;
  return {
    open: { from: context.from, to: start },
    close: { from: start + at, to: start + at + closing.length },
    environment: null,
  };
}

export function displayMathAt(state: EditorState, pos = state.selection.main.head): DisplayMath | null {
  return environmentAround(state, pos) ?? bracketsAround(state, pos);
}

export function isNumberedDisplay(math: DisplayMath): boolean {
  return math.environment !== null && !math.environment.endsWith("*");
}

function edges(math: DisplayMath): readonly [string, string] {
  const { environment } = math;
  if (environment === null) return ["\\begin{equation}", "\\end{equation}"];
  if (environment === "equation" || environment === "equation*") {
    return environment === "equation" ? ["\\[", "\\]"] : ["\\begin{equation}", "\\end{equation}"];
  }
  const next = environment.endsWith("*") ? environment.slice(0, -1) : `${environment}*`;
  return [`\\begin{${next}}`, `\\end{${next}}`];
}

export const toggleEquationNumber: Command = (view) => {
  const { state } = view;
  const math = state.readOnly ? null : displayMathAt(state);
  if (!math) return false;
  const [open, close] = edges(math);
  const changes: ChangeSpec[] = [
    { ...math.open, insert: open },
    { ...math.close, insert: close },
  ];
  view.dispatch({ changes, scrollIntoView: true, userEvent: "input.equation" });
  return true;
};
