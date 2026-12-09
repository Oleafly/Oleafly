import { MessageCircleMore, Pencil, Trash2, X } from "lucide-react";
import { type KeyboardEvent, type ReactElement, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RenameField } from "@/components/ai/header/RenameField";
import { type AgentConversationRef, conversationKey, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { useAcpCatalog } from "@/components/ai/use-agent-targets";
import { Button } from "@/components/ui/button";
import { EmptyState, LoadingState } from "@/components/ui/empty";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ModalShell } from "@/components/ui/modal-shell";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeading } from "@/components/ui/section-heading";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useNow } from "@/hooks/use-now";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import type { AcpAgentStatus } from "@/lib/acp";
import { cn } from "@/lib/utils";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { AgentImportPanel } from "./AgentImportPanel";
import {
  groupHistory, historyDetail, historyGroupLabel, historyTime, historyTitle, type HistoryEntry,
} from "./conversation-history";
import { discardConversationTree, useConversationTreeMode } from "@/components/ai/trees/conversation-tree";
import { DeleteConversationDialog } from "./DeleteConversationDialog";
import { type HistorySources, useConversationHistory } from "./use-conversation-history";

interface HistoryFilter {
  readonly builtin?: { readonly owner?: string };
  readonly acp?: { readonly surface: string };
}

export interface ConversationHistoryDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly projectId: string | null;
  readonly current: AgentConversationRef | null;
  readonly filter?: HistoryFilter;
  readonly onOpen?: (ref: AgentConversationRef) => void;
  readonly onDeleteChat?: (chatId: string) => void;
  readonly importAgent?: AcpAgentStatus;
}

const OPEN_ATTRIBUTE = "data-history-open";
const ROW_ACTIONS =
  "absolute right-1.5 top-1 flex items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 motion-reduce:transition-none [@media(pointer:coarse)]:opacity-100";
const ROW_TIME =
  "min-w-13 shrink-0 text-right text-xs tabular-nums text-muted-foreground group-hover/row:invisible group-focus-within/row:invisible [@media(pointer:coarse)]:invisible";

function rowButtons(list: HTMLElement | null): HTMLButtonElement[] {
  return [...(list?.querySelectorAll<HTMLButtonElement>(`[${OPEN_ATTRIBUTE}]`) ?? [])];
}

function HistoryRow({
  entry,
  now,
  current,
  active,
  running,
  renaming,
  agentName,
  onOpen,
  onRenameStart,
  onRenameEnd,
  onDelete,
  onKeyDown,
  onFocus,
}: Readonly<{
  entry: HistoryEntry;
  now: number;
  current: boolean;
  active: boolean;
  running: boolean;
  renaming: boolean;
  agentName: (agentId: string) => string;
  onOpen: () => void;
  onRenameStart: () => void;
  onRenameEnd: (title: string | null, byKey: boolean) => void;
  onDelete: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onFocus: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const titleId = useId();
  const detailId = useId();
  const timeId = useId();
  const title = historyTitle(entry);
  const icon = (
    <MessageCircleMore aria-hidden className={cn("mt-0.5 size-4 shrink-0", current ? "text-primary" : "text-muted-foreground")} />
  );
  return (
    <li
      data-kind={entry.kind}
      data-testid="history-row"
      className={cn("group/row relative rounded-md", current && "bg-accent")}
    >
      {renaming ? (
        <div className="flex items-start gap-2 px-2 py-1.5">
          {icon}
          <RenameField initial={title} className="flex-1" onDone={(next, end) => onRenameEnd(next, end === "key")} />
        </div>
      ) : (
        <>
          <button
            type="button"
            {...{ [OPEN_ATTRIBUTE]: entry.key }}
            tabIndex={active ? 0 : -1}
            aria-current={current ? "true" : undefined}
            aria-labelledby={titleId}
            aria-describedby={`${detailId} ${timeId}`}
            aria-keyshortcuts="F2 Delete"
            onClick={onOpen}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-accent/60 focus-visible:bg-focus focus-visible:text-focus-foreground motion-reduce:transition-none"
          >
            {icon}
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-baseline gap-2">
                <span id={titleId} className="min-w-0 flex-1 truncate text-sm font-medium">
                  {title}
                </span>
                <time id={timeId} dateTime={new Date(entry.updatedAt).toISOString()} className={ROW_TIME}>
                  {historyTime(entry.updatedAt, now)}
                </time>
              </span>
              <span id={detailId} className="block truncate text-xs text-muted-foreground">
                {historyDetail(entry, agentName)}
              </span>
            </span>
          </button>
          <div className={ROW_ACTIONS}>
            <TooltipIconButton
              label={t(($) => $.common.actions.rename)}
              aria-describedby={titleId}
              tone="muted"
              tabIndex={active ? 0 : -1}
              className="size-6 [&_svg]:size-3.5"
              onClick={onRenameStart}
              onKeyDown={onKeyDown}
              onFocus={onFocus}
            >
              <Pencil />
            </TooltipIconButton>
            <TooltipIconButton
              label={t(($) => $.ai.history.deleteAriaLabel, { title })}
              tooltip={running ? t(($) => $.ai.acp.history.deleteRunning) : undefined}
              tone="muted"
              disabled={running}
              tabIndex={active ? 0 : -1}
              className="size-6 hover:text-destructive [&_svg]:size-3.5"
              onClick={onDelete}
              onKeyDown={onKeyDown}
              onFocus={onFocus}
            >
              <Trash2 />
            </TooltipIconButton>
          </div>
        </>
      )}
    </li>
  );
}

export function ConversationHistoryDialog({
  open,
  onOpenChange,
  projectId,
  current,
  filter,
  onOpen,
  onDeleteChat,
  importAgent,
}: ConversationHistoryDialogProps): ReactElement {
  const { t } = useTranslation(["common", "ai"]);
  const titleId = useId();
  const tabbed = filter === undefined;
  const owner = filter?.builtin?.owner;
  const builtinShown = projectId !== null && (tabbed || filter?.builtin !== undefined);
  const surface = projectId === null ? null : tabbed ? projectId : (filter?.acp?.surface ?? null);
  const sources = useMemo<HistorySources>(
    () => ({
      projectId: projectId ?? "",
      builtin: builtinShown ? (owner === undefined ? {} : { owner }) : null,
      acp: surface === null ? null : { surface },
    }),
    [builtinShown, owner, projectId, surface],
  );
  const [query, setQuery] = useState("");
  const catalog = useAcpCatalog(open && surface !== null);
  const storeCatalog = useAcpSessionsStore((state) => state.catalog);
  const agents = catalog.data ?? storeCatalog;
  const agentName = useCallback(
    (agentId: string) => agents.find((agent) => agent.definition.id === agentId)?.definition.name ?? agentId,
    [agents],
  );
  const history = useConversationHistory(open, sources, query, agentName);
  const now = useNow(60_000);
  const groups = useMemo(() => groupHistory(history.entries, now), [history.entries, now]);
  const listRef = useScrollTopOnChange<HTMLDivElement>(query.trim());
  const searchRef = useRef<HTMLInputElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<HistoryEntry | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const refocus = useRef<{ key: string; index: number } | null>(null);
  const currentKey = current ? conversationKey(current) : null;
  const { entries } = history;
  const rovingKey = entries.some((entry) => entry.key === activeKey)
    ? activeKey
    : (entries.find((entry) => entry.key === currentKey) ?? entries[0])?.key ?? null;

  useEffect(() => {
    if (open) return;
    refocus.current = null;
    setQuery("");
    setRenaming(null);
    setDeleting(null);
    setActiveKey(null);
  }, [open]);

  useEffect(() => {
    const pending = refocus.current;
    if (!pending || entries.some((entry) => entry.key === pending.key)) return;
    refocus.current = null;
    const buttons = rowButtons(listRef.current);
    (buttons[Math.min(pending.index, buttons.length - 1)] ?? searchRef.current)?.focus();
  }, [entries, listRef]);

  const close = () => onOpenChange(false);

  const openEntry = (entry: HistoryEntry) => {
    close();
    if (onOpen) onOpen(entry.ref);
    else useAgentTabs.getState().showConversation(projectId, entry.ref);
  };

  const askDelete = (entry: HistoryEntry) => {
    if (history.isRunning(entry)) return;
    const index = rowButtons(listRef.current).findIndex((button) => button.getAttribute(OPEN_ATTRIBUTE) === entry.key);
    refocus.current = { key: entry.key, index: Math.max(0, index) };
    setDeleting(entry);
  };

  const confirmDelete = async (fromAgent: boolean) => {
    const entry = deleting;
    setDeleting(null);
    if (!entry) return;
    if (entry.kind === "builtin") {
      if (onDeleteChat) onDeleteChat(entry.chat.id);
      else history.deleteChat(entry.chat.id);
    } else if (!(await history.deleteSession(entry.session, fromAgent))) {
      refocus.current = null;
      return;
    }
    if (tabbed) useAgentTabs.getState().forgetConversation(projectId, entry.ref);
    if (projectId) void discardConversationTree(projectId, entry.ref);
  };
  const deletingTree = useConversationTreeMode(projectId, deleting?.ref ?? null);

  const endRename = (entry: HistoryEntry, title: string | null, byKey: boolean) => {
    setRenaming(null);
    const next = title?.trim() ?? "";
    if (next && next !== historyTitle(entry)) history.rename(entry, next);
    if (!byKey) return;
    requestAnimationFrame(() => {
      rowButtons(listRef.current)
        .find((button) => button.getAttribute(OPEN_ATTRIBUTE) === entry.key)
        ?.focus({ preventScroll: true });
    });
  };

  const onRowKeyDown = (entry: HistoryEntry, event: KeyboardEvent<HTMLButtonElement>) => {
    const buttons = rowButtons(listRef.current);
    const index = buttons.findIndex((button) => button.getAttribute(OPEN_ATTRIBUTE) === entry.key);
    const move = (to: HTMLElement | null | undefined) => {
      event.preventDefault();
      to?.focus();
    };
    if (event.key === "ArrowDown") move(buttons[Math.min(index + 1, buttons.length - 1)]);
    else if (event.key === "ArrowUp") move(index <= 0 ? searchRef.current : buttons[index - 1]);
    else if (event.key === "Home") move(buttons[0]);
    else if (event.key === "End") move(buttons.at(-1));
    else if (event.key === "F2") {
      event.preventDefault();
      setRenaming(entry.key);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      askDelete(entry);
    }
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown") return;
    const first = rowButtons(listRef.current)[0];
    if (!first) return;
    event.preventDefault();
    first.focus();
  };

  const searching = query.trim() !== "";
  const importing = tabbed && projectId !== null && importAgent?.runtime?.sessionList ? importAgent : null;
  const footer = history.error || history.skipped > 0 || importing;

  let body: ReactElement;
  if (entries.length === 0 && history.loading) {
    body = <LoadingState size="compact" label={t(($) => $.common.state.loading)} className="justify-center py-10" />;
  } else if (entries.length === 0) {
    body = (
      <EmptyState
        size="compact"
        className="py-10"
        icon={<MessageCircleMore aria-hidden className="size-6 text-muted-foreground" />}
        title={searching ? t(($) => $.ai.history.emptySearch) : t(($) => $.ai.history.emptyProject)}
      />
    );
  } else {
    body = (
      <>
        {groups.map((group) => (
          <section key={group.id} aria-labelledby={`${titleId}-${group.id}`} className="pb-1">
            <SectionHeading id={`${titleId}-${group.id}`} className="px-2 pb-1 pt-2">
              {historyGroupLabel(group.id)}
            </SectionHeading>
            <ul className="space-y-0.5">
              {group.entries.map((entry) => (
                <HistoryRow
                  key={entry.key}
                  entry={entry}
                  now={now}
                  current={entry.key === currentKey}
                  active={entry.key === rovingKey}
                  running={history.isRunning(entry)}
                  renaming={renaming === entry.key}
                  agentName={agentName}
                  onOpen={() => openEntry(entry)}
                  onRenameStart={() => setRenaming(entry.key)}
                  onRenameEnd={(title, byKey) => endRename(entry, title, byKey)}
                  onDelete={() => askDelete(entry)}
                  onKeyDown={(event) => onRowKeyDown(entry, event)}
                  onFocus={() => setActiveKey(entry.key)}
                />
              ))}
            </ul>
          </section>
        ))}
        {history.hasMore ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-1 w-full"
            disabled={history.loading}
            onClick={history.loadMore}
          >
            {t(($) => $.ai.acp.history.loadMore)}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <>
      <ModalShell
        open={open}
        onClose={close}
        closeLabel={t(($) => $.common.actions.close)}
        portal
        animated
        width="lg"
        labelledBy={titleId}
        testId="history-dialog"
        className="flex h-[min(32rem,80vh)] flex-col"
      >
        <div className="flex shrink-0 items-center gap-2 px-4 pb-3 pt-4">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-base font-semibold">
            {t(($) => $.ai.history.title)}
          </h2>
          <TooltipIconButton label={t(($) => $.common.actions.close)} tone="muted" onClick={close}>
            <X />
          </TooltipIconButton>
        </div>
        <div className="shrink-0 px-4 pb-2">
          <SearchField
            value={query}
            onChange={setQuery}
            label={t(($) => $.ai.history.searchLabel)}
            placeholder={t(($) => $.ai.history.searchPlaceholder)}
            clearLabel={t(($) => $.common.actions.clear)}
            clearOnEscape
            initialFocus
            inputRef={searchRef}
            onKeyDown={onSearchKeyDown}
          />
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {body}
        </div>
        {footer ? (
          <div className="shrink-0 space-y-2 border-t px-4 py-3">
            {history.error ? <InlineAlert size="sm">{history.error}</InlineAlert> : null}
            {history.skipped > 0 ? (
              <output data-testid="chat-history-skipped" className="block text-xs text-muted-foreground">
                {t(($) => $.ai.history.skipped, { count: history.skipped })}
              </output>
            ) : null}
            {importing ? (
              <AgentImportPanel
                projectId={sources.projectId}
                agent={importing}
                onError={history.setError}
                onImported={history.reload}
              />
            ) : null}
          </div>
        ) : null}
      </ModalShell>
      <DeleteConversationDialog
        open={open && deleting !== null}
        agent={deleting?.kind === "acp" && deleting.session.capabilities.delete ? agentName(deleting.session.agentId) : null}
        tree={deletingTree}
        onCancel={() => {
          refocus.current = null;
          setDeleting(null);
        }}
        onConfirm={(fromAgent) => void confirmDelete(fromAgent)}
      />
    </>
  );
}
