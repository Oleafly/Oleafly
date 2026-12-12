import type { StandalonePdf } from "@oleafly/preview/pdfStandalone";
import type { ConversationTurn } from "@/components/editor/diff/changes/conversation-turns";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import type { ReviewTarget } from "./model";
import type { OpenTurnReview, ReviewSession, ReviewViewChoice } from "./store";

export type ReviewNoticeKey =
  | "editedSince"
  | "writeFailed"
  | "saveFailed"
  | "feedbackSent"
  | "feedbackTaskSent"
  | "feedbackFailed"
  | "applied"
  | "applyFailed";

export interface ReviewNotice {
  tone: "success" | "info" | "error";
  key: ReviewNoticeKey;
}

export interface ReviewOutcome<T> {
  value: T;
  notices: readonly ReviewNotice[];
}

export function outcome<T>(value: T, ...notices: ReviewNotice[]): ReviewOutcome<T> {
  return { value, notices };
}

export interface ReviewPort {
  useSession: (projectId: string) => ReviewSession | null;
  session: () => ReviewSession | null;
  useBefore: () => StandalonePdf | null;
  useTurns: (target: ReviewTarget | null) => readonly ConversationTurn[];
  turnRevision: () => number;
  setActive: (key: string | null) => void;
  step: (direction: 1 | -1, undecidedOnly?: boolean) => void;
  setView: (choice: ReviewViewChoice, remember?: boolean) => void;
  toggleOriginal: (show?: boolean) => void;
  decide: (key: string, decision: ReviewDecisionKind) => Promise<ReviewOutcome<boolean>>;
  decideAll: (decision: ReviewDecisionKind) => Promise<ReviewOutcome<number>>;
  undo: () => Promise<ReviewOutcome<boolean>>;
  comment: (key: string, text: string) => Promise<void>;
  sendFeedback: () => Promise<ReviewOutcome<boolean>>;
  apply: () => Promise<ReviewOutcome<boolean>>;
  close: () => void;
  openTurn: (request: OpenTurnReview) => void;
}
