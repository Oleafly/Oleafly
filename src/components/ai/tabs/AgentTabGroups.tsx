import { dockGesture } from "@oleafly/workspace/dock";
import type { Rect } from "@oleafly/workspace/geometry";
import { GroupFrame } from "@oleafly/workspace/GroupFrame";
import { cornerGroup } from "@oleafly/workspace/corners";
import { groupOfView, type DropTarget } from "@oleafly/workspace/layout";
import {
  activateTab,
  addTab,
  closeTab,
  focusedTab,
  focusGroup,
  moveTab,
  parseTabGroups,
  reconcileTabGroups,
  reorderTab,
  resizeGroups,
  soleGroup,
  tabGroups,
  tabsInOrder,
  type TabGroups,
} from "@oleafly/workspace/tab-groups";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { StripDock } from "@/components/layout/strip-reorder";
import { groupMinimum } from "@/components/layout/tab-group-room";
import { type AgentTab, type AgentTabGroupEngine, type AgentTabLayout, changeAgentTabs, installAgentTabGroups } from "./agent-tabs";
import { AgentTabsBar, agentTabDomId } from "./AgentTabsBar";

function arrangement(layout: AgentTabLayout): TabGroups {
  return layout.groups ?? tabGroups(layout.tabs.map((tab) => tab.id), layout.activeId);
}

function settle(layout: AgentTabLayout, groups: TabGroups, tabs: readonly AgentTab[] = layout.tabs): AgentTabLayout {
  if (groups === layout.groups && tabs === layout.tabs) return layout;
  const byId = new Map(tabs.map((tab) => [tab.id, tab]));
  const sole = soleGroup(groups);
  const ordered = (sole ? sole.views : tabsInOrder(groups)).flatMap((id) => byId.get(id) ?? []);
  if (ordered.length === 0) return layout;
  const activeId = (sole ? sole.active : focusedTab(groups)) ?? ordered[0].id;
  return { tabs: ordered, activeId, groups: sole ? null : groups };
}

const engine: AgentTabGroupEngine = {
  adopt(layout) {
    const base: AgentTabLayout = { tabs: layout.tabs, activeId: layout.activeId, groups: null };
    const parsed = parseTabGroups(layout.parked);
    if (!parsed) return base;
    return settle(base, reconcileTabGroups(parsed, layout.tabs.map((tab) => tab.id), layout.activeId));
  },
  open: (layout, tab) => settle(layout, addTab(arrangement(layout), tab.id), [...layout.tabs, tab]),
  close: (layout, id) => settle(layout, closeTab(arrangement(layout), id), layout.tabs.filter((tab) => tab.id !== id)),
  activate: (layout, id) => settle(layout, activateTab(arrangement(layout), id)),
  move: (layout, id, toIndex) => settle(layout, reorderTab(arrangement(layout), id, toIndex)),
  prune: (layout, rest) =>
    settle(layout, reconcileTabGroups(arrangement(layout), rest.map((tab) => tab.id), null), rest),
  focus: (layout, groupId) => settle(layout, focusGroup(arrangement(layout), groupId)),
};

installAgentTabGroups(engine);

export function dockAgentTab(projectId: string | null, tabId: string, target: DropTarget): void {
  changeAgentTabs(projectId, (layout) => settle(layout, moveTab(arrangement(layout), tabId, target)));
}

export function splitAgentTab(projectId: string | null, tabId: string, zone: "right" | "bottom"): void {
  changeAgentTabs(projectId, (layout) => {
    const groups = arrangement(layout);
    const owner = groupOfView(groups.layout, tabId);
    return owner ? settle(layout, moveTab(groups, tabId, { groupId: owner.id, zone })) : layout;
  });
  requestAnimationFrame(() => document.getElementById(agentTabDomId(tabId))?.focus({ preventScroll: true }));
}

function resizeAgentTabGroups(projectId: string | null, splitId: string, weights: number[]): void {
  changeAgentTabs(projectId, (layout) => (layout.groups ? settle(layout, resizeGroups(layout.groups, splitId, weights)) : layout));
}

export function agentTabDock(root: HTMLElement, projectId: string | null, show: (indicator: Rect | null) => void): StripDock {
  return {
    start: (id) => dockGesture(root, id, { minimum: groupMinimum(), show, land: (target) => dockAgentTab(projectId, id, target) }),
  };
}

export interface AgentTabGroupsProps {
  projectId: string | null;
  tabs: readonly AgentTab[];
  groups: TabGroups;
  sidebarToggle: boolean;
  dock: () => StripDock | null;
  onRects: (rects: Readonly<Record<string, Rect>>) => void;
  onHold: (tabId: string | null) => void;
}

export function AgentTabGroups({ projectId, tabs, groups, sidebarToggle, dock, onRects, onHold }: Readonly<AgentTabGroupsProps>) {
  const { t } = useTranslation(["ai"]);
  const byId = useMemo(() => new Map(tabs.map((tab) => [tab.id, tab])), [tabs]);
  const { root } = groups.layout;
  const left = cornerGroup(root, "left");
  const right = cornerGroup(root, "right");
  const focused = focusedTab(groups);
  return (
    <GroupFrame
      root={root}
      minimum={groupMinimum()}
      resizeLabel={t(($) => $.ai.tabs.resizeGroups)}
      onResize={(splitId, weights) => resizeAgentTabGroups(projectId, splitId, weights)}
      onRects={onRects}
      renderStrip={(group) => (
        <AgentTabsBar
          projectId={projectId}
          groupId={group.id}
          tabs={group.views.flatMap((id) => byId.get(id) ?? [])}
          activeId={group.active ?? ""}
          sidebarToggle={sidebarToggle && group.id === left}
          actionsTab={group.id === right ? focused : null}
          dock={dock}
          onHold={onHold}
        />
      )}
    />
  );
}
