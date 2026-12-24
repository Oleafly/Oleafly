import { FIGURE_GRID_MARKER } from "@oleafly/latex";
import type { FigureGridSource } from "@oleafly/latex/figure-grid";
import { isolateHistory } from "@codemirror/commands";
import { getEditorView, insertAtCursor, insertTemplate, replaceRange } from "@/components/editor/cm/controller";
import { isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";
import { useFigureDialogStore, type FigureEditTarget } from "@/store/figure-dialog";

const INCLUDE_GRAPHICS =
  /\\includegraphics\s*(?:\[(?<options>[^\]]*)\]\s*)?\{(?<path>[^}]*)\}/u;
const WIDTH_OPTION = /(?:^|,)\s*width\s*=\s*(?<width>[^,]+)/u;

export interface IncludeGraphics {
  path: string;
  width: string | null;
}

export function parseIncludeGraphics(source: string): IncludeGraphics | null {
  const match = INCLUDE_GRAPHICS.exec(source);
  if (!match?.groups) return null;
  const options = match.groups.options ?? "";
  const width = WIDTH_OPTION.exec(options)?.groups?.width?.trim() ?? "";
  return { path: match.groups.path.trim(), width: width === "" ? null : width };
}

export function formatIncludeGraphics(figure: IncludeGraphics): string {
  const options = figure.width ? `[width=${figure.width}]` : "";
  return String.raw`\includegraphics${options}{${figure.path}}`;
}

export async function openFigureEditorAt(range: { from: number; to: number }): Promise<void> {
  const view = getEditorView();
  if (!view) return;
  const from = Math.max(0, Math.min(range.from, view.state.doc.length));
  const to = Math.max(from, Math.min(range.to, view.state.doc.length));
  const doc = view.state.doc.toString();
  if (doc.includes(FIGURE_GRID_MARKER)) {
    const { figureGridAt } = await import("@oleafly/latex/figure-grid");
    const grid = figureGridAt(doc, from);
    if (grid) {
      const path = grid.spec.images[0]?.[0]?.path ?? "";
      useFigureDialogStore.getState().openForEdit({ from: grid.from, to: grid.to, path, width: null, grid: grid.spec });
      return;
    }
  }
  const parsed = parseIncludeGraphics(view.state.sliceDoc(from, to));
  if (!parsed) return;
  useFigureDialogStore.getState().openForEdit({ from, to, ...parsed });
}

export function applyFigureEdit(target: FigureEditTarget, figure: IncludeGraphics): void {
  replaceRange(target.from, target.to, formatIncludeGraphics(figure));
}

export async function writeFigureGrid(grid: FigureGridSource, target: { from: number; to: number } | null): Promise<void> {
  if (target) replaceRange(target.from, target.to, grid.source);
  else insertAtCursor(`${grid.source}\n`);
  await loadLatexPackages(grid.packages);
}

type PackageIndex = typeof import("@/lib/latex-package-index");

let packageIndex: PackageIndex | null = null;

export function warmPackageIndex(): void {
  if (packageIndex) return;
  import("@/lib/latex-package-index").then(
    (module) => {
      packageIndex = module;
    },
    (error: unknown) => void logError("load the LaTeX package index", error),
  );
}

function preambleInsertion(index: PackageIndex, text: string, packages: readonly string[]): { at: number; text: string } | null {
  const loaded = index.loadedPackageNames([text]);
  let current = text;
  let at = -1;
  let inserted = "";
  for (const name of packages) {
    if (loaded.has(name)) continue;
    const edit = index.usepackageEdit(current, name, "");
    if (edit === "loaded") continue;
    if (typeof edit === "string" || edit.from !== edit.to || (at >= 0 && edit.from !== at + inserted.length)) return null;
    if (at < 0) at = edit.from;
    inserted += edit.insert;
    current = current.slice(0, edit.from) + edit.insert + current.slice(edit.to);
  }
  return at < 0 ? null : { at, text: inserted };
}

export function insertWithPackages(template: string, selStart: number, selEnd: number, packages: readonly string[]): void {
  const view = getEditorView();
  const files = useFilesStore.getState();
  const index = packageIndex;
  const main = view && index && !isWysiwygActive() && files.activePath === files.mainDoc ? view : null;
  const sel = main?.state.selection.main;
  const preamble = main && index && sel ? preambleInsertion(index, main.state.doc.toString(), packages) : null;
  if (!main || !sel || !preamble || preamble.at > sel.from) {
    insertTemplate(template, selStart, selEnd);
    void loadLatexPackages(packages);
    return;
  }
  const shift = preamble.text.length;
  main.dispatch({
    changes: [
      { from: preamble.at, insert: preamble.text },
      { from: sel.from, to: sel.to, insert: template },
    ],
    selection: { anchor: sel.from + shift + selStart, head: sel.from + shift + selEnd },
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  });
  main.focus();
}

export async function loadLatexPackages(packages: readonly string[], tikzLibraries: readonly string[] = []): Promise<void> {
  try {
    const { ensureLatexPreamble } = await import("@/components/packages/latex-document");
    await ensureLatexPreamble(packages, tikzLibraries);
  } catch (error) {
    void logError("add the packages an insert needs", error);
  }
}
