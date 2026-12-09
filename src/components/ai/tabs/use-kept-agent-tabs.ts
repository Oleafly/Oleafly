import { keptViews, promoteShown } from "@oleafly/workspace/retention";
import { useEffect, useState } from "react";
import { agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import { agentTabStatus, useAgentTabs, useAgentTabStatus } from "./agent-tabs";

export const KEPT_HIDDEN_AGENT_TABS = 2;

const NONE: readonly string[] = [];

export function agentTabBusy(tabId: string): boolean {
  return (
    agentTabStatus(useAgentTabStatus.getState(), tabId).running ||
    agentTabChrome(useAgentTabChrome.getState(), tabId)?.working === true
  );
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function useKeptAgentTabs(
  ids: readonly string[],
  onScreen: readonly string[],
  holds: (id: string) => boolean,
  pinned: string | null = null,
): readonly string[] {
  const [recent, setRecent] = useState<readonly string[]>(NONE);
  const [layers, setLayers] = useState<readonly string[]>(NONE);
  const known: Record<string, true> = {};
  for (const id of ids) known[id] = true;
  const shown = [...new Set([...onScreen, pinned])].filter((id): id is string => id !== null && known[id] === true);
  const promoted = promoteShown(recent, shown, known);
  const kept = keptViews(promoted, new Set(shown), KEPT_HIDDEN_AGENT_TABS, (id) => !holds(id));
  const mounted = promoted.filter((id) => kept.has(id));
  if (!same(mounted, recent)) setRecent(mounted);
  const stable = [...layers.filter((id) => kept.has(id)), ...mounted.filter((id) => !layers.includes(id))];
  if (!same(stable, layers)) setLayers(stable);
  return stable;
}

export function useAssistantRan(projectId: string | null): boolean {
  const [ranFor, setRanFor] = useState<string | null>(null);
  useEffect(() => {
    if (projectId === null || ranFor === projectId) return;
    const check = () => {
      if (useAgentTabs.getState().tabs(projectId).some((tab) => agentTabBusy(tab.id))) setRanFor(projectId);
    };
    check();
    const stops = [useAgentTabChrome.subscribe(check), useAgentTabStatus.subscribe(check)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [projectId, ranFor]);
  return projectId !== null && ranFor === projectId;
}
