import { memo, Suspense, useId, useMemo, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  Paperclip,
  Pencil,
  Quote,
  Redo2,
  RotateCcw,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { FewChips } from "@/components/ai/composer/FewChips";
import { RunNotice } from "@/components/ai/RunNotice";
import { messageInOrder } from "@/components/ai/work/message-order";
import { TurnWork } from "@/components/ai/work/TurnWork";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { INLINE_PILL_BLUE, INLINE_PILL_TEAL_BORDERED } from "@/components/ui/inline-token";
import { Markdown } from "@/components/ui/markdown";
import { PathChip } from "@/components/ui/path-chip";
import { usePathResolver } from "@/components/ui/path-resolver";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import type { ResearchChatActions } from "@/lib/chat-activity";
import { localizeMarkers, STOPPED_MARKER, type MarkerLabels } from "@/lib/chat-markers";
import { tokenizeComposer, type ComposerToken } from "@/lib/composer-tokens";
import { outsideCodeFences, useDisplayText } from "@/lib/display-path";
import { formatDateTime, formatTime } from "@/lib/intl";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { useOverflowing } from "@/hooks/use-overflowing";
import type { AgentTodo } from "@/store/agent-todos";
import type { AttachmentMeta, ChatMessage, TurnTiming } from "@/store/chats";

export type MessageAction = "regenerate" | "edit";

const FOOTER_BUTTON = "size-6 [&_svg]:size-3";
const FOLDED_BODY = "max-h-[3.1rem] overflow-hidden";
const BUBBLE_TOGGLE =
  "text-message-bubble-foreground hover:bg-message-bubble-foreground/15 hover:text-message-bubble-foreground focus-visible:bg-message-bubble-foreground focus-visible:text-message-bubble";
const HOVER_REVEAL =
  "opacity-0 transition-opacity duration-200 group-hover/message:opacity-100 group-focus-within/message:opacity-100 pointer-coarse:opacity-100 motion-reduce:transition-none";

const MessageAttachments = lazy(() => import("@/components/ai/MessageAttachments"));

interface MessageItemProps {
  msg: ChatMessage;
  live?: boolean;
  activity?: string | null;
  approvalWaiting?: boolean;
  approvalWaitingId?: string;
  turn?: TurnTiming;
  todos?: readonly AgentTodo[];
  latest?: boolean;
  assistantName?: string;
  actions?: ResearchChatActions;
  expansionScope?: string;
  regenerateKind?: "regenerate" | "retry";
  editable?: boolean;
  onMessageAction?: (action: MessageAction, messageId: string) => void;
}

function messageTimestamp(createdAt: number | undefined): Readonly<{ iso: string; label: string; full: string }> | null {
  if (createdAt === undefined) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return {
    iso: date.toISOString(),
    label: formatTime(date, { hour: "numeric", minute: "2-digit" }),
    full: formatDateTime(date, { dateStyle: "full", timeStyle: "short" }),
  };
}

function MessageTime({ createdAt }: Readonly<{ createdAt: number | undefined }>) {
  const stamp = messageTimestamp(createdAt);
  if (!stamp) return null;
  return (
    <Tooltip label={stamp.full} side="top">
      <time dateTime={stamp.iso}>{stamp.label}</time>
    </Tooltip>
  );
}

function SentChip({
  icon: Icon,
  label,
  testId,
  kind,
  className,
}: Readonly<{ icon: LucideIcon; label: string; testId?: string; kind?: string; className?: string }>) {
  return (
    <Badge
      variant="quiet"
      data-testid={testId}
      data-context-kind={kind}
      className={cn("max-w-full gap-1 font-normal text-muted-foreground", className)}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </Badge>
  );
}

function AttachmentNameChips({
  attachments,
  identity,
}: Readonly<{ attachments: readonly AttachmentMeta[]; identity: (attachment: AttachmentMeta) => string }>) {
  const occurrences = new Map<string, number>();
  return attachments.map((attachment) => {
    const id = identity(attachment);
    const occurrence = occurrences.get(id) ?? 0;
    occurrences.set(id, occurrence + 1);
    return <SentChip key={`${id}:${occurrence}`} icon={Paperclip} label={attachment.name} className="max-w-40" />;
  });
}

function MessageAttachmentRows({ attachments }: Readonly<{ attachments: readonly AttachmentMeta[] }>) {
  if (attachments.some((attachment) => attachment.sha256)) {
    return (
      <Suspense
        fallback={
          <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5">
            <AttachmentNameChips attachments={attachments} identity={(attachment) => attachment.sha256 ?? attachment.name} />
          </div>
        }
      >
        <div className="flex max-w-[80%] justify-end">
          <MessageAttachments attachments={attachments} />
        </div>
      </Suspense>
    );
  }
  if (attachments.length === 0) return null;
  return (
    <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5">
      <AttachmentNameChips
        attachments={attachments}
        identity={(attachment) => `${attachment.name}:${attachment.mediaType}`}
      />
    </div>
  );
}

function userTokens(msg: ChatMessage): readonly ComposerToken[] | null {
  const skillIds = msg.skillId ? [msg.skillId] : [];
  const mentions = msg.mentions ?? [];
  if (skillIds.length === 0 && mentions.length === 0) return null;
  const tokens = tokenizeComposer(msg.content, { skillIds, paths: mentions });
  return tokens.some((token) => token.kind !== "text") ? tokens : null;
}

function UserToken({ token, text }: Readonly<{ token: ComposerToken; text: string }>) {
  const resolver = usePathResolver();
  if (token.kind === "skill") {
    return (
      <span data-token="skill" className={INLINE_PILL_BLUE}>
        {text}
      </span>
    );
  }
  if (token.kind === "text") return <span data-token="text">{text}</span>;
  const target = resolver?.resolve(token.value) ?? null;
  if (target) {
    return (
      <span data-token="mention">
        <PathChip target={target} />
      </span>
    );
  }
  return (
    <span data-token="mention" className={INLINE_PILL_TEAL_BORDERED}>
      {text}
    </span>
  );
}

function UserBubble({ msg }: Readonly<{ msg: ChatMessage }>) {
  const { t } = useTranslation(["common", "ai"]);
  const tokens = userTokens(msg);
  const [expanded, setExpanded] = useState(false);
  const [bodyRef, long] = useOverflowing<HTMLDivElement>(msg.content, !expanded, "height");
  const bodyId = useId();
  const folded = long && !expanded;
  const body = cn("-mx-1.5 -my-0.5 px-1.5 py-0.5", !expanded && FOLDED_BODY);
  return (
    <div
      data-message-bubble
      data-select-all-scope
      className="min-w-0 max-w-[80%] select-text overflow-hidden rounded-2xl bg-message-bubble p-3 text-sm text-message-bubble-foreground"
    >
      <div id={bodyId} ref={bodyRef} data-message-body data-folded={folded ? "true" : undefined} className={body}>
        {tokens ? (
          <p dir="auto" className="whitespace-pre-wrap break-words leading-relaxed [unicode-bidi:plaintext]">
            {tokens.map((token) => (
              <UserToken key={`${token.kind}-${token.start}`} token={token} text={msg.content.slice(token.start, token.end)} />
            ))}
          </p>
        ) : (
          <Markdown className="chat-markdown">{msg.content}</Markdown>
        )}
      </div>
      {long && (
        <div className="mt-1.5 flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={expanded}
            aria-controls={bodyId}
            onClick={() => setExpanded((value) => !value)}
            className={BUBBLE_TOGGLE}
          >
            {expanded ? t(($) => $.common.actions.showLess) : t(($) => $.common.actions.showMore)}
          </Button>
        </div>
      )}
    </div>
  );
}

function withoutStoppedMarker(content: string): string {
  const trimmed = content.trimEnd();
  return trimmed.endsWith(STOPPED_MARKER) ? trimmed.slice(0, -STOPPED_MARKER.length).trimEnd() : content;
}

function CopyMessageButton({ text }: Readonly<{ text: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  const { copied, copy } = useCopyStatus();
  return (
    <TooltipIconButton
      label={t(($) => $.ai.chat.copyMessage)}
      tooltip={copied ? t(($) => $.common.actions.copied) : undefined}
      tone="muted"
      side="top"
      data-copied={copied ? "" : undefined}
      className={FOOTER_BUTTON}
      onClick={() => void copy(text)}
    >
      {copied ? <Check className="text-primary" /> : <Copy />}
    </TooltipIconButton>
  );
}

function MessageActionButton({
  label,
  icon: Icon,
  testId,
  onClick,
}: Readonly<{ label: string; icon: LucideIcon; testId: string; onClick: () => void }>) {
  return (
    <TooltipIconButton
      label={label}
      tone="muted"
      side="top"
      data-testid={testId}
      className={FOOTER_BUTTON}
      onClick={onClick}
    >
      <Icon />
    </TooltipIconButton>
  );
}

function MessageFooter({
  end = false,
  pinned,
  status,
  children,
}: Readonly<{ end?: boolean; pinned: boolean; status?: ReactNode; children: ReactNode }>) {
  return (
    <div
      data-message-footer
      data-reveal={pinned ? "always" : "hover"}
      className={cn(
        "flex h-6 min-w-0 max-w-full items-center gap-2 text-xs tabular-nums text-muted-foreground",
        end ? "justify-end pr-1" : "-mt-0.5 px-1",
      )}
    >
      {status}
      <div className={cn("flex min-w-0 items-center gap-2", !pinned && HOVER_REVEAL)}>{children}</div>
    </div>
  );
}

function MessageFailed() {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <p data-testid="message-failed" className="px-1 text-xs text-muted-foreground">
      {t(($) => $.ai.conversation.messageFailed)}
    </p>
  );
}

function UserMessage({
  msg,
  editable,
  onMessageAction,
}: Readonly<Pick<MessageItemProps, "msg" | "editable" | "onMessageAction">>) {
  const { t } = useTranslation(["common", "ai"]);
  const messageId = msg.id;
  const canEdit = Boolean(editable && messageId && onMessageAction);
  return (
    <>
      {msg.steered && (
        <span
          data-testid="steered-message-label"
          className="flex items-center gap-1 pr-1 text-xs text-muted-foreground"
        >
          <Redo2 aria-hidden className="size-3 shrink-0" />
          {t(($) => $.ai.chat.steered)}
        </span>
      )}
      {msg.attachments && <MessageAttachmentRows attachments={msg.attachments} />}
      {msg.context?.length ? (
        <div data-testid="user-context-chips" className="flex max-w-[80%] flex-wrap justify-end gap-1">
          <FewChips items={msg.context}>
            {(item) => <SentChip key={item.id} icon={Quote} label={item.label} testId="user-context-chip" kind={item.kind} />}
          </FewChips>
        </div>
      ) : null}
      {msg.skill ? (
        <SentChip icon={Sparkles} label={msg.skill.name} testId="user-skill-chip" className="max-w-[80%]" />
      ) : null}
      {msg.notices?.map((notice) => (
        <RunNotice key={notice} text={notice} />
      ))}
      {msg.content && <UserBubble msg={msg} />}
      {(msg.content || canEdit) && (
        <MessageFooter end pinned={false}>
          <MessageTime createdAt={msg.createdAt} />
          <div className="flex items-center gap-0.5">
            {canEdit && messageId && (
              <MessageActionButton
                label={t(($) => $.ai.messageActions.edit)}
                icon={Pencil}
                testId="message-action-edit"
                onClick={() => onMessageAction?.("edit", messageId)}
              />
            )}
            {msg.content && <CopyMessageButton text={msg.content} />}
          </div>
        </MessageFooter>
      )}
    </>
  );
}

function AssistantMessage({
  msg: message,
  live,
  activity,
  approvalWaiting,
  approvalWaitingId,
  turn,
  todos,
  latest,
  actions,
  expansionScope,
  regenerateKind,
  onMessageAction,
}: Readonly<Omit<MessageItemProps, "assistantName" | "editable">>) {
  const { t } = useTranslation(["common", "ai"]);
  const displayText = useDisplayText();
  const msg = useMemo(() => messageInOrder(message), [message]);
  const markerLabels: MarkerLabels = {
    stopped: t(($) => $.ai.conversation.stopped),
    stepLimit: t(($) => $.ai.conversation.stepLimit),
    tokenLimit: t(($) => $.ai.conversation.tokenLimit),
    outputLimit: t(($) => $.ai.conversation.outputLimit),
    errorsLeft: t(($) => $.ai.conversation.errorsLeft),
    repeated: t(($) => $.ai.conversation.repeated),
  };
  const stopped = turn?.status === "stopped";
  const answerText = localizeMarkers(stopped ? withoutStoppedMarker(msg.content) : msg.content, markerLabels);
  const written = [...(msg.interimText ?? []).map((run) => run.text), answerText].filter(Boolean).join("\n\n");
  const trailing = msg.answerBeforeTool !== undefined;
  const messageId = msg.id;
  const regenerate = !live && messageId && onMessageAction ? regenerateKind : undefined;
  const work = (segment: "all" | "beforeAnswer" | "afterAnswer") => (
    <TurnWork
      msg={msg}
      live={live === true}
      activity={activity}
      approvalWaiting={approvalWaiting}
      approvalWaitingId={approvalWaitingId}
      latest={latest}
      turn={turn}
      todos={todos}
      actions={actions}
      expansionScope={expansionScope}
      segment={segment}
    />
  );
  return (
    <>
      {work(trailing ? "beforeAnswer" : "all")}
      {msg.notices?.map((notice) => (
        <RunNotice key={notice} text={notice} />
      ))}
      {answerText && (
        <div data-select-all-scope className="min-w-0 select-text px-1 text-sm text-foreground/90">
          <Markdown className="chat-markdown" streaming={live} paths>
            {outsideCodeFences(answerText, displayText)}
          </Markdown>
        </div>
      )}
      {trailing && work("afterAnswer")}
      {!live && (answerText || regenerate || stopped) && (
        <MessageFooter
          pinned={trailing || regenerate === "retry"}
          status={
            stopped ? (
              <Badge
                variant="outline"
                size="sm"
                data-testid="message-status-badge"
                className="font-mono font-normal text-muted-foreground"
              >
                {t(($) => $.ai.chat.timeline.stoppedBadge)}
              </Badge>
            ) : null
          }
        >
          <div className="flex items-center gap-0.5">
            {written && <CopyMessageButton text={written} />}
            {regenerate && messageId && (
              <MessageActionButton
                label={
                  regenerate === "retry"
                    ? t(($) => $.ai.messageActions.retry)
                    : t(($) => $.ai.messageActions.regenerate)
                }
                icon={RotateCcw}
                testId="message-action-regenerate"
                onClick={() => onMessageAction?.("regenerate", messageId)}
              />
            )}
          </div>
          <MessageTime createdAt={msg.createdAt} />
        </MessageFooter>
      )}
    </>
  );
}

function MessageBody({ assistantName, editable, ...props }: Readonly<MessageItemProps>) {
  const { t } = useTranslation(["common", "ai"]);
  const user = props.msg.role === "user";
  return (
    <div className={cn("group/message flex min-w-0 flex-col", user ? "items-end gap-1" : "gap-2")}>
      <h3 className="sr-only">
        {user ? t(($) => $.ai.conversation.exportYou) : (assistantName ?? t(($) => $.ai.runtime.builtIn))}
      </h3>
      {user ? (
        <UserMessage msg={props.msg} editable={editable} onMessageAction={props.onMessageAction} />
      ) : (
        <AssistantMessage {...props} />
      )}
    </div>
  );
}

export const MessageItem = memo(function MessageItem(props: Readonly<MessageItemProps>) {
  return (
    <ErrorBoundary resetKey={props.msg} fallback={<MessageFailed />}>
      <MessageBody {...props} />
    </ErrorBoundary>
  );
});
