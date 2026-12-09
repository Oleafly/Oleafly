import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  AssistantScopeProvider,
  holdAssistantScope,
  useWorkspaceAssistantScope,
  WORKSPACE_FEATURES,
  type AssistantScopeConversation,
  type AssistantScopeFeatures,
  type AssistantScopeValue,
  type AssistantScopeWork,
} from "@/components/ai/assistant-scope";
import { activeChatRun, focusAssistantScope, subscribeChatRun } from "@/components/ai/chat-run-registry";
import { ChatCore } from "@/components/ai/ChatCore";
import { useTabWork } from "@/components/ai/trees/use-tab-work";
import { forgetTabModel, tabModelMemory } from "@/components/ai/scope-model-memory";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { acpCancel, acpDisconnect, acpError } from "@/lib/acp";
import { moveKey } from "@/lib/local-storage";
import { lazy } from "@/lib/preloadable";
import { acpSlotProject, useAcpSessionsStore } from "@/store/acp-sessions";
import { handoffWaitsFor, useAgentHandoffStore } from "@/store/agent-handoff";
import { useAgentTurnsStore } from "@/store/agent-turns";
import { type AssistantRuntime, handleScopeRuntime } from "@/store/assistant-runtime";
import { chatGoalStorageKey, useChatGoalStore } from "@/store/chat-goal";
import { shownChats, useChatsStore } from "@/store/chats";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { planModeStorageKey, usePlanModeStore } from "@/store/plan-mode";
import { agentTabChrome, useAgentTabChrome } from "./agent-tab-frame";
import { agentTabKeys, assistantRuntimeOf, setAgentTabRuntime, type AgentTabKeys } from "./agent-tab-keys";
import { onAgentTabClosed, useAgentTabs, useAgentTabStatus, type AgentTab } from "./agent-tabs";

const AcpWorkspaceAssistant = lazy(() =>
  import("@/components/ai/acp/AcpWorkspaceAssistant").then((module) => ({
    default: module.AcpWorkspaceAssistant,
  })),
);

const TAB_FEATURES: AssistantScopeFeatures = { ...WORKSPACE_FEATURES, handoff: false };
const FIELD = "\u0000";
const tabHolds = new Map<string, () => void>();

type TabIdentity = Pick<AgentTab, "id" | "projectId">;

async function stopSlot(slot: string): Promise<void> {
  const store = useAcpSessionsStore.getState();
  const id = store.activeByProject[slot];
  if (!id) return;
  if (store.sessions[id]?.status === "running") await acpCancel(acpSlotProject(slot), id).catch(() => {});
  await useAcpSessionsStore.getState().releaseSlot(slot);
  useAcpSessionsStore.getState().setActive(slot, null);
}

function releaseTab(tab: AgentTab): void {
  const keys = agentTabKeys(tab);
  tabHolds.get(tab.id)?.();
  tabHolds.delete(tab.id);
  forgetTabModel(tab.id);
  usePlanModeStore.getState().forget(keys.planKey);
  useChatGoalStore.getState().forget(keys.planKey);
  const drafts = useComposerDrafts.getState();
  drafts.setText(keys.draftId, "");
  drafts.setAttachments(keys.draftId, []);
  drafts.clearContext(keys.draftId);
  void stopSlot(keys.acpSlot);
}

onAgentTabClosed(releaseTab);

function shownTitle(tabId: string): string | null {
  return agentTabChrome(useAgentTabChrome.getState(), tabId)?.header.title ?? null;
}

function runFlags(running: boolean, approval: boolean, queued: boolean): string {
  return [running, approval, queued].map((flag) => (flag ? "1" : "0")).join("");
}

function builtInRunState(scope: string): string {
  const run = activeChatRun(scope);
  return runFlags(run !== null, Boolean(run?.pendingApproval), false);
}

function acpRunState(state: ReturnType<typeof useAcpSessionsStore.getState>, slot: string): string {
  const id = state.activeByProject[slot];
  const session = id ? state.sessions[id] : undefined;
  if (!id || !session) return runFlags(false, false, false);
  return runFlags(
    session.status === "running" || session.status === "cancelling" || (state.sending[id] ?? 0) > 0,
    (state.permissions[id]?.length ?? 0) > 0 || (state.elicitations[id]?.length ?? 0) > 0,
    state.queues[id]?.some((item) => !item.failed) ?? false,
  );
}

function shownSession(state: ReturnType<typeof useAcpSessionsStore.getState>, slot: string): string {
  const id = state.activeByProject[slot];
  const session = id ? state.sessions[id] : undefined;
  if (!session || session.id in state.warm) return "";
  const agentId = state.composers[slot]?.agentId;
  return agentId && session.agentId !== agentId ? "" : `${session.id}${FIELD}${session.agentId}`;
}

function adoptProjectPlan(projectId: string | null, planKey: string): void {
  if (!projectId) return;
  moveKey(planModeStorageKey(projectId), planModeStorageKey(planKey));
  moveKey(chatGoalStorageKey(projectId), chatGoalStorageKey(planKey));
}

function useTabLife(tab: TabIdentity, keys: AgentTabKeys, visible: boolean): void {
  const { scopeKey, planKey } = keys;
  const { id, projectId } = tab;
  useLayoutEffect(() => adoptProjectPlan(projectId, planKey), [planKey, projectId]);
  useEffect(() => {
    if (!tabHolds.has(id)) tabHolds.set(id, holdAssistantScope(scopeKey));
  }, [id, scopeKey]);
  useEffect(
    () => handleScopeRuntime(scopeKey, (runtime: AssistantRuntime) => setAgentTabRuntime({ id, projectId }, runtime)),
    [id, projectId, scopeKey],
  );
  useEffect(() => (visible ? focusAssistantScope(scopeKey) : undefined), [scopeKey, visible]);
}

function useTabStatus(tab: AgentTab, keys: AgentTabKeys): void {
  const { scopeKey, acpSlot } = keys;
  const cli = tab.runtime === "acp";
  const builtIn = useSyncExternalStore(subscribeChatRun, () => builtInRunState(scopeKey), () => runFlags(false, false, false));
  const chatId = useChatsStore((state) => shownChats(state, scopeKey).activeId);
  const followUps = useAgentTurnsStore((state) => (chatId ? (state.queuedByChat[chatId]?.length ?? 0) > 0 : false));
  const acp = useAcpSessionsStore((state) => acpRunState(state, acpSlot));
  const flags = cli ? acp : `${builtIn.slice(0, 2)}${followUps ? "1" : "0"}`;
  useEffect(() => {
    useAgentTabStatus.getState().report(tab.id, {
      running: flags[0] === "1",
      approval: flags[1] === "1",
      queued: flags[2] === "1",
    });
  }, [flags, tab.id]);
}

function useTabTitle(tab: AgentTab): void {
  const { id, projectId } = tab;
  const started = tab.conversation !== null;
  const title = useAgentTabChrome((state) => agentTabChrome(state, id)?.header.title ?? null);
  useEffect(() => {
    if (started && title) useAgentTabs.getState().updateTab(projectId, id, { title });
  }, [id, projectId, started, title]);
}

function CliLoading() {
  const { t } = useTranslation(["ai"]);
  return <p className="p-4 text-sm text-muted-foreground">{t(($) => $.ai.shell.loadingAgents)}</p>;
}

function CliWithoutProject({ tab }: Readonly<{ tab: TabIdentity }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <div className="flex flex-col items-start gap-3 p-5">
      <p className="text-sm text-muted-foreground">{t(($) => $.ai.shell.openProjectForCli)}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setAgentTabRuntime(tab, "built-in")}>
        {t(($) => $.ai.acp.useBuiltIn)}
      </Button>
    </div>
  );
}

function BuiltInTab({ tab, keys, work }: Readonly<{ tab: AgentTab; keys: AgentTabKeys; work: AssistantScopeWork | undefined }>) {
  const base = useWorkspaceAssistantScope();
  const { id, projectId } = tab;
  const { scopeKey, draftId, acpSlot, planKey } = keys;
  const wantedChatId = tab.conversation?.kind === "builtin" ? tab.conversation.chatId : null;
  const handoff = useAgentHandoffStore((state) => handoffWaitsFor(state, id));
  const modelMemory = useMemo(() => tabModelMemory(id), [id]);
  const setRuntime = useCallback((runtime: AssistantRuntime) => setAgentTabRuntime({ id, projectId }, runtime), [id, projectId]);
  const conversation = useMemo<AssistantScopeConversation>(
    () => ({
      chatId: wantedChatId,
      onChange: (chatId) => {
        const tabs = useAgentTabs.getState();
        const other = chatId ? tabs.tabForConversation(projectId, { kind: "builtin", chatId }) : null;
        if (other && other.id !== id) {
          tabs.activateTab(projectId, other.id);
          return false;
        }
        tabs.updateTab(projectId, id, {
          conversation: chatId ? { kind: "builtin", chatId } : null,
          title: chatId ? shownTitle(id) : null,
        });
        return true;
      },
      onProvider: (providerId) => useAgentTabStatus.getState().report(id, { providerId }),
    }),
    [id, projectId, wantedChatId],
  );
  const scope = useMemo<AssistantScopeValue>(
    () => ({
      ...base,
      key: scopeKey,
      draftId,
      planKey,
      conversation,
      work,
      setRuntime,
      modelMemory,
      features: handoff ? WORKSPACE_FEATURES : TAB_FEATURES,
      composer: { acpSlot },
    }),
    [acpSlot, base, conversation, draftId, handoff, modelMemory, planKey, scopeKey, setRuntime, work],
  );
  if (base.projectId !== projectId) return null;
  return (
    <AssistantScopeProvider value={scope}>
      <ChatCore />
    </AssistantScopeProvider>
  );
}

async function openInSlot(projectId: string, slot: string, sessionId: string, agentId: string): Promise<void> {
  const store = useAcpSessionsStore.getState();
  const current = store.activeByProject[slot];
  if (current && current !== sessionId && store.sessions[current]?.status === "ready") {
    await acpDisconnect(projectId, current).catch(() => {});
  }
  useAcpSessionsStore.getState().setComposer(slot, { agentId });
  await useAcpSessionsStore.getState().open(slot, sessionId);
}

function useAcpTabSync(tab: AgentTab, slot: string): void {
  const { id, projectId } = tab;
  const wanted = tab.conversation?.kind === "acp" ? tab.conversation : null;
  const wantedId = wanted?.sessionId ?? null;
  const wantedAgent = wanted?.agentId ?? null;
  const shown = useAcpSessionsStore((state) => shownSession(state, slot));
  const composerAgent = useAcpSessionsStore((state) => state.composers[slot]?.agentId ?? null);
  const seedAgent = useRef(tab.agentId);
  const sync = useRef<{ wanted?: string | null; opening: string | null }>({ opening: null });

  useLayoutEffect(() => {
    const store = useAcpSessionsStore.getState();
    if (seedAgent.current && !store.composers[slot]?.agentId) store.setComposer(slot, { agentId: seedAgent.current });
  }, [slot]);

  useEffect(() => {
    if (!projectId) return;
    const state = sync.current;
    const first = state.wanted === undefined;
    const asked = state.wanted !== wantedId;
    state.wanted = wantedId;
    const [shownId = null, shownAgent = null] = shown ? shown.split(FIELD) : [];
    if (wantedId === shownId) {
      state.opening = null;
      return;
    }
    if (state.opening !== null && state.opening === wantedId) return;
    if (asked && !first && wantedId === null) {
      useAcpSessionsStore.getState().setActive(slot, null);
      return;
    }
    if (asked && wantedId && wantedAgent) {
      state.opening = wantedId;
      openInSlot(projectId, slot, wantedId, wantedAgent)
        .catch((error: unknown) => {
          useAcpSessionsStore.getState().setError(slot, acpError(error));
          useAgentTabs.getState().updateTab(projectId, id, { conversation: null });
        })
        .finally(() => {
          if (state.opening === wantedId) state.opening = null;
        });
      return;
    }
    useAgentTabs.getState().updateTab(
      projectId,
      id,
      shownId && shownAgent
        ? { conversation: { kind: "acp", sessionId: shownId, agentId: shownAgent }, title: shownTitle(id) }
        : { conversation: null },
    );
  }, [id, projectId, shown, slot, wantedAgent, wantedId]);

  useEffect(() => {
    if (!projectId || shown || wantedId || !composerAgent) return;
    useAgentTabs.getState().updateTab(projectId, id, { agentId: composerAgent });
  }, [composerAgent, id, projectId, shown, wantedId]);
}

interface CliTabProps {
  readonly tab: AgentTab;
  readonly keys: AgentTabKeys;
  readonly work: AssistantScopeWork | undefined;
  readonly visible: boolean;
}

function CliTab({ tab, keys, work, visible }: CliTabProps) {
  const { id, projectId } = tab;
  const openProject = useFilesStore((state) => state.projectId);
  const handoff = useAgentHandoffStore((state) => handoffWaitsFor(state, id));
  const memory = useMemo(() => tabModelMemory(id), [id]);
  useAcpTabSync(tab, keys.acpSlot);
  if (!projectId) return <CliWithoutProject tab={tab} />;
  if (openProject !== projectId) return null;
  return (
    <Suspense fallback={<CliLoading />}>
      <AcpWorkspaceAssistant
        projectId={projectId}
        slot={keys.acpSlot}
        runtimeScope={keys.scopeKey}
        builtInModelMemory={memory}
        builtInComposerId={keys.draftId}
        acceptsHandoff={handoff}
        work={work}
        warm={tab.conversation === null ? visible : undefined}
      />
    </Suspense>
  );
}

export function AgentTabContent({ tab, visible }: Readonly<{ tab: AgentTab; visible: boolean }>) {
  const { id, projectId } = tab;
  const keys = useMemo(() => agentTabKeys({ id, projectId }), [id, projectId]);
  useTabLife(tab, keys, visible);
  useTabStatus(tab, keys);
  useTabTitle(tab);
  const work = useTabWork(tab);
  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-runtime={assistantRuntimeOf(tab.runtime)}>
      <ErrorBoundary surface="research assistant" resetKey={`${id}:${tab.runtime}`}>
        {tab.runtime === "acp" ? (
          <CliTab tab={tab} keys={keys} work={work} visible={visible} />
        ) : (
          <BuiltInTab tab={tab} keys={keys} work={work} />
        )}
      </ErrorBoundary>
    </div>
  );
}
