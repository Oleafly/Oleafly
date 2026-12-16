import { DragMark } from "@oleafly/workspace/DragMark";
import type { Rect } from "@oleafly/workspace/geometry";
import { FIRST_GROUP, groupHolding } from "@oleafly/workspace/groups";
import { hiddenViewClass } from "@oleafly/workspace/retention";
import { memo, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useSidebarTogglePane } from "@/components/layout/sidebar-toggle-pane";
import { usePruneAgentTabs, useChatTreeSync } from "@/components/ai/trees/use-chat-tree-sync";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import {
  type AgentTab,
  agentTabHeld,
  selectActiveAgentTabId,
  selectAgentTabGroups,
  selectAgentTabs,
  selectShownAgentTabIds,
  useAgentTabs,
  useAgentTabStatus,
} from "./agent-tabs";
import { AgentTabsBar, agentTabDomId, agentTabPanelId } from "./AgentTabsBar";
import { AgentTabView } from "./AgentTabView";
import { LazyAgentTabGroups, loadedAgentTabGroups } from "./load-agent-tab-groups";
import { useKeptAgentTabs } from "./use-kept-agent-tabs";

const NO_RECTS: Readonly<Record<string, Rect>> = {};

interface AgentTabLayerProps {
  tab: AgentTab;
  shown: boolean;
  primary: boolean;
  rect?: Rect | null;
  onFocusTab?: (tabId: string) => void;
}

const AgentTabLayer = memo(function AgentTabLayer({ tab, shown, primary, rect, onFocusTab }: Readonly<AgentTabLayerProps>) {
  const visible = shown && rect !== null;
  const focus = onFocusTab ? () => onFocusTab(tab.id) : undefined;
  return (
    <div
      role="tabpanel"
      id={agentTabPanelId(tab.id)}
      aria-labelledby={agentTabDomId(tab.id)}
      aria-hidden={visible ? undefined : true}
      inert={!visible}
      data-agent-tab-panel={tab.id}
      data-testid={visible && primary ? "research-assistant" : undefined}
      data-runtime={tab.runtime === "acp" ? "acp" : "built-in"}
      onPointerDownCapture={focus}
      onFocusCapture={focus}
      style={rect ?? undefined}
      className={cn("absolute min-h-0 min-w-0 flex-col", rect ? "pointer-events-auto" : "inset-0", visible ? "flex" : hiddenViewClass())}
    >
      <ErrorBoundary surface="AI assistant" resetKey={tab.id}>
        <AgentTabView tab={tab} shown={visible} />
      </ErrorBoundary>
    </div>
  );
});

function useHeldTabs(ids: readonly string[]): readonly string[] {
  const waiting = useAgentTabStatus(useShallow((state) => ids.filter((id) => agentTabHeld(state, id))));
  const working = useAgentTabChrome(useShallow((state) => ids.filter((id) => agentTabChrome(state, id)?.working)));
  return useMemo(() => [...new Set([...waiting, ...working])], [waiting, working]);
}

export function AgentTabsHost({ sidebarToggle = false }: Readonly<{ sidebarToggle?: boolean }>) {
  const projectId = useFilesStore((state) => state.projectId);
  const tabs = useAgentTabs(selectAgentTabs(projectId));
  const activeId = useAgentTabs(selectActiveAgentTabId(projectId));
  const groups = useAgentTabs(selectAgentTabGroups(projectId));
  const shown = useAgentTabs(selectShownAgentTabIds(projectId));
  const ids = useMemo(() => tabs.map((tab) => tab.id), [tabs]);
  const held = useHeldTabs(ids);
  const holds = useCallback((id: string) => held.includes(id), [held]);
  const [pinned, setPinned] = useState<string | null>(null);
  const layers = useKeptAgentTabs(ids, shown, holds, pinned);
  const togglePane = useSidebarTogglePane();
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0];
  const toggle = sidebarToggle && togglePane === "assistant";
  const hostRef = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState(NO_RECTS);
  const [landing, setLanding] = useState<Rect | null>(null);
  if (!groups && rects !== NO_RECTS) setRects(NO_RECTS);
  const dock = useCallback(() => {
    const root = hostRef.current;
    const module = loadedAgentTabGroups();
    return module && root ? module.agentTabDock(root, projectId, setLanding) : null;
  }, [projectId]);
  const focusTab = useCallback((tabId: string) => useAgentTabs.getState().activateTab(projectId, tabId), [projectId]);
  useChatTreeSync(projectId);
  usePruneAgentTabs(projectId);

  return (
    <div
      ref={hostRef}
      data-agent-tabs-host=""
      data-dock-host=""
      data-testid="agent-tabs-host"
      data-runtime={active.runtime === "acp" ? "acp" : "built-in"}
      className="relative flex h-full min-h-0 flex-col bg-background text-foreground"
    >
      {groups ? (
        <Suspense fallback={null}>
          <LazyAgentTabGroups
            projectId={projectId}
            tabs={tabs}
            groups={groups}
            sidebarToggle={toggle}
            dock={dock}
            onRects={setRects}
            onHold={setPinned}
          />
        </Suspense>
      ) : (
        <AgentTabsBar
          projectId={projectId}
          tabs={tabs}
          activeId={activeId}
          sidebarToggle={toggle}
          dock={tabs.length > 1 ? dock : undefined}
          onHold={setPinned}
        />
      )}
      <div
        data-dock-body={groups ? undefined : FIRST_GROUP}
        className={groups ? "pointer-events-none absolute inset-0" : "relative min-h-0 flex-1"}
      >
        {layers.map((id) => {
          const tab = tabs.find((entry) => entry.id === id);
          if (!tab) return null;
          const owner = groups ? (groupHolding(groups.layout.root, id) ?? "") : null;
          return (
            <AgentTabLayer
              key={id}
              tab={tab}
              shown={shown.includes(id)}
              primary={id === activeId}
              rect={owner === null ? undefined : (rects[owner] ?? null)}
              onFocusTab={groups ? focusTab : undefined}
            />
          );
        })}
      </div>
      {landing && <DragMark kind="landing" rect={landing} data-dock-landing="" />}
    </div>
  );
}
