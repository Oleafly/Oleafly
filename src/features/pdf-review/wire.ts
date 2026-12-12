import type { ConversationTurn } from "@/components/editor/diff/changes/conversation-turns";
import type { TurnChange } from "@/lib/agent-turns";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import type { PreviewEnvelope } from "@/lib/preview-protocol";
import type { ReviewConversation } from "./model";
import type { ReviewSession, ReviewViewChoice } from "./store";

export const REVIEW_SESSION_EVENT = "pdf-review:session";

const BODY_KEYS = ["files", "changes", "elsewhere", "extraPaths"] as const;
type BodyKey = (typeof BODY_KEYS)[number];

export type ReviewBefore = "stored" | "kept" | null;

export type ReviewCore = Omit<ReviewSession, BodyKey | "afterDocument"> & {
  afterIdentity: string | null;
  before: ReviewBefore;
};

export type ReviewBody = Pick<ReviewSession, BodyKey> & { turns: readonly ConversationTurn[] };

export interface ReviewWire extends PreviewEnvelope {
  sessionId: number | null;
  structure: number;
  ack: number;
  turnRevision: number;
  core: ReviewCore | null;
  body?: ReviewBody;
}

interface Command<Action extends string> {
  action: Action;
  sessionId: number | null;
}

export type ReviewCommand =
  | (Command<"review:set-active"> & { key: string | null; local: number })
  | (Command<"review:view"> & { choice: ReviewViewChoice; remember: boolean; local: number })
  | (Command<"review:original"> & { show: boolean; local: number })
  | (Command<"review:decide"> & { key: string; decision: ReviewDecisionKind })
  | (Command<"review:decide-all"> & { decision: ReviewDecisionKind })
  | (Command<"review:comment"> & { key: string; text: string })
  | (Command<"review:open-turn"> & { snapshotId: string; files: TurnChange[]; conversation: ReviewConversation | null })
  | Command<"review:undo" | "review:feedback" | "review:apply" | "review:close" | "review:sync">;

export function sessionCore(session: ReviewSession, before: ReviewBefore): ReviewCore {
  const { files: _files, changes: _changes, elsewhere: _elsewhere, extraPaths: _extra, afterDocument, ...core } = session;
  return { ...core, afterIdentity: afterDocument?.identity ?? null, before };
}

export function sessionBody(session: ReviewSession, turns: readonly ConversationTurn[]): ReviewBody {
  return { files: session.files, changes: session.changes, elsewhere: session.elsewhere, extraPaths: session.extraPaths, turns };
}

export function bodyChanged(before: ReviewSession, after: ReviewSession): boolean {
  return BODY_KEYS.some((key) => before[key] !== after[key]);
}

export function sessionFromWire(
  core: ReviewCore,
  body: ReviewBody,
  after: { bytes: Uint8Array; identity: string } | null,
): ReviewSession {
  const { afterIdentity, before: _before, ...rest } = core;
  return {
    ...rest,
    files: body.files,
    changes: body.changes,
    elsewhere: body.elsewhere,
    extraPaths: body.extraPaths,
    afterDocument: after !== null && after.identity === afterIdentity ? after : null,
  };
}
