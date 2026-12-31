import { synctexInverse, synctexMapLine } from "@/lib/tauri";
import { countUse } from "@/lib/app-usage";
import {
  getCurrentLine,
  getEditorView,
  gotoLine,
  selectWordAt,
  selectWordNearLine,
  type WordContext,
} from "@/components/editor/cm/controller";
import { useFilesStore } from "@/store/files";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import {
  isCompileCheckpointCurrent,
  type CompileSourceSnapshot,
  useCompileStore,
} from "@/store/compile";
import {
  sameCompileOutput,
  shownCheckpoint,
  shownSources,
  type CompileSuccessCheckpoint,
} from "@/lib/compile-checkpoint";
import {
  currentProjectSourcePaths,
  useIndexStore,
} from "@/store/project-index";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { resolveCompilePath } from "@/lib/compile-file-path";
import { liveJumpsShown, showLiveJump } from "@/features/live-pages/jump";
import { logError, logWarning } from "@/lib/log";
import { openProjectLocation } from "@/lib/open-location";
import { goToPdfUsesExternalViewer } from "@/lib/pdf-viewer";

const loadTypstSync = () => import("@/features/typst-sync");

export function cursorColumn(): number | null {
  const view = getEditorView();
  if (!view) return null;
  const head = view.state.selection.main.head;
  return head - view.state.doc.lineAt(head).from;
}

export async function typstForward(
  projectId: string,
  mainDoc: string,
  file: string,
  line: number,
  column: number | null,
) {
  const sync = await loadTypstSync();
  sync.watchTypstSyncProject(projectId);
  return sync.typstForward({ projectId, mainDoc, file, line, column });
}

async function typstInverse(
  projectId: string,
  mainDoc: string,
  page: number,
  x: number,
  y: number,
  wanted: () => boolean,
) {
  const sync = await loadTypstSync();
  sync.watchTypstSyncProject(projectId);
  return sync.typstInverseHeld({ projectId, mainDoc, page, x, y }, wanted);
}

type SyncTexContext = readonly [
  CompileSuccessCheckpoint,
  CompileSourceSnapshot | null,
];

export function currentSyncTexContext(
  expectedCheckpoint: CompileSuccessCheckpoint | null = null,
): SyncTexContext | null {
  const compile = useCompileStore.getState();
  const checkpoint = shownCheckpoint(compile);
  const files = useFilesStore.getState();
  if (
    !checkpoint ||
    (expectedCheckpoint &&
      !sameCompileOutput(checkpoint, expectedCheckpoint)) ||
    files.projectId !== checkpoint.projectId ||
    resolveEffectiveMainDoc().mainDoc !== checkpoint.mainDocument
  ) {
    return null;
  }
  const fresh: boolean = isCompileCheckpointCurrent(checkpoint);
  if (fresh) {
    return [checkpoint, null];
  }
  const snapshot = shownSources(compile);
  if (!snapshot) return null;
  return [checkpoint, snapshot];
}

export function sameOutputShown(context: SyncTexContext): boolean {
  return currentSyncTexContext(context[0]) !== null;
}

export function currentSource(path: string): string | null {
  const files = useFilesStore.getState();
  return (
    files.files[path]?.content ??
    useIndexStore.getState().texts[path] ??
    null
  );
}

type StaleLineMapping = readonly [
  compiledPath: string,
  currentPath: string,
  line: number,
  source: string,
];

export async function mapStaleLine(
  snapshot: CompileSourceSnapshot,
  path: string,
  line: number,
  currentToCompiled: boolean,
): Promise<StaleLineMapping | null> {
  const compiledPath = resolveCompilePath(path, Object.keys(snapshot.texts));
  const currentPath = compiledPath
    ? resolveCompilePath(compiledPath, currentProjectSourcePaths())
    : null;
  if (!compiledPath || !currentPath) return null;
  const source = currentSource(currentPath);
  if (source === null) return null;
  const mapped = await synctexMapLine(
    snapshot.texts[compiledPath],
    source,
    line,
    currentToCompiled,
  );
  return mapped ? [compiledPath, currentPath, mapped, source] : null;
}

export function canUseSyncTexForCheckpoint(
  checkpoint: CompileSuccessCheckpoint | null,
): boolean {
  return currentSyncTexContext(checkpoint) !== null;
}

export function pdfInOwnWindow(projectId: string | null): boolean {
  return projectId !== null && usePreviewDetachedStore.getState().projectId === projectId;
}

export async function openPdfAtCursor(): Promise<void> {
  const [{ openPdfElsewhere }, { settledExternalPlace }] = await Promise.all([
    import("@/lib/pdf-viewer"),
    import("@/features/synctex-forward"),
  ]);
  const { mainDoc } = resolveEffectiveMainDoc();
  await openPdfElsewhere(mainDoc, await settledExternalPlace());
}

export function goToSyncTex() {
  if (goToPdfUsesExternalViewer()) {
    void openPdfAtCursor();
    return;
  }
  const s = useSettingsStore.getState();
  if (s.viewMode === "editor" && !pdfInOwnWindow(useFilesStore.getState().projectId)) {
    s.setViewMode("split");
    requestAnimationFrame(() => void forwardFromCursor());
  } else {
    void forwardFromCursor();
  }
}

async function liveForwardFromCursor(): Promise<void> {
  const { activePath } = useFilesStore.getState();
  const line = getCurrentLine();
  if (!activePath || line == null) return;
  try {
    const { livePlaceOf } = await import("@/features/live-pages/controller");
    const place = await livePlaceOf(activePath, line, cursorColumn());
    if (place) showLiveJump(place);
  } catch (error) {
    void logError("jump to the live pages", error);
  }
}

export function forwardFromCursor(): Promise<void> {
  if (goToPdfUsesExternalViewer()) return openPdfAtCursor();
  if (liveJumpsShown()) return liveForwardFromCursor();
  return import("@/features/synctex-forward").then(({ forwardFromCursor: jump }) => jump());
}

function nextFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (k: number) =>
      k <= 0 ? resolve() : requestAnimationFrame(() => step(k - 1));
    step(n);
  });
}

export async function openFileAndGotoLine(file: string | null, line: number, column?: number) {
  if (!file) {
    if (column === undefined) gotoLine(line);
    else gotoLine(line, column);
    return;
  }
  const tree = useFilesStore.getState().tree;
  const target = resolveCompilePath(file, tree.filter((entry) => !entry.is_dir).map((entry) => entry.path));
  if (!target) {
    void logWarning("open compile location", `no project file matches ${file}`);
    return;
  }
  await openProjectLocation(column === undefined ? { path: target, line } : { path: target, line, column });
}

const INVERSE_MAP_ATTEMPTS = 4;

async function resolveInverseTarget(
  context: SyncTexContext,
  hitFile: string,
  hitLine: number,
): Promise<{ path: string | null; line: number } | null> {
  const snapshot = context[1];
  if (!snapshot) {
    const path = hitFile
      ? resolveCompilePath(hitFile, currentProjectSourcePaths())
      : useFilesStore.getState().activePath;
    if (hitFile && !path) return null;
    return { path, line: hitLine };
  }
  for (let attempt = 0; attempt < INVERSE_MAP_ATTEMPTS; attempt += 1) {
    const mapped = await mapStaleLine(snapshot, hitFile, hitLine, false);
    if (!mapped || !sameOutputShown(context)) return null;
    if (currentSource(mapped[1]) === mapped[3]) return { path: mapped[1], line: mapped[2] };
  }
  return null;
}

async function focusInverseTarget(
  store: ReturnType<typeof useFilesStore.getState>,
  context: SyncTexContext,
  targetPath: string | null,
): Promise<boolean> {
  const activePath = useFilesStore.getState().activePath;
  if (!targetPath || targetPath === activePath) return true;
  await store.openFile(targetPath);
  await nextFrames(2);
  return sameOutputShown(context);
}

/**
 * Puts the cursor where a PDF click points in the source. Typst's preview
 * server names the clicked character (`column`), so the word there is
 * selected; a click on link text can come back elsewhere in the line, and then
 * the clicked word is looked for around that line. SyncTeX only resolves to a
 * line (its column is coarse and often lands on a `\begin`/`\end`), so the
 * nearest matching word is selected, or else the line start.
 */
function placeInverseCursor(line: number, column: number | null, word?: string, wordContext?: WordContext) {
  if (column !== null) {
    if (word && (selectWordAt(line, column, word) || selectWordNearLine(line, word, wordContext))) return;
    gotoLine(line, column + 1);
    return;
  }
  if (word && selectWordNearLine(line, word, wordContext)) return;
  gotoLine(line);
}

let inverseClicks = 0;

interface InverseTarget {
  path: string | null;
  line: number;
  column: number | null;
}

async function resolveInverse(
  page: number,
  x: number,
  y: number,
  expectedCheckpoint: CompileSuccessCheckpoint | null,
  beforeLookup?: () => void,
): Promise<{ context: SyncTexContext; target: InverseTarget } | null> {
  const store = useFilesStore.getState();
  const { projectId } = store;
  if (!projectId) return null;
  if (!store.engineLoaded || !store.engine.capabilities.supports_synctex) return null;
  const context = currentSyncTexContext(expectedCheckpoint);
  if (!context) return null;
  beforeLookup?.();
  const mainDoc = resolveEffectiveMainDoc().mainDoc;
  const typst = store.engine.id === "typst";
  try {
    const click = ++inverseClicks;
    const hit = typst
      ? await typstInverse(projectId, mainDoc, page, x, y, () => click === inverseClicks && sameOutputShown(context))
      : await synctexInverse(projectId, mainDoc, page, x, y);
    const latest = hit && currentSyncTexContext(context[0]);
    if (!hit || !latest) return null;
    const target = await resolveInverseTarget(latest, hit.file, hit.line);
    if (!target) return null;
    return { context: latest, target: { ...target, column: typst && !latest[1] ? hit.column : null } };
  } catch (e) {
    void logError("synctex inverse", e);
    return null;
  }
}

export async function sourceLineAt(
  page: number,
  x: number,
  y: number,
  expectedCheckpoint: CompileSuccessCheckpoint | null = null,
): Promise<InverseTarget | null> {
  return (await resolveInverse(page, x, y, expectedCheckpoint))?.target ?? null;
}

export async function inverseFromClick(
  page: number,
  x: number,
  y: number,
  word?: string,
  expectedCheckpoint: CompileSuccessCheckpoint | null = null,
  wordContext?: WordContext,
) {
  const store = useFilesStore.getState();
  const resolved = await resolveInverse(page, x, y, expectedCheckpoint, () => {
    const currentLine = getCurrentLine();
    if (word && currentLine != null) selectWordNearLine(currentLine, word, wordContext);
  });
  if (!resolved) return false;
  const { context, target } = resolved;
  try {
    if (!(await focusInverseTarget(store, context, target.path))) return false;
    placeInverseCursor(target.line, target.column, word, wordContext);
    countUse("editor.synctex.inverse");
    return true;
  } catch (e) {
    void logError("synctex inverse", e);
    return false;
  }
}

export function sourceText(path: string): string | null {
  return currentSource(path);
}
