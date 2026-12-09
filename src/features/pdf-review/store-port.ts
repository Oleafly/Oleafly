import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { type ConversationTurn, useConversationTurns } from "@/components/editor/diff/changes/conversation-turns";
import { applyTaskReview, commentOn, decide, decideAll, undoLastDecision } from "./actions";
import { sendFeedback } from "./feedback";
import type { ReviewTarget } from "./model";
import { openPdfReview } from "./open";
import type { ReviewPort } from "./port";
import { reviewBeforeDocument, usePdfReviewStore } from "./store";

const NO_CONVERSATION = { projectId: null, conversation: null };

function useTurns(target: ReviewTarget | null): readonly ConversationTurn[] {
  return useConversationTurns(target?.kind === "turn" ? target : NO_CONVERSATION);
}

function useBefore() {
  usePdfReviewStore((state) => state.session?.phase);
  return reviewBeforeDocument();
}

export function turnRevision(): number {
  const target = usePdfReviewStore.getState().session?.target;
  if (target?.kind !== "turn") return 0;
  return useTurnReviewStore.getState().reviews[target.snapshotId]?.revision ?? 0;
}

const store = () => usePdfReviewStore.getState();

export const storeReviewPort: ReviewPort = {
  useSession: (projectId) =>
    usePdfReviewStore((state) => (state.session?.target.projectId === projectId ? state.session : null)),
  session: () => store().session,
  useBefore,
  useTurns,
  turnRevision,
  setActive: (key) => store().setActive(key),
  step: (direction, undecidedOnly) => store().step(direction, undecidedOnly),
  setView: (choice, remember) => store().setView(choice, remember),
  toggleOriginal: (show) => store().toggleOriginal(show),
  decide: (key, decision) => decide(key, decision),
  decideAll,
  undo: undoLastDecision,
  comment: async (key, text) => {
    await commentOn(key, text);
  },
  sendFeedback,
  apply: applyTaskReview,
  close: () => store().close(),
  openTurn: (request) => void openPdfReview(request),
};
