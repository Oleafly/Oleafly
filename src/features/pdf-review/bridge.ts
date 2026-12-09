import { isTauri } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { type ConversationTurn, watchConversationTurns, type WatchedTurns } from "@/components/editor/diff/changes/conversation-turns";
import type { TurnChange } from "@/lib/agent-turns";
import { describeError } from "@/lib/app-error";
import { childWindowLabel } from "@/lib/child-windows";
import { logError } from "@/lib/log";
import { PREVIEW_COMMAND_EVENT, PREVIEW_PROTOCOL, previewEnvelope } from "@/lib/preview-protocol";
import { replyToPreview } from "@/lib/preview-requests";
import { listenHere } from "@/lib/window-events";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { isPreviewDetached, usePreviewDetachedStore } from "@/store/preview-detached";
import { type ReviewTarget, typesetSource } from "./model";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import type { ReviewOutcome } from "./port";
import { storeReviewPort, turnRevision } from "./store-port";
import { type ReviewSession, type ReviewViewChoice, reviewBeforeSource, usePdfReviewStore } from "./store";
import { bodyChanged, REVIEW_SESSION_EVENT, type ReviewCommand, type ReviewWire, sessionBody, sessionCore } from "./wire";

type CommandField = Exclude<
  ReviewCommand extends infer Command ? (Command extends unknown ? keyof Command : never) : never,
  "action"
>;
type Incoming = { [Field in CommandField]?: unknown } & { v?: unknown; projectId?: string; id?: string; action?: string };

const isView = (value: unknown): value is ReviewViewChoice => value === "preview" || value === "diff" || value === "both";
const isDecision = (value: unknown): value is ReviewDecisionKind => value === "accept" || value === "revert";
let running: (() => void) | null = null;

function reviewable(turns: readonly ConversationTurn[]): ConversationTurn[] {
  return turns.filter((turn) => turn.files.some((file) => !file.build && typesetSource(file.path)));
}

function turnsKey(turns: readonly ConversationTurn[]): string {
  return turns.map((turn) => `${turn.snapshotId}:${turn.files.length}`).join(",");
}

function sameTurnSource(left: ReviewTarget | null, right: ReviewTarget | null): boolean {
  if (left?.kind !== "turn" || right?.kind !== "turn") return left === right;
  return (
    left.projectId === right.projectId &&
    left.conversation?.kind === right.conversation?.kind &&
    JSON.stringify(left.conversation) === JSON.stringify(right.conversation)
  );
}

export function startReviewBridge(): () => void {
  if (running) return running;
  if (!isTauri()) return () => {};
  const preview = childWindowLabel("preview");
  let structure = 0;
  let sent = -1;
  let ack = 0;
  let last: ReviewSession | null = null;
  let lastTurns = "";
  let lastProject: string | null = null;
  let published = false;
  let sessionSeq = 0;
  let dirty = false;
  let force = false;
  let watched: { target: ReviewTarget | null; watch: WatchedTurns } = { target: null, watch: { turns: () => [], stop: () => {} } };

  const turnsFor = (session: ReviewSession): ConversationTurn[] => {
    if (!sameTurnSource(watched.target, session.target)) {
      watched.watch.stop();
      watched = {
        target: session.target,
        watch: session.target.kind === "turn" ? watchConversationTurns(session.target, schedule) : { turns: () => [], stop: () => {} },
      };
    }
    return reviewable(watched.watch.turns());
  };

  const emit = (projectId: string, wire: Omit<ReviewWire, keyof ReturnType<typeof previewEnvelope>>) => {
    const envelope = previewEnvelope(projectId);
    sessionSeq = envelope.seq;
    void emitTo(preview, REVIEW_SESSION_EVENT, { ...envelope, ...wire } satisfies ReviewWire).catch(() => {});
  };

  const flush = () => {
    dirty = false;
    const full = force;
    force = false;
    const session = usePdfReviewStore.getState().session;
    const projectId = session?.target.projectId ?? lastProject;
    if (!projectId || !isPreviewDetached(projectId)) return;
    if (!session) {
      if (published || full) emit(projectId, { sessionId: null, structure, ack: 0, turnRevision: 0, core: null });
      published = false;
      last = null;
      return;
    }
    lastProject = projectId;
    if (last?.id !== session.id) ack = 0;
    const turns = turnsFor(session);
    const key = turnsKey(turns);
    if (!last || last.id !== session.id || bodyChanged(last, session) || key !== lastTurns) structure += 1;
    last = session;
    lastTurns = key;
    const withBody = full || structure !== sent;
    if (withBody) sent = structure;
    published = true;
    emit(projectId, {
      sessionId: session.id,
      structure,
      ack,
      turnRevision: turnRevision(),
      core: sessionCore(session, reviewBeforeSource()),
      ...(withBody ? { body: sessionBody(session, turns) } : {}),
    });
  };

  function schedule() {
    if (dirty) return;
    dirty = true;
    queueMicrotask(() => {
      if (dirty) flush();
    });
  }

  const publishNow = (full = false) => {
    force ||= full;
    flush();
  };

  const answer = (projectId: string, id: string | undefined, work: Promise<unknown>) => {
    void work.then(
      (value) => {
        if (dirty) flush();
        if (id) void replyToPreview(projectId, { id, ok: true, value, after: sessionSeq });
      },
      (error: unknown) => {
        if (dirty) flush();
        void logError("answer the PDF review window", error);
        if (id) void replyToPreview(projectId, { id, ok: false, error: describeError(error), after: sessionSeq });
      },
    );
  };

  const acknowledge = (local: unknown) => {
    if (typeof local === "number" && Number.isSafeInteger(local)) ack = Math.max(ack, local);
    schedule();
  };

  const handle = (payload: Incoming, session: ReviewSession, projectId: string) => {
    const port = storeReviewPort;
    const run = <T,>(work: () => Promise<ReviewOutcome<T>>) => answer(projectId, payload.id, work());
    switch (payload.action) {
      case "review:set-active":
        if (payload.key === null || typeof payload.key === "string") port.setActive(payload.key);
        acknowledge(payload.local);
        return;
      case "review:view":
        if (isView(payload.choice)) port.setView(payload.choice, payload.remember !== false);
        acknowledge(payload.local);
        return;
      case "review:original":
        if (typeof payload.show === "boolean") port.toggleOriginal(payload.show);
        acknowledge(payload.local);
        return;
      case "review:decide":
        if (typeof payload.key === "string" && isDecision(payload.decision)) {
          const key = payload.key;
          const decision = payload.decision;
          run(() => port.decide(key, decision));
        }
        return;
      case "review:decide-all":
        if (isDecision(payload.decision)) {
          const decision = payload.decision;
          run(() => port.decideAll(decision));
        }
        return;
      case "review:undo":
        run(port.undo);
        return;
      case "review:comment":
        if (typeof payload.key === "string" && typeof payload.text === "string") {
          answer(projectId, payload.id, port.comment(payload.key, payload.text));
        }
        return;
      case "review:feedback":
        run(port.sendFeedback);
        return;
      case "review:apply":
        run(port.apply);
        return;
      case "review:close":
        port.close();
        return;
      case "review:open-turn":
        if (session.target.kind === "turn" && typeof payload.snapshotId === "string" && Array.isArray(payload.files)) {
          port.openTurn({
            kind: "turn",
            projectId,
            snapshotId: payload.snapshotId,
            files: payload.files as TurnChange[],
            conversation: session.target.conversation,
          });
        }
        return;
    }
  };

  const offCommands = listenHere<Incoming>(PREVIEW_COMMAND_EVENT, ({ payload }) => {
    const projectId = payload?.projectId;
    if (!projectId || typeof payload.action !== "string" || payload.v !== PREVIEW_PROTOCOL) return;
    const session = usePdfReviewStore.getState().session;
    if (payload.action === "ready" || payload.action === "review:sync") {
      if (session?.target.projectId === projectId) void usePdfAnnotationsStore.getState().load(projectId);
      if (session?.target.projectId === projectId || lastProject === projectId) publishNow(true);
      return;
    }
    if (!payload.action.startsWith("review:")) return;
    if (session?.target.projectId !== projectId || payload.sessionId !== session.id) {
      if (payload.id) void replyToPreview(projectId, { id: payload.id, ok: false, error: "The review changed.", after: sessionSeq });
      return;
    }
    handle(payload, session, projectId);
  });

  const offStore = usePdfReviewStore.subscribe((state, previous) => {
    const session = state.session;
    if (session && session.id !== previous.session?.id && isPreviewDetached(session.target.projectId)) {
      void usePdfAnnotationsStore.getState().load(session.target.projectId);
    }
    schedule();
  });
  const offTurns = useTurnReviewStore.subscribe(schedule);
  const offDetached = usePreviewDetachedStore.subscribe(schedule);

  running = () => {
    running = null;
    watched.watch.stop();
    offStore();
    offTurns();
    offDetached();
    void offCommands.then((stop) => stop());
  };
  return running;
}
