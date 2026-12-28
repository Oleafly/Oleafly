import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { LATEX_CODE_SOURCE } from "@oleafly/latex";
import { FOLDER_CHANGED_EVENT } from "@/components/layout/FolderWatchKeeper";
import type { FolderChangePayload } from "@/lib/external-file-changes";
import { decodeAppError, describeError } from "@/lib/app-error";
import { compileOfflineForEngine } from "@/lib/document-engine";
import { logError } from "@/lib/log";
import { mainDocumentMissing } from "@/lib/main-document";
import { resolveCompileTarget } from "@/lib/tex-root";
import { syncTypstLivePreview, useCompileStore } from "@/store/compile";
import { useCompileRootStore } from "@/store/compile-root";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { activeTypstVariant, useTypstVariantStore } from "@/store/typst-variant";
import type { LiveFrame, LivePlace, LiveView } from "./frame";
import { LivePages, pagesAfter } from "./pages";
import type { FilesState, LiveHost, LiveSession, LiveTarget, StartLiveSession } from "./session";
import { LIVE_PAGES_OFF, type LiveEngineId, liveEngineOf, useLivePagesStore } from "./store";
import type { LiveText } from "./text";

export const HIDDEN_LIMIT_MS = 60_000;
const RESTART_WINDOW_MS = 10_000;
const DRAW_BATCH = 4;
const KEPT_AROUND = 3;
/** Pages count as flying by for this long after another one came into view. */
const MOVING_MS = 150;
/** A page that flies by is drawn at this share of its size, in under half the time. */
const ROUGH = 0.5;

const ENGINES: Record<LiveEngineId, () => Promise<StartLiveSession>> = {
  latex: () => import("./latex/session").then((module) => module.startLatexSession),
  typst: () => import("./typst/session").then((module) => module.startTypstSession),
};

interface Open {
  readonly target: LiveTarget;
  readonly session: LiveSession;
  readonly startedAt: number;
}

export const livePages = new LivePages();

let open: Open | null = null;
let starting: string | null = null;
/** Each start gets a number, so a document that was replaced can't draw over the next one. */
let turn = 0;
let view: LiveView = { first: 0, last: 0, scale: 1 };
let textWanted = false;
let drawing = false;
let movedAt = Number.NEGATIVE_INFINITY;
let restTimer: ReturnType<typeof setTimeout> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let uninstall: (() => void) | null = null;

function target(): LiveTarget | null | "keep" {
  const files = useFilesStore.getState();
  const engine = files.engine.runs_code ? null : liveEngineOf(files.engine.id);
  if (!files.projectId || files.loading || !files.engineLoaded || !engine || mainDocumentMissing(files)) return null;
  const compile = resolveCompileTarget();
  // A note or another document that is open for a moment doesn't end the live pages.
  if (compile.format !== null || LATEX_CODE_SOURCE.test(compile.mainDoc)) return "keep";
  const { offline } = compileOfflineForEngine(files.engine, useSettingsStore.getState().offline);
  const variant = engine === "typst" ? activeTypstVariant(files.projectId, files.engine) : null;
  return {
    projectId: files.projectId,
    mainDoc: compile.mainDoc,
    offline,
    engine,
    variant,
    key: JSON.stringify([
      files.projectId,
      engine,
      compile.mainDoc,
      offline,
      variant,
      ...(engine === "typst" ? [files.engine.typst_resolved ?? null, files.engine.typst_options ?? null] : []),
    ]),
  };
}

function inView(drawn: readonly { index: number }[]): boolean {
  return drawn.some(({ index }) => index >= view.first && index <= view.last);
}

function show(frame: LiveFrame, at: LiveView, partial: boolean): void {
  livePages.apply(frame, at.scale);
  useLivePagesStore.setState((state) => ({
    status: "ready",
    stage: frame.pageCount > 0 ? "drawing" : state.stage,
    error: null,
    gaveUp: frame.published ? false : frame.aborted !== null || state.gaveUp,
    partial,
    drawn: state.drawn || inView(frame.rasters),
    pages: pagesAfter(state.pages, frame),
    problems: frame.problems ?? state.problems,
  }));
  void drawMissing();
}

/** Pictures that were drawn small get their full size once the pages rest. */
function sharpenLater(after: number): void {
  if (restTimer !== null) clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    restTimer = null;
    void drawMissing();
  }, after);
}

/** The pages to draw next, those in view first, and how large. */
function nextToDraw({ drawsSlowly }: LiveSession): { pages: number[]; scale: number } | null {
  const { first, last, scale } = view;
  const end = useLivePagesStore.getState().pages.length - 1;
  const inside = [first, Math.min(last, end)] as const;
  const around = [Math.max(0, first - 1), Math.min(last + 1, end)] as const;
  const rest = drawsSlowly ? movedAt + MOVING_MS - performance.now() : 0;
  if (rest > 0) {
    sharpenLater(rest);
    const blank = livePages.blank(...inside);
    const pages = blank.length > 0 ? blank : livePages.blank(...around);
    return pages.length > 0 ? { pages: pages.slice(0, DRAW_BATCH), scale: scale * ROUGH } : null;
  }
  const wanted = livePages.missing(...inside, scale);
  const pages = wanted.length > 0 ? wanted : livePages.missing(...around, scale);
  return pages.length > 0 ? { pages: pages.slice(0, DRAW_BATCH), scale } : null;
}

async function drawMissing(): Promise<void> {
  const current = open;
  if (!current || drawing) return;
  const next = nextToDraw(current.session);
  if (!next) return;
  const { pages, scale } = next;
  drawing = true;
  let drawn = false;
  try {
    const drawings = await current.session.draw(pages, scale);
    drawn = drawings.length > 0;
    if (open === current) {
      livePages.draw(drawings, scale);
      if (inView(drawings)) useLivePagesStore.setState({ drawn: true });
    }
  } catch (error) {
    void logError("draw live pages", error);
  } finally {
    drawing = false;
  }
  if (drawn) void drawMissing();
}

/** The pages on screen, and how large they are drawn. */
export function setLiveView(next: LiveView): void {
  const moved = next.first !== view.first || next.last !== view.last;
  if (!moved && next.scale === view.scale) return;
  if (moved && next.scale === view.scale) movedAt = performance.now();
  view = next;
  livePages.keepOnly(next.first - KEPT_AROUND, next.last + KEPT_AROUND);
  void drawMissing();
}

/** What to tell the reader. Only the app's own errors say something they can use. */
const reasonFor = (error: unknown) => (decodeAppError(error) ? describeError(error) : null);

function lost(error: unknown): void {
  const ended = open;
  open = null;
  if (!ended) return;
  ended.session.stop();
  void logError("live pages", error);
  if (performance.now() - ended.startedAt > RESTART_WINDOW_MS) {
    void sync();
    return;
  }
  useLivePagesStore.setState({ status: "failed", busy: false, error: reasonFor(error) });
  syncTypstLivePreview();
}

function hostFor(mine: number): LiveHost {
  const current =
    <Args extends unknown[]>(work: (...args: Args) => void) =>
    (...args: Args) => {
      if (mine === turn) work(...args);
    };
  return {
    view: () => view,
    holds: (page, scale) => livePages.holds(page, scale),
    heldPages: () => livePages.held(),
    stage: current((stage) => useLivePagesStore.setState({ stage })),
    frame: current(show),
    busy: current((busy) => useLivePagesStore.setState({ busy })),
    textChanged: current(() => useLivePagesStore.setState(({ textVersion }) => ({ textVersion: textVersion + 1 }))),
    clear: current(() => livePages.clear()),
    lost: current(lost),
    rested: current(() => {
      open?.session.stop();
      open = null;
    }),
  };
}

async function start(next: LiveTarget): Promise<void> {
  starting = next.key;
  turn += 1;
  const mine = turn;
  const state = useLivePagesStore.getState();
  const same = state.projectId === next.projectId && state.engine === next.engine;
  if (!same) livePages.clear();
  useLivePagesStore.setState({
    projectId: next.projectId,
    engine: next.engine,
    status: "starting",
    stage: "engine",
    error: null,
    gaveUp: false,
    partial: false,
    ...(same ? {} : { pages: [], problems: [], drawn: false }),
  });
  try {
    const begin = await ENGINES[next.engine]();
    const session = await begin(next, hostFor(mine));
    if (mine !== turn || !useLivePagesStore.getState().shown) {
      session.stop();
      return;
    }
    open = { target: next, session, startedAt: performance.now() };
    session.wantText(textWanted);
    void drawMissing();
  } catch (error) {
    if (mine !== turn) return;
    void logError("start live pages", error);
    useLivePagesStore.setState({ status: "failed", busy: false, error: reasonFor(error) });
    syncTypstLivePreview();
  } finally {
    if (mine === turn) starting = null;
  }
}

function end(): void {
  const ending = open;
  open = null;
  starting = null;
  turn += 1;
  ending?.session.stop();
}

async function sync(): Promise<void> {
  if (!useLivePagesStore.getState().shown) return;
  const next = target();
  if (next === "keep") return;
  if (!next) {
    if (open || starting) end();
    return;
  }
  if (open?.target.key === next.key || starting === next.key) return;
  if (open || starting) end();
  await start(next);
}

function onFiles(state: FilesState, previous: FilesState): void {
  if (
    state.projectId !== previous.projectId ||
    state.engine !== previous.engine ||
    state.engineLoaded !== previous.engineLoaded ||
    state.mainDoc !== previous.mainDoc ||
    state.loading !== previous.loading ||
    state.activePath !== previous.activePath
  ) {
    void sync();
  }
  if (state.files === previous.files) return;
  if (!open) {
    const { status } = useLivePagesStore.getState();
    // An engine that rested starts again with the next edit.
    if (status === "ready") void sync();
    return;
  }
  if (state.projectId === open.target.projectId) open.session.filesChanged(state, previous.files);
}

function onFolderChanged(change: FolderChangePayload): void {
  if (open?.target.projectId !== change.projectId) return;
  open.session.folderChanged(change).catch((error: unknown) => logError("update the live pages", error));
}

function install(): void {
  if (uninstall) return;
  const unsubscribe = [
    useFilesStore.subscribe(onFiles),
    useCompileRootStore.subscribe((state, previous) => {
      if (state.parts !== previous.parts || state.followOpenFile !== previous.followOpenFile) void sync();
    }),
    useTypstVariantStore.subscribe(() => void sync()),
    useSettingsStore.subscribe((state, previous) => {
      if (state.offline !== previous.offline) void sync();
    }),
    useCompileStore.subscribe((state, previous) => {
      const { lastCompileCheckpoint } = state;
      if (lastCompileCheckpoint === previous.lastCompileCheckpoint) return;
      if (lastCompileCheckpoint?.projectId === open?.target.projectId) open?.session.compiled();
    }),
  ];
  const folder: Promise<UnlistenFn | null> = listen<FolderChangePayload>(FOLDER_CHANGED_EVENT, (event) => {
    onFolderChanged(event.payload);
  }).catch(() => null);
  uninstall = () => {
    for (const stop of unsubscribe) stop();
    void folder.then((stop) => stop?.());
  };
}

function close(): void {
  hideTimer = null;
  end();
  uninstall?.();
  uninstall = null;
  livePages.clear();
  view = { first: 0, last: 0, scale: 1 };
  movedAt = Number.NEGATIVE_INFINITY;
  if (restTimer !== null) clearTimeout(restTimer);
  restTimer = null;
  textWanted = false;
  useLivePagesStore.setState(LIVE_PAGES_OFF);
}

/** The live pages came on screen. The engine rests a minute after they leave it. */
export function showLivePages(): () => void {
  if (hideTimer !== null) clearTimeout(hideTimer);
  hideTimer = null;
  useLivePagesStore.setState({ shown: true });
  syncTypstLivePreview();
  install();
  void sync();
  return () => {
    useLivePagesStore.setState({ shown: false });
    syncTypstLivePreview();
    hideTimer = setTimeout(close, HIDDEN_LIMIT_MS);
  };
}

export function retryLivePages(): void {
  end();
  void sync();
}

/** Whether the reader points at the pages, searches them or has the outline open. */
export function wantLiveText(wanted: boolean): void {
  textWanted = wanted;
  open?.session.wantText(wanted);
}

export function liveText(): LiveText | null {
  return open?.session.text ?? null;
}

export function livePlaceOf(path: string, line: number, column: number | null): Promise<LivePlace | null> {
  return open ? open.session.pageOf(path, line, column) : Promise.resolve(null);
}

export async function openLiveSource(page: number, x: number, y: number): Promise<void> {
  const spot = await open?.session.sourceOf(page, x, y);
  if (!spot) return;
  const { openProjectLocation } = await import("@/lib/open-location");
  await openProjectLocation({ path: spot.path, line: spot.line, column: spot.column });
}
