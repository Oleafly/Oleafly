import { create } from "zustand";
import { setAgentTabRuntime } from "@/components/ai/tabs/agent-tab-keys";
import { selectActiveAgentTab, useAgentTabs, type AgentTab } from "@/components/ai/tabs/agent-tabs";
import type { ComposerContextItem } from "@/lib/composer-context";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { i18n } from "@/i18n";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";

export function handoffRuntimeSwitchMessage(): string {
  return i18n.t(($) => $.core.assistant.handoffRuntimeSwitch);
}

export type HandoffTarget = "built-in" | "acp";
export type HandoffTab = Pick<AgentTab, "id" | "projectId">;

interface AgentHandoffState {
  pendingPrompt: string | null;
  autoSend: boolean;
  pendingImages: string[];
  pendingContext: readonly ComposerContextItem[];
  pendingChatId: string | null;
  target: HandoffTarget;
  tab: HandoffTab | null;
  handoff: (
    prompt: string,
    opts?: { autoSend?: boolean; images?: string[]; context?: readonly ComposerContextItem[]; chatId?: string },
  ) => void;
  consume: () => {
    prompt: string;
    autoSend: boolean;
    images: string[];
    context: readonly ComposerContextItem[];
    chatId: string | null;
  } | null;
  redirectToCli: () => void;
}

function builtInTab(projectId: string | null, chatId: string | null): AgentTab {
  const tabs = useAgentTabs.getState();
  const shown = chatId ? tabs.tabForConversation(projectId, { kind: "builtin", chatId }) : null;
  if (shown) return shown;
  const active = selectActiveAgentTab(projectId)(tabs);
  if (active.runtime === "builtin") return active;
  toast.infoUnique("assistant-handoff-runtime", handoffRuntimeSwitchMessage());
  const builtIn = [...tabs.tabs(projectId)].reverse().find((tab) => tab.runtime === "builtin");
  return builtIn ?? tabs.openTab(projectId, { runtime: "builtin" });
}

function handoffTab(projectId: string | null, cliAllowed: boolean, chatId: string | null): AgentTab {
  const active = selectActiveAgentTab(projectId)(useAgentTabs.getState());
  const tab = cliAllowed && active.runtime === "acp" ? active : builtInTab(projectId, chatId);
  useAgentTabs.getState().activateTab(projectId, tab.id);
  useAgentTabs.getState().updateTab(projectId, tab.id, { view: "chat" });
  return tab;
}

export const useAgentHandoffStore = create<AgentHandoffState>((set, get) => ({
  pendingPrompt: null,
  autoSend: false,
  pendingImages: [],
  pendingContext: [],
  pendingChatId: null,
  target: "built-in",
  tab: null,
  handoff: (prompt, opts) => {
    const images = opts?.images ?? [];
    const chatId = opts?.chatId ?? null;
    const tab = handoffTab(useFilesStore.getState().projectId, images.length === 0 && !chatId, chatId);
    set({
      pendingPrompt: prompt,
      autoSend: opts?.autoSend ?? true,
      pendingImages: images,
      pendingContext: opts?.context ?? [],
      pendingChatId: chatId,
      target: tab.runtime === "acp" ? "acp" : "built-in",
      tab: { id: tab.id, projectId: tab.projectId },
    });
  },
  redirectToCli: () => {
    const { pendingPrompt, tab } = get();
    if (pendingPrompt === null) return;
    if (tab) setAgentTabRuntime(tab, "acp");
    set({ target: "acp" });
    toast.infoUnique("assistant-handoff-runtime", i18n.t(($) => $.core.assistant.handoffToCli));
  },
  consume: () => {
    const { pendingPrompt, autoSend, pendingImages, pendingContext, pendingChatId } = get();
    if (pendingPrompt === null) return null;
    set({
      pendingPrompt: null,
      autoSend: false,
      pendingImages: [],
      pendingContext: [],
      pendingChatId: null,
      target: "built-in",
      tab: null,
    });
    return { prompt: pendingPrompt, autoSend, images: pendingImages, context: pendingContext, chatId: pendingChatId };
  },
}));

export function handoffWaitsFor(state: Pick<AgentHandoffState, "pendingPrompt" | "tab">, tabId: string): boolean {
  return state.pendingPrompt !== null && state.tab?.id === tabId;
}

if (typeof window !== "undefined" && E2E_HOOKS) {
  const w = window as unknown as {
    __agentHandoff?: (prompt: string, autoSend?: boolean) => void;
  };
  w.__agentHandoff = (prompt, autoSend = false) =>
    useAgentHandoffStore.getState().handoff(prompt, { autoSend });
}
