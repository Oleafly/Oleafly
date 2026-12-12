import { useId, useState } from "react";
import { Bot, ChevronRight, CircleStop, Info, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { SubagentEntry } from "@/store/chats";
import { AgentLogo } from "@/components/ai/acp/AgentLogo";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Markdown } from "@/components/ui/markdown";
import { useOverflowing } from "@/hooks/use-overflowing";
import { splitAgentNotices, type ResearchChatActions } from "@/lib/chat-activity";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useOnScreen } from "./LiveActivityRow";
import { WORK_ICON, WORK_LINE } from "./work-line";
import { WORK_DETAIL } from "./work-row";

function SubagentIdentity({ entry }: Readonly<{ entry: SubagentEntry }>) {
  if (entry.runtime === "acp" && entry.agentId) return <AgentLogo agentId={entry.agentId} size={14} />;
  if (entry.providerId) return <ProviderLogo providerId={entry.providerId} size={14} />;
  return <Bot aria-hidden className="size-4 opacity-70" />;
}

function SubagentStatusMark({ state }: Readonly<{ state: string }>) {
  if (state === "error") return <XCircle aria-hidden className="size-3 shrink-0 text-destructive" />;
  if (state === "interrupted") return <CircleStop aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  return null;
}

function subagentStatusLabel(entry: SubagentEntry, detailText: string): string {
  if (entry.state === "done") return i18n.t(($) => $.ai.chat.subagent.finished);
  if (entry.state === "error") return i18n.t(($) => $.ai.chat.subagent.failed);
  if (entry.state === "interrupted") return i18n.t(($) => $.ai.chat.subagent.stopped);
  if (entry.state === "tool" && detailText) {
    return i18n.t(($) => $.ai.chat.subagent.usingTool, { tool: detailText });
  }
  return i18n.t(($) => $.ai.chat.subagent.working);
}

function subagentEmptyBody(state: string): string {
  return state === "error"
    ? i18n.t(($) => $.ai.chat.subagent.errorBody)
    : i18n.t(($) => $.ai.chat.subagent.stoppedBody);
}

function isSettled(state: string): boolean {
  return state === "done" || state === "error" || state === "interrupted";
}

export function SubagentCard({
  entry,
  actions,
}: Readonly<{
  entry: SubagentEntry;
  actions?: ResearchChatActions;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const settled = isSettled(entry.state);
  const detail = splitAgentNotices(entry.detail ?? "");
  const [expanded, setExpanded] = useState(false);
  const [bodyRef, overflows] = useOverflowing<HTMLDivElement>(detail.text, settled && !expanded);
  const [rowRef, onScreen] = useOnScreen<HTMLDivElement>();
  const bodyId = useId();
  const statusLabel = subagentStatusLabel(entry, detail.text);
  const showsOutput = settled && (detail.text !== "" || entry.state !== "done");
  const openSession =
    entry.sessionId && actions?.openSession
      ? () => actions.openSession?.({ threadId: entry.sessionId ?? "", runtime: entry.runtime })
      : null;

  return (
    <div data-testid="subagent-card" data-subagent-state={entry.state} className="flex min-w-0 flex-col">
      <div ref={settled ? undefined : rowRef} className={WORK_LINE}>
        <span className={WORK_ICON}>
          <SubagentIdentity entry={entry} />
        </span>
        <span className="min-w-0 truncate text-foreground/90">{entry.label}</span>
        {entry.modelId && (
          <Badge
            data-testid="subagent-model"
            variant="outline"
            size="sm"
            className="hidden min-w-0 max-w-[10rem] font-mono text-muted-foreground sm:inline-flex"
          >
            <span className="truncate">{entry.modelId}</span>
          </Badge>
        )}
        {settled ? (
          <>
            <SubagentStatusMark state={entry.state} />
            <span className="sr-only">{statusLabel}</span>
          </>
        ) : (
          <span
            className={cn(
              "min-w-0 truncate text-xs",
              onScreen ? "ai-shimmer ai-shimmer-timeline" : "text-muted-foreground",
            )}
          >
            {statusLabel}
          </span>
        )}
      </div>
      {showsOutput && (
        <div
          id={bodyId}
          ref={bodyRef}
          data-testid="subagent-output"
          data-expanded={expanded ? "true" : "false"}
          className={cn(
            WORK_DETAIL,
            "relative py-0.5 text-xs leading-relaxed text-foreground/90",
            !expanded && "max-h-44 overflow-hidden",
          )}
        >
          {detail.text ? (
            <Markdown className="chat-markdown">{detail.text}</Markdown>
          ) : (
            <span className="text-muted-foreground">{subagentEmptyBody(entry.state)}</span>
          )}
        </div>
      )}
      {detail.notices.map((notice) => (
        <p
          key={notice}
          data-testid="agent-notice"
          className={cn(WORK_DETAIL, "flex items-start gap-1.5 text-[0.6875rem] leading-snug text-muted-foreground")}
        >
          <Info aria-hidden className="mt-px size-3 shrink-0 text-amber-500" />
          <span className="min-w-0">{notice}</span>
        </p>
      ))}
      {((showsOutput && overflows) || openSession) && (
        <div className={cn(WORK_DETAIL, "flex items-center gap-1")}>
          {showsOutput && overflows && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-expanded={expanded}
              aria-controls={bodyId}
              className="text-muted-foreground"
              onClick={(event) => {
                holdChatAnchor(event.currentTarget);
                setExpanded((value) => !value);
              }}
            >
              {expanded ? t(($) => $.common.actions.showLess) : t(($) => $.common.actions.showMore)}
            </Button>
          )}
          {openSession && (
            <Button type="button" variant="ghost" size="xs" className="ml-auto" onClick={openSession}>
              {t(($) => $.ai.chat.subagent.openTask)}
              <ChevronRight aria-hidden />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
