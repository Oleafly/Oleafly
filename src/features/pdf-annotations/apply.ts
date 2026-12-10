import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { InlineEditSettled } from "@/components/editor/cm/inline-ai/openSession";
import type { PdfAnnotation, PdfAnnotationApplied, PdfAnnotationUpdate } from "@/lib/tauri";
import { editInstruction, followSource, reviseInstruction } from "./model";

export type EditMode = "apply" | "revise" | "revert" | "show" | "follow";

export type EditOutcome = "applied" | "inline" | "noSource" | "busy" | "changed";

type Reach = "quiet" | "behind" | "beside" | "focused";

export interface EditDeps {
  open: (path: string, line: number, reach: Reach) => Promise<EditorView | null>;
  inline: (view: EditorView, instruction: string, onSettled: (settled: InlineEditSettled) => void) => boolean;
  select: (view: EditorView, from: number, to: number) => void;
  rangeOf: (doc: Text, startLine: number, endLine: number, quote: PdfAnnotation["quote"]) => { from: number; to: number };
  update: (updates: PdfAnnotationUpdate[]) => Promise<boolean>;
}

interface Change {
  from: number;
  to: number;
  insert: string;
}

const NEAR_LINES = 8;
const CONTEXT_CHARS = 24;
const CLOSING = /^[.,;:!?)\]}]/u;

function pattern(text: string): RegExp | null {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  return new RegExp(words.map((word) => word.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("\\s+"), "gu");
}

function matchesIn(text: string, needle: string): { at: number; length: number }[] {
  const search = pattern(needle);
  if (!search) return [];
  return [...text.matchAll(search)].map((match) => ({ at: match.index, length: match[0].length }));
}

export function findOnce(doc: Text, startLine: number, endLine: number, needle: string): { from: number; to: number } | null {
  const first = doc.line(Math.max(1, Math.min(doc.lines, startLine - NEAR_LINES)));
  const last = doc.line(Math.max(1, Math.min(doc.lines, endLine + NEAR_LINES)));
  const found = matchesIn(doc.sliceString(first.from, last.to), needle);
  if (found.length !== 1) return null;
  return { from: first.from + found[0].at, to: first.from + found[0].at + found[0].length };
}

function tidyDeletion(doc: Text, from: number, to: number): { from: number; to: number } {
  const before = doc.sliceString(Math.max(0, from - 1), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + 1));
  if (before === " " && after === " ") return { from, to: to + 1 };
  if (before === " " && CLOSING.test(after)) return { from: from - 1, to };
  return { from, to };
}

function changeOf(annotation: PdfAnnotation, found: { from: number; to: number }, doc: Text): Change {
  if (annotation.kind === "insert") return { from: found.to, to: found.to, insert: annotation.comment };
  if (annotation.kind === "delete") return { ...tidyDeletion(doc, found.from, found.to), insert: "" };
  return { ...found, insert: annotation.comment };
}

function appliedOf(path: string, doc: Text, change: Change): PdfAnnotationApplied {
  const lead = doc.sliceString(Math.max(0, change.from - CONTEXT_CHARS), change.from);
  const tail = doc.sliceString(change.to, Math.min(doc.length, change.to + CONTEXT_CHARS));
  return { path, before: `${lead}${doc.sliceString(change.from, change.to)}${tail}`, after: `${lead}${change.insert}${tail}` };
}

export function directEdit(
  annotation: PdfAnnotation,
  doc: Text,
  startLine: number,
  endLine: number,
  path: string,
): { change: Change; applied: PdfAnnotationApplied } | null {
  if (annotation.kind === "comment" || annotation.kind === "region") return null;
  const found = findOnce(doc, startLine, endLine, annotation.quote.text);
  if (!found) return null;
  const change = changeOf(annotation, found, doc);
  return { change, applied: appliedOf(path, doc, change) };
}

export function revertEdit(applied: PdfAnnotationApplied, doc: Text): Change | null {
  if (!applied.after) return null;
  const text = doc.toString();
  const at = text.indexOf(applied.after);
  if (at < 0 || text.indexOf(applied.after, at + 1) >= 0) return null;
  return { from: at, to: at + applied.after.length, insert: applied.before };
}

function doneUpdate(annotation: PdfAnnotation, applied: PdfAnnotationApplied): PdfAnnotationUpdate {
  return {
    id: annotation.id,
    status: "addressed",
    applied,
    ...(annotation.origin === "aiReview" ? { decision: "accepted" as const } : {}),
  };
}

async function sourceView(annotation: PdfAnnotation, deps: EditDeps, reach: Reach) {
  const source = annotation.source;
  if (!source) return null;
  const view = await deps.open(source.path, source.startLine, reach);
  if (!view) return null;
  const current = followSource(source, view.state.doc.toString()) ?? source;
  return { view, path: source.path, startLine: current.startLine, endLine: current.endLine };
}

function reviseIn(
  annotation: PdfAnnotation,
  target: NonNullable<Awaited<ReturnType<typeof sourceView>>>,
  instruction: string,
  deps: EditDeps,
): EditOutcome {
  const { view, path, startLine, endLine } = target;
  const range = deps.rangeOf(view.state.doc, startLine, endLine, annotation.quote);
  deps.select(view, range.from, range.to);
  const started = deps.inline(view, instruction, (settled) => {
    if (settled.accepted) void deps.update([doneUpdate(annotation, { path, before: settled.original, after: settled.proposed })]);
  });
  return started ? "inline" : "busy";
}

async function apply(annotation: PdfAnnotation, deps: EditDeps): Promise<EditOutcome> {
  const target = await sourceView(annotation, deps, "behind");
  if (!target) return "noSource";
  const edit = directEdit(annotation, target.view.state.doc, target.startLine, target.endLine, target.path);
  if (!edit) {
    const beside = await sourceView(annotation, deps, "beside");
    return beside ? reviseIn(annotation, beside, editInstruction(annotation), deps) : "noSource";
  }
  target.view.dispatch({ changes: edit.change, userEvent: "input.annotation", scrollIntoView: true });
  await deps.update([doneUpdate(annotation, edit.applied)]);
  return "applied";
}

async function revise(annotation: PdfAnnotation, deps: EditDeps): Promise<EditOutcome> {
  const target = await sourceView(annotation, deps, "focused");
  return target ? reviseIn(annotation, target, reviseInstruction(annotation), deps) : "noSource";
}

async function show(annotation: PdfAnnotation, deps: EditDeps, reach: Reach): Promise<EditOutcome> {
  const target = await sourceView(annotation, deps, reach);
  if (!target) return "noSource";
  const range = deps.rangeOf(target.view.state.doc, target.startLine, target.endLine, annotation.quote);
  deps.select(target.view, range.from, range.to);
  return "applied";
}

async function revert(annotation: PdfAnnotation, deps: EditDeps): Promise<EditOutcome> {
  const applied = annotation.applied;
  if (!applied) return "changed";
  const view = await deps.open(applied.path, annotation.source?.startLine ?? 1, "behind");
  if (!view) return "noSource";
  const change = revertEdit(applied, view.state.doc);
  if (!change) return "changed";
  view.dispatch({ changes: change, userEvent: "input.annotation", scrollIntoView: true });
  await deps.update([{ id: annotation.id, status: "draft", applied: null, decision: null }]);
  return "applied";
}

async function defaultDeps(): Promise<EditDeps> {
  const [{ openProjectLocation }, editor, inline, { usePdfAnnotationsStore }, { useSettingsStore }] = await Promise.all([
    import("@/lib/open-location"),
    import("@oleafly/editor"),
    import("@/components/editor/cm/inline-ai/openSession"),
    import("@/store/pdf-annotations"),
    import("@/store/settings"),
  ]);
  return {
    open: async (path, line, reach) => {
      const opened = async (showEditor: boolean) => {
        const shown = await openProjectLocation({ path, line }, { keepFocus: reach !== "focused", showEditor });
        const view = editor.getEditorView();
        return shown && view && editor.getEditorDocumentPath() === path ? view : null;
      };
      const quiet = (reach === "quiet" || reach === "behind") && useSettingsStore.getState().viewMode === "pdf";
      if (!quiet) return opened(true);
      const view = editor.getEditorView() ? await opened(false) : null;
      return view ?? (reach === "behind" ? opened(true) : null);
    },
    inline: inline.openInlineEditWithInstruction,
    select: editor.revealEditorRange,
    rangeOf: editor.quoteRange,
    update: (updates) => usePdfAnnotationsStore.getState().update(updates, { quiet: true }),
  };
}

export async function editAnnotation(annotation: PdfAnnotation, mode: EditMode, deps?: EditDeps): Promise<EditOutcome> {
  const use = deps ?? (await defaultDeps());
  if (mode === "revert") return revert(annotation, use);
  if (mode === "show") return show(annotation, use, "beside");
  if (mode === "follow") {
    await show(annotation, use, "quiet");
    return "applied";
  }
  return mode === "apply" ? apply(annotation, use) : revise(annotation, use);
}
