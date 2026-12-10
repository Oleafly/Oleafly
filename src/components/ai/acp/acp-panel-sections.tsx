import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { QueuedPromptView } from "@/components/ai/assistant-contracts";
import { LiveActivityRow } from "@/components/ai/work/LiveActivityRow";
import { Button } from "@/components/ui/button";
import { acpCancelStart, acpError, type AcpSession } from "@/lib/acp";
import { isDelegatedSession, useAcpSessionsStore, type AcpQueuedPrompt } from "@/store/acp-sessions";
import { acpStatus } from "./acp-picker-controls";
import { acpQueueViews } from "./acp-queue";
import { AcpStatusLine } from "./acp-timeline";
import { acpDraftId, restoreDraft } from "./AcpComposer";
import { AgentLogo } from "./AgentLogo";

const ENDED_STATUSES: ReadonlySet<string> = new Set(["disconnected", "cancelled", "failed"]);
const NO_QUEUE_VIEWS: readonly QueuedPromptView[] = [];

export function AcpStartingRow({
  projectId,
  slot,
  agentId,
  agentName,
  cancellable,
  onError,
}: Readonly<{
  projectId: string;
  slot: string;
  agentId: string | null;
  agentName: string;
  cancellable: boolean;
  onError: (message: string) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [cancelling, setCancelling] = useState(false);
  const cancel = () => {
    setCancelling(true);
    (slot === projectId ? acpCancelStart(projectId) : acpCancelStart(projectId, slot))
      .catch((error: unknown) => onError(acpError(error)))
      .finally(() => setCancelling(false));
  };
  return (
    <div data-testid="acp-starting" className="flex min-w-0 items-center gap-2">
      <output className="block min-w-0 flex-1">
        <LiveActivityRow
          label={t(($) => $.ai.acp.starting, { agent: agentName })}
          icon={agentId ? <AgentLogo agentId={agentId} size={16} /> : undefined}
          testId="acp-connecting"
        />
      </output>
      {cancellable && (
        <Button type="button" variant="ghost" size="compact" disabled={cancelling} onClick={cancel}>
          {t(($) => $.common.actions.cancel)}
        </Button>
      )}
    </div>
  );
}

export function acpStatusShown(session: AcpSession | undefined, stuck: boolean): boolean {
  return !!session && (stuck || ENDED_STATUSES.has(session.status));
}

export function canReconnect(session: AcpSession): boolean {
  if (isDelegatedSession(session)) return false;
  return !session.nativeSessionId || session.capabilities.resume || session.capabilities.loadSession;
}

export function AcpSessionStatus({
  session,
  stuck,
  agentName,
  busy,
  onReconnect,
  onDisconnect,
}: Readonly<{
  session: AcpSession;
  stuck: boolean;
  agentName: string;
  busy: boolean;
  onReconnect: () => void;
  onDisconnect: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  if (stuck) {
    return (
      <AcpStatusLine
        testId="acp-stop-stuck"
        text={t(($) => $.ai.acp.stopStuck, { agent: agentName })}
        action={{ label: t(($) => $.ai.acp.stopDisconnect), onSelect: onDisconnect, disabled: busy, testId: "acp-stop-disconnect" }}
      />
    );
  }
  if (canReconnect(session)) {
    return (
      <AcpStatusLine
        testId="acp-reconnect"
        text={acpStatus(session, agentName, false).label}
        action={{ label: t(($) => $.ai.acp.reconnect), onSelect: onReconnect, disabled: busy, testId: "acp-reconnect-action" }}
      />
    );
  }
  let text = t(($) => $.ai.acp.noResume);
  if (session.taskId) text = t(($) => $.ai.acp.resumeTask);
  else if (session.parentSessionId) text = t(($) => $.ai.acp.delegatedConversation);
  return <AcpStatusLine testId="acp-no-resume" text={text} />;
}

export function useAcpQueueViews(
  slot: string,
  queue: readonly AcpQueuedPrompt[],
  session: AcpSession | undefined,
  agentId: string | null,
  focusComposer: () => void,
): readonly QueuedPromptView[] {
  return useMemo(() => {
    if (!session) return NO_QUEUE_VIEWS;
    return acpQueueViews(queue, {
      session,
      onSteer: (item) => {
        void useAcpSessionsStore.getState().steerQueued(slot, session.id, item.id);
      },
      onRetry: (item) => {
        void useAcpSessionsStore.getState().retryQueued(slot, session.id, item.id);
      },
      onEdit: (item) => {
        useAcpSessionsStore.getState().removeQueued(session.id, item.id);
        const { id: _id, sending: _sending, failed: _failed, gatedBy: _gatedBy, ...draft } = item;
        restoreDraft(slot, acpDraftId(slot, agentId, session), draft);
        focusComposer();
      },
      onRemove: (item) => {
        useAcpSessionsStore.getState().removeQueued(session.id, item.id);
      },
    });
  }, [agentId, focusComposer, queue, session, slot]);
}
