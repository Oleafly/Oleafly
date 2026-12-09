import { ChevronDown, ChevronUp, Eye, MessagesSquare, Sparkles, SquareTerminal, type LucideIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import type { AssistantHeaderModel, HeaderAction } from "@/components/ai/assistant-contracts";
import type { AssistantLayoutParts, AssistantScopeLayout } from "@/components/ai/assistant-scope";
import { composerSurface } from "@/components/ai/composer/composer-input";
import { ConversationCrumb } from "@/components/ai/header/ConversationCrumb";
import { HeaderActions } from "@/components/ai/header/HeaderActions";
import {
  AttachedNoticeStack,
  NoticeBannerLane,
  type AttachedNoticeItem,
  type NoticeBannerItem,
} from "@/components/ui/attached-notice";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { AssistantRuntime } from "@/store/assistant-runtime";
import { useSettingsStore } from "@/store/settings";
import { CollapsePromptButton } from "./AgentPrompt";

export interface NoteDockUi {
  readonly noteId: string;
  readonly viewOnly: boolean;
  readonly notices: readonly AttachedNoticeItem[];
  readonly collapse: () => void;
  readonly useCli?: () => void;
  readonly onStatus: (working: boolean, stop: () => void, label?: string, logo?: ReactNode) => void;
}

export const NoteDockContext = createContext<NoteDockUi | null>(null);

const NO_NOTICES: readonly AttachedNoticeItem[] = [];
const NO_BANNERS: readonly NoticeBannerItem[] = [];
const CARD_ACTIONS: Readonly<Record<AssistantRuntime, readonly string[]>> = {
  "built-in": ["history", "new-chat", "tools"],
  acp: ["history", "new-conversation", "agent-setup", "usage-report"],
};

const NEW_CONVERSATION: readonly string[] = ["new-chat", "new-conversation"];

function cardActions(header: AssistantHeaderModel, runtime: AssistantRuntime): HeaderAction[] {
  return CARD_ACTIONS[runtime].flatMap((id) => header.actions.find((action) => action.id === id) ?? []);
}

function leadActions(parts: AssistantLayoutParts): HeaderAction[] {
  const actions = parts.header.actions;
  const history = parts.chatCount > 0 ? actions.filter((action) => action.id === "history") : [];
  const open = parts.header.menu.length > 0;
  const fresh = open ? actions.filter((action) => NEW_CONVERSATION.includes(action.id)) : [];
  return [...history, ...fresh];
}

function LeadActions({ actions }: Readonly<{ actions: readonly HeaderAction[] }>) {
  return (
    <div data-note-dock-actions className="mb-1.5 flex flex-wrap justify-end gap-1">
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <Button
            key={action.id}
            type="button"
            variant="ghost"
            size="xs"
            disabled={action.disabled}
            data-testid={action.testId}
            data-tour={action.dataTour}
            onClick={action.onSelect}
            className="text-muted-foreground"
          >
            <Icon aria-hidden />
            {action.label}
          </Button>
        );
      })}
    </div>
  );
}

function openAiSettings(): void {
  useSettingsStore.getState().openSettingsAt("ai");
}

function DockBar({
  icon: Icon,
  onCollapse,
  children,
}: Readonly<{ icon: LucideIcon; onCollapse: () => void; children: ReactNode }>) {
  return (
    <div
      className={cn(
        "relative z-[1] flex min-h-12 items-center gap-2.5 rounded-composer border py-2 pl-4 pr-2 text-sm text-muted-foreground shadow-xs dark:shadow-none",
        composerSurface("raised"),
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      {children}
      <CollapsePromptButton onCollapse={onCollapse} />
    </div>
  );
}

function ReadOnlyBar({ ui }: Readonly<{ ui: NoteDockUi }>) {
  const { t } = useTranslation(["notes", "ai"]);
  if (ui.viewOnly) {
    return (
      <DockBar icon={Eye} onCollapse={ui.collapse}>
        <p data-note-assistant-view-only className="min-w-0 flex-1">
          {t(($) => $.notes.assistant.viewOnly)}
        </p>
      </DockBar>
    );
  }
  return (
    <DockBar icon={Sparkles} onCollapse={ui.collapse}>
      <p className="min-w-0 flex-1">{t(($) => $.ai.provider.connectTitle)}</p>
      {ui.useCli && (
        <Button type="button" variant="outline" size="xs" onClick={ui.useCli}>
          <SquareTerminal aria-hidden />
          {t(($) => $.ai.provider.useCliAgent)}
        </Button>
      )}
      <Button type="button" size="xs" onClick={openAiSettings}>
        {t(($) => $.notes.assistant.connectProvider)}
      </Button>
    </DockBar>
  );
}

interface FoldControl {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly thread: string;
  readonly onFold: (event: MouseEvent<HTMLButtonElement>) => void;
}

function CardHeader({ parts, fold }: Readonly<{ parts: AssistantLayoutParts; fold: FoldControl }>) {
  const { t } = useTranslation(["notes"]);
  const header = parts.header;
  const actions = useMemo(() => cardActions(header, parts.runtime), [header, parts.runtime]);
  return (
    <div className="flex h-8 min-w-0 shrink-0 items-center gap-1 pl-2 pr-1">
      <ConversationCrumb header={header} className="min-w-0 shrink" />
      <HeaderActions actions={actions} />
      <Tooltip label={t(($) => $.notes.assistant.foldConversation)}>
        <Button
          ref={fold.buttonRef}
          type="button"
          variant="ghost"
          size="xs"
          aria-label={t(($) => $.notes.assistant.foldConversation)}
          aria-expanded
          aria-controls={fold.thread}
          onClick={fold.onFold}
          className="size-6 shrink-0 p-0 text-muted-foreground"
        >
          <ChevronDown aria-hidden />
        </Button>
      </Tooltip>
    </div>
  );
}

export function NoteDock({ parts }: Readonly<{ parts: AssistantLayoutParts }>) {
  const { t } = useTranslation(["notes"]);
  const ui = useContext(NoteDockContext);
  const threadId = useId();
  const [open, setOpen] = useState(true);
  const foldRef = useRef<HTMLButtonElement>(null);
  const showRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const { working, stop, hasMessages, agentLabel, agentLogo } = parts;
  const onStatus = ui?.onStatus;
  useEffect(() => {
    onStatus?.(working, stop, agentLabel, agentLogo);
  }, [agentLabel, agentLogo, onStatus, stop, working]);
  useEffect(() => {
    if (!working) return;
    refocus.current = showRef.current !== null && showRef.current === document.activeElement;
    setOpen(true);
  }, [working]);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (open ? foldRef : showRef).current?.focus();
  }, [open]);
  const toggle = (next: boolean) => (event: MouseEvent<HTMLButtonElement>) => {
    refocus.current = event.currentTarget === document.activeElement;
    setOpen(next);
  };
  const lead = hasMessages ? [] : leadActions(parts);
  const folded = hasMessages && !open;
  const threadShown = hasMessages && open;
  const banners = parts.banners ?? NO_BANNERS;
  const notices = useMemo(
    () => [...(ui?.notices ?? NO_NOTICES), ...(parts.notices ?? NO_NOTICES)],
    [parts.notices, ui?.notices],
  );
  const barred = ui !== null && (ui.viewOnly || Boolean(parts.setup));
  return (
    <div data-note-dock data-runtime={parts.runtime} className="flex min-h-0 flex-col gap-2">
      {hasMessages && (
        <section
          hidden={folded}
          aria-label={t(($) => $.notes.assistant.conversation)}
          className="relative flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card shadow-sm"
        >
          <CardHeader parts={parts} fold={{ buttonRef: foldRef, thread: threadId, onFold: toggle(false) }} />
          <div
            id={threadId}
            ref={parts.scrollRef}
            onScroll={parts.onScroll}
            data-note-thread
            className="max-h-[45vh] min-h-0 overflow-y-auto overscroll-contain border-t px-3 py-3"
          >
            {threadShown && <NoticeBannerLane items={banners} className="mt-0 mb-3" />}
            {parts.timeline}
            {threadShown && parts.queue}
            {threadShown && parts.status}
          </div>
          {parts.scrollToEnd}
        </section>
      )}
      {folded && (
        <Button
          ref={showRef}
          type="button"
          variant="ghost"
          onClick={toggle(true)}
          aria-expanded={false}
          aria-controls={threadId}
          className="h-auto w-full justify-start rounded-xl border bg-card px-3 py-2 text-xs font-normal text-muted-foreground shadow-sm [&_svg]:size-3.5"
        >
          <MessagesSquare aria-hidden />
          <span className="min-w-0 flex-1 truncate text-left">{t(($) => $.notes.assistant.showConversation)}</span>
          {working && <Spinner size="xs" />}
          <ChevronUp aria-hidden />
        </Button>
      )}
      <div className="shrink-0">
        {lead.length > 0 && <LeadActions actions={lead} />}
        {!threadShown && <NoticeBannerLane items={banners} className="mt-0 mb-2" />}
        {!threadShown && parts.queue}
        {!threadShown && parts.status}
        {parts.stack}
        {notices.length > 0 && <AttachedNoticeStack items={notices} placement="attached" />}
        {barred ? <ReadOnlyBar ui={ui} /> : parts.composer}
      </div>
      {parts.dialogs}
      {parts.header.host}
    </div>
  );
}

export const NOTE_LAYOUT: AssistantScopeLayout = {
  render: (parts) => <NoteDock parts={parts} />,
};
