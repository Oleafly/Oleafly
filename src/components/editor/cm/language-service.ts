import {
  insertCompletionText,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  forceLinting,
  linter,
  type Diagnostic as CodeMirrorDiagnostic,
} from "@codemirror/lint";
import {
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  hoverTooltip,
  ViewPlugin,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import {
  currentInteractiveLanguageService,
  subscribeInteractiveLanguageService,
  wantInteractiveLanguageService,
  type InteractiveLanguageServiceSession,
} from "@/lib/analysis/interactive-language-service";
import {
  currentInteractiveDocument as currentDocument,
  interactiveRequestStillCurrent as requestStillCurrent,
} from "@/lib/analysis/interactive-document";
import { strictOffset } from "@/lib/analysis/language-service-results";
import { typstCompletionTrigger } from "@/lib/analysis/typst-completion-context";
import {
  languageServiceAssistExtensions,
  languageServiceMarkdown,
  loadMarkdownRenderer,
  typingPause,
  withoutTinymistDocsError,
  type MarkdownRenderer,
} from "./language-service-assist";
import { languageServiceFormattingKeymap } from "./language-service-format";
import {
  TextPositionIndex,
  type PositionEncoding,
} from "@/lib/language-service";
import {
  corpusClassNames,
  corpusPackageNames,
} from "@/lib/latex-corpus";
import {
  editorColor,
  insertSnippetTemplate,
  editorLatexCommandNames,
  commandWithOptionsEndsAt,
  hyperrefOptionEndsAt,
  inLatexIgnoredRegion,
  latexCommandBefore,
  latexDelimiterFamilyBefore,
  refinableResult,
} from "@oleafly/editor";
import { i18n } from "@/i18n";
import { embeddedEntryKeys } from "@/lib/project-intelligence/embedded-bibliography";
import { latexUnitScope } from "@/lib/project-intelligence/latex-units";
import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useIndexStore } from "@/store/project-index";
import { projectLatexCommandNames } from "./project-intelligence";

const LANGUAGE_SERVICE_PATH =
  /\.(?:tex|latex|ltx|sty|cls|typ)$/i;
const COMPLETION_TIMEOUT_MS = 2_500;
const HOVER_TIMEOUT_MS = 3_000;
const SEMANTIC_TOKENS_TIMEOUT_MS = 5_000;
const SEMANTIC_VIEWPORT_DEBOUNCE_MS = 180;
const SEMANTIC_TYPING_PAUSE_MS = 300;
const MAX_COMPLETION_ITEMS = 500;
const MAX_COMPLETION_TEXT = 20_000;
const MAX_HOVER_TEXT = 6_000;

const isRecord = (
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value);

function boundedText(
  value: unknown,
  limit: number,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replaceAll("\0", "");
  if (!normalized) return null;
  return normalized.slice(0, limit);
}

function completionType(kind: unknown): string | undefined {
  if (kind === 2 || kind === 3 || kind === 4) return "function";
  if (kind === 5 || kind === 22) return "type";
  if (kind === 6 || kind === 8 || kind === 10) return "variable";
  if (kind === 7) return "class";
  if (kind === 9) return "namespace";
  if (kind === 12) return "property";
  if (kind === 13 || kind === 21) return "constant";
  if (kind === 14) return "keyword";
  if (kind === 15) return "snippet";
  if (kind === 17 || kind === 18 || kind === 19) return "text";
  if (kind === 20) return "variable";
  if (kind === 23 || kind === 24) return "type";
  return undefined;
}

function completionDetail(detail: unknown): string | undefined {
  const text = boundedText(detail, 1_000);
  return text ? text.replace(/\.sty$/u, "") : undefined;
}

const PACKAGE_ARGUMENT_CONTEXT_RE =
  /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\{[^{}]*$/u;
const CLASS_ARGUMENT_CONTEXT_RE =
  /\\documentclass\s*(?:\[[^\]]*\])?\{[^{}]*$/u;

/**
 * Inside `\usepackage{}` / `\documentclass{}` the language service offers
 * workspace directories (including hidden ones like `.git`) and repeats
 * names the corpus already provides with richer descriptions. Keep only its
 * unique contributions, e.g. project-local `.sty` files.
 */
function packageArgumentLabelFilter(
  before: string,
): ((label: string) => boolean) | null {
  const packageContext = PACKAGE_ARGUMENT_CONTEXT_RE.test(before);
  const classContext =
    !packageContext && CLASS_ARGUMENT_CONTEXT_RE.test(before);
  if (!packageContext && !classContext) return null;
  const corpus = packageContext
    ? corpusPackageNames()
    : corpusClassNames();
  const known = corpus ? new Set(corpus.names) : null;
  return (label) =>
    !label.startsWith(".") && !(known?.has(label) ?? false);
}

function completionDocumentation(value: unknown): string | undefined {
  if (typeof value === "string") {
    return boundedText(value, 2_000) ?? undefined;
  }
  if (isRecord(value)) {
    return boundedText(value.value, 2_000) ?? undefined;
  }
  return undefined;
}

/**
 * LSP snippets and CodeMirror snippets use different placeholder grammars.
 * Server defaults are retained, while tabstop/control syntax is removed so a
 * completion can never insert raw `${1:...}` markers into the document.
 */
function escapedSnippetChar(input: string, cursor: number): string | null {
  if (input[cursor] !== "\\" || cursor + 1 >= input.length) return null;
  const next = input[cursor + 1];
  return next === "$" || next === "}" || next === "\\" ? next : null;
}

function endOfTabstopDigits(input: string, cursor: number): number {
  let next = cursor;
  while (/\d/.test(input[next] ?? "")) next += 1;
  return next;
}

function snippetPlaceholderText(placeholder: string): string {
  const defaultSeparator = placeholder.indexOf(":");
  if (defaultSeparator >= 0) {
    return placeholder.slice(defaultSeparator + 1);
  }
  const choiceSeparator = placeholder.indexOf("|");
  if (choiceSeparator >= 0 && placeholder.endsWith("|")) {
    return (
      placeholder
        .slice(choiceSeparator + 1, -1)
        .split(",", 1)[0] ?? ""
    );
  }
  return "";
}

function plainTextFromLspSnippet(value: string): string {
  const input = value.slice(0, MAX_COMPLETION_TEXT);
  let output = "";
  let cursor = 0;
  while (cursor < input.length) {
    const escaped = escapedSnippetChar(input, cursor);
    if (escaped !== null) {
      output += escaped;
      cursor += 2;
      continue;
    }
    const char = input[cursor];
    if (char !== "$") {
      output += char;
      cursor += 1;
      continue;
    }
    if (/\d/.test(input[cursor + 1] ?? "")) {
      cursor = endOfTabstopDigits(input, cursor + 1);
      continue;
    }
    if (input[cursor + 1] !== "{") {
      output += char;
      cursor += 1;
      continue;
    }
    const close = input.indexOf("}", cursor + 2);
    if (close < 0) {
      output += input.slice(cursor);
      break;
    }
    output += snippetPlaceholderText(input.slice(cursor + 2, close));
    cursor = close + 1;
  }
  return output;
}

function codeMirrorSnippetFromLsp(value: string): string {
  return value
    .slice(0, MAX_COMPLETION_TEXT)
    .replace(
      /\$\{(\d+)\|([^}]*)\|\}/g,
      (_match, index: string, choices: string) =>
        `\${${index}:${choices.split(",", 1)[0] ?? ""}}`,
    )
    .replace(/\$(\d+)/g, (_match, index: string) => `\${${index}}`);
}

interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

function rangeFromValue(
  value: unknown,
  index: TextPositionIndex,
  encoding: PositionEncoding,
): { from: number; to: number } | null {
  if (
    !isRecord(value) ||
    !isRecord(value.start) ||
    !isRecord(value.end)
  ) {
    return null;
  }
  const lineStart = value.start.line;
  const charStart = value.start.character;
  const lineEnd = value.end.line;
  const charEnd = value.end.character;
  if (
    typeof lineStart !== "number" ||
    typeof charStart !== "number" ||
    typeof lineEnd !== "number" ||
    typeof charEnd !== "number" ||
    !Number.isInteger(lineStart) ||
    !Number.isInteger(charStart) ||
    !Number.isInteger(lineEnd) ||
    !Number.isInteger(charEnd) ||
    (lineStart as number) < 0 ||
    (charStart as number) < 0 ||
    (lineEnd as number) < 0 ||
    (charEnd as number) < 0
  ) {
    return null;
  }
  const from = strictOffset(
    index,
    {
      line: lineStart as number,
      character: charStart as number,
    },
    encoding,
  );
  const to = strictOffset(
    index,
    {
      line: lineEnd as number,
      character: charEnd as number,
    },
    encoding,
  );
  return from !== null && to !== null && to >= from
    ? { from, to }
    : null;
}

function editFromValue(
  value: unknown,
  index: TextPositionIndex,
  encoding: PositionEncoding,
  snippetFormat: boolean,
): TextEdit | null {
  if (!isRecord(value)) return null;
  const range =
    rangeFromValue(value.range, index, encoding) ??
    rangeFromValue(value.insert, index, encoding);
  const newText = boundedText(value.newText, MAX_COMPLETION_TEXT);
  if (!range || newText === null) return null;
  return {
    ...range,
    insert: snippetFormat
      ? plainTextFromLspSnippet(newText)
      : newText,
  };
}

function editsDoNotOverlap(edits: readonly TextEdit[]): boolean {
  const sorted = [...edits].sort(
    (left, right) => left.from - right.from || left.to - right.to,
  );
  for (let index = 1; index < sorted.length; index += 1) {
    if (
      sorted[index].from < sorted[index - 1].to ||
      (sorted[index].from === sorted[index - 1].from &&
        sorted[index].to === sorted[index - 1].to)
    ) {
      return false;
    }
  }
  return true;
}

interface CompletionOrigin {
  readonly text: string;
  readonly position: number;
  readonly from: number;
}

function relocatedEdits(
  origin: CompletionOrigin,
  edits: readonly TextEdit[],
  current: string,
  from: number,
  to: number,
): TextEdit[] | null {
  if (current === origin.text) return [...edits];
  const shift = from - origin.from;
  const typed = to - (origin.position + shift);
  if (typed < 0) return null;
  const start = (pos: number) => (pos <= origin.position ? pos + shift : pos + shift + typed);
  const end = (pos: number) => (pos < origin.position ? pos + shift : pos + shift + typed);
  const relocated: TextEdit[] = [];
  for (const edit of edits) {
    if (edit.from < origin.position && edit.to > origin.position) {
      const head = origin.text.slice(edit.from, origin.position);
      const tail = origin.text.slice(origin.position, edit.to);
      const at = origin.position + shift;
      if (current.slice(start(edit.from), at) !== head || current.slice(at + typed, end(edit.to)) !== tail) return null;
    } else if (current.slice(start(edit.from), start(edit.to)) !== origin.text.slice(edit.from, edit.to)) {
      return null;
    }
    relocated.push({ from: start(edit.from), to: end(edit.to), insert: edit.insert });
  }
  return relocated;
}

function guardedCompletionApply(
  origin: CompletionOrigin,
  mainEdit: TextEdit,
  additionalEdits: readonly TextEdit[],
  snippetTemplate: string | null,
): NonNullable<Completion["apply"]> {
  return (view, completion, from, to) => {
    const edits = relocatedEdits(origin, [mainEdit, ...additionalEdits], view.state.doc.toString(), from, to);
    if (!edits || !editsDoNotOverlap(edits)) return;
    const [main, ...extra] = edits;
    if (snippetTemplate && extra.length === 0) {
      insertSnippetTemplate(view, snippetTemplate, main.from, main.to, completion);
      return;
    }
    if (extra.length === 0 && view.state.selection.ranges.length > 1) {
      view.dispatch(insertCompletionText(view.state, main.insert, main.from, main.to));
      return;
    }
    const orderedEdits = [...edits].sort(
      (left, right) => left.from - right.from,
    );
    view.dispatch({
      changes: orderedEdits.map((edit) => ({
        from: edit.from,
        to: edit.to,
        insert: edit.insert,
      })),
      userEvent: "input.complete",
    });
  };
}

function completionItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Array.isArray(value.items)) {
    return value.items;
  }
  return [];
}

interface CompletionRequestTrigger {
  triggerKind: 1 | 2;
  triggerCharacter?: string;
}

interface PreparedCompletion {
  label: string;
  mainEdit: TextEdit;
  additionalEdits: TextEdit[];
  snippetTemplate: string | null;
}

interface CompletionRequestContext {
  index: TextPositionIndex;
  session: InteractiveLanguageServiceSession;
  text: string;
  fallbackFrom: number;
  position: number;
  latexCommand: boolean;
  editorCommands: ReadonlySet<string> | null;
}

function prepareCompletion(
  raw: Record<string, unknown>,
  request: CompletionRequestContext,
): PreparedCompletion | null {
  const { index, session, text, fallbackFrom, position } = request;
  const label = boundedText(raw.label, 500);
  if (!label) return null;
  if (request.editorCommands?.has(label.replace(/^\\/u, ""))) return null;
  const snippetFormat = raw.insertTextFormat === 2;
  const insertedValue =
    boundedText(raw.insertText, MAX_COMPLETION_TEXT) ?? label;
  const textEditValue = isRecord(raw.textEdit)
    ? boundedText(raw.textEdit.newText, MAX_COMPLETION_TEXT)
    : null;
  const snippetTemplate = snippetFormat
    ? codeMirrorSnippetFromLsp(
        textEditValue ?? insertedValue,
      )
    : null;
  const inserted = snippetFormat
    ? plainTextFromLspSnippet(insertedValue)
    : insertedValue;
  const mainEdit =
    editFromValue(
      raw.textEdit,
      index,
      session.positionEncoding,
      snippetFormat,
    ) ?? {
      from:
        request.latexCommand && !inserted.startsWith("\\")
          ? fallbackFrom + 1
          : fallbackFrom,
      to: position,
      insert: inserted,
    };
  if (
    mainEdit.from < 0 ||
    mainEdit.to < mainEdit.from ||
    mainEdit.to > text.length
  ) {
    return null;
  }
  const additionalEdits = Array.isArray(raw.additionalTextEdits)
    ? raw.additionalTextEdits
        .slice(0, 50)
        .map((edit) =>
          editFromValue(
            edit,
            index,
            session.positionEncoding,
            false,
          ),
        )
        .filter((edit): edit is TextEdit => edit !== null)
    : [];
  return { label, mainEdit, additionalEdits, snippetTemplate };
}

const matchTexts = new WeakMap<Completion, string>();

function matchTextOf(option: Completion): string {
  return matchTexts.get(option) ?? option.label;
}

function sortKey(item: unknown): string {
  if (!isRecord(item)) return "";
  if (typeof item.sortText === "string") return item.sortText;
  return typeof item.label === "string" ? item.label : "";
}

function serverOrder(items: unknown[]): unknown[] {
  if (!items.some((item) => isRecord(item) && typeof item.sortText === "string")) return items;
  return [...items].sort((left, right) => {
    const a = sortKey(left);
    const b = sortKey(right);
    return a < b ? -1 : Number(a > b);
  });
}

function normalizeCompletion(
  value: unknown,
  session: InteractiveLanguageServiceSession,
  text: string,
  fallbackFrom: number,
  position: number,
  latexCommand: boolean,
  editorCommands: ReadonlySet<string> | null,
): Completion[] {
  const index = new TextPositionIndex(text);
  const seen = new Set<string>();
  const options: Completion[] = [];
  const origin: CompletionOrigin = { text, position, from: latexCommand ? fallbackFrom + 1 : fallbackFrom };
  for (const raw of serverOrder(completionItems(value))) {
    if (options.length >= MAX_COMPLETION_ITEMS) break;
    if (!isRecord(raw)) continue;
    const prepared = prepareCompletion(raw, {
      index,
      session,
      text,
      fallbackFrom,
      position,
      latexCommand,
      editorCommands,
    });
    if (!prepared) continue;
    const { label, mainEdit, additionalEdits, snippetTemplate } = prepared;
    const key = `${label}\0${mainEdit.from}\0${mainEdit.to}\0${mainEdit.insert}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const option: Completion = {
      label,
      type: completionType(raw.kind),
      detail: completionDetail(raw.detail),
      info: completionDocumentation(raw.documentation),
      apply: guardedCompletionApply(origin, mainEdit, additionalEdits, snippetTemplate),
    };
    const filterText = boundedText(raw.filterText, 500);
    if (filterText) matchTexts.set(option, filterText);
    options.push(option);
  }
  return options;
}

const TYPST_PATH = /\.typ$/i;
const DOCUMENT_SYNC_WAIT_MS = 500;
const DOCUMENT_SYNC_POLL_MS = 16;

async function synchronizedDocument(path: string, text: string, signal: AbortSignal) {
  const deadline = Date.now() + DOCUMENT_SYNC_WAIT_MS;
  for (;;) {
    const current = currentDocument(path, text);
    if (current || signal.aborted || Date.now() >= deadline) return current;
    await new Promise((resolve) => setTimeout(resolve, DOCUMENT_SYNC_POLL_MS));
  }
}
const LATEX_COMMAND_TOKEN = /^[\p{L}@]*$/u;
const PROJECT_OWNED_COMMANDS: ReadonlySet<string> = new Set(["begin", "end", "label"]);
const TYPST_WORD_BEFORE = /(?<![\p{L}\p{M}\p{N}_-])[\p{L}\p{M}\p{N}_-]*$/u;
const LATEX_WORD_BEFORE = /(?:[\\#<]|(?<![\p{L}\p{M}\p{N}_:./@-]))[\p{L}\p{M}\p{N}_:./@-]*$/u;

function projectOwnsCommand(name: string): boolean {
  return PROJECT_OWNED_COMMANDS.has(name) || name.includes("cite") || name.includes("ref");
}

function insideHyperrefOption(before: string): boolean {
  for (let cursor = before.length - 1; cursor >= 0 && before[cursor] !== "]" && before[cursor] !== "\n"; cursor -= 1) {
    if (before[cursor] === "[" && hyperrefOptionEndsAt(before, cursor, () => true)) return true;
  }
  return false;
}

function projectOwnsArgument(before: string): boolean {
  const brace = before.lastIndexOf("{");
  if (brace >= 0 && !before.includes("}", brace)) {
    if (commandWithOptionsEndsAt(before, brace, true, (_backslash, name) => projectOwnsCommand(name))) return true;
  }
  return insideHyperrefOption(before);
}
const LATEX_ARGUMENT_TOKEN = /^[\p{L}\p{M}\p{N}_:./@-]*$/u;
const TYPST_TOKEN = /^[\p{L}\p{M}\p{N}_-]*$/u;
const TYPST_CONTEXT_CHARS = 20_000;

function shouldRequestLatexCompletion(context: CompletionContext): boolean {
  if (context.explicit) return true;
  const before = context.state.sliceDoc(
    Math.max(0, context.pos - 300),
    context.pos,
  );
  return (
    latexCommandBefore(before) !== null ||
    /\\(?:usepackage|documentclass)\s*(?:\[[^\]]*\])?\{[^{}]*$/u.test(
      before,
    )
  );
}

function latexLeavesServer(context: CompletionContext): boolean {
  if (inLatexIgnoredRegion(context.state, context.pos)) return true;
  if (!shouldRequestLatexCompletion(context)) return true;
  const before = context.state.sliceDoc(Math.max(0, context.pos - 300), context.pos);
  return projectOwnsArgument(before) || latexDelimiterFamilyBefore(before);
}

function requestTrigger(
  typst: boolean,
  text: string,
  context: CompletionContext,
  triggerCharacters: readonly string[],
): CompletionRequestTrigger | null {
  if (!typst) return { triggerKind: 1 };
  return typstCompletionTrigger(
    text.slice(Math.max(0, context.pos - TYPST_CONTEXT_CHARS), context.pos),
    context.explicit,
    triggerCharacters,
  );
}

function withoutPackageArgumentMismatches(options: Completion[], text: string, pos: number): Completion[] {
  const argumentFilter = packageArgumentLabelFilter(text.slice(Math.max(0, pos - 200), pos));
  return argumentFilter ? options.filter((option) => argumentFilter(String(option.label))) : options;
}

function completionResultFor(
  options: Completion[],
  from: number,
  shape: Readonly<{ complete: boolean; latexCommand: boolean; typst: boolean }>,
): CompletionResult {
  if (shape.latexCommand) {
    return { from: from + 1, options, ...(shape.complete ? { validFor: LATEX_COMMAND_TOKEN } : {}) };
  }
  const result: CompletionResult = { from, options, filter: false };
  if (!shape.complete) return result;
  return refinableResult(result, shape.typst ? TYPST_TOKEN : LATEX_ARGUMENT_TOKEN, matchTextOf);
}

function commandsListedElsewhere(context: CompletionContext, text: string): ReadonlySet<string> {
  return new Set([...editorLatexCommandNames(context.state), ...projectLatexCommandNames(context, text)]);
}

export const languageServiceCompletion: CompletionSource = async (
  context,
): Promise<CompletionResult | null> => {
  const files = useFilesStore.getState();
  const path = files.activePath;
  if (!path || !LANGUAGE_SERVICE_PATH.test(path)) return null;
  const typst = TYPST_PATH.test(path);
  if (!typst && latexLeavesServer(context)) return null;
  const text = context.state.doc.toString();
  const abort = new AbortController();
  context.addEventListener("abort", () => abort.abort(), {
    onDocChange: true,
  });
  const current = await synchronizedDocument(path, text, abort.signal);
  if (!current?.session.client.supports("completion")) {
    return null;
  }
  const trigger = requestTrigger(typst, text, context, current.session.client.capabilities.completionTriggerCharacters);
  if (!trigger) return null;
  const token = context.matchBefore(typst ? TYPST_WORD_BEFORE : LATEX_WORD_BEFORE);
  const fallbackFrom = token?.from ?? context.pos;
  const latexCommand =
    !typst && /^\\[\p{L}@]*$/u.test(text.slice(fallbackFrom, context.pos));
  const positions = new TextPositionIndex(text);
  try {
    const response =
      await current.session.client.requestCompletion(
        {
          textDocument: { uri: current.document.uri },
          position: positions.offsetToPosition(
            context.pos,
            current.session.positionEncoding,
          ),
          context: trigger,
        },
        {
          signal: abort.signal,
          timeoutMs: COMPLETION_TIMEOUT_MS,
          projectRevision: current.session.projectRevision,
          documentUri: current.document.uri,
          documentVersion: current.document.version,
        },
      );
    if (
      abort.signal.aborted ||
      !requestStillCurrent(
        current.session,
        current.document,
        text,
      )
    ) {
      return null;
    }
    const normalized = normalizeCompletion(
      response,
      current.session,
      text,
      fallbackFrom,
      context.pos,
      latexCommand,
      latexCommand ? commandsListedElsewhere(context, text) : null,
    );
    const options = withoutPackageArgumentMismatches(normalized, text, context.pos);
    if (options.length === 0) return null;
    const complete = !(isRecord(response) && response.isIncomplete === true);
    return completionResultFor(options, fallbackFrom, { complete, latexCommand, typst });
  } catch {
    return null;
  }
};

function markedStringMarkdown(part: unknown): string {
  if (typeof part === "string") return part;
  if (!isRecord(part) || typeof part.value !== "string" || !part.value) return "";
  const longestRun = (part.value.match(/`+/gu) ?? []).reduce((longest, run) => Math.max(longest, run.length), 0);
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  const language = typeof part.language === "string" ? part.language : "";
  return `${fence}${language}\n${part.value}\n${fence}`;
}

function hoverMarkdown(contents: unknown): string | null {
  if (isRecord(contents) && typeof contents.kind === "string") {
    return contents.kind === "markdown" && typeof contents.value === "string"
      ? boundedText(withoutTinymistDocsError(contents.value), MAX_HOVER_TEXT)
      : null;
  }
  const parts = Array.isArray(contents) ? contents : [contents];
  const text = parts.map(markedStringMarkdown).filter(Boolean).join("\n\n");
  return boundedText(withoutTinymistDocsError(text), MAX_HOVER_TEXT);
}

function plainHoverText(contents: unknown): string | null {
  return isRecord(contents) ? boundedText(contents.value, MAX_HOVER_TEXT) : null;
}

async function texlabHoverText(contents: unknown): Promise<string | null> {
  const text = plainHoverText(contents);
  if (!isRecord(contents) || contents.kind !== "plaintext" || !text?.includes("\\") || text.includes("\n")) return text;
  const { renderLatexOutlineTitle } = await import("@oleafly/latex/outline-title");
  return renderLatexOutlineTitle(text);
}

const PACKAGE_NAME_CHAR_RE = /[A-Za-z0-9@_+-]/u;

function packageNameBefore(text: string): string {
  let start = text.length;
  while (start > 0 && PACKAGE_NAME_CHAR_RE.test(text[start - 1])) {
    start -= 1;
  }
  return text.slice(start);
}

interface HoverLink {
  href: string;
  label: string;
}

const TYPST_UNIVERSE_IMPORT =
  /\bimport\s+"@preview\/([a-z0-9][a-z0-9-]*)(?::[^"\n]*)?"/giu;

export function hoverUniverseLink(
  text: string,
  position: number,
): HoverLink | null {
  const lineStart = text.lastIndexOf("\n", position - 1) + 1;
  const lineBreak = text.indexOf("\n", position);
  const line = text.slice(lineStart, lineBreak === -1 ? text.length : lineBreak);
  const column = position - lineStart;
  for (const match of line.matchAll(TYPST_UNIVERSE_IMPORT)) {
    const quote = match.index + match[0].indexOf("\"");
    if (column < quote || column > match.index + match[0].length) continue;
    return {
      href: `https://typst.app/universe/package/${match[1]}`,
      label: i18n.t(($) => $.editor.languageService.openOnTypstUniverse),
    };
  }
  return null;
}

function hoverCtanUrl(
  text: string,
  position: number,
): string | null {
  const lineStart = text.lastIndexOf("\n", position - 1) + 1;
  const lineBreak = text.indexOf("\n", position);
  const lineEnd = lineBreak === -1 ? text.length : lineBreak;
  const line = text.slice(lineStart, lineEnd);
  if (
    !/\\(?:usepackage|RequirePackage|documentclass)/u.test(line)
  ) {
    return null;
  }
  const column = position - lineStart;
  const head = packageNameBefore(line.slice(0, column));
  const tail =
    /^[A-Za-z0-9@_+-]*/u.exec(line.slice(column))?.[0] ?? "";
  const name = `${head}${tail}`;
  return name ? `https://ctan.org/pkg/${name}` : null;
}

function hoverTooltipForText(
  position: number,
  text: string | null,
  link: HoverLink | null,
  markdown: MarkdownRenderer | null = null,
): Tooltip {
  return {
    pos: position,
    above: true,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-language-service-hover select-text";
      let destroy: (() => void) | null = null;
      if (markdown && text) {
        const body = languageServiceMarkdown(markdown, text);
        dom.appendChild(body.element);
        destroy = body.destroy;
      } else {
        for (const block of text?.split(/\n{2,}/u) ?? []) {
          const paragraph = document.createElement("p");
          paragraph.className = "cm-language-service-hover-block";
          paragraph.textContent = block;
          dom.appendChild(paragraph);
        }
      }
      if (link) {
        const anchor = document.createElement("a");
        anchor.className = "cm-language-service-hover-link";
        anchor.href = link.href;
        anchor.target = "_blank";
        anchor.rel = "noreferrer";
        anchor.textContent = link.label;
        dom.appendChild(anchor);
      }
      return destroy ? { dom, destroy } : { dom };
    },
  };
}

const languageServiceHoverSource = async (
  view: EditorView,
  position: number,
): Promise<Tooltip | null> => {
  const files = useFilesStore.getState();
  const path = files.activePath;
  if (!path || !LANGUAGE_SERVICE_PATH.test(path)) return null;
  const text = view.state.doc.toString();
  const current = currentDocument(path, text);
  if (!current?.session.client.supports("hover")) {
    return null;
  }
  const abort = new AbortController();
  try {
    const response = await current.session.client.requestHover(
      {
        textDocument: { uri: current.document.uri },
        position: new TextPositionIndex(text).offsetToPosition(
          position,
          current.session.positionEncoding,
        ),
      },
      {
        signal: abort.signal,
        timeoutMs: HOVER_TIMEOUT_MS,
        projectRevision: current.session.projectRevision,
        documentUri: current.document.uri,
        documentVersion: current.document.version,
      },
    );
    const contents = isRecord(response) ? response.contents : null;
    const markdownText = hoverMarkdown(contents);
    const markdown = markdownText ? await loadMarkdownRenderer() : null;
    if (
      view.state.doc.toString() !== text ||
      !requestStillCurrent(
        current.session,
        current.document,
        text,
      )
    ) {
      return null;
    }
    const content =
      markdownText ??
      (current.session.kind === "texlab" ? await texlabHoverText(contents) : plainHoverText(contents));
    const universe = TYPST_PATH.test(path)
      ? hoverUniverseLink(text, position)
      : null;
    if (!content && !universe) return null;
    const ctan = universe ? null : hoverCtanUrl(text, position);
    return hoverTooltipForText(
      position,
      content,
      universe ??
        (ctan ? { href: ctan, label: ctan.replace(/^https:\/\//u, "") } : null),
      markdown,
    );
  } catch {
    return null;
  }
};

export function languageServiceHover(): Extension {
  return hoverTooltip(languageServiceHoverSource, {
    hoverTime: 350,
  });
}

const refreshLanguageServiceDiagnostics =
  StateEffect.define<number>();

function diagnosticsNeedRefresh(update: ViewUpdate): boolean {
  return update.transactions.some((transaction) =>
    transaction.effects.some((effect) =>
      effect.is(refreshLanguageServiceDiagnostics),
    ),
  );
}

const TEXLAB_UNDEFINED_CITATION = 11;

function keysKeptInDocuments(path: string | null = useFilesStore.getState().activePath): ReadonlySet<string> {
  const { data } = useIndexStore.getState().intelligenceState;
  if (!path || !data || data.identity.projectId !== useFilesStore.getState().projectId) return new Set();
  const scope = latexUnitScope(data.latexUnits);
  const definitions = scope
    ? data.definitions.filter((definition) => scope.reaches(path, definition.location.file))
    : data.definitions;
  return embeddedEntryKeys(definitions);
}

function currentLanguageServiceDiagnostics(
  view: EditorView,
): CodeMirrorDiagnostic[] {
  const files = useFilesStore.getState();
  const path = files.activePath;
  if (!path || !LANGUAGE_SERVICE_PATH.test(path)) return [];
  const text = view.state.doc.toString();
  const current = currentDocument(path, text);
  if (!current) return [];
  const snapshot = useProjectAnalysisStore.getState().snapshot;
  const entry =
    snapshot.diagnosticsByUri[current.document.uri];
  if (
    entry?.status !== "acknowledged" ||
    snapshot.identity.projectId !== current.session.projectId ||
    snapshot.identity.projectRevision !==
      current.session.projectRevision ||
    snapshot.identity.languageServiceGeneration !==
      current.session.client.generation ||
    entry.request.projectRevision !==
      current.session.projectRevision ||
    entry.request.documentVersion !== current.document.version
  ) {
    return [];
  }
  const positions = new TextPositionIndex(text);
  const latex = !/\.typ$/i.test(path);
  const keptKeys = keysKeptInDocuments(path);
  return entry.data.flatMap((diagnostic) => {
    if (
      diagnostic.projectRevision !==
        current.session.projectRevision ||
      (diagnostic.documentVersion !== undefined &&
        diagnostic.documentVersion !== current.document.version)
    ) {
      return [];
    }
    const from = strictOffset(
      positions,
      diagnostic.range.start,
      current.session.positionEncoding,
    );
    const to = strictOffset(
      positions,
      diagnostic.range.end,
      current.session.positionEncoding,
    );
    if (from === null || to === null || to < from) return [];
    if (latex && inLatexIgnoredRegion(view.state, from, true)) return [];
    if (latex && diagnostic.code === TEXLAB_UNDEFINED_CITATION && keptKeys.has(text.slice(from, to))) return [];
    return [
      {
        from,
        to,
        severity:
          diagnostic.severity === "information"
            ? "info"
            : diagnostic.severity,
        message: diagnostic.message,
        source: diagnostic.source || "language service",
      } satisfies CodeMirrorDiagnostic,
    ];
  });
}

function diagnosticsRevision(): number {
  return useProjectAnalysisStore.getState().snapshot.updatedAt;
}

export function languageServiceDiagnostics(): Extension[] {
  const diagnostics = linter(currentLanguageServiceDiagnostics, {
    delay: 0,
    needsRefresh: diagnosticsNeedRefresh,
    tooltipFilter: () => [],
  });
  const lifecycle = ViewPlugin.define((view) => {
    let disposed = false;
    let queued = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let revision = diagnosticsRevision();
    let keptKeys = [...keysKeptInDocuments()].join("\n");
    const refresh = () => {
      if (disposed) return;
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (queued || disposed) return;
        queued = true;
        queueMicrotask(() => {
          queued = false;
          if (disposed || !view.dom.isConnected) return;
          revision = diagnosticsRevision();
          view.dispatch({
            effects:
              refreshLanguageServiceDiagnostics.of(revision),
          });
          forceLinting(view);
        });
      }, 300);
    };
    const unsubscribeStore =
      useProjectAnalysisStore.subscribe((state) => {
        if (state.snapshot.updatedAt !== revision) refresh();
      });
    const unsubscribeIndex = useIndexStore.subscribe((state, previous) => {
      if (state.intelligenceState.data === previous.intelligenceState.data) return;
      const next = [...keysKeptInDocuments()].join("\n");
      if (next !== keptKeys) refresh();
      keptKeys = next;
    });
    const unsubscribeRuntime =
      subscribeInteractiveLanguageService(refresh);
    return {
      destroy() {
        disposed = true;
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        unsubscribeStore();
        unsubscribeIndex();
        unsubscribeRuntime();
      },
    };
  });
  return [diagnostics, lifecycle];
}

interface SemanticTokenRange {
  from: number;
  to: number;
  className: string;
}

interface SemanticTokenPayload {
  text: string;
  ranges: SemanticTokenRange[];
}

const installSemanticTokens =
  StateEffect.define<SemanticTokenPayload | null>();

const semanticTokenField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let replaced = false;
    if (transaction.docChanged) {
      value = Decoration.none;
      replaced = true;
    }
    for (const effect of transaction.effects) {
      if (!effect.is(installSemanticTokens)) continue;
      replaced = true;
      if (
        !effect.value ||
        transaction.state.doc.toString() !== effect.value.text
      ) {
        value = Decoration.none;
        continue;
      }
      value = Decoration.set(
        effect.value.ranges.map((range) =>
          Decoration.mark({
            class: range.className,
          }).range(range.from, range.to),
        ),
        true,
      );
    }
    return replaced ? value : value.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const TYPST_SEMANTIC_CLASSES: Readonly<Record<string, string>> = {
  heading: "cm-semantic-heading",
  raw: "cm-semantic-string",
  label: "cm-semantic-label",
  ref: "cm-semantic-label",
  link: "cm-semantic-link",
  marker: "cm-semantic-keyword",
  term: "cm-semantic-term",
  delim: "cm-semantic-bracket",
  punct: "cm-semantic-bracket",
  pol: "cm-semantic-variable",
  escape: "cm-semantic-escape",
  bool: "cm-semantic-number",
  error: "cm-semantic-error",
};

const SEMANTIC_MODIFIER_CLASSES: Readonly<Record<string, string>> = {
  strong: "cm-semantic-strong",
  emph: "cm-semantic-emph",
};

export function semanticClass(tokenType: string): string | null {
  const typst = TYPST_SEMANTIC_CLASSES[tokenType];
  if (typst) return typst;
  if (tokenType === "keyword" || tokenType === "modifier") {
    return "cm-semantic-keyword";
  }
  if (tokenType === "comment") return "cm-semantic-comment";
  if (tokenType === "string") return "cm-semantic-string";
  if (tokenType === "number") return "cm-semantic-number";
  if (
    tokenType === "function" ||
    tokenType === "method" ||
    tokenType === "macro"
  ) {
    return "cm-semantic-function";
  }
  if (
    tokenType === "type" ||
    tokenType === "class" ||
    tokenType === "struct" ||
    tokenType === "enum" ||
    tokenType === "interface" ||
    tokenType === "typeParameter"
  ) {
    return "cm-semantic-type";
  }
  if (
    tokenType === "property" ||
    tokenType === "enumMember"
  ) {
    return "cm-semantic-property";
  }
  if (
    tokenType === "variable" ||
    tokenType === "parameter"
  ) {
    return "cm-semantic-variable";
  }
  if (tokenType === "operator") return "cm-semantic-operator";
  if (tokenType === "namespace") return "cm-semantic-namespace";
  if (tokenType === "decorator") return "cm-semantic-decorator";
  if (tokenType === "regexp") return "cm-semantic-regexp";
  return null;
}

export function semanticClassName(
  tokenType: string | undefined,
  modifierBits: number,
  modifiers: readonly string[],
): string | null {
  const classes: string[] = [];
  const base = tokenType ? semanticClass(tokenType) : null;
  if (base) classes.push(base);
  for (let bit = 0; bit < modifiers.length && bit < 31; bit += 1) {
    if ((modifierBits & (1 << bit)) === 0) continue;
    const modifierClass = SEMANTIC_MODIFIER_CLASSES[modifiers[bit]];
    if (modifierClass) classes.push(modifierClass);
  }
  return classes.length > 0 ? classes.join(" ") : null;
}

function semanticTokenData(value: unknown): number[] | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.data) ||
    value.data.length % 5 !== 0 ||
    !value.data.every(
      (item) =>
        Number.isInteger(item) && (item as number) >= 0,
    )
  ) {
    return null;
  }
  return value.data as number[];
}

function decodeSemanticTokens(
  value: unknown,
  session: InteractiveLanguageServiceSession,
  text: string,
): SemanticTokenRange[] | null {
  const data = semanticTokenData(value);
  const legend =
    session.client.capabilities.semanticTokens.legend;
  if (
    !data ||
    !legend ||
    data.length > (text.length + 1) * 5
  ) {
    return null;
  }
  const positions = new TextPositionIndex(text);
  const ranges: SemanticTokenRange[] = [];
  let line = 0;
  let character = 0;
  for (let cursor = 0; cursor < data.length; cursor += 5) {
    const deltaLine = data[cursor];
    const deltaStart = data[cursor + 1];
    const length = data[cursor + 2];
    const typeIndex = data[cursor + 3];
    const modifierBits = data[cursor + 4];
    if (deltaLine > 0) {
      line += deltaLine;
      character = deltaStart;
    } else {
      character += deltaStart;
    }
    const className = semanticClassName(
      legend.tokenTypes[typeIndex],
      modifierBits,
      legend.tokenModifiers,
    );
    if (!className || length === 0) continue;
    const from = strictOffset(
      positions,
      { line, character },
      session.positionEncoding,
    );
    const to = strictOffset(
      positions,
      { line, character: character + length },
      session.positionEncoding,
    );
    if (from === null || to === null) return null;
    if (to > from) {
      ranges.push({ from, to, className });
    }
  }
  return ranges;
}

const semanticTheme = EditorView.baseTheme({
  ".cm-semantic-keyword": {
    color: `${editorColor("command")} !important`,
  },
  ".cm-semantic-comment": {
    color: `${editorColor("comment")} !important`,
    fontStyle: "italic",
  },
  ".cm-semantic-string, .cm-semantic-regexp": {
    color: `${editorColor("value")} !important`,
  },
  ".cm-semantic-number": {
    color: `${editorColor("value")} !important`,
  },
  ".cm-semantic-function": {
    color: `${editorColor("command")} !important`,
  },
  ".cm-semantic-type, .cm-semantic-namespace": {
    color: `${editorColor("structure")} !important`,
  },
  ".cm-semantic-property, .cm-semantic-variable": {
    color: `${editorColor("name")} !important`,
  },
  ".cm-semantic-operator, .cm-semantic-decorator, .cm-semantic-escape": {
    color: `${editorColor("symbol")} !important`,
  },
  ".cm-semantic-heading": {
    color: `${editorColor("heading")} !important`,
    fontWeight: "600",
  },
  ".cm-semantic-label": {
    color: `${editorColor("reference")} !important`,
  },
  ".cm-semantic-link": {
    color: `${editorColor("link")} !important`,
    textDecoration: "underline",
  },
  ".cm-semantic-bracket": {
    color: `${editorColor("symbol")} !important`,
  },
  ".cm-semantic-term, .cm-semantic-strong": {
    fontWeight: "600",
  },
  ".cm-semantic-emph": {
    fontStyle: "italic",
  },
  ".cm-semantic-error": {
    textDecoration: "underline wavy",
    textDecorationColor: "var(--destructive, #e5484d)",
  },
  ".cm-language-service-hover": {
    maxWidth: "min(36rem, 80vw)",
    maxHeight: "20rem",
    overflow: "auto",
    whiteSpace: "pre-wrap",
    padding: "0.5rem 0.625rem",
    fontFamily: "var(--font-mono)",
    fontSize: "0.75rem",
    lineHeight: "1.45",
  },
  ".cm-language-service-hover-block": {
    margin: "0 0 0.5rem",
  },
  ".cm-language-service-hover-block:last-child": {
    marginBottom: "0",
  },
  ".cm-language-service-hover-link": {
    display: "inline-block",
    color: "var(--cm-link, #4da3ff)",
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
});

function semanticTokensPlugin(): Extension {
  return ViewPlugin.define((view) => {
    let disposed = false;
    let generation = 0;
    let abort: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refresh = () => {
      timer = null;
      const requestGeneration = ++generation;
      abort?.abort();
      abort = null;
      const files = useFilesStore.getState();
      const path = files.activePath;
      const text = view.state.doc.toString();
      if (!path || !LANGUAGE_SERVICE_PATH.test(path)) {
        view.dispatch({ effects: installSemanticTokens.of(null) });
        return;
      }
      const current = currentDocument(path, text);
      if (!current?.session.client.supports("semanticTokensFull")) {
        view.dispatch({ effects: installSemanticTokens.of(null) });
        return;
      }
      const controller = new AbortController();
      abort = controller;
      const requestOptions = {
        signal: controller.signal,
        timeoutMs: SEMANTIC_TOKENS_TIMEOUT_MS,
        projectRevision: current.session.projectRevision,
        documentUri: current.document.uri,
        documentVersion: current.document.version,
      };
      const rangeSupported = current.session.client.supports(
        "semanticTokensRange",
      );
      const visibleFrom =
        view.visibleRanges[0]?.from ?? 0;
      const visibleTo =
        view.visibleRanges.at(-1)?.to ?? text.length;
      const positionIndex = new TextPositionIndex(text);
      const request = rangeSupported
        ? current.session.client.requestSemanticTokensRange(
            {
              textDocument: { uri: current.document.uri },
              range: {
                start: positionIndex.offsetToPosition(
                  visibleFrom,
                  current.session.positionEncoding,
                ),
                end: positionIndex.offsetToPosition(
                  visibleTo,
                  current.session.positionEncoding,
                ),
              },
            },
            requestOptions,
          )
        : current.session.client.requestSemanticTokensFull(
            { textDocument: { uri: current.document.uri } },
            requestOptions,
          );
      void request
        .then((response) => {
          if (
            disposed ||
            controller.signal.aborted ||
            generation !== requestGeneration ||
            view.state.doc.toString() !== text ||
            !requestStillCurrent(
              current.session,
              current.document,
              text,
            )
          ) {
            return;
          }
          const ranges = decodeSemanticTokens(
            response,
            current.session,
            text,
          );
          view.dispatch({
            effects: installSemanticTokens.of(
              ranges ? { text, ranges } : null,
            ),
          });
        })
        .catch(() => {
          if (
            !disposed &&
            !controller.signal.aborted &&
            generation === requestGeneration
          ) {
            view.dispatch({
              effects: installSemanticTokens.of(null),
            });
          }
        });
    };

    const schedule = (delay: number) => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(refresh, delay);
    };
    const pause = typingPause(SEMANTIC_TYPING_PAUSE_MS);
    const unsubscribe =
      subscribeInteractiveLanguageService(() => schedule(pause.left()));
    queueMicrotask(() => schedule(0));
    return {
      update(update: ViewUpdate) {
        if (update.docChanged) {
          pause.typed();
          ++generation;
          abort?.abort();
          abort = null;
          if (timer !== null) clearTimeout(timer);
          timer = null;
        } else if (
          update.viewportChanged &&
          currentInteractiveLanguageService()?.client.supports(
            "semanticTokensRange",
          )
        ) {
          schedule(SEMANTIC_VIEWPORT_DEBOUNCE_MS);
        }
      },
      destroy() {
        disposed = true;
        ++generation;
        abort?.abort();
        if (timer !== null) clearTimeout(timer);
        unsubscribe();
      },
    };
  });
}

const wakeOnUse = EditorView.domEventObservers({
  keydown: wantInteractiveLanguageService,
  mousedown: wantInteractiveLanguageService,
  mousemove: wantInteractiveLanguageService,
  wheel: wantInteractiveLanguageService,
  focus: wantInteractiveLanguageService,
});

export function languageServiceEditorExtensions(): Extension[] {
  return [
    ...languageServiceDiagnostics(),
    languageServiceHover(),
    semanticTokenField,
    semanticTokensPlugin(),
    semanticTheme,
    wakeOnUse,
    ...languageServiceAssistExtensions(),
    languageServiceFormattingKeymap(),
  ];
}
