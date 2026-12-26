import {
  type Completion,
  completionStatus,
  insertCompletionText,
  startCompletion,
} from "@codemirror/autocomplete";
import { getIndentUnit, indentString } from "@codemirror/language";
import {
  countColumn,
  type EditorState,
  type TransactionSpec,
} from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  type Command,
  type ViewUpdate,
} from "@codemirror/view";
import { isBackslashEscaped } from "@oleafly/latex";
import { commandWithOptionsEndsAt, hyperrefOptionEndsAt } from "./completion-trigger";
import { isLatexDocument, vimOwnsInput } from "./latex-structure-commands";
import { inLatexIgnoredRegion, latexMaskedSlice } from "./latex-lexical";
import { loadedSnippetRuntime } from "./snippets/loader";
import { insertTemplate } from "./snippets/template";

const ENVIRONMENT_SCAN_LIMIT = 64 * 1024;

const LINE_SCAN_LIMIT = 2 * 1024;

const BEGIN_ON_LINE = /\\begin\s*\{([^{}]*)\}/gu;

const ENVIRONMENT_EDGE = /\\(begin|end)\s*\{([^{}]*)\}/gu;

const ARGUMENT_PREFIX_LIMIT = 200;

const LISTED_ARGUMENT_COMMANDS: ReadonlySet<string> = new Set([
  "begin",
  "end",
  "usepackage",
  "RequirePackage",
  "documentclass",
  "input",
  "include",
  "includeonly",
  "includegraphics",
  "bibliography",
  "addbibresource",
  "bibliographystyle",
]);

function opensListedArgument(name: string): boolean {
  return LISTED_ARGUMENT_COMMANDS.has(name) || name.includes("cite") || name.endsWith("ref");
}

function completedArgumentOpener(text: string): boolean {
  const unescaped = (backslash: number) => !isBackslashEscaped(text, backslash);
  if (text.endsWith("[")) return hyperrefOptionEndsAt(text, text.length - 1, unescaped);
  if (!text.endsWith("{")) return false;
  return commandWithOptionsEndsAt(text, text.length - 1, false, (backslash, name) => unescaped(backslash) && opensListedArgument(name));
}

const OPEN_BEGIN_PREFIX = String.raw`\begin`;

const NAME_TAIL = /^[^{}\\\s]*/u;

const TRAILING_ARGUMENTS = /^(?:\s*(?:\[[^\]]*\]|\{[^{}]*\}))*\s*$/u;

const ITEM_ENVIRONMENTS = new Set(["itemize", "enumerate", "description"]);

interface EnvironmentArguments {
  readonly text: string;
  readonly placeholders: number;
  readonly item?: boolean;
}

const ENVIRONMENT_ARGUMENTS: ReadonlyMap<string, EnvironmentArguments> =
  new Map<string, EnvironmentArguments>([
    ["alignat", { text: "{${1:2}}", placeholders: 1 }],
    ["alignedat", { text: "{${1:2}}", placeholders: 1 }],
    ["xalignat", { text: "{${1:2}}", placeholders: 1 }],
    ["xxalignat", { text: "{${1:2}}", placeholders: 1 }],
    ["array", { text: "{${1:rcl}}", placeholders: 1 }],
    ["subarray", { text: "{${1:c}}", placeholders: 1 }],
    ["tabular", { text: "{${1:ll}}", placeholders: 1 }],
    [
      "tabular*",
      { text: "{${1:\\linewidth}}{${2:ll}}", placeholders: 2 },
    ],
    [
      "tabularx",
      { text: "{${1:\\linewidth}}{${2:lX}}", placeholders: 2 },
    ],
    ["minipage", { text: "{${1:0.8\\linewidth}}", placeholders: 1 }],
    ["thebibliography", { text: "{${1:9}}", placeholders: 1 }],
    [
      "list",
      { text: "{${1:label}}{${2:layout}}", placeholders: 2, item: true },
    ],
    [
      "picture",
      {
        text: "(${1:width},${2:height})(${3:x-offset},${4:y-offset})",
        placeholders: 4,
      },
    ],
    ["filecontents", { text: "{${1:filename}}", placeholders: 1 }],
    ["multicols", { text: "{${1:2}}", placeholders: 1 }],
  ]);

function environmentBase(name: string): string {
  return name.endsWith("*") ? name.slice(0, -1) : name;
}

function environmentArguments(name: string): EnvironmentArguments | null {
  return (
    ENVIRONMENT_ARGUMENTS.get(name) ??
    ENVIRONMENT_ARGUMENTS.get(environmentBase(name)) ??
    null
  );
}

export function environmentSnippet(name: string): string {
  const close = `\\end{${name}}`;
  const args = environmentArguments(name);
  if (args) {
    const stop = `\${${args.placeholders + 1}}`;
    const body = args.item ? String.raw`\item ${stop}` : stop;
    return `${name}}${args.text}\n\t${body}\n${close}\${}`;
  }
  switch (environmentBase(name)) {
    case "itemize":
    case "enumerate":
      return `${name}}\n\t\\item \${1}\n${close}\${}`;
    case "description":
      return `${name}}\n\t\\item[\${1}] \${2}\n${close}\${}`;
    case "figure":
      return (
        `${name}}[\${1:htbp}]\n\t\\centering\n\t\${2}\n` +
        `\t\\caption{\${3}}\n\t\\label{\${4}}\n${close}\${}`
      );
    case "table":
      return (
        `${name}}[\${1:htbp}]\n\t\\centering\n\t\\caption{\${2}}\n` +
        `\t\\label{\${3}}\n\t\\begin{tabular}{\${4:ll}}\n\t\t\${5}\n` +
        `\t\\end{tabular}\n${close}\${}`
      );
    default:
      return `${name}}\n\t\${1}\n${close}\${}`;
  }
}

function environmentDepth(text: string, name: string): number {
  let depth = 0;
  ENVIRONMENT_EDGE.lastIndex = 0;
  for (
    let match = ENVIRONMENT_EDGE.exec(text);
    match;
    match = ENVIRONMENT_EDGE.exec(text)
  ) {
    if (match[2].trim() !== name) continue;
    if (match[1] === "begin") depth += 1;
    else if (depth > 0) depth -= 1;
  }
  return depth;
}

function closingsAhead(text: string, name: string): number {
  const open: string[] = [];
  let closings = 0;
  ENVIRONMENT_EDGE.lastIndex = 0;
  for (
    let match = ENVIRONMENT_EDGE.exec(text);
    match;
    match = ENVIRONMENT_EDGE.exec(text)
  ) {
    const environment = match[2].trim();
    if (match[1] === "begin") {
      open.push(environment);
      continue;
    }
    const level = open.lastIndexOf(environment);
    if (level >= 0) {
      open.length = level;
      continue;
    }
    if (environment !== name) break;
    closings += 1;
  }
  return closings;
}

export function openEnvironmentsBefore(state: EditorState, pos: number): string[] {
  const text = latexMaskedSlice(state, Math.max(0, pos - ENVIRONMENT_SCAN_LIMIT), pos);
  const open: string[] = [];
  ENVIRONMENT_EDGE.lastIndex = 0;
  for (let match = ENVIRONMENT_EDGE.exec(text); match; match = ENVIRONMENT_EDGE.exec(text)) {
    const environment = match[2].trim();
    if (match[1] === "begin") {
      open.push(environment);
      continue;
    }
    const level = open.lastIndexOf(environment);
    if (level >= 0) open.length = level;
  }
  return open;
}

export function innermostOpenEnvironment(state: EditorState, pos: number): string | null {
  return openEnvironmentsBefore(state, pos).at(-1) || null;
}

interface NameSpan {
  readonly from: number;
  readonly to: number;
}

function firstUnmatchedEnd(state: EditorState, start: number): { name: string; span: NameSpan } | null {
  const text = latexMaskedSlice(state, start, Math.min(state.doc.length, start + ENVIRONMENT_SCAN_LIMIT));
  const open: string[] = [];
  ENVIRONMENT_EDGE.lastIndex = 0;
  for (let match = ENVIRONMENT_EDGE.exec(text); match; match = ENVIRONMENT_EDGE.exec(text)) {
    const environment = match[2].trim();
    if (match[1] === "begin") {
      open.push(environment);
      continue;
    }
    const level = open.lastIndexOf(environment);
    if (level >= 0) {
      open.length = level;
      continue;
    }
    return {
      name: environment,
      span: {
        from: start + match.index + match[0].indexOf("{") + 1,
        to: start + match.index + match[0].length - 1,
      },
    };
  }
  return null;
}

function partnerEnd(state: EditorState, begin: number, afterBrace: number, current: string): NameSpan | null {
  const end = firstUnmatchedEnd(state, afterBrace);
  if (!end) return null;
  if (end.name === current.trim()) return end.span;
  return openEnvironmentsBefore(state, begin).includes(end.name) ? null : end.span;
}

function environmentNameSpan(state: EditorState, from: number, to: number): NameSpan {
  const line = state.doc.lineAt(to);
  const brace = state.sliceDoc(line.from, from).lastIndexOf("{");
  const tail = NAME_TAIL.exec(state.sliceDoc(to, line.to))?.[0].length ?? 0;
  return { from: brace >= 0 ? line.from + brace + 1 : from, to: to + tail };
}

type EnvironmentNamePlan =
  | { readonly kind: "edit"; readonly spec: TransactionSpec }
  | { readonly kind: "skeleton"; readonly from: number; readonly to: number };

export function planEnvironmentName(state: EditorState, name: string, from: number, to: number): EnvironmentNamePlan {
  if (state.selection.ranges.length > 1) {
    return { kind: "edit", spec: insertCompletionText(state, name, from, to) };
  }
  const span = environmentNameSpan(state, from, to);
  const closed = state.sliceDoc(span.to, span.to + 1) === "}";
  const begin = state.sliceDoc(Math.max(0, span.from - 64), span.from).lastIndexOf(OPEN_BEGIN_PREFIX);
  const beginAt = begin >= 0 ? Math.max(0, span.from - 64) + begin : span.from;
  const partner = closed ? partnerEnd(state, beginAt, span.to + 1, state.sliceDoc(span.from, span.to)) : null;
  if (!partner) return { kind: "skeleton", from: span.from, to: closed ? span.to + 1 : to };
  const body = state.sliceDoc(span.to + 1, partner.from).replace(/\\end\s*\{$/u, "");
  if (body.trim() === "") return { kind: "skeleton", from: span.from, to: partner.to + 1 };
  const rename = { from: span.from, to: span.to, insert: name };
  const mirrored = loadedSnippetRuntime()?.mirroredFieldCovers(state, span.from, span.to) ?? false;
  return {
    kind: "edit",
    spec: {
      changes: mirrored ? rename : [rename, { ...partner, insert: name }],
      selection: { anchor: span.from + name.length },
      scrollIntoView: true,
      userEvent: "input.complete",
    },
  };
}

export function applyEnvironmentName(
  view: EditorView,
  name: string,
  from: number,
  to: number,
  completion?: Completion,
  template = environmentSnippet(name),
): void {
  const plan = planEnvironmentName(view.state, name, from, to);
  if (plan.kind === "edit") view.dispatch(plan.spec);
  else insertTemplate(view, template, plan.from, plan.to, completion);
}

function lastBeginOnLine(
  lineText: string,
): { name: string; end: number } | null {
  let found: { name: string; end: number } | null = null;
  BEGIN_ON_LINE.lastIndex = 0;
  for (
    let match = BEGIN_ON_LINE.exec(lineText);
    match;
    match = BEGIN_ON_LINE.exec(lineText)
  ) {
    found = { name: match[1].trim(), end: match.index + match[0].length };
  }
  return found;
}

function indentColumns(state: EditorState, lineText: string): number {
  return countColumn(/^\s*/u.exec(lineText)?.[0] ?? "", state.tabSize);
}

export const closeEnvironmentOnEnter: Command = (view) => {
  if (!isLatexDocument() || vimOwnsInput(view)) return false;
  const state = view.state;
  if (state.readOnly) return false;
  if (state.selection.ranges.length > 1) return false;
  const range = state.selection.main;
  if (!range.empty) return false;

  const line = state.doc.lineAt(range.head);
  const tailFrom = range.head;
  const tailTo = Math.min(line.to, tailFrom + LINE_SCAN_LIMIT);
  if (tailTo < line.to) return false;
  const tail = state.sliceDoc(tailFrom, tailTo);
  if (tail.trim().length > 0) return false;

  const headFrom = Math.max(line.from, range.head - LINE_SCAN_LIMIT);
  const scanFrom = Math.max(0, range.head - ENVIRONMENT_SCAN_LIMIT);
  const before = latexMaskedSlice(state, scanFrom, range.head);
  const lineHead = before.slice(headFrom - scanFrom);
  const begin = lastBeginOnLine(lineHead);
  if (!begin || begin.name.length === 0 || begin.name === "document") {
    return false;
  }
  if (!TRAILING_ARGUMENTS.test(lineHead.slice(begin.end))) return false;

  const openDepth = environmentDepth(before, begin.name);
  if (openDepth === 0) return false;
  const after = latexMaskedSlice(
    state,
    range.head,
    Math.min(state.doc.length, range.head + ENVIRONMENT_SCAN_LIMIT),
  );
  if (closingsAhead(after, begin.name) >= openDepth) return false;

  const content = state.sliceDoc(headFrom, range.head).trimEnd();
  const from = headFrom + content.length;
  const columns = indentColumns(state, lineHead);
  const outer = indentString(state, columns);
  const inner = indentString(state, columns + getIndentUnit(state));
  const base = environmentBase(begin.name);
  const itemMarker =
    base === "description" ? String.raw`\item[] ` : String.raw`\item `;
  const marker = ITEM_ENVIRONMENTS.has(base) ? itemMarker : "";
  const caret = base === "description" ? String.raw`\item[`.length : marker.length;
  view.dispatch({
    changes: {
      from,
      to: line.to,
      insert: `\n${inner}${marker}\n${outer}\\end{${begin.name}}`,
    },
    selection: { anchor: from + 1 + inner.length + caret },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
};

export const openArgumentCompletion = ViewPlugin.fromClass(
  class {
    view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
    }

    update(update: ViewUpdate) {
      if (!update.docChanged && !update.selectionSet) return;
      if (completionStatus(update.state) !== null) return;
      const range = update.state.selection.main;
      if (!range.empty) return;
      const before = update.state.sliceDoc(Math.max(0, range.head - ARGUMENT_PREFIX_LIMIT), range.head);
      if (!completedArgumentOpener(before)) return;
      if (inLatexIgnoredRegion(update.state, range.head)) return;
      if (update.state.sliceDoc(range.head, range.head + 1) !== (before.endsWith("[") ? "]" : "}")) return;
      const view = this.view;
      const at = range.head;
      queueMicrotask(() => {
        const current = view.state.selection.main;
        if (!current.empty || current.head !== at) return;
        if (completionStatus(view.state) !== null) return;
        startCompletion(view);
      });
    }
  },
);
