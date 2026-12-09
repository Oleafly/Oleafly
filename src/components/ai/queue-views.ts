import type { QueuedPromptView } from "@/components/ai/assistant-contracts";
import { i18n } from "@/i18n";
import type { QueuedFollowUp } from "@/store/agent-turns";

export interface FollowUpViewInput {
  readonly items: readonly QueuedFollowUp[];
  readonly steering: ReadonlySet<string>;
  readonly sendingId: string | null;
  readonly streaming: boolean;
  readonly steerable: boolean;
  readonly onSteer: (item: QueuedFollowUp) => void;
  readonly onDiscard: (item: QueuedFollowUp) => void;
}

function followUpSummary(item: QueuedFollowUp): string {
  return (
    item.text ||
    [...(item.context ?? []).map((entry) => entry.label), ...item.attachments.map((attachment) => attachment.name)].join(", ")
  );
}

function statusLine(item: QueuedFollowUp, waiting: boolean, sending: boolean): string {
  if (item.status === "steered") return i18n.t(($) => $.ai.chat.queue.status.steered);
  if (sending) return i18n.t(($) => $.ai.chat.queue.status.sending);
  if (waiting) return i18n.t(($) => $.ai.chat.queue.status.waiting);
  return i18n.t(($) => $.ai.chat.queue.status.queued);
}

export function followUpViews(input: FollowUpViewInput): readonly QueuedPromptView[] {
  return input.items.map((item) => {
    const waiting = input.steering.has(item.id);
    const sending = input.sendingId === item.id;
    const pending = item.status === "pending";
    const settling = waiting || sending;
    const steers = pending && input.streaming && !item.context?.length;
    return {
      id: item.id,
      text: item.text || followUpSummary(item),
      attachments: item.attachments.length,
      state: pending && !settling ? "queued" : "sending",
      status: statusLine(item, waiting, sending),
      sendNow: steers
        ? {
            label: i18n.t(($) => $.ai.chat.queue.sendNow),
            run: () => input.onSteer(item),
            disabled: settling || !input.steerable,
            reason: input.steerable ? undefined : i18n.t(($) => $.ai.followUps.startingRun),
            testId: "agent-follow-up-steer",
          }
        : undefined,
      remove: {
        label: i18n.t(($) => $.ai.followUps.discard),
        run: () => input.onDiscard(item),
        disabled: settling || !pending,
        testId: "agent-follow-up-discard",
      },
      testId: "agent-follow-up-chip",
    };
  });
}
