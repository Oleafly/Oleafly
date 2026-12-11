import { tabAssistantScope } from "@/components/ai/chat-run-registry";
import { acpSnapshot } from "@/lib/acp";
import { acpSlot, acpSlotProject, useAcpSessionsStore } from "@/store/acp-sessions";
import { type AssistantRuntime, useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { builtinComposerId, type ComposerDraft, useComposerDrafts } from "@/store/composer-drafts";
import { type AgentConversationRef, type AgentRuntime, type AgentTab, useAgentTabs } from "./agent-tabs";

export interface AgentTabKeys {
  readonly scopeKey: string;
  readonly acpSlot: string;
  readonly draftId: string;
  readonly planKey: string;
}

type TabIdentity = Pick<AgentTab, "id" | "projectId">;

const TAB_OWNER = "tab-";
const NO_PROJECT = "none";

export function agentTabKeys(tab: TabIdentity): AgentTabKeys {
  const owner = `${TAB_OWNER}${tab.id}`;
  const project = tab.projectId ?? NO_PROJECT;
  return {
    scopeKey: tabAssistantScope(tab.id),
    acpSlot: acpSlot(project, owner),
    draftId: builtinComposerId(tab.projectId, owner),
    planKey: `${project}#${owner}`,
  };
}

export function agentTabDrafts(tab: TabIdentity): readonly (readonly [string, ComposerDraft])[] {
  const { draftId, acpSlot } = agentTabKeys(tab);
  return Object.entries(useComposerDrafts.getState().drafts).filter(([id]) => id === draftId || id.startsWith(`${acpSlot}:`));
}

export function tabRuntimeOf(runtime: AssistantRuntime): AgentRuntime {
  return runtime === "acp" ? "acp" : "builtin";
}

export function assistantRuntimeOf(runtime: AgentRuntime): AssistantRuntime {
  return runtime === "acp" ? "acp" : "built-in";
}

export function setAgentTabRuntime(tab: TabIdentity, runtime: AssistantRuntime): void {
  useAssistantRuntimeStore.getState().setRuntime(runtime);
  const agentId = useAcpSessionsStore.getState().composers[agentTabKeys(tab).acpSlot]?.agentId;
  useAgentTabs
    .getState()
    .updateTab(tab.projectId, tab.id, runtime === "acp" && agentId ? { runtime: "acp", agentId } : { runtime: tabRuntimeOf(runtime) });
}

async function sessionAgent(projectId: string, sessionId: string): Promise<string | null> {
  const known = useAcpSessionsStore.getState().sessions[sessionId]?.agentId;
  if (known) return known;
  const snapshot = await acpSnapshot(acpSlotProject(projectId), sessionId);
  useAcpSessionsStore.getState().setSnapshot(snapshot);
  return snapshot.session.agentId;
}

export async function showAgentSession(
  projectId: string,
  sessionId: string,
  agentId?: string | null,
): Promise<AgentTab | null> {
  const agent = agentId || (await sessionAgent(projectId, sessionId));
  if (!agent) return null;
  const ref: AgentConversationRef = { kind: "acp", sessionId, agentId: agent };
  return useAgentTabs.getState().showConversation(projectId, ref);
}
