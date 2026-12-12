import { memo, Suspense, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Contained } from "@/components/Contained";
import { LazyChatMinimap, LazyMessageList } from "@/components/ai/conversation-lazy";
import type { ChatPathResolverInput } from "@/components/ai/chat-path-resolver";
import type { RenderedMessage } from "@/components/ai/message-list-types";
import { LazyTurnChangesCard } from "@/components/ai/turns/LazyTurnChangesCard";
import type { ConversationFollow } from "@/components/ai/use-conversation-follow";
import { Button } from "@/components/ui/button";
import type { ResearchChatActions } from "@/lib/chat-activity";
import { useAcpMessages, type AcpConversation } from "./conversation";

export interface AcpTimelineProps {
  readonly conversation: AcpConversation;
  readonly sessionId: string | null;
  readonly projectId: string;
  readonly actions: ResearchChatActions;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly follow: ConversationFollow;
  readonly assistantName: string;
  readonly paths: ChatPathResolverInput;
  readonly hasEarlier: boolean;
  readonly loadingEarlier: boolean;
  readonly onLoadEarlier: () => void;
  readonly onCommit?: (turnId: string, paths: string[], message: string) => Promise<void>;
  readonly commitDefaultMessage: string;
  readonly turnExtras?: (turnId: string) => ReactNode;
}

function lastRowsOfTurns(messages: readonly RenderedMessage[]): ReadonlySet<string> {
  const last = new Map<string, string>();
  for (const { key, msg } of messages) if (msg.role === "assistant" && msg.turnId) last.set(msg.turnId, key);
  return new Set(last.values());
}

export const AcpTimeline = memo(function AcpTimeline({
  conversation,
  sessionId,
  projectId,
  actions,
  scrollRef,
  follow,
  assistantName,
  paths,
  hasEarlier,
  loadingEarlier,
  onLoadEarlier,
  onCommit,
  commitDefaultMessage,
  turnExtras,
}: AcpTimelineProps) {
  const { t } = useTranslation(["common", "ai"]);
  const messages = useAcpMessages(conversation);
  const held = useRef<{ readonly firstKey: string | undefined; readonly fromEnd: number } | null>(null);
  const firstKey = messages[0]?.key;
  useLayoutEffect(() => {
    const kept = held.current;
    const element = scrollRef.current;
    if (!kept || kept.firstKey === firstKey || !element) return;
    held.current = null;
    element.scrollTop = element.scrollHeight - kept.fromEnd;
  }, [firstKey, scrollRef]);
  const loadEarlier = () => {
    const element = scrollRef.current;
    held.current = element ? { firstKey, fromEnd: element.scrollHeight - element.scrollTop } : null;
    onLoadEarlier();
  };
  const firstUnavailableKey = messages.find((entry) => entry.msg.turnChanges?.unavailable)?.key ?? null;
  const turnEnds = useMemo(() => (turnExtras ? lastRowsOfTurns(messages) : null), [messages, turnExtras]);
  const changesConversation = useMemo(() => (sessionId ? { kind: "acp" as const, sessionId } : null), [sessionId]);
  const renderExtras = useCallback(
    ({ key, msg }: RenderedMessage) => {
      const turnId = msg.turnId;
      const changes = msg.turnChanges ? (
        <LazyTurnChangesCard
          projectId={projectId}
          changes={msg.turnChanges}
          showUnavailable={key === firstUnavailableKey}
          className="mt-1.5"
          onCommit={onCommit && turnId ? (files, message) => onCommit(turnId, files, message) : undefined}
          commitDefaultMessage={commitDefaultMessage}
          conversation={changesConversation}
        />
      ) : null;
      const extra = turnId && turnEnds?.has(key) ? turnExtras?.(turnId) : null;
      return changes || extra ? (
        <>
          {changes}
          {extra}
        </>
      ) : null;
    },
    [changesConversation, commitDefaultMessage, firstUnavailableKey, onCommit, projectId, turnEnds, turnExtras],
  );
  return (
    <div className="flex flex-col gap-3">
      {hasEarlier && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="text-xs text-muted-foreground"
            disabled={loadingEarlier}
            onClick={loadEarlier}
          >
            {t(($) => $.ai.acp.loadEarlier)}
          </Button>
        </div>
      )}
      <Suspense fallback={null}>
        <LazyMessageList
          actions={actions}
          messages={messages}
          live={conversation.live}
          chatId={sessionId}
          scrollRef={scrollRef}
          follow={follow}
          assistantName={assistantName}
          paths={paths}
          renderExtras={renderExtras}
        />
      </Suspense>
    </div>
  );
});

export const AcpMinimap = memo(function AcpMinimap({
  conversation,
  scrollRef,
}: Readonly<{ conversation: AcpConversation; scrollRef: RefObject<HTMLDivElement | null> }>) {
  const messages = useAcpMessages(conversation);
  const shown = useMemo(() => messages.map((entry) => entry.msg), [messages]);
  if (shown.filter((message) => message.role === "user").length < 2) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <LazyChatMinimap scrollRef={scrollRef} messages={shown} />
      </Suspense>
    </Contained>
  );
});

interface AcpStatusAction {
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  readonly testId?: string;
}

export function AcpStatusLine({
  text,
  action,
  testId,
}: Readonly<{ text: string; action?: AcpStatusAction; testId?: string }>) {
  return (
    <div
      role="status"
      data-testid={testId}
      className="flex min-w-0 items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground"
    >
      <span className="min-w-0 truncate">{text}</span>
      {action && (
        <>
          <span aria-hidden>·</span>
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto shrink-0 px-0 text-xs"
            disabled={action.disabled}
            data-testid={action.testId}
            onClick={action.onSelect}
          >
            {action.label}
          </Button>
        </>
      )}
    </div>
  );
}
