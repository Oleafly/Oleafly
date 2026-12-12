import type { StandalonePdf } from "@oleafly/preview/pdfStandalone";
import { create } from "zustand";
import type { ConversationTurn } from "@/components/editor/diff/changes/conversation-turns";
import { logError } from "@/lib/log";
import { pdfReviewReadBefore, pdfReviewReadStored } from "@/lib/pdf-review";
import { sendToMain } from "@/lib/preview-protocol";
import { envelopeGate, previewRequest } from "@/lib/preview-requests";
import { listenHere } from "@/lib/window-events";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { reviewRef } from "./model";
import { outcome, type ReviewNoticeKey, type ReviewOutcome, type ReviewPort } from "./port";
import type { ReviewSession } from "./store";
import { chosenLayout, nextActiveKey } from "./verdict";
import { REVIEW_SESSION_EVENT, type ReviewBody, type ReviewCommand, type ReviewCore, type ReviewWire, sessionFromWire } from "./wire";

type Optimistic = Pick<ReviewSession, "activeKey" | "view" | "split" | "showOriginal">;
type Local = { [Key in keyof Optimistic]?: { value: Optimistic[Key]; seq: number } };

interface MirrorState {
  projectId: string | null;
  sessionId: number | null;
  core: ReviewCore | null;
  body: ReviewBody | null;
  turnRevision: number;
  local: Local;
  after: { bytes: Uint8Array; identity: string } | null;
  before: StandalonePdf | null;
  session: ReviewSession | null;
}

const EMPTY: Omit<MirrorState, "projectId"> = {
  sessionId: null,
  core: null,
  body: null,
  turnRevision: 0,
  local: {},
  after: null,
  before: null,
  session: null,
};
const NO_TURNS: readonly ConversationTurn[] = [];
const REQUEST_MS = 30_000;
const LONG_REQUEST_MS = 120_000;
const SETTLE_MS = 2_000;

export const useReviewMirror = create<MirrorState>(() => ({ projectId: null, ...EMPTY }));

function localValues(local: Local): Partial<Optimistic> {
  return Object.fromEntries(Object.entries(local).map(([field, entry]) => [field, entry.value]));
}

function compose(state: MirrorState): ReviewSession | null {
  if (!state.core || !state.body) return null;
  return { ...sessionFromWire(state.core, state.body, state.after), ...localValues(state.local) };
}

function commit(change: Partial<MirrorState>) {
  useReviewMirror.setState((state) => {
    const next = { ...state, ...change };
    return { ...next, session: compose(next) };
  });
}

function acknowledged(local: Local, ack: number): Local {
  return Object.fromEntries(Object.entries(local).filter(([, entry]) => entry.seq > ack));
}

let localSeq = 0;
let seenSeq = 0;
let syncAsked: number | null = null;
let bodyStructure: number | null = null;
let beforeFor: string | null = null;
let afterFor: string | null = null;
const settles: { seq: number; resolve: () => void }[] = [];

function settle() {
  for (const waiting of settles.splice(0)) {
    if (waiting.seq <= seenSeq) waiting.resolve();
    else settles.push(waiting);
  }
}

function reached(seq: number): Promise<void> {
  if (seq <= seenSeq) return Promise.resolve();
  return new Promise((resolve) => {
    settles.push({ seq, resolve });
    setTimeout(resolve, SETTLE_MS);
  });
}

function dropDocuments() {
  useReviewMirror.getState().before?.destroy();
  beforeFor = null;
  afterFor = null;
}

function clear() {
  dropDocuments();
  syncAsked = null;
  bodyStructure = null;
  commit(EMPTY);
}

function send(command: ReviewCommand) {
  const { projectId } = useReviewMirror.getState();
  if (projectId) void sendToMain(projectId, command).catch((error: unknown) => logError("send a PDF review command", error));
}

function current(): { projectId: string; sessionId: number } | null {
  const { projectId, sessionId } = useReviewMirror.getState();
  return projectId && sessionId !== null ? { projectId, sessionId } : null;
}

function loadDocuments(projectId: string, wire: ReviewWire & { core: ReviewCore }) {
  const { core, sessionId } = wire;
  const ref = reviewRef(core.target);
  const beforeKey = `${sessionId}:${core.before}`;
  if (beforeKey !== beforeFor) {
    useReviewMirror.getState().before?.destroy();
    beforeFor = beforeKey;
    commit({ before: null });
    if (core.before) {
      const read = core.before === "stored" ? pdfReviewReadStored(projectId, ref) : pdfReviewReadBefore(projectId, ref);
      void read
        .then(async (bytes) => (await import("@oleafly/preview/pdfStandalone")).openStandalonePdf(bytes))
        .then((document) => {
          if (beforeFor === beforeKey) commit({ before: document });
          else document.destroy();
        })
        .catch((error: unknown) => logError("open the earlier PDF of the review", error));
    }
  }
  const identity = core.target.kind === "task" ? core.afterIdentity : null;
  if (identity === afterFor) return;
  afterFor = identity;
  commit({ after: null });
  if (!identity) return;
  void pdfReviewReadStored(projectId, ref)
    .then((bytes) => {
      if (afterFor === identity) commit({ after: { bytes, identity } });
    })
    .catch((error: unknown) => logError("read the PDF of the reviewed task", error));
}

function receive(projectId: string, wire: ReviewWire) {
  seenSeq = wire.seq;
  if (wire.sessionId === null || !wire.core) {
    clear();
    settle();
    return;
  }
  const state = useReviewMirror.getState();
  const same = state.sessionId === wire.sessionId;
  if (!same) {
    dropDocuments();
    syncAsked = null;
    bodyStructure = null;
  }
  if (wire.body) bodyStructure = wire.structure;
  commit({
    sessionId: wire.sessionId,
    core: wire.core,
    body: wire.body ?? (same ? state.body : null),
    turnRevision: wire.turnRevision,
    local: same ? acknowledged(state.local, wire.ack) : {},
    ...(same ? {} : { after: null, before: null }),
  });
  if (bodyStructure !== wire.structure && syncAsked !== wire.structure) {
    syncAsked = wire.structure;
    send({ action: "review:sync", sessionId: wire.sessionId });
  }
  loadDocuments(projectId, { ...wire, core: wire.core });
  void usePdfAnnotationsStore.getState().load(projectId);
  settle();
}

export function startReviewMirror(projectId: string): () => void {
  clear();
  useReviewMirror.setState({ projectId });
  const gate = envelopeGate();
  let live = true;
  const off = listenHere<ReviewWire>(REVIEW_SESSION_EVENT, ({ payload }) => {
    if (!live || payload?.projectId !== projectId) return;
    const verdict = gate(payload);
    if (verdict === "version" || verdict === "stale") return;
    if (verdict === "reset") {
      clear();
      seenSeq = 0;
    }
    receive(projectId, payload);
  });
  void off
    .then(() => {
      if (live) send({ action: "review:sync", sessionId: null });
    })
    .catch((error: unknown) => logError("follow the PDF review", error));
  return () => {
    live = false;
    void off.then((stop) => stop()).catch(() => {});
    clear();
    useReviewMirror.setState({ projectId: null });
    for (const waiting of settles.splice(0)) waiting.resolve();
  };
}

function optimistic(fields: Partial<Optimistic>): number {
  localSeq += 1;
  const seq = localSeq;
  const { local } = useReviewMirror.getState();
  const next: Local = { ...local };
  for (const [field, value] of Object.entries(fields)) Object.assign(next, { [field]: { value, seq } });
  commit({ local: next });
  return seq;
}

async function ask<T>(
  command: ReviewCommand,
  failed: { value: T; notice?: ReviewNoticeKey },
  timeoutMs = REQUEST_MS,
): Promise<ReviewOutcome<T>> {
  const target = current();
  const fallback = failed.notice ? outcome(failed.value, { tone: "error", key: failed.notice }) : outcome(failed.value);
  if (!target) return outcome(failed.value);
  try {
    const reply = await previewRequest(target.projectId, { ...command, sessionId: target.sessionId }, timeoutMs);
    await reached(reply.after ?? 0);
    return (reply.value as ReviewOutcome<T> | undefined) ?? fallback;
  } catch (error) {
    void logError(`PDF review ${command.action}`, error);
    return fallback;
  }
}

function setActive(key: string | null) {
  const target = current();
  if (!target) return;
  const local = optimistic({ activeKey: key });
  send({ action: "review:set-active", sessionId: target.sessionId, key, local });
}

export const mirrorReviewPort: ReviewPort = {
  useSession: (projectId) => useReviewMirror((state) => (state.session?.target.projectId === projectId ? state.session : null)),
  session: () => useReviewMirror.getState().session,
  useBefore: () => useReviewMirror((state) => state.before),
  useTurns: () => useReviewMirror((state) => state.body?.turns ?? NO_TURNS),
  turnRevision: () => useReviewMirror.getState().turnRevision,
  setActive,
  step: (direction, undecidedOnly) => {
    const session = useReviewMirror.getState().session;
    const key = session ? nextActiveKey(session, direction, undecidedOnly) : null;
    if (key !== null) setActive(key);
  },
  setView: (choice, remember = true) => {
    const session = useReviewMirror.getState().session;
    if (!session) return;
    const local = optimistic(chosenLayout(session, choice));
    send({ action: "review:view", sessionId: session.id, choice, remember, local });
  },
  toggleOriginal: (show) => {
    const session = useReviewMirror.getState().session;
    if (!session) return;
    const value = show ?? !session.showOriginal;
    const local = optimistic({ showOriginal: value });
    send({ action: "review:original", sessionId: session.id, show: value, local });
  },
  decide: (key, decision) => ask({ action: "review:decide", sessionId: null, key, decision }, { value: false, notice: "saveFailed" }),
  decideAll: (decision) => ask({ action: "review:decide-all", sessionId: null, decision }, { value: 0, notice: "saveFailed" }),
  undo: () => ask({ action: "review:undo", sessionId: null }, { value: false, notice: "saveFailed" }),
  comment: async (key, text) => {
    const target = current();
    if (!target) throw new Error("The review has ended.");
    const reply = await previewRequest(target.projectId, { action: "review:comment", sessionId: target.sessionId, key, text } satisfies ReviewCommand);
    await reached(reply.after ?? 0);
  },
  sendFeedback: () => ask({ action: "review:feedback", sessionId: null }, { value: false, notice: "feedbackFailed" }, LONG_REQUEST_MS),
  apply: () => ask({ action: "review:apply", sessionId: null }, { value: false, notice: "applyFailed" }, LONG_REQUEST_MS),
  close: () => {
    const target = current();
    if (target) send({ action: "review:close", sessionId: target.sessionId });
  },
  openTurn: (request) => {
    const target = current();
    if (target) {
      send({
        action: "review:open-turn",
        sessionId: target.sessionId,
        snapshotId: request.snapshotId,
        files: [...request.files],
        conversation: request.conversation,
      });
    }
  },
};
