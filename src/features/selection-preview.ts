import type { EditorState } from "@codemirror/state";
import { latexMaskedSlice, loadSnippetRuntime } from "@oleafly/editor";
import { LATEX_CODE_SOURCE, withoutCode } from "@oleafly/latex";
import { create } from "zustand";
import { getEditorView } from "@/components/editor/cm/controller";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { sourceLanguageForPath } from "@/lib/document-engine";
import { logError } from "@/lib/log";
import { cancelIsolatedCompile, compileIsolated, readIsolatedPdf } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";

export type PreviewMode = "text" | "inline-math" | "display-math";

export interface PreviewRange {
  readonly from: number;
  readonly to: number;
}

export interface PreviewProblem {
  readonly message: string;
  readonly line: number | null;
}

export type SelectionPreview =
  | { readonly status: "idle" }
  | { readonly status: "compiling"; readonly range: PreviewRange }
  | { readonly status: "ready"; readonly range: PreviewRange; readonly image: string; readonly more: boolean; readonly problem: PreviewProblem | null }
  | { readonly status: "failed"; readonly range: PreviewRange; readonly problem: PreviewProblem };

export const useSelectionPreview = create<{ preview: SelectionPreview }>(() => ({ preview: { status: "idle" } }));

const EDGE = /\\(begin|end)[ \t]*\{([^{}\n]*)\}/gu;
const BEGIN_DOCUMENT = /\\begin[ \t]*\{document\}/u;
const BEAMER = /\\documentclass[ \t]*(?:\[[^\]]*\][ \t]*)?\{(?:beamer|ltxtalk)\}/u;
const PLAIN_PREAMBLE = "\\documentclass{article}\n\\usepackage{amsmath,amssymb,graphicx}\n";
const PADDING = 12;
const SCALE = 2;
const INK = 245;

export function enclosingEnvironment(state: EditorState, pos: number): PreviewRange | null {
  const text = latexMaskedSlice(state, 0, state.doc.length);
  const open: { name: string; from: number }[] = [];
  for (const match of text.matchAll(EDGE)) {
    const name = match[2].trim();
    if (name === "document") continue;
    if (match[1] === "begin") {
      if (open.length === 0 && match.index > pos) return null;
      open.push({ name, from: match.index });
      continue;
    }
    const level = open.map((entry) => entry.name).lastIndexOf(name);
    if (level < 0) continue;
    const { from } = open[level];
    open.length = level;
    const to = match.index + match[0].length;
    if (open.length === 0 && from <= pos && to >= pos) return { from, to };
  }
  return null;
}

function paragraphAt(state: EditorState, pos: number): PreviewRange | null {
  const here = state.doc.lineAt(pos);
  if (here.text.trim() === "") return null;
  let first = here;
  while (first.number > 1 && state.doc.line(first.number - 1).text.trim() !== "") first = state.doc.line(first.number - 1);
  let last = here;
  while (last.number < state.doc.lines && state.doc.line(last.number + 1).text.trim() !== "") last = state.doc.line(last.number + 1);
  return { from: first.from, to: last.to };
}

export function previewRange(state: EditorState): PreviewRange | null {
  const { from, to, empty, head } = state.selection.main;
  if (!empty) return state.sliceDoc(from, to).trim() ? { from, to } : null;
  return enclosingEnvironment(state, head) ?? paragraphAt(state, head);
}

function lastBreak(text: string): number {
  if (text.endsWith("\\\\")) return text.length - 2;
  return text.endsWith("]") ? text.indexOf("\\\\[", text.lastIndexOf("]", text.length - 2) + 1) : -1;
}

function withoutLastBreaks(text: string): string {
  let rest = text.trimEnd();
  for (let at = lastBreak(rest); at >= 0; at = lastBreak(rest)) rest = rest.slice(0, at).trimEnd();
  return rest;
}

export function wrappedSelection(text: string, mode: PreviewMode): string {
  if (mode === "text") return text;
  const body = withoutLastBreaks(text.replace(/\\label\{[^{}]*\}/gu, "").trim());
  if (mode === "inline-math") return `\\(${body}\\)`;
  return /(?:^|[^\\])&|\\\\/u.test(body) ? `\\[\\begin{aligned}\n${body}\n\\end{aligned}\\]` : `\\[${body}\\]`;
}

export interface PreviewSource {
  readonly source: string;
  readonly firstLine: number;
}

export function previewSource(main: string, mainDoc: string, chosen: string): PreviewSource {
  const [root, body] = LATEX_CODE_SOURCE.test(mainDoc) ? [withoutCode(main), withoutCode(chosen)] : [main, chosen];
  const begin = BEGIN_DOCUMENT.exec(root);
  const preamble = begin ? root.slice(0, begin.index) : PLAIN_PREAMBLE;
  const folder = mainDoc.includes("/") ? mainDoc.slice(0, mainDoc.lastIndexOf("/") + 1) : "";
  const path = folder ? `\\makeatletter\\def\\input@path{{${folder}}}\\makeatother\n` : "";
  const slide = BEAMER.test(preamble) && !/\\begin[ \t]*\{frame\}|\\frame\b/u.test(body);
  const [open, close] = slide ? ["\\begin{frame}[fragile]\n", "\n\\end{frame}"] : ["", ""];
  const head = `${path}${preamble.trimEnd()}\n\\pagestyle{empty}\n\\begin{document}\n\\thispagestyle{empty}\n${open}`;
  return { source: `${head}${body}${close}\n\\end{document}\n`, firstLine: head.split("\n").length };
}

async function cropped(dataUrl: string): Promise<string> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 10 || (data[at] > INK && data[at + 1] > INK && data[at + 2] > INK)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) return dataUrl;
  const pad = PADDING * SCALE;
  const out = document.createElement("canvas");
  out.width = right - left + 1 + pad * 2;
  out.height = bottom - top + 1 + pad * 2;
  const paint = out.getContext("2d");
  if (!paint) return dataUrl;
  paint.fillStyle = "#fff";
  paint.fillRect(0, 0, out.width, out.height);
  paint.drawImage(canvas, left, top, right - left + 1, bottom - top + 1, pad, pad, right - left + 1, bottom - top + 1);
  return out.toDataURL("image/png");
}

async function picture(projectId: string): Promise<{ image: string; more: boolean }> {
  const bytes = new Uint8Array(await readIsolatedPdf(projectId));
  const { pdfPageCount, pdfPageToPng } = await import("@/lib/pdf-image");
  const png = await pdfPageToPng(bytes, 1, SCALE, "#ffffff");
  return { image: await cropped(png), more: (await pdfPageCount(bytes)) > 1 };
}

let latest = 0;

export function closeSelectionPreview(): void {
  latest += 1;
  if (useSelectionPreview.getState().preview.status === "compiling") {
    void cancelIsolatedCompile().catch((error: unknown) => logError("stop the selection preview", error));
  }
  useSelectionPreview.setState({ preview: { status: "idle" } });
}

export function canPreviewSelection(): boolean {
  const { activePath, engine, projectId } = useFilesStore.getState();
  return Boolean(projectId) && sourceLanguageForPath(activePath) === "latex" && engine.source_format === "latex";
}

export async function previewSelection(): Promise<void> {
  const view = getEditorView();
  const { projectId, activePath, files } = useFilesStore.getState();
  if (!view || !projectId || !activePath || !canPreviewSelection()) return;
  const range = previewRange(view.state);
  if (!range) return;
  const run = ++latest;
  const show = (preview: SelectionPreview) => {
    if (run === latest) useSelectionPreview.setState({ preview });
  };
  show({ status: "compiling", range });
  try {
    const runtime = await loadSnippetRuntime();
    const place = runtime.snippetPlaceAt(view.state, range.from, "latex");
    const mode: PreviewMode = place === "inline-math" || place === "display-math" ? place : "text";
    const { mainDoc } = resolveEffectiveMainDoc();
    const root = files[mainDoc]?.content ?? useIndexStore.getState().texts[mainDoc] ?? "";
    const firstSelected = view.state.doc.lineAt(range.from).number;
    const { source, firstLine } = previewSource(root, mainDoc, wrappedSelection(view.state.sliceDoc(range.from, range.to), mode));
    const result = await compileIsolated(projectId, source, useSettingsStore.getState().offline);
    if (run !== latest) return;
    const error = result.errors.find((candidate) => candidate.kind === "error");
    const line = error?.line == null ? null : error.line - firstLine + firstSelected;
    const problem = {
      message: error?.message ?? i18n.t(($) => $.editor.selectionPreview.failed),
      line: line !== null && line >= firstSelected && line <= view.state.doc.lines ? line : null,
    };
    if (result.has_pdf) show({ status: "ready", range, ...(await picture(projectId)), problem: result.ok ? null : problem });
    else show({ status: "failed", range, problem });
  } catch (error) {
    void logError("preview the selection", error);
    show({ status: "failed", range, problem: { message: describeError(error), line: null } });
  }
}
