import {
  findWordOnPages,
  getCurrentLine,
  linesFromAnchor,
  pickForwardLine,
  wordAtCursor,
} from "@/components/editor/cm/controller";
import { gotoRect, pdfPageText, type PdfTextRun } from "@/components/pdf/pdfController";
import { sameCompileOutput, shownCheckpoint, shownSources, type CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { engineSyncsPath } from "@/lib/document-engine";
import { countUse } from "@/lib/app-usage";
import { logError } from "@/lib/log";
import { FORWARD_HOLD_MS, sendPreviewForward, showForwardHere, type PreviewForwardJump } from "@/lib/preview-forward";
import type { PdfViewerPlace } from "@/lib/pdf-viewer";
import { synctexForward, type SynctexForwardHit, type SynctexRect } from "@/lib/tauri";
import { resolveCompilePath } from "@/lib/compile-file-path";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { compileIsBusy, useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import {
  currentSource,
  currentSyncTexContext,
  cursorColumn,
  mapStaleLine,
  pdfInOwnWindow,
  sameOutputShown,
  typstForward,
} from "./synctex";

async function pageTexts(pages: readonly number[]): Promise<Map<number, PdfTextRun[]> | null> {
  const runsByPage = new Map<number, PdfTextRun[]>();
  try {
    const fetched = await Promise.all(pages.map(async (page) => [page, await pdfPageText(page)] as const));
    for (const [page, runs] of fetched) {
      if (runs) runsByPage.set(page, runs);
    }
  } catch (e) {
    void logError("synctex forward", e);
    return null;
  }
  return runsByPage;
}

async function lineWithCursorWord(
  hit: SynctexForwardHit,
  spot: ReturnType<typeof wordAtCursor>,
): Promise<SynctexRect> {
  if (!spot) return hit;
  const lines = hit.lines ?? [];
  const pages = lines.length ? [...new Set(lines.map((line) => line.page))] : [hit.page];
  const runsByPage = await pageTexts(pages);
  if (!runsByPage) return hit;
  const found = lines.length
    ? pickForwardLine(lines, runsByPage, spot)
    : findWordOnPages(pages, runsByPage, spot);
  return found ?? hit;
}

async function typstLineWithCursorWord(
  jump: SynctexRect,
  spot: ReturnType<typeof wordAtCursor>,
): Promise<SynctexRect> {
  if (!spot) return jump;
  const runsByPage = await pageTexts([jump.page - 1, jump.page, jump.page + 1].filter((page) => page >= 1));
  if (!runsByPage) return jump;
  return pickForwardLine(linesFromAnchor(jump, runsByPage), runsByPage, spot) ?? jump;
}

type ForwardJump = Pick<PreviewForwardJump, "hit" | "spot" | "typst">;

function forwardTarget({ hit, spot, typst }: ForwardJump): Promise<SynctexRect> {
  return typst ? typstLineWithCursorWord(hit, spot) : lineWithCursorWord(hit, spot);
}

export async function showForwardTarget(jump: ForwardJump) {
  gotoRect(await forwardTarget(jump));
}

const OVERTAKEN = "overtaken";
const COMPILE_POLL_MS = 50;

function compileSettled(deadline: number): Promise<boolean> {
  if (!compileIsBusy()) return Promise.resolve(true);
  if (Date.now() >= deadline) return Promise.resolve(false);
  return new Promise((resolve) => setTimeout(resolve, COMPILE_POLL_MS)).then(() => compileSettled(deadline));
}

async function forwardJump(settled: boolean): Promise<PreviewForwardJump | typeof OVERTAKEN | null> {
  const files = useFilesStore.getState();
  const { projectId, activePath } = files;
  const mainDoc = resolveEffectiveMainDoc().mainDoc;
  if (!files.engineLoaded || !engineSyncsPath(files.engine, activePath)) return null;
  if (!projectId || !activePath) {
    void logError("synctex forward", "no active project/file");
    return null;
  }
  const context = currentSyncTexContext();
  if (!context) return null;
  const line = getCurrentLine();
  if (line == null) {
    void logError("synctex forward", "could not determine cursor line");
    return null;
  }
  const typst = files.engine.id === "typst";
  const column = typst ? cursorColumn() : null;
  const spot = wordAtCursor();
  const overtaken = () =>
    !sameCompileOutput(shownCheckpoint(useCompileStore.getState()), context[0]) || (settled && compileIsBusy());
  let compiledPath = activePath;
  let compiledLine = line;
  if (context[1]) {
    const mapped = await mapStaleLine(context[1], activePath, line, true);
    if (overtaken()) return OVERTAKEN;
    if (!mapped) return null;
    compiledPath = mapped[0];
    compiledLine = mapped[2];
  }
  const forwardColumn = context[1] ? null : column;
  const rect = typst
    ? await typstForward(projectId, mainDoc, compiledPath, compiledLine, forwardColumn)
    : await synctexForward(projectId, mainDoc, compiledPath, compiledLine);
  if (overtaken()) return OVERTAKEN;
  if (!sameOutputShown(context)) return null;
  if (!rect) {
    void logError("synctex forward", `no SyncTeX rect for ${compiledPath}:${compiledLine}`);
    return null;
  }
  return { projectId, checkpoint: context[0], hit: rect, spot, typst };
}

async function settledForwardJump(deadline: number): Promise<PreviewForwardJump | null> {
  const attempt = await forwardJump(await compileSettled(deadline));
  if (attempt !== OVERTAKEN) return attempt;
  return Date.now() < deadline ? settledForwardJump(deadline) : null;
}

export async function settledExternalPlace(): Promise<PdfViewerPlace | null> {
  await compileSettled(Date.now() + FORWARD_HOLD_MS);
  const { activePath, engine, engineLoaded } = useFilesStore.getState();
  const line = getCurrentLine();
  if (!engineLoaded || !engineSyncsPath(engine, activePath) || !activePath || line === null) return null;
  const place = { file: activePath, line, column: (cursorColumn() ?? 0) + 1 };
  const snapshot = currentSyncTexContext()?.[1];
  if (!snapshot) return place;
  const mapped = await mapStaleLine(snapshot, activePath, line, true).catch(() => null);
  return mapped ? { file: mapped[1], line: mapped[2] } : place;
}

export async function forwardFromCursor(): Promise<void> {
  try {
    const jump = await settledForwardJump(Date.now() + FORWARD_HOLD_MS);
    if (!jump) return;
    countUse("editor.synctex.forward");
    if (pdfInOwnWindow(jump.projectId)) {
      await sendPreviewForward(jump);
      return;
    }
    if (showForwardHere(jump)) return;
    const target = await forwardTarget(jump);
    if (sameCompileOutput(shownCheckpoint(useCompileStore.getState()), jump.checkpoint)) gotoRect(target);
  } catch (e) {
    void logError("synctex forward", e);
  }
}

const MAX_FORWARD_LINES = 40;

export async function typesetLinesOf(
  compiledPath: string,
  startLine: number,
  endLine: number,
  expectedCheckpoint: CompileSuccessCheckpoint | null = null,
): Promise<SynctexRect[] | null> {
  const files = useFilesStore.getState();
  const { projectId } = files;
  if (!projectId || !files.engineLoaded || !files.engine.capabilities.supports_synctex) return null;
  const checkpoint = shownCheckpoint(useCompileStore.getState());
  if (!checkpoint || (expectedCheckpoint && !sameCompileOutput(checkpoint, expectedCheckpoint))) return null;
  const sameOutput = () => sameCompileOutput(shownCheckpoint(useCompileStore.getState()), checkpoint);
  const mainDoc = resolveEffectiveMainDoc().mainDoc;
  if (mainDoc !== checkpoint.mainDocument) return null;
  const typst = files.engine.id === "typst";
  const first = Math.min(startLine, endLine);
  const last = Math.min(Math.max(startLine, endLine), first + MAX_FORWARD_LINES - 1);
  const rects: SynctexRect[] = [];
  try {
    for (let line = first; line <= last; line += 1) {
      const hit: SynctexForwardHit | null = typst
        ? await typstForward(projectId, mainDoc, compiledPath, line, null)
        : await synctexForward(projectId, mainDoc, compiledPath, line);
      if (!sameOutput()) return null;
      if (!hit) continue;
      const lines: readonly SynctexRect[] = hit.lines?.length ? hit.lines : [hit];
      for (const rect of lines) {
        if (!rects.some((seen) => seen.page === rect.page && seen.x === rect.x && seen.y === rect.y)) {
          rects.push({ page: rect.page, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
        }
      }
    }
  } catch (e) {
    void logError("synctex forward", e);
    return null;
  }
  return rects;
}

export interface CompiledSource {
  path: string;
  text: string;
  current: boolean;
}

export function compiledSourceText(
  path: string,
  expectedCheckpoint: CompileSuccessCheckpoint | null = null,
): CompiledSource | null {
  const context = currentSyncTexContext(expectedCheckpoint);
  const snapshot = context?.[1] ?? shownSources(useCompileStore.getState());
  const compiledPath = snapshot ? resolveCompilePath(path, Object.keys(snapshot.texts)) : null;
  const current = currentSource(path);
  if (snapshot && compiledPath) {
    const text = snapshot.texts[compiledPath];
    return { path: compiledPath, text, current: current === text };
  }
  if (context && !context[1] && current !== null) return { path, text: current, current: true };
  return null;
}

export function sourceTexts(): Record<string, string> {
  const snapshot = shownSources(useCompileStore.getState())?.texts ?? {};
  const mainDoc = resolveEffectiveMainDoc().mainDoc;
  const paths = [...new Set([...(mainDoc ? [mainDoc] : []), ...Object.keys(snapshot)])];
  const texts: Record<string, string> = {};
  for (const path of paths) {
    const text = currentSource(path) ?? snapshot[path];
    if (text !== undefined && text !== null) texts[path] = text;
  }
  return texts;
}
