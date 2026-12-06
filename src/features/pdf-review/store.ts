import { create } from "zustand";
import type { StandalonePdf } from "@oleafly/preview/pdfStandalone";
import { pdfPageCount, pdfPageText } from "@/components/pdf/pdfController";
import { agentTurnPreview, agentTurnStatus, type TurnChange } from "@/lib/agent-turns";
import { recompileWithPreview } from "@/lib/compile-preview";
import { logError } from "@/lib/log";
import {
  pdfReviewBuild,
  pdfReviewDecisions,
  pdfReviewForward,
  pdfReviewReadStored,
  pdfReviewStored,
  type ReviewDecisionKind,
  type StoredPdf,
  synctexForwardLines,
} from "@/lib/pdf-review";
import { previewResearchTaskFile, type ResearchTask } from "@/lib/research-tasks";
import { readFileContent } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { compileIsBusy, isCompileCheckpointCurrent, useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { alignInBackground, stopAlignWorker } from "./align-client";
import { forwardMapper, groupChanges, placeUnits, type SideMapper, withFallback } from "./map";
import {
  type ElsewhereChange,
  type ReviewChange,
  type ReviewDecisionEvent,
  type ReviewFile,
  type ReviewTarget,
  decisionId,
  readingOrder,
  reviewRef,
  sameTarget,
  typesetSource,
} from "./model";
import { textMapper } from "./text-map";
import { typstMapper } from "./typst";
import { attachWords, findElsewhere, type WordSource } from "./words";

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
  panelOpen: boolean;
  showBefore: boolean;
  decisions: Record<string, ReviewDecisionKind>;
  history: ReviewDecisionEvent[];
  pending: string | null;
  mainDocument: string;
  mappedBuild: string | null;
  afterDocument: { bytes: Uint8Array; identity: string } | null;
  sourceOnly: boolean;
  extraPaths: string[];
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
  reload: () => Promise<void>;
  setActive: (key: string | null) => void;
  step: (direction: 1 | -1, undecidedOnly?: boolean) => void;
  togglePanel: (open?: boolean) => void;
  toggleBefore: (show?: boolean) => void;
  patch: (change: (session: ReviewSession) => Partial<ReviewSession>) => void;
}

let beforeDocument: StandalonePdf | null = null;
let latestBuild: string | null = null;
let nextSessionId = 1;
const MAX_FILES = 60;
const COMPILE_POLL_MS = 50;
const COMPILE_WAIT_MS = 5 * 60_000;

export function reviewBeforeDocument(): StandalonePdf | null {
  return beforeDocument;
}

function dropBeforeDocument() {
  beforeDocument?.destroy();
  beforeDocument = null;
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
    panelOpen: true,
    showBefore: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: resolveEffectiveMainDoc().mainDoc,
    mappedBuild: null,
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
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
      },
    ];
  });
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

async function ensureCompiled(projectId: string, files: readonly ReviewFile[] = []): Promise<boolean> {
  await compileIdle();
  if (compileCurrent(projectId) && compiledMatches(files)) return true;
  await recompileWithPreview().catch((error: unknown) => logError("compile for the PDF review", error));
  await compileIdle();
  return compileCurrent(projectId);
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

function keptActive(activeKey: string | null, ordered: readonly ReviewChange[]): string | null {
  if (activeKey && ordered.some((change) => change.key === activeKey)) return activeKey;
  return ordered[0]?.key ?? null;
}

async function openBefore(bytes: Promise<Uint8Array> | Uint8Array, isLive: () => boolean): Promise<void> {
  const opened = await Promise.resolve(bytes)
    .then(async (data) => (await import("@oleafly/preview/pdfStandalone")).openStandalonePdf(data))
    .catch(() => null);
  if (isLive()) beforeDocument = opened;
  else opened?.destroy();
}

function liveWords(pages: number): WordSource {
  return { pages, text: (page) => pdfPageText(page) };
}

function standaloneWords(document: StandalonePdf): WordSource {
  return { pages: document.numPages, text: (page) => document.pageText(page) };
}

export const usePdfReviewStore = create<PdfReviewState>((set, get) => {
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
    if (!compiled) {
      update(session.id, { phase: "failed", failure: "afterFailed" });
      return;
    }
    const stored = await storedPdf(get().session ?? session).catch(() => null);
    if (!isLive()) return;
    if (stored) await openBefore(pdfReviewReadStored(request.projectId, reviewRef(session.target)), isLive);
    if (!isLive()) return;
    storedSides.set(session.id, stored);
    update(session.id, { phase: "waiting", beforeMissing: !beforeDocument });
  };

  const prepareTask = async (session: ReviewSession, task: ResearchTask) => {
    const isLive = live(session.id);
    const files = await taskFiles(task);
    if (!isLive()) return;
    update(session.id, {
      extraPaths: (task.result?.changedFiles ?? []).filter((file) => recordFile(task, file.path)).map((file) => file.path),
    });
    if (files.length === 0) {
      update(session.id, { phase: "failed", failure: "noChanges" });
      return;
    }
    update(session.id, { files, phase: "compiling" });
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
    const current = compiled ? useCompileStore.getState().pdfBytes : null;
    if (current) await openBefore(current.slice(), isLive);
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

  const storedSides = new Map<number, StoredPdf | null>();

  const refreshTurnUnits = async (session: ReviewSession): Promise<ReviewFile[]> => {
    if (session.target.kind !== "turn") return session.files;
    const { projectId, snapshotId } = session.target;
    const refreshed = await Promise.all(
      session.files.map(async (file) => {
        if (file.change !== "modified") return file;
        const preview = await agentTurnPreview(projectId, snapshotId, file.index).catch(() => null);
        return preview && !preview.binary && !preview.tooLarge ? { ...file, units: preview.units } : file;
      }),
    );
    return refreshed;
  };

  const mapElsewhere = async (id: number, ordered: ReviewChange[], document: StandalonePdf, afterPages: number, isLive: () => boolean) => {
    update(id, { elsewhereState: "running" });
    const elsewhere = await findElsewhere(ordered, liveWords(afterPages), standaloneWords(document), alignInBackground, isLive).catch(
      () => [],
    );
    if (isLive()) update(id, { elsewhere, elsewhereState: "done" });
  };

  const mapSession = async (session: ReviewSession, isLive: () => boolean) => {
    const files = await refreshTurnUnits(session);
    if (!isLive()) return;
    const stored = storedSides.get(session.id) ?? null;
    const { target, mainDocument } = session;
    const document = beforeDocument;
    const afterPages = pdfPageCount();
    const words = { after: liveWords(afterPages), before: document ? standaloneWords(document) : null };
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
    update(session.id, (current) => ({
      files,
      changes: ordered,
      phase: "ready",
      sourceOnly: !sync && target.kind === "turn" && !ordered.some((change) => change.page > 0),
      activeKey: keptActive(current.activeKey, ordered),
    }));
    if (document && afterPages > 0) await mapElsewhere(session.id, ordered, document, afterPages, isLive);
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
        set({ session: { ...existing, panelOpen: true } });
        return;
      }
      get().close();
      const session = emptySession(target);
      set({ session });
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
      stopAlignWorker();
      dropBeforeDocument();
      set({ session: null });
    },
    map: async (build) => {
      latestBuild = build;
      const session = get().session;
      if (!session || session.mappedBuild === build) return;
      if (session.phase !== "waiting" && session.phase !== "ready") return;
      const isLive = live(session.id);
      update(session.id, { phase: session.phase === "ready" ? "ready" : "mapping", mappedBuild: build });
      try {
        await mapSession(session, () => isLive() && latestBuild === build);
      } catch (error) {
        if (!isLive()) return;
        void logError("map the PDF review", error);
        update(session.id, (current) =>
          current.changes.length > 0 ? { phase: "ready" } : { phase: "failed", failure: "error" },
        );
        return;
      }
      const newer = latestBuild;
      if (!isLive() || newer === null || newer === build) return;
      update(session.id, (current) => ({ phase: current.phase === "mapping" ? "waiting" : current.phase, mappedBuild: null }));
      await get().map(newer);
    },
    reload: async () => {
      const session = get().session;
      if (!session) return;
      update(session.id, { mappedBuild: null });
      const build = session.mappedBuild;
      if (build) await get().map(build);
    },
    setActive: (key) => {
      const session = get().session;
      if (session) update(session.id, { activeKey: key });
    },
    step: (direction, undecidedOnly = false) => {
      const session = get().session;
      if (!session || session.changes.length === 0) return;
      const list = session.changes;
      const at = Math.max(
        -1,
        list.findIndex((change) => change.key === session.activeKey),
      );
      for (let offset = 1; offset <= list.length; offset += 1) {
        const index = (((at + direction * offset) % list.length) + list.length) % list.length;
        const candidate = list[index];
        if (undecidedOnly && decisionId(candidate).every((id) => session.decisions[id])) continue;
        update(session.id, { activeKey: candidate.key });
        return;
      }
    },
    togglePanel: (open) => {
      const session = get().session;
      if (session) update(session.id, { panelOpen: open ?? !session.panelOpen });
    },
    toggleBefore: (show) => {
      const session = get().session;
      if (session) update(session.id, { showBefore: show ?? !session.showBefore });
    },
    patch: (change) => {
      const session = get().session;
      if (session) update(session.id, change);
    },
  };
});
