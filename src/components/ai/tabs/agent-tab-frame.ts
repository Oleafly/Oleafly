import { createContext, type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import type { AssistantHeaderModel } from "@/components/ai/assistant-contracts";

export type AgentTabBarData = Readonly<Record<`data-${string}`, string | undefined>>;

export interface AgentTabChrome {
  readonly header: AssistantHeaderModel;
  readonly logo: ReactNode;
  readonly working: boolean;
  readonly barData?: AgentTabBarData;
}

interface PublishedChrome extends AgentTabChrome {
  readonly owner: object;
}

interface AgentTabChromeState {
  byTab: Readonly<Record<string, PublishedChrome>>;
}

export const useAgentTabChrome = create<AgentTabChromeState>()(() => ({ byTab: {} }));

export function agentTabChrome(state: AgentTabChromeState, tabId: string): AgentTabChrome | null {
  return state.byTab[tabId] ?? null;
}

function publish(tabId: string, chrome: PublishedChrome): void {
  const current = useAgentTabChrome.getState().byTab[tabId];
  if (
    current &&
    current.owner === chrome.owner &&
    current.header === chrome.header &&
    current.logo === chrome.logo &&
    current.working === chrome.working &&
    current.barData === chrome.barData
  ) {
    return;
  }
  useAgentTabChrome.setState((state) => ({ byTab: { ...state.byTab, [tabId]: chrome } }));
}

function withdraw(tabId: string, owner: object): void {
  if (useAgentTabChrome.getState().byTab[tabId]?.owner !== owner) return;
  useAgentTabChrome.setState((state) => {
    const { [tabId]: _gone, ...rest } = state.byTab;
    return { byTab: rest };
  });
}

interface AgentTabFrame {
  readonly tabId: string;
  readonly shown: boolean;
}

export const AgentTabFrameContext = createContext<AgentTabFrame | null>(null);

export function useAgentTabFrame(): AgentTabFrame | null {
  return useContext(AgentTabFrameContext);
}

let composerFocusFor: string | null = null;

export function focusAgentTabComposer(tabId: string): void {
  composerFocusFor = tabId;
}

export function takeAgentTabComposerFocus(tabId: string): boolean {
  if (composerFocusFor !== tabId) return false;
  composerFocusFor = null;
  return true;
}

const stoppers = new Map<string, { owner: object; stop: () => void }>();

export function stopAgentTab(tabId: string): void {
  stoppers.get(tabId)?.stop();
}

export function usePublishedAgentTabChrome(tabId: string | null, chrome: AgentTabChrome, stop: () => void): void {
  const owner = useRef({}).current;
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const { header, logo, working, barData } = chrome;
  useLayoutEffect(() => {
    if (tabId === null) return;
    publish(tabId, { header, logo, working, barData, owner });
  }, [tabId, header, logo, working, barData, owner]);
  useLayoutEffect(() => {
    if (tabId === null) return;
    stoppers.set(tabId, { owner, stop: () => stopRef.current() });
    return () => {
      withdraw(tabId, owner);
      if (stoppers.get(tabId)?.owner === owner) stoppers.delete(tabId);
    };
  }, [tabId, owner]);
}
