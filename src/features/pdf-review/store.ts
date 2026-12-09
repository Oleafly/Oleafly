import { create } from "zustand";
import type { StandalonePdf } from "@oleafly/preview/pdfStandalone";
import { agentTurnPreview, agentTurnStatus, type TurnChange } from "@/lib/agent-turns";
import {
  type CompileSuccessCheckpoint,
  hasCompileCheckpointAdvanced,
  previewIdentity,
  sameCompileOutput,
} from "@/lib/compile-checkpoint";
import { recompileWithPreview } from "@/lib/compile-preview";
import { logError } from "@/lib/log";
import {
  pdfReviewBuild,
  pdfReviewDecisions,
  pdfReviewForward,
  pdfReviewKeepBefore,
  pdfReviewReadStored,
  pdfReviewStored,
  type ReviewDecisionKind,
  type StoredPdf,
  synctexForwardLines,
} from "@/lib/pdf-review";
import { previewResearchTaskFile, type ResearchTask } from "@/lib/research-tasks";
import { readFileContent } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { readString, writeString } from "@/lib/local-storage";
import {
  compileIsBusy,
  isCompileCheckpointApplicable,
  isCompileCheckpointCurrent,
  useCompileStore,
} from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { reviewSelectionOf, taskRunKey, useTaskReviewSelection } from "@/lib/task-review-selection";
import { alignInBackground, stopAlignWorker } from "./align-client";
import { forwardMapper, groupChanges, placeUnits, type SideMapper, withFallback, withStates } from "./map";
import {
  type ElsewhereChange,
  type ReviewChange,
  type ReviewDecisionEvent,
  type ReviewFile,
  type ReviewTarget,
  readingOrder,
  reviewRef,
  sameTarget,
  typesetSource,
  withLastWords,
} from "./model";
import { textMapper } from "./text-map";
import { typstMapper } from "./typst";
import { acceptedSkipped, chosenLayout, nextActiveKey, reviewVerdict, taskPicks } from "./verdict";
import { attachWords, findElsewhere, type WordSource } from "./words";

type ReviewView = "preview" | "diff";
export type ReviewViewChoice = ReviewView | "both";
export type ReviewLayout = Pick<ReviewSession, "view" | "split">;

export type ReviewPhase = "loading" | "compiling" | "building" | "waiting" | "mapping" | "ready" | "failed";
export type ReviewFailure = "noChanges" | "expired" | "afterFailed" | "error" | null;

export interface ReviewSession {
  id: number;
  target: ReviewTarget;
  phase: ReviewPhase;
  failure: ReviewFailure;
  beforeMissing: boolean;
  buildLog: string;
  files: ReviewFile[];
  changes: ReviewChange[];
  elsewhere: ElsewhereChange[];
  elsewhereState: "idle" | "running" | "done";
  activeKey: string | null;
  view: ReviewView;
  split: boolean;
  showOriginal: boolean;
  decisions: Record<string, ReviewDecisionKind>;
  history: ReviewDecisionEvent[];
  pending: string | null;
  mainDocument: string;
  mappedBuild: string | null;
  afterDocument: { bytes: Uint8Array; identity: string } | null;
  sourceOnly: boolean;
  extraPaths: string[];
  skippedPaths?: string[];
  updating: boolean;
  updateFailed: boolean;
}

export interface OpenTurnReview {
  kind: "turn";
  projectId: string;
  snapshotId: string;
  files: readonly TurnChange[];
  conversation: Extract<ReviewTarget, { kind: "turn" }>["conversation"];
}

export interface OpenTaskReview {
  kind: "task";
  task: ResearchTask;
}

interface PdfReviewState {
  session: ReviewSession | null;
  open: (request: OpenTurnReview | OpenTaskReview) => Promise<void>;
  close: () => void;
  map: (build: string) => Promise<void>;
  settled: () => Promise<void>;
  setActive: (key: string | null) => void;
  step: (direction: 1 | -1, undecidedOnly?: boolean) => void;
  setView: (choice: ReviewViewChoice, remember?: boolean) => void;
  toggleOriginal: (show?: boolean) => void;
  patch: (change: (session: ReviewSession) => Partial<ReviewSession>) => void;
}

let beforeDocument: StandalonePdf | null = null;
let beforeSource: "stored" | "kept" | null = null;
let afterDocument: { bytes: Uint8Array; document: Promise<StandalonePdf | null>; opened: StandalonePdf | null } | null = null;
let stopTrigger: (() => void) | null = null;
let latestBuild: string | null = null;
let mappingBuild: string | null = null;
let stopWatchingTurn: (() => void) | null = null;
let stopWatchingTask: (() => void) | null = null;
let updateTimer: ReturnType<typeof setTimeout> | null = null;
let nextSessionId = 1;
const MAX_FILES = 60;
const COMPILE_POLL_MS = 50;
const COMPILE_WAIT_MS = 5 * 60_000;
export const UPDATE_DEBOUNCE_MS = 750;
export const VIEW_KEY = "oleafly.pdfReview.view";
export const SPLIT_KEY = "oleafly.pdfReview.split";

function rememberedLayout(): ReviewLayout {
  return { view: readString(VIEW_KEY) === "diff" ? "diff" : "preview", split: readString(SPLIT_KEY) !== "0" };
}

export function reviewBeforeDocument(): StandalonePdf | null {
  return beforeDocument;
}

export function reviewBeforeSource(): "stored" | "kept" | null {
  return beforeDocument ? beforeSource : null;
}

function dropBeforeDocument() {
  beforeDocument?.destroy();
  beforeDocument = null;
  beforeSource = null;
}

function openPdf(bytes: Uint8Array): Promise<StandalonePdf | null> {
  return import("@oleafly/preview/pdfStandalone")
    .then((module) => module.openStandalonePdf(bytes))
    .catch(() => null);
}

function afterPdf(bytes: Uint8Array): Promise<StandalonePdf | null> {
  if (afterDocument?.bytes === bytes) return afterDocument.document;
  dropAfterDocument();
  const entry: NonNullable<typeof afterDocument> = { bytes, document: openPdf(bytes), opened: null };
  afterDocument = entry;
  void entry.document.then((document) => {
    if (afterDocument === entry) entry.opened = document;
    else document?.destroy();
  });
  return entry.document;
}

function dropAfterDocument() {
  afterDocument?.opened?.destroy();
  afterDocument = null;
}

function afterBytes(session: ReviewSession): Uint8Array | null {
  return session.target.kind === "task" ? (session.afterDocument?.bytes ?? null) : useCompileStore.getState().pdfBytes;
}

function afterBuild(session: ReviewSession): string | null {
  if (session.target.kind === "task") return session.afterDocument?.identity ?? null;
  const { lastCompileCheckpoint: checkpoint, pdfBytes: bytes } = useCompileStore.getState();
  if (!bytes || checkpoint?.projectId !== session.target.projectId || !isCompileCheckpointApplicable(checkpoint)) return null;
  return previewIdentity(checkpoint, bytes);
}

function emptySession(target: ReviewTarget): ReviewSession {
  return {
    id: nextSessionId++,
    target,
    phase: "loading",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [],
    changes: [],
    elsewhere: [],
    elsewhereState: "idle",
    activeKey: null,
    ...rememberedLayout(),
    showOriginal: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: resolveEffectiveMainDoc().mainDoc,
    mappedBuild: null,
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    skippedPaths: [],
    updating: false,
    updateFailed: false,
  };
}

async function turnFiles(projectId: string, snapshotId: string, files: readonly TurnChange[]): Promise<ReviewFile[]> {
  const listed = files.filter((file) => !file.build).slice(0, MAX_FILES);
  const previews = await Promise.all(
    listed.map((file) => agentTurnPreview(projectId, snapshotId, file.index).catch(() => null)),
  );
  return previews.flatMap((preview, position): ReviewFile[] => {
    if (!preview || preview.binary || preview.tooLarge) return [];
    const file = listed[position];
    return [
      {
        key: String(file.index),
        index: file.index,
        path: preview.path,
        change: preview.change,
        units: preview.units,
        before: preview.before,
        after: preview.after,
        state: preview.state,
        added: file.added,
        removed: file.removed,
      },
    ];
  });
}

function recordFile(task: ResearchTask, path: string): boolean {
  return task.recordDir !== "" && (path === task.recordDir || path.startsWith(`${task.recordDir}/`));
}

async function taskFiles(task: ResearchTask): Promise<ReviewFile[]> {
  const changed = (task.result?.changedFiles ?? []).filter((file) => !recordFile(task, file.path)).slice(0, MAX_FILES);
  const previews = await Promise.all(changed.map((file) => previewResearchTaskFile(task.id, file.path).catch(() => null)));
  return previews.flatMap((preview, position): ReviewFile[] => {
    if (!preview || preview.before.binary || preview.after.binary) return [];
    return [
      {
        key: preview.path,
        index: position,
        path: preview.path,
        change: preview.change,
        units: preview.units,
        before: preview.before.text,
        after: preview.after.text,
        state: "applied",
        added: preview.added ?? null,
        removed: preview.removed ?? null,
      },
    ];
  });
}

function taskFilePicks(task: ResearchTask, files: readonly ReviewFile[]) {
  return taskPicks(
    (task.result?.changedFiles ?? []).map((change) => change.path),
    files.map((file) => file.path),
    reviewSelectionOf(useTaskReviewSelection.getState().selections, task),
  );
}

function engineInfo() {
  const files = useFilesStore.getState();
  return {
    sync: files.engineLoaded && files.engine.capabilities.supports_synctex,
    typst: files.engine.id === "typst",
  };
}

function compileCurrent(projectId: string): boolean {
  const checkpoint = useCompileStore.getState().lastCompileCheckpoint;
  return checkpoint?.projectId === projectId && isCompileCheckpointCurrent(checkpoint);
}

function compiledMatches(files: readonly ReviewFile[]): boolean {
  const texts = useCompileStore.getState().compiledSources?.texts;
  return files.every((file) => file.after === null || !typesetSource(file.path) || texts?.[file.path] === file.after);
}

function compileIdle(deadline = Date.now() + COMPILE_WAIT_MS): Promise<void> {
  if (!compileIsBusy() || Date.now() >= deadline) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, COMPILE_POLL_MS)).then(() => compileIdle(deadline));
}

async function ensureCompiled(projectId: string, files: readonly ReviewFile[] = []): Promise<"current" | "compiled" | "failed"> {
  await compileIdle();
  if (compileCurrent(projectId) && compiledMatches(files)) return "current";
  await recompileWithPreview().catch((error: unknown) => logError("compile for the PDF review", error));
  await compileIdle();
  return compileCurrent(projectId) ? "compiled" : "failed";
}

function watchTurn(target: ReviewTarget, onWrite: () => void) {
  stopWatchingTurn?.();
  stopWatchingTurn = null;
  if (target.kind !== "turn") return;
  const { snapshotId } = target;
  let seen = useTurnReviewStore.getState().reviews[snapshotId]?.revision ?? 0;
  stopWatchingTurn = useTurnReviewStore.subscribe((state) => {
    const revision = state.reviews[snapshotId]?.revision ?? 0;
    if (revision === seen) return;
    seen = revision;
    onWrite();
  });
}

function liveMapper(projectId: string, mainDocument: string, words: WordSource | null): SideMapper {
  const { typst } = engineInfo();
  if (typst) return typstMapper(projectId, mainDocument, words);
  return forwardMapper((path, lines) => synctexForwardLines(projectId, mainDocument, path, lines));
}

const NO_BOXES: SideMapper = { lines: (_path, lines) => Promise.resolve(lines.map(() => [])) };

function storedMapper(target: ReviewTarget, stored: StoredPdf | null): SideMapper | null {
  if (!stored?.synctex) return null;
  const ref = reviewRef(target);
  return forwardMapper((path, lines) => pdfReviewForward(target.projectId, ref, path, lines));
}

function savedText(projectId: string) {
  return (path: string): Promise<string | null> => readFileContent(projectId, path).catch(() => null);
}

function fileText(files: readonly ReviewFile[], side: "before" | "after") {
  return (path: string) => files.find((file) => file.path === path)?.[side] ?? null;
}

interface SideWords {
  after: WordSource;
  before: WordSource | null;
}

function mappers(target: ReviewTarget, mainDocument: string, stored: StoredPdf | null, files: readonly ReviewFile[], words: SideWords) {
  const { sync } = engineInfo();
  const turn = target.kind === "turn";
  const liveSource = turn ? words.after : words.before;
  const liveSide = sync ? liveMapper(target.projectId, mainDocument, liveSource) : null;
  const storedSide = storedMapper(target, stored);
  const saved = savedText(target.projectId);
  const afterSource = turn ? saved : fileText(files, "after");
  const beforeSource = turn ? fileText(files, "before") : saved;
  const afterText = textMapper(words.after, afterSource);
  const beforeText = words.before ? textMapper(words.before, beforeSource) : NO_BOXES;
  return {
    sync,
    after: withFallback(turn ? liveSide : storedSide, afterText),
    before: withFallback(turn ? storedSide : liveSide, beforeText),
  };
}

function stopUpdating() {
  if (updateTimer !== null) clearTimeout(updateTimer);
  updateTimer = null;
}

function keptActive(activeKey: string | null, ordered: readonly ReviewChange[]): string | null {
  if (activeKey && ordered.some((change) => change.key === activeKey)) return activeKey;
  return ordered[0]?.key ?? null;
}

async function openBefore(
  bytes: Promise<Uint8Array> | Uint8Array,
  source: "stored" | "kept",
  isLive: () => boolean,
): Promise<void> {
  const opened = await Promise.resolve(bytes)
    .then(openPdf)
    .catch(() => null);
  if (!isLive()) {
    opened?.destroy();
    return;
  }
  beforeDocument = opened;
  beforeSource = source;
}

function standaloneWords(document: StandalonePdf): WordSource {
  return { pages: document.numPages, text: (page) => document.pageText(page) };
}

export const usePdfReviewStore = create<PdfReviewState>((set, get, api) => {
  const live = (id: number) => () => get().session?.id === id;
  const update = (id: number, change: Partial<ReviewSession> | ((session: ReviewSession) => Partial<ReviewSession>)) =>
    set((state) => {
      if (state.session?.id !== id) return state;
      const patch = typeof change === "function" ? change(state.session) : change;
      return { session: { ...state.session, ...patch } };
    });

  const storedPdf = async (session: ReviewSession): Promise<StoredPdf | null> => {
    const { target } = session;
    const ref = reviewRef(target);
    const existing = await pdfReviewStored(target.projectId, ref).catch(() => null);
    if (existing?.mainDocument === session.mainDocument) return existing;
    update(session.id, { phase: "building" });
    const built = await pdfReviewBuild(target.projectId, ref, session.mainDocument);
    if (!built.ok || !built.stored) {
      update(session.id, { buildLog: built.log });
      return null;
    }
    return built.stored;
  };

  const prepareTurn = async (session: ReviewSession, request: OpenTurnReview) => {
    const isLive = live(session.id);
    const [status, files] = await Promise.all([
      agentTurnStatus(request.projectId, request.snapshotId),
      turnFiles(request.projectId, request.snapshotId, request.files),
    ]);
    if (!isLive()) return;
    if (status.expired) {
      update(session.id, { phase: "failed", failure: "expired" });
      return;
    }
    if (files.length === 0) {
      update(session.id, { phase: "failed", failure: "noChanges" });
      return;
    }
    update(session.id, { files, phase: "compiling" });
    const [compiled, decisions] = await Promise.all([
      ensureCompiled(request.projectId, files),
      pdfReviewDecisions(request.projectId, reviewRef(session.target)).catch(() => null),
    ]);
    if (!isLive()) return;
    update(session.id, {
      decisions: Object.fromEntries(
        Object.entries(decisions?.decisions ?? {}).map(([id, entry]) => [id, entry.decision]),
      ),
    });
    if (compiled === "failed") {
      update(session.id, { phase: "failed", failure: "afterFailed" });
      return;
    }
    const stored = await storedPdf(get().session ?? session).catch(() => null);
    if (!isLive()) return;
    if (stored) await openBefore(pdfReviewReadStored(request.projectId, reviewRef(session.target)), "stored", isLive);
    if (!isLive()) return;
    storedSides.set(session.id, stored);
    update(session.id, { phase: "waiting", beforeMissing: !beforeDocument });
  };

  const prepareTask = async (session: ReviewSession, task: ResearchTask) => {
    const isLive = live(session.id);
    const files = await taskFiles(task);
    if (!isLive()) return;
    if (files.length === 0) {
      update(session.id, { phase: "failed", failure: "noChanges" });
      return;
    }
    update(session.id, { files, phase: "compiling", ...taskFilePicks(task, files) });
    const [compiled, decisions] = await Promise.all([
      ensureCompiled(task.projectId),
      pdfReviewDecisions(task.projectId, reviewRef(session.target)).catch(() => null),
    ]);
    if (!isLive()) return;
    update(session.id, {
      decisions: Object.fromEntries(
        Object.entries(decisions?.decisions ?? {}).map(([id, entry]) => [id, entry.decision]),
      ),
    });
    const current = compiled === "failed" ? null : useCompileStore.getState().pdfBytes;
    if (current) {
      const kept = pdfReviewKeepBefore(task.projectId, reviewRef(session.target), current)
        .then(() => true)
        .catch((error: unknown) => {
          void logError("keep the PDF from before a task for the PDF review", error);
          return false;
        });
      await openBefore(current.slice(), "kept", isLive);
      if (!(await kept) && isLive()) beforeSource = null;
    }
    if (!isLive()) return;
    const stored = await storedPdf(get().session ?? session).catch(() => null);
    if (!isLive()) return;
    if (!stored) {
      update(session.id, { phase: "failed", failure: "afterFailed", beforeMissing: !beforeDocument });
      return;
    }
    const bytes = await pdfReviewReadStored(task.projectId, reviewRef(session.target));
    if (!isLive()) return;
    storedSides.set(session.id, stored);
    update(session.id, {
      phase: "waiting",
      beforeMissing: !beforeDocument,
      afterDocument: { bytes, identity: `review:${task.id}:${task.executionGeneration}` },
    });
  };

  const watchTask = (id: number, task: ResearchTask) => {
    stopWatchingTask?.();
    const runKey = taskRunKey(task);
    const selected = () => reviewSelectionOf(useTaskReviewSelection.getState().selections, task);
    const offSelection = useTaskReviewSelection.subscribe((state, previous) => {
      if (state.selections[runKey] === previous.selections[runKey]) return;
      update(id, (current) => (current.files.length > 0 ? taskFilePicks(task, current.files) : {}));
    });
    const offDecisions = api.subscribe((state, previous) => {
      const current = state.session;
      if (current?.id !== id || current.decisions === previous.session?.decisions) return;
      const accepted = acceptedSkipped(current);
      if (accepted.length > 0) useTaskReviewSelection.getState().select(runKey, [...selected(), ...accepted]);
    });
    stopWatchingTask = () => {
      offSelection();
      offDecisions();
    };
  };

  const storedSides = new Map<number, StoredPdf | null>();
  let writeCount = 0;
  let updatedWrites = 0;
  let mappedOutput: CompileSuccessCheckpoint | null = null;
  let failedAt: CompileSuccessCheckpoint | null = null;
  let syncRun = 0;
  let scanRun = 0;
  let latestSync: Promise<void> = Promise.resolve();

  const refreshTurnFiles = async (session: ReviewSession): Promise<ReviewFile[]> => {
    if (session.target.kind !== "turn") return session.files;
    const { projectId, snapshotId } = session.target;
    return Promise.all(
      session.files.map(async (file) => {
        const preview = await agentTurnPreview(projectId, snapshotId, file.index).catch(() => null);
        return preview && !preview.binary && !preview.tooLarge ? { ...file, units: preview.units, state: preview.state } : file;
      }),
    );
  };

  const syncStates = (session: ReviewSession): Promise<void> => {
    const run = ++syncRun;
    const sync = refreshTurnFiles(session).then((files) => {
      if (run !== syncRun) return;
      update(session.id, (current) => ({ files, changes: withStates(current.target, current.changes, files) }));
    });
    latestSync = sync;
    return sync.then(() => (run === syncRun ? undefined : latestSync));
  };

  const updatePdf = async (id: number) => {
    const session = get().session;
    if (session?.id !== id) return;
    const writes = writeCount;
    const result = await ensureCompiled(session.target.projectId);
    if (get().session?.id !== id || writes !== writeCount) return;
    updatedWrites = writes;
    if (result === "failed") {
      failedAt = useCompileStore.getState().lastCompileCheckpoint;
      update(id, { updating: false, updateFailed: true });
    } else if (sameCompileOutput(mappedOutput, useCompileStore.getState().lastCompileCheckpoint)) {
      update(id, { updating: false, updateFailed: false });
    }
  };

  const afterWrite = (id: number) => {
    const session = get().session;
    if (session?.id !== id || session.target.kind !== "turn") return;
    if (session.phase !== "ready" && session.phase !== "waiting" && session.phase !== "mapping") return;
    writeCount += 1;
    failedAt = null;
    update(id, { updating: true, updateFailed: false });
    void syncStates(session);
    stopUpdating();
    updateTimer = setTimeout(() => {
      updateTimer = null;
      void updatePdf(id);
    }, UPDATE_DEBOUNCE_MS);
  };

  const mapElsewhere = async (id: number, ordered: ReviewChange[], document: StandalonePdf, after: WordSource, isLive: () => boolean) => {
    const run = ++scanRun;
    const current = () => isLive() && run === scanRun;
    const elsewhere = await findElsewhere(ordered, after, standaloneWords(document), alignInBackground, current).catch(() => null);
    if (run !== scanRun) return;
    update(id, elsewhere && current() ? { elsewhere, elsewhereState: "done" } : { elsewhere: [], elsewhereState: "idle" });
  };

  const startTrigger = () => {
    let last: string | null = null;
    const check = () => {
      const session = get().session;
      if (!session || (session.phase !== "waiting" && session.phase !== "ready")) {
        last = null;
        return;
      }
      const build = afterBuild(session);
      const key = build ? `${session.id}:${build}:${session.phase}` : null;
      if (!build || key === last) return;
      last = key;
      void get().map(build);
    };
    const offCompile = useCompileStore.subscribe(check);
    const offReview = api.subscribe(check);
    check();
    return () => {
      offCompile();
      offReview();
    };
  };

  const settledOn = (writes: number, output: CompileSuccessCheckpoint | null) =>
    writes === writeCount &&
    updatedWrites === writeCount &&
    sameCompileOutput(output, useCompileStore.getState().lastCompileCheckpoint);

  const mapSession = async (session: ReviewSession, build: string, isLive: () => boolean) => {
    const writes = writeCount;
    const output = useCompileStore.getState().lastCompileCheckpoint;
    const files = await refreshTurnFiles(session);
    if (!isLive()) return;
    const stored = storedSides.get(session.id) ?? null;
    const { target, mainDocument } = session;
    const document = beforeDocument;
    const bytes = afterBytes(get().session ?? session);
    const shown = bytes ? await afterPdf(bytes) : null;
    if (!isLive()) return;
    const afterPages = shown?.numPages ?? 0;
    const words = {
      after: shown ? standaloneWords(shown) : { pages: 0, text: () => Promise.resolve(null) },
      before: document ? standaloneWords(document) : null,
    };
    const { sync, after, before } = mappers(target, mainDocument, stored, files, words);
    const placements = await placeUnits(target, files, after, before);
    if (!isLive()) return;
    let changes = groupChanges(target, placements);
    if (words.before && afterPages > 0) {
      const deriveAfter = target.kind === "task" && !stored?.synctex;
      changes = await attachWords(changes, words.after, words.before, alignInBackground, isLive, deriveAfter);
      if (!isLive()) return;
    }
    const ordered = readingOrder(changes);
    const latest = get().session;
    const known = writes === writeCount || !latest ? files : latest.files;
    const placed = withLastWords(withStates(target, ordered, known), latest?.changes ?? []);
    const decisions = latest?.decisions ?? session.decisions;
    const scan =
      document !== null && afterPages > 0 && !placed.every((change) => reviewVerdict(target, decisions, change) === "revert");
    if (!scan) scanRun += 1;
    mappedOutput = output;
    const settled = settledOn(writes, output);
    update(session.id, (current) => ({
      files: known,
      changes: placed,
      phase: "ready",
      mappedBuild: build,
      updating: settled ? false : current.updating,
      updateFailed: current.updateFailed && !hasCompileCheckpointAdvanced(failedAt, output),
      elsewhere: [],
      elsewhereState: scan ? "running" : "idle",
      sourceOnly: !sync && target.kind === "turn" && !placed.some((change) => change.page > 0),
      activeKey: keptActive(current.activeKey, placed),
    }));
    if (scan && document) await mapElsewhere(session.id, placed, document, words.after, () => isLive() && writes === writeCount);
  };

  return {
    session: null,
    open: async (request) => {
      const target: ReviewTarget =
        request.kind === "turn"
          ? {
              kind: "turn",
              projectId: request.projectId,
              snapshotId: request.snapshotId,
              conversation: request.conversation,
            }
          : {
              kind: "task",
              projectId: request.task.projectId,
              taskId: request.task.id,
              generation: request.task.executionGeneration,
            };
      const existing = get().session;
      if (existing && sameTarget(existing.target, target) && existing.phase !== "failed") {
        set({ session: { ...existing, ...rememberedLayout() } });
        return;
      }
      get().close();
      const session = emptySession(target);
      set({ session });
      watchTurn(target, () => afterWrite(session.id));
      if (request.kind === "task") watchTask(session.id, request.task);
      stopTrigger = startTrigger();
      try {
        if (request.kind === "turn") await prepareTurn(session, request);
        else await prepareTask(session, request.task);
      } catch (error) {
        void logError("open the PDF review", error);
        update(session.id, { phase: "failed", failure: "error" });
      }
    },
    close: () => {
      const session = get().session;
      if (session) storedSides.delete(session.id);
      stopWatchingTurn?.();
      stopWatchingTurn = null;
      stopWatchingTask?.();
      stopWatchingTask = null;
      stopTrigger?.();
      stopTrigger = null;
      stopUpdating();
      mappingBuild = null;
      mappedOutput = null;
      failedAt = null;
      syncRun += 1;
      scanRun += 1;
      stopAlignWorker();
      dropBeforeDocument();
      dropAfterDocument();
      set({ session: null });
    },
    map: async (build) => {
      latestBuild = build;
      const session = get().session;
      if (!session || session.mappedBuild === build || mappingBuild === build) return;
      if (session.phase !== "waiting" && session.phase !== "ready") return;
      const isLive = live(session.id);
      const writes = writeCount;
      const output = useCompileStore.getState().lastCompileCheckpoint;
      mappingBuild = build;
      if (session.phase === "waiting") update(session.id, { phase: "mapping" });
      let failed = false;
      try {
        await mapSession(session, build, () => isLive() && latestBuild === build);
      } catch (error) {
        if (!isLive()) return;
        void logError("map the PDF review", error);
        failed = true;
      } finally {
        if (mappingBuild === build) mappingBuild = null;
      }
      if (!isLive()) return;
      const newer = latestBuild;
      const retry = newer !== null && newer !== build;
      if (failed) {
        if (!retry) mappedOutput = output;
        const settled = !retry && settledOn(writes, output);
        update(session.id, (current) => {
          if (current.changes.length > 0) return { phase: "ready", updating: settled ? false : current.updating };
          return retry ? { phase: "waiting" } : { phase: "failed", failure: "error" };
        });
      }
      if (!retry) return;
      update(session.id, (current) => ({ phase: current.phase === "mapping" ? "waiting" : current.phase }));
      await get().map(newer);
    },
    settled: () => latestSync,
    setActive: (key) => {
      const session = get().session;
      if (session) update(session.id, { activeKey: key });
    },
    step: (direction, undecidedOnly = false) => {
      const session = get().session;
      const key = session ? nextActiveKey(session, direction, undecidedOnly) : null;
      if (session && key !== null) update(session.id, { activeKey: key });
    },
    setView: (choice, remember = true) => {
      const session = get().session;
      if (!session) return;
      const layout = chosenLayout(session, choice);
      if (remember) {
        writeString(VIEW_KEY, layout.view);
        writeString(SPLIT_KEY, layout.split ? "1" : "0");
      }
      if (layout.view !== session.view || layout.split !== session.split) update(session.id, layout);
    },
    toggleOriginal: (show) => {
      const session = get().session;
      if (session) update(session.id, { showOriginal: show ?? !session.showOriginal });
    },
    patch: (change) => {
      const session = get().session;
      if (session) update(session.id, change);
    },
  };
});
