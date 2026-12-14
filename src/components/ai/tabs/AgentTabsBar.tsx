import { FIRST_GROUP } from "@oleafly/workspace/groups";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { TabIndicator } from "@/components/ui/tab-indicator";
import { Bot, Plus, X } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  memo,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { AgentLogo } from "@/components/ai/acp/AgentLogo";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import { HeaderActionsMenu } from "@/components/ai/header/HeaderActions";
import type { RenameEnd } from "@/components/ai/header/RenameField";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { movedItem, type StripDock, useStripReorder } from "@/components/layout/strip-reorder";
import { SidebarCollapseToggle } from "@/components/layout/WorkspaceControls";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { TONES } from "@/components/ui/tones";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { newTabTree, settleNewTabTree } from "@/components/ai/trees/tab-trees";
import { useOverflowing } from "@/hooks/use-overflowing";
import { SIDEWAYS_FADE, type SidewaysScrollActive, useSidewaysScroll } from "@/hooks/use-sideways-scroll";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import {
  type AgentTabChrome,
  agentTabChrome,
  focusAgentTabComposer,
  stopAgentTab,
  useAgentTabChrome,
} from "./agent-tab-frame";
import { agentTabDrafts } from "./agent-tab-keys";
import { type AgentTab, agentTabStatus, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { agentTabBusy } from "./use-kept-agent-tabs";

const RenameField = lazy(
  () => import("@/components/ai/header/RenameField").then((module) => ({ default: module.RenameField })),
  { warm: true },
);
const AgentTabMenu = lazy(() => import("./AgentTabMenu").then((module) => ({ default: module.AgentTabMenu })), {
  warm: true,
});

const MIDDLE_BUTTON = 1;
const NEW_CHAT_ACTIONS: ReadonlySet<string> = new Set(["new-chat", "new-conversation"]);

const ACTIVE_TAB: SidewaysScrollActive = { selector: "[data-active-tab]", attribute: "data-active-tab" };
const NO_ACTIONS: readonly HeaderAction[] = [];

function barActions(actions: readonly HeaderAction[] | undefined): readonly HeaderAction[] {
  return actions?.filter((action) => !NEW_CHAT_ACTIONS.has(action.id)) ?? NO_ACTIONS;
}

function tabTone(dragging: boolean, active: boolean): string {
  if (dragging) return "bg-accent text-foreground";
  return active ? "text-foreground hover:bg-accent/60" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground";
}

export function openNewAgentTab(projectId: string | null, groupId?: string): void {
  const tabs = useAgentTabs.getState();
  if (groupId) tabs.focusGroup(projectId, groupId);
  const tab = tabs.openTab(projectId, { tree: newTabTree(projectId) });
  settleNewTabTree(projectId, tab.id);
  focusAgentTabComposer(tab.id);
}

export function agentTabDomId(tabId: string): string {
  return `agent-tab-${tabId}`;
}

export function agentTabPanelId(tabId: string): string {
  return `agent-tab-panel-${tabId}`;
}

function hasDraft(tab: AgentTab): boolean {
  return agentTabDrafts(tab).some(
    ([, { text, attachments, context }]) => text.trim() !== "" || attachments.length > 0 || context.length > 0,
  );
}

function TabIcon({ tab, chrome, running }: Readonly<{ tab: AgentTab; chrome: AgentTabChrome | null; running: boolean }>) {
  const { t } = useTranslation(["ai"]);
  const providerId = useAgentTabStatus((state) => agentTabStatus(state, tab.id).providerId);
  if (running) {
    return (
      <>
        <Spinner size="sm" aria-hidden className="text-muted-foreground" />
        <span className="sr-only">{t(($) => $.ai.tabs.running)}</span>
      </>
    );
  }
  let logo: ReactNode = null;
  if (tab.conversation !== null || chrome?.header.title) {
    if (chrome?.logo) logo = chrome.logo;
    else if (tab.runtime === "acp" && tab.agentId) logo = <AgentLogo agentId={tab.agentId} size={14} />;
    else if (providerId) logo = <ProviderLogo providerId={providerId} size={14} />;
  }
  return (
    <span aria-hidden className="flex size-3.5 shrink-0 items-center justify-center [&>*]:max-h-3.5 [&>*]:max-w-3.5">
      {logo ?? <Bot className="size-3.5" />}
    </span>
  );
}

interface AgentTabPillProps {
  tab: AgentTab;
  active: boolean;
  dragging: boolean;
  editing: boolean;
  menuOpen: boolean;
  reorderItem: ReturnType<typeof useStripReorder>["item"];
  onActivate: (tab: AgentTab) => void;
  onKeyNav: (event: ReactKeyboardEvent<HTMLButtonElement>, tab: AgentTab) => void;
  onClose: (tab: AgentTab) => void;
  onRename: (tab: AgentTab) => void;
  onRenamed: (tab: AgentTab, title: string | null, end: RenameEnd) => void;
  onMenu: (tab: AgentTab, open: boolean) => void;
}

const AgentTabPill = memo(function AgentTabPill({
  tab,
  active,
  dragging,
  editing,
  menuOpen,
  reorderItem,
  onActivate,
  onKeyNav,
  onClose,
  onRename,
  onRenamed,
  onMenu,
}: Readonly<AgentTabPillProps>) {
  const { t } = useTranslation(["common", "ai"]);
  const chrome = useAgentTabChrome((state) => agentTabChrome(state, tab.id));
  const status = useAgentTabStatus((state) => agentTabStatus(state, tab.id));
  const running = status.running || chrome?.working === true;
  const title = chrome ? chrome.header.title : tab.title;
  const label = title || t(($) => $.ai.tabs.untitled);
  const canRename = Boolean(chrome?.header.onRename);
  const [text, cut] = useOverflowing<HTMLSpanElement>(label, !editing);
  const tooltip = chrome?.header.titleTooltip;

  const onAuxClick = (event: ReactMouseEvent) => {
    if (event.button !== MIDDLE_BUTTON) return;
    event.preventDefault();
    onClose(tab);
  };

  return (
    <DropdownMenu open={menuOpen} onOpenChange={(open) => onMenu(tab, open)}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the tab button inside is the control, and this wrapper only takes drags, middle clicks and right clicks */}
      <div
        {...reorderItem(tab.id)}
        data-active-tab={active ? "" : undefined}
        onContextMenu={(event) => {
          event.preventDefault();
          onMenu(tab, true);
        }}
        onMouseDown={(event) => {
          if (event.button === MIDDLE_BUTTON) event.preventDefault();
        }}
        onAuxClick={onAuxClick}
        className={cn(
          "group/tab relative flex h-7 min-w-32 max-w-48 shrink-0 items-center rounded-md text-xs transition-colors",
          tabTone(dragging, active),
        )}
      >
        <DropdownMenuTrigger asChild>
          <span aria-hidden tabIndex={-1} className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        {editing ? (
          <Suspense fallback={null}>
            <RenameField
              initial={title ?? ""}
              className="h-6 w-40 rounded-md text-xs"
              onDone={(value, end) => onRenamed(tab, value, end)}
            />
          </Suspense>
        ) : (
          <button
            type="button"
            role="tab"
            id={agentTabDomId(tab.id)}
            aria-selected={active}
            aria-controls={agentTabPanelId(tab.id)}
            tabIndex={active ? 0 : -1}
            data-testid="agent-tab"
            onClick={() => onActivate(tab)}
            onDoubleClick={() => {
              if (canRename) onRename(tab);
            }}
            onKeyDown={(event) => onKeyNav(event, tab)}
            className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md pl-2.5 pr-1 focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <TabIcon tab={tab} chrome={chrome} running={running} />
            <Tooltip label={tooltip ?? label} suppressed={!cut && tooltip === undefined} className="min-w-0 flex-1">
              <span ref={text} className="block min-w-0 truncate text-left">
                {label}
              </span>
            </Tooltip>
            {status.approval ? (
              <span data-testid="agent-tab-approval" className="flex shrink-0 items-center">
                <span aria-hidden className={cn("size-1.5 rounded-full", TONES.amber.dot)} />
                <span className="sr-only">{t(($) => $.ai.approvalRow.waiting)}</span>
              </span>
            ) : null}
          </button>
        )}
        <button
          type="button"
          tabIndex={-1}
          aria-label={t(($) => $.ai.tabs.close, { title: label })}
          data-testid="agent-tab-close"
          onClick={(event) => {
            event.stopPropagation();
            onClose(tab);
          }}
          className={cn(
            "mr-1 flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-opacity hover:bg-foreground/10 hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
            active || editing ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100 pointer-coarse:opacity-100",
          )}
        >
          <X aria-hidden className="size-3" />
        </button>
      </div>
      {menuOpen ? (
        <Suspense fallback={null}>
          <AgentTabMenu
            tab={tab}
            menu={chrome?.header.menu ?? []}
            onRename={canRename ? () => onRename(tab) : null}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (!editing) document.getElementById(agentTabDomId(tab.id))?.focus({ preventScroll: true });
            }}
            onClose={() => onClose(tab)}
          />
        </Suspense>
      ) : null}
    </DropdownMenu>
  );
});

export function AgentTabsBar({
  projectId,
  groupId,
  tabs,
  activeId,
  sidebarToggle,
  actionsTab = activeId,
  dock,
  onHold,
}: Readonly<{
  projectId: string | null;
  groupId?: string;
  tabs: readonly AgentTab[];
  activeId: string;
  sidebarToggle: boolean;
  actionsTab?: string | null;
  dock?: () => StripDock | null;
  onHold?: (tabId: string | null) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const paneBar = usePaneBar();
  const chrome = useAgentTabChrome((state) => (actionsTab === null ? null : agentTabChrome(state, actionsTab)));
  const [editing, setEditing] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [closing, setClosing] = useState<AgentTab | null>(null);
  const [stopsRun, setStopsRun] = useState(false);
  const ids = useMemo(() => tabs.map((tab) => tab.id), [tabs]);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const holding = editing ?? menuFor;
  useEffect(() => onHold?.(holding), [holding, onHold]);

  const reorder = useStripReorder(
    ids,
    (next) => {
      const move = movedItem(idsRef.current, next);
      if (move) useAgentTabs.getState().moveTab(projectId, move.id, move.to);
    },
    dock,
  );
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const stripRef = reorder.strip.ref;
  const attachStrip = useCallback(
    (node: HTMLDivElement | null) => {
      stripRef.current = node;
      setStrip(node);
    },
    [stripRef],
  );
  useSidewaysScroll(strip, ACTIVE_TAB);

  const focusTab = useCallback((id: string) => {
    requestAnimationFrame(() => document.getElementById(agentTabDomId(id))?.focus({ preventScroll: true }));
  }, []);
  const activate = useCallback(
    (tab: AgentTab) => useAgentTabs.getState().activateTab(projectId, tab.id),
    [projectId],
  );
  const closeNow = useCallback(
    (tab: AgentTab) => {
      const order = idsRef.current;
      const index = order.indexOf(tab.id);
      const next = tab.id === activeRef.current ? (order[index + 1] ?? order[index - 1]) : activeRef.current;
      useAgentTabs.getState().closeTab(projectId, tab.id);
      focusTab(next ?? useAgentTabs.getState().activeTabId(projectId));
    },
    [focusTab, projectId],
  );
  const close = useCallback(
    (tab: AgentTab) => {
      const busy = agentTabBusy(tab.id);
      if (!busy && !hasDraft(tab)) {
        closeNow(tab);
        return;
      }
      setStopsRun(busy);
      setClosing(tab);
    },
    [closeNow],
  );
  const startRename = useCallback((tab: AgentTab) => {
    setMenuFor(null);
    setEditing(tab.id);
  }, []);
  const finishRename = useCallback(
    (tab: AgentTab, value: string | null, end: RenameEnd) => {
      setEditing(null);
      const next = value?.trim() ?? "";
      const header = agentTabChrome(useAgentTabChrome.getState(), tab.id)?.header;
      if (next && next !== (header?.title ?? "")) header?.onRename?.(next);
      if (end === "key") focusTab(tab.id);
    },
    [focusTab],
  );
  const toggleMenu = useCallback((tab: AgentTab, open: boolean) => setMenuFor(open ? tab.id : null), []);
  const keyNav = useCallback(
    (event: ReactKeyboardEvent<HTMLButtonElement>, tab: AgentTab) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      const order = idsRef.current;
      const index = order.indexOf(tab.id);
      let next: string | undefined;
      if (event.key === "ArrowRight") next = order[(index + 1) % order.length];
      else if (event.key === "ArrowLeft") next = order[(index - 1 + order.length) % order.length];
      else if (event.key === "Home") next = order[0];
      else if (event.key === "End") next = order.at(-1);
      else if (event.key === "Delete") {
        event.preventDefault();
        close(tab);
        return;
      } else if (event.key === "F2") {
        event.preventDefault();
        if (agentTabChrome(useAgentTabChrome.getState(), tab.id)?.header.onRename) startRename(tab);
        return;
      }
      if (next === undefined) return;
      event.preventDefault();
      useAgentTabs.getState().activateTab(projectId, next);
      focusTab(next);
    },
    [close, focusTab, projectId, startRename],
  );

  const actions = useMemo(() => barActions(chrome?.header.actions), [chrome]);
  const newTab = () => openNewAgentTab(projectId, groupId);

  return (
    <>
    <div
      {...paneBar}
      {...chrome?.barData}
      data-dock-strip={groupId ?? FIRST_GROUP}
      data-testid="agent-tabs-bar"
      className={cn("flex h-9 shrink-0 flex-nowrap items-center gap-1 px-1.5", PANE_BAR_CLASS)}
    >
      {sidebarToggle ? <SidebarCollapseToggle /> : null}
      <div
        {...reorder.strip}
        ref={attachStrip}
        role="tablist"
        aria-label={t(($) => $.ai.tabs.list)}
        aria-orientation="horizontal"
        className={cn("relative isolate flex min-w-0 shrink items-center gap-1 self-stretch overflow-x-auto no-scrollbar", SIDEWAYS_FADE)}
      >
        <SlidingHighlight column chosen="[data-active-tab]">
          <TabIndicator className="bottom-0 left-0 right-0 w-auto translate-x-0" />
        </SlidingHighlight>
        {tabs.map((tab) => (
          <AgentTabPill
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            dragging={reorder.dragging === tab.id}
            editing={editing === tab.id}
            menuOpen={menuFor === tab.id}
            reorderItem={reorder.item}
            onActivate={activate}
            onKeyNav={keyNav}
            onClose={close}
            onRename={startRename}
            onRenamed={finishRename}
            onMenu={toggleMenu}
          />
        ))}
        {reorder.indicator}
      </div>
      <TooltipIconButton
        label={t(($) => $.ai.tabs.newTab)}
        tone="muted"
        data-testid="agent-tab-new"
        onClick={newTab}
        className="shrink-0"
      >
        <Plus />
      </TooltipIconButton>
      <HeaderActionsMenu actions={actions} />
    </div>
      <ConfirmationDialog
        open={closing !== null}
        destructive
        title={stopsRun ? t(($) => $.ai.tabs.closeRunning.title) : t(($) => $.ai.tabs.closeDraft.title)}
        description={stopsRun ? t(($) => $.ai.tabs.closeRunning.description) : t(($) => $.ai.tabs.closeDraft.description)}
        confirmLabel={stopsRun ? t(($) => $.ai.tabs.closeRunning.confirm) : t(($) => $.ai.tabs.closeTab)}
        onConfirm={() => {
          const tab = closing;
          setClosing(null);
          if (!tab) return;
          if (agentTabBusy(tab.id)) stopAgentTab(tab.id);
          closeNow(tab);
        }}
        onCancel={() => setClosing(null)}
      />
    </>
  );
}
