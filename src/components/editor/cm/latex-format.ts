import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";
import type { FormatOutcome, FormatScope } from "./language-service-format";

const LATEX_SOURCE = /\.(?:tex|ltx|latex|sty|cls|bib)$/i;
const SPACING = /[\s%]/u;

const VERBATIM_DEFINITION =
  /\\(?:lstnewenvironment|DefineVerbatimEnvironment|(?:re)?newtcblisting|(?:New|Renew|Provide|Declare)TCBListing|newminted)\s*(?:\[([^\]\n]*)\])?\s*\{([^{}\n]+)\}/gu;

export function verbatimEnvironments(texts: Iterable<string>): string[] {
  const names = new Set<string>();
  for (const text of texts) {
    for (const [command, option, name] of text.matchAll(VERBATIM_DEFINITION)) {
      const defined = command.startsWith(String.raw`\newminted`) ? option?.trim() || `${name.trim()}code` : name.trim();
      names.add(defined).add(`${defined}*`);
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

export interface SpacingEdit {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export function isLatexFormattable(path: string | null): path is string {
  return path !== null && LATEX_SOURCE.test(path);
}

function spacingEnd(text: string, from: number): number {
  let at = from;
  while (at < text.length && SPACING.test(text[at])) at += 1;
  return at;
}

function trimmedEdit(before: string, after: string, from: number): SpacingEdit {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  return { from: from + start, to: from + before.length - end, insert: after.slice(start, after.length - end) };
}

export function spacingEdits(before: string, after: string): SpacingEdit[] | null {
  const edits: SpacingEdit[] = [];
  let left = 0;
  let right = 0;
  while (left < before.length || right < after.length) {
    const leftEnd = spacingEnd(before, left);
    const rightEnd = spacingEnd(after, right);
    const from = before.slice(left, leftEnd);
    const to = after.slice(right, rightEnd);
    if (from !== to) edits.push(trimmedEdit(from, to, left));
    left = leftEnd;
    right = rightEnd;
    if (before[left] !== after[right]) return null;
    left += 1;
    right += 1;
  }
  return edits;
}

function selectedLines(view: EditorView): { from: number; to: number } {
  const { from, to } = view.state.selection.main;
  return { from: view.state.doc.lineAt(from).from, to: view.state.doc.lineAt(to).to };
}

export async function formatLatex(view: EditorView, scope: FormatScope): Promise<FormatOutcome> {
  const path = useFilesStore.getState().activePath;
  if (!isLatexFormattable(path)) return "unavailable";
  const { latexFormatterIndent, latexFormatterWrap, latexFormatterLineWidth, latexFormatterAlign } =
    useSettingsStore.getState();
  const text = view.state.doc.toString();
  let formatted: string;
  try {
    formatted = await invoke<string>("format_latex_source", {
      path,
      text,
      options: {
        indent: latexFormatterIndent,
        wrapAt: latexFormatterWrap ? latexFormatterLineWidth : null,
        alignTables: latexFormatterAlign,
        alignMath: latexFormatterAlign,
        verbatim: verbatimEnvironments([text, ...Object.values(useIndexStore.getState().texts)]),
      },
    });
  } catch (error) {
    if (view.state.doc.toString() !== text) return "stale";
    void logError("format LaTeX", error);
    return "failed";
  }
  if (view.state.doc.toString() !== text || useFilesStore.getState().activePath !== path) return "stale";
  const edits = spacingEdits(text, formatted);
  if (!edits) return "failed";
  const lines = scope === "selection" && !view.state.selection.main.empty ? selectedLines(view) : null;
  const changes = lines ? edits.filter((edit) => edit.from >= lines.from && edit.to <= lines.to) : edits;
  if (changes.length === 0) return "unchanged";
  view.dispatch({ changes, userEvent: "input.format" });
  return "formatted";
}
