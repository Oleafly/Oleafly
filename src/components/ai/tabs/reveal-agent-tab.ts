import { revealAssistant } from "@/features/assistant-handoff";
import { coversProject, projectCovered } from "@/lib/project-covered";
import { exitZenMode } from "@/lib/zen-mode";
import { useHomeViewStore } from "@/store/home-view";
import { useSettingsStore } from "@/store/settings";
import { useZenStore } from "@/store/zen";
import { agentTabChrome, focusAgentTabComposer, useAgentTabChrome } from "./agent-tab-frame";
import { useAgentTabs } from "./agent-tabs";
import { openNewAgentTab } from "./AgentTabsBar";

export function useAssistantShown(): boolean {
  const floating = useSettingsStore((state) => state.chatFloating);
  const open = useSettingsStore((state) => state.assistantOpen);
  const zen = useZenStore((state) => state.active);
  const covered = useHomeViewStore((state) => coversProject(state.page));
  return floating ? !zen : open && !covered;
}

export function revealWorkspaceAssistant(): void {
  if (useSettingsStore.getState().chatFloating) exitZenMode();
  else if (projectCovered()) useHomeViewStore.getState().goTo("library");
  revealAssistant();
}

export function revealAgentTab(projectId: string | null, tabId: string): void {
  const tabs = useAgentTabs.getState();
  const tab = tabs.tabs(projectId).find((entry) => entry.id === tabId);
  if (!tab) return;
  tabs.activateTab(projectId, tabId);
  if (!tab.split) tabs.updateTab(projectId, tabId, { view: "chat" });
  revealWorkspaceAssistant();
}

const ACTION_FRAMES = 60;

export function startAgentChat(projectId: string | null): void {
  const tabs = useAgentTabs.getState();
  const active = tabs.tabs(projectId).find((tab) => tab.id === tabs.activeTabId(projectId));
  if (active?.conversation === null) focusAgentTabComposer(active.id);
  else openNewAgentTab(projectId);
  revealWorkspaceAssistant();
}

export function runAgentTabAction(projectId: string | null, actionId: string): void {
  revealWorkspaceAssistant();
  let frames = 0;
  const attempt = () => {
    const tabId = useAgentTabs.getState().activeTabId(projectId);
    const action = agentTabChrome(useAgentTabChrome.getState(), tabId)?.header.actions.find((entry) => entry.id === actionId);
    if (action) {
      if (!action.disabled) action.onSelect();
      return;
    }
    frames += 1;
    if (frames < ACTION_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}
