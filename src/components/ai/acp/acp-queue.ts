import type { QueuedPromptView } from "@/components/ai/assistant-contracts";
import { i18n } from "@/i18n";
import type { AcpSession } from "@/lib/acp";
import type { AcpQueuedPrompt } from "@/store/acp-sessions";

export interface AcpQueueContext {
  readonly session: AcpSession | undefined;
  readonly onSteer: (item: AcpQueuedPrompt) => void;
  readonly onRetry: (item: AcpQueuedPrompt) => void;
  readonly onEdit: (item: AcpQueuedPrompt) => void;
  readonly onRemove: (item: AcpQueuedPrompt) => void;
}

function waitingLine(session: AcpSession | undefined): string {
  switch (session?.status) {
    case "running":
    case "cancelling":
    case "ready":
      return i18n.t(($) => $.ai.acp.queue.queued);
    case "auth_required":
      return i18n.t(($) => $.ai.acp.queue.queuedSignIn);
    default:
      return i18n.t(($) => $.ai.acp.queue.queuedConnecting);
  }
}

function plainText(item: AcpQueuedPrompt): boolean {
  return item.attachments.length === 0 && item.selections.length === 0 && !item.skill && !item.context?.length;
}

function view(item: AcpQueuedPrompt, ctx: AcpQueueContext, waiting: string, steering: boolean): QueuedPromptView {
  const remove = { label: i18n.t(($) => $.ai.acp.queue.remove), run: () => ctx.onRemove(item), testId: "acp-queued-remove" };
  const base = { id: item.id, text: item.text, attachments: item.attachments.length, remove, testId: "acp-queued" };
  if (item.failed) {
    return {
      ...base,
      state: "failed",
      status: i18n.t(($) => $.ai.acp.queue.sendFailed),
      retry: { label: i18n.t(($) => $.ai.acp.queue.retry), run: () => ctx.onRetry(item), testId: "acp-queued-retry" },
      edit: { label: i18n.t(($) => $.ai.acp.queue.edit), run: () => ctx.onEdit(item), testId: "acp-queued-edit" },
    };
  }
  return {
    ...base,
    state: "queued",
    status: waiting,
    ...(steering && plainText(item)
      ? {
          sendNow: {
            label: i18n.t(($) => $.ai.chat.queue.sendNow),
            run: () => ctx.onSteer(item),
            testId: "acp-queued-send-now",
          },
        }
      : {}),
  };
}

export function acpQueueViews(queue: readonly AcpQueuedPrompt[], ctx: AcpQueueContext): readonly QueuedPromptView[] {
  const waiting = waitingLine(ctx.session);
  const steering = ctx.session?.status === "running" && !!ctx.session.capabilities.steering;
  return queue.filter((item) => !item.sending).map((item) => view(item, ctx, waiting, steering));
}
