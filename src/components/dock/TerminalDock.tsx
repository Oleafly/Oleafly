import { useTranslation } from "react-i18next";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { announce } from "@/components/ui/announcer";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useElementColumns } from "@/hooks/use-element-columns";
import { useAppTheme } from "@/lib/theme";
import { registerProjectLeaveGuard } from "@/lib/project-leave-guards";
import { createTerminalFocusTracker, type TerminalFocusTracker } from "@/lib/terminal-focus";
import { closeTerminalTabs, confirmStopTerminals, forgetConfirmedLeave } from "@/lib/terminal-lifecycle";
import { termKill, termList, type TerminalExit } from "@/lib/terminal-ipc";
import { projectTerminalStarted } from "@/lib/terminal-open";
import { terminalSessionFor } from "@/lib/terminal-sessions";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { useFilesStore } from "@/store/files";
import { useTerminalsStore, type TerminalTab } from "@/store/terminals";
import { RestrictedTerminalBadge } from "@/components/open-folder/TrustRequiredNotice";
import { useFolderAccessStore } from "@/store/folder-access";
import { TerminalActions } from "./TerminalActions";
import {
  TerminalBellDot,
  TerminalList,
  TerminalRowMenu,
  TerminalSwatch,
  TerminalTabButton,
  renameOnF2,
  useGroupLabel,
  useTitleEditor,
} from "./TerminalList";
import { TerminalPane } from "./TerminalPane";
import { TerminalPrompts } from "./TerminalPrompts";
import {
  groupOf,
  listOrder,
  terminalPaneId,
  useTerminalGroups,
  useTerminalGroupsStore,
  type TerminalGroup,
  type TerminalSplit,
} from "./terminal-groups";
import {
  adoptionOrder,
  closeProjectTerminals,
  readTerminalLayout,
  restoredGroups,
  writeTerminalLayout,
} from "./terminal-layout";
import { useResolvedTerminalTheme } from "./terminal-theme";
import { terminalExitMessage, terminalLabel, terminalTooltip } from "./terminal-titles";

let mountedDocks = 0;

const LIST_HALF_REM = 18;
const TERMINAL_INPUT = ".xterm-helper-textarea";
const COLUMNS = ["grid-cols-1", "grid-cols-2", "grid-cols-3", "grid-cols-4"] as const;
const ROWS = ["grid-rows-1", "grid-rows-2", "grid-rows-3", "grid-rows-4"] as const;
const COLUMN_STARTS = ["col-start-1", "col-start-2", "col-start-3", "col-start-4"] as const;
const ROW_STARTS = ["row-start-1", "row-start-2", "row-start-3", "row-start-4"] as const;

function focusUntilBlur(element: HTMLElement): void {
  if (!element.hasAttribute("tabindex")) {
    element.tabIndex = -1;
    element.addEventListener("blur", () => element.removeAttribute("tabindex"), { once: true });
  }
  element.focus({ preventScroll: true });
}

function gridClass(direction: TerminalSplit, count: number): string {
  const tracks = Math.min(Math.max(count, 1), COLUMNS.length) - 1;
  return direction === "stacked" ? cn("grid-cols-1", ROWS[tracks]) : cn("grid-rows-1", COLUMNS[tracks]);
}

function slotClass(direction: TerminalSplit, index: number, count: number, active: boolean): string {
  const stacked = direction === "stacked";
  const placement = stacked ? cn("col-start-1", ROW_STARTS[index]) : cn("row-start-1", COLUMN_STARTS[index]);
  if (count < 2) return placement;
  return cn(
    placement,
    "border-t-2",
    active ? "border-t-primary/60" : "border-t-transparent",
    stacked && index < count - 1 && "border-b border-b-border",
    !stacked && index > 0 && "border-l border-l-border",
  );
}

function TerminalSwitcher({
  tab,
  tabs,
  groups,
  activeId,
}: Readonly<{ tab: TerminalTab; tabs: readonly TerminalTab[]; groups: readonly TerminalGroup[]; activeId: string | null }>) {
  const { t } = useTranslation(["workspace"]);
  const label = useGroupLabel();
  const titleId = useId();
  const byId = new Map(tabs.map((item) => [item.id, item]));
  const rang = tabs.some((item) => item.bell && item.id !== activeId);
  return (
    <DropdownMenu>
      <Tooltip label={terminalTooltip(tab)} side="bottom" className="min-w-0">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t(($) => $.workspace.terminal.switcher)}
            aria-describedby={titleId}
            data-testid="dock-terminal-switcher"
            className="flex min-w-0 items-center gap-1.5 rounded-sm px-1 text-xs text-foreground transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground data-[state=open]:bg-accent"
          >
            <TerminalSwatch color={tab.color} />
            <span id={titleId} className="truncate">
              {terminalLabel(tab)}
            </span>
            {rang && <TerminalBellDot />}
            <ChevronDown aria-hidden className="size-3 shrink-0" />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" className="w-56" data-testid="dock-terminal-switcher-menu">
        {groups.map((group) => (
          <DropdownMenuGroup key={group.id}>
            {group.terminalIds.length > 1 && <DropdownMenuLabel>{label(group)}</DropdownMenuLabel>}
            {group.terminalIds.map((id) => {
              const item = byId.get(id);
              if (!item) return null;
              return (
                <DropdownMenuCheckboxItem
                  key={id}
                  checked={id === activeId}
                  onSelect={() => useTerminalsStore.getState().activateTerminal(id)}
                >
                  <span className="truncate">{terminalLabel(item)}</span>
                </DropdownMenuCheckboxItem>
              );
            })}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TerminalTitle({
  tabs,
  groups,
  activeId,
}: Readonly<{ tabs: readonly TerminalTab[]; groups: readonly TerminalGroup[]; activeId: string | null }>) {
  const { t } = useTranslation(["workspace"]);
  const tab = tabs.find((item) => item.id === activeId) ?? tabs[0];
  const editor = useTitleEditor(tab);
  const holder = useRef<HTMLDivElement | null>(null);
  if (!tab) return null;
  if (editor.input) return <div className="flex min-w-0 max-w-[50%] flex-1">{editor.input}</div>;
  const holderClass = "flex min-w-0 max-w-[50%] items-center";
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {tabs.length > 1 ? (
          <div ref={holder} className={holderClass}>
            <TerminalSwitcher tab={tab} tabs={tabs} groups={groups} activeId={activeId} />
          </div>
        ) : (
          <div
            ref={holder}
            role="tablist"
            aria-label={t(($) => $.workspace.terminal.tabs)}
            data-testid="dock-terminal-tabs"
            className={holderClass}
          >
            <TerminalTabButton
              tab={tab}
              active
              tabbable
              onKeyDown={(event) => renameOnF2(event, editor.start)}
              onDoubleClick={editor.start}
              className="px-1 text-xs text-foreground"
            >
              <TerminalSwatch color={tab.color} />
              <span className="truncate">{terminalLabel(tab)}</span>
            </TerminalTabButton>
          </div>
        )}
      </ContextMenuTrigger>
      <TerminalRowMenu
        tab={tab}
        position={listOrder(groups).indexOf(tab.id)}
        count={tabs.length}
        onRename={editor.start}
        focusBack={() => holder.current?.querySelector<HTMLElement>("button")?.focus()}
      />
    </ContextMenu>
  );
}

export function TerminalDock({
  projectId,
  visible = true,
}: Readonly<{
  projectId: string;
  visible?: boolean;
}>) {
  const { t } = useTranslation(["workspace"]);
  const storeProjectId = useTerminalsStore((state) => state.projectId);
  const tabs = useTerminalsStore((state) => state.tabs);
  const activeId = useTerminalsStore((state) => state.activeId);
  const adopting = useTerminalsStore((state) => state.adopting);
  const groups = useTerminalGroups();
  const terminalBackground = useResolvedTerminalTheme(useAppTheme()).background;
  const ready = storeProjectId === projectId;
  const empty = tabs.length === 0;
  const [sessions, setSessions] = useState<Readonly<Record<string, number>>>({});
  const dockRef = useRef<HTMLDivElement | null>(null);
  const focusTrackerRef = useRef<TerminalFocusTracker | null>(null);
  const paneBar = usePaneBar();
  const wide = useElementColumns(dockRef, LIST_HALF_REM, 0, 2) > 1;
  const listMode = ready && wide && tabs.length > 1;
  const activeGroup = groupOf(groups, activeId);
  const direction = activeGroup?.direction ?? "sideBySide";
  const shownCount = activeGroup?.terminalIds.length ?? 1;

  useLayoutEffect(() => {
    mountedDocks += 1;
    useTerminalsStore.getState().setProject(projectId, readTerminalLayout(projectId) !== null);
    return () => {
      mountedDocks -= 1;
      queueMicrotask(() => {
        if (mountedDocks === 0 && useTerminalsStore.getState().projectId === projectId) {
          useTerminalsStore.getState().setProject(null);
        }
      });
    };
  }, [projectId]);

  useEffect(
    () => () => {
      if (useFilesStore.getState().projectId === null) void closeProjectTerminals(projectId);
    },
    [projectId],
  );

  useEffect(() => {
    if (!ready || !adopting) return;
    let cancelled = false;
    const layout = readTerminalLayout(projectId);
    void projectTerminalStarted(projectId)
      .then(() => termList(projectId))
      .catch(() => [])
      .then((sessions) => {
        if (cancelled) return;
        useTerminalsStore.getState().adoptTerminals(projectId, adoptionOrder(sessions, layout), layout?.active ?? null);
        useTerminalGroupsStore.setState({ groups: restoredGroups(useTerminalsStore.getState().tabs, layout) });
      });
    return () => {
      cancelled = true;
    };
  }, [adopting, projectId, ready]);

  useEffect(() => {
    if (ready && !adopting) writeTerminalLayout(projectId, tabs, groups, activeId);
  }, [activeId, adopting, groups, projectId, ready, tabs]);

  useEffect(() => {
    if (!visible || !ready || !empty || adopting) return;
    const state = useTerminalsStore.getState();
    if (state.projectId === projectId && state.tabs.length === 0) state.addTerminal();
  }, [adopting, empty, projectId, ready, visible]);

  useEffect(() => {
    if (visible && activeId) useTerminalsStore.getState().clearTerminalBell(activeId);
  }, [activeId, visible]);

  useEffect(() => {
    const tracker = createTerminalFocusTracker(() => dockRef.current);
    focusTrackerRef.current = tracker;
    return () => {
      tracker.dispose();
      if (focusTrackerRef.current === tracker) focusTrackerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (visible) return;
    const tracker = focusTrackerRef.current;
    if (tracker?.focusWasInDock()) tracker.restore();
  }, [visible]);

  useEffect(() => {
    const unregister = registerProjectLeaveGuard((leave) =>
      leave.projectId === projectId && leave.reason === "close"
        ? confirmStopTerminals({ reason: "close-project", projectId })
        : Promise.resolve(true),
    );
    return () => {
      unregister();
      forgetConfirmedLeave(projectId);
    };
  }, [projectId]);

  const reopenTab = (id: string) => {
    useFolderAccessStore.getState().forgetTerminal(id);
    const adopted = useTerminalsStore.getState().tabs.find((tab) => tab.id === id)?.sessionId;
    const running = terminalSessionFor(id)?.sessionId ?? adopted;
    if (running) void termKill(projectId, running).catch(() => {});
    if (adopted) {
      useTerminalsStore.setState((state) => ({
        tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, sessionId: undefined } : tab)),
      }));
    }
    setSessions((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
  };
  const exited = (tab: TerminalTab, exit?: TerminalExit) => {
    announce(
      terminalExitMessage(tab.title, exit) ?? t(($) => $.workspace.terminal.exited, { title: tab.title }),
    );
    closeTerminalTabs([tab.id]);
  };
  const focusActivePane = () => {
    const dock = dockRef.current;
    if (!dock) return;
    const id = useTerminalsStore.getState().activeId;
    const pane = id ? dock.querySelector<HTMLElement>(`#${terminalPaneId(id)}`) : null;
    const input = pane?.querySelector<HTMLElement>(TERMINAL_INPUT);
    if (input) {
      input.focus();
      return;
    }
    focusUntilBlur(pane ?? dock);
    if (!pane) return;
    requestAnimationFrame(() => {
      if (document.activeElement === pane) pane.querySelector<HTMLElement>(TERMINAL_INPUT)?.focus();
    });
  };
  const badge = (
    <RestrictedTerminalBadge
      projectId={projectId}
      terminalId={ready ? activeId : null}
      onReopen={() => {
        if (activeId) reopenTab(activeId);
      }}
    />
  );

  return (
    <div
      ref={dockRef}
      data-terminal-dock=""
      className="flex h-full min-h-0 w-full flex-col"
      style={{ backgroundColor: terminalBackground }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: an empty target for Focus next part that passes focus straight on to the active terminal */}
      <span tabIndex={-1} data-pane-focus="" className="sr-only" onFocus={focusActivePane} />
      {!listMode && (
        <div
          {...paneBar}
          data-testid="dock-terminal-header"
          className={cn("flex h-8 shrink-0 items-center gap-1 px-1.5", PANE_BAR_CLASS)}
        >
          {ready && <TerminalTitle tabs={tabs} groups={groups} activeId={activeId} />}
          {ready ? <TerminalActions withClose lead={badge} /> : badge}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className={cn("relative grid min-h-0 min-w-0 flex-1 overflow-hidden", gridClass(direction, shownCount))}>
          {ready &&
            tabs.map((tab) => {
              const reopened = Boolean(sessions[tab.id]);
              const index = activeGroup?.terminalIds.indexOf(tab.id) ?? -1;
              const active = tab.id === activeId;
              return (
                <TerminalPane
                  key={`${tab.id}:${sessions[tab.id] ?? 0}`}
                  projectId={projectId}
                  tabId={tab.id}
                  sessionId={tab.sessionId}
                  slot={tab.index}
                  title={terminalLabel(tab)}
                  programTitle={tab.oscTitle}
                  visible={visible && index >= 0}
                  active={active}
                  slotClassName={index >= 0 ? slotClass(direction, index, shownCount, active) : undefined}
                  autoStart={tab.autoStart}
                  cwd={tab.cwd}
                  env={reopened ? undefined : tab.env}
                  launch={reopened ? undefined : tab.launch}
                  typed={tab.typed}
                  onTyped={(seq) => useTerminalsStore.getState().clearTyped(tab.id, seq)}
                  onExit={(exit) => exited(tab, exit)}
                  onRestart={() => reopenTab(tab.id)}
                  onActivate={() => useTerminalsStore.getState().activateTerminal(tab.id)}
                  onStarted={() => useFolderAccessStore.getState().noteTerminalStarted(projectId, tab.id)}
                  onBell={() => useTerminalsStore.getState().markTerminalBell(tab.id)}
                  onTitle={(title) => useTerminalsStore.getState().setTerminalOscTitle(tab.id, title)}
                  onActivity={(busy, program) =>
                    useTerminalsStore.getState().setTerminalActivity(tab.id, busy, program)
                  }
                />
              );
            })}
        </div>
        {listMode && <TerminalList groups={groups} activeId={activeId} paneBar={paneBar} badge={badge} />}
      </div>
      <TerminalPrompts />
    </div>
  );
}
