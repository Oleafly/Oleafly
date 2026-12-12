import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AssistantHeaderModel, ConversationUsage } from "@/components/ai/assistant-contracts";
import { useFloatAction } from "@/components/ai/header/use-float-action";
import { ConversationHistoryDialog } from "@/components/ai/history/ConversationHistoryDialog";
import { DeleteConversationDialog } from "@/components/ai/history/DeleteConversationDialog";
import { discardConversationTree, useConversationTreeMode } from "@/components/ai/trees/conversation-tree";
import { type AgentConversationRef, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  acpDisconnect, acpError, acpFork, acpLogout, acpRefreshPlanUsage, type AcpAgentStatus, type AcpSession,
} from "@/lib/acp";
import { lazy } from "@/lib/preloadable";
import { toast } from "@/lib/toast";
import {
  acpComposerId, acpPickComposerId, acpSlotSurface, isDelegatedSession, useAcpSessionsStore,
} from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useSettingsStore } from "@/store/settings";
import { openCliAgentSettings } from "./agent-settings";
import { acpHeaderModel } from "./acp-header";
import { canRefreshPlan, toUsageSnapshot } from "./acp-usage";
import { deleteConversation, renameConversation } from "./acp-conversation-actions";

const UsageReportDialog = lazy(
  () => import("@/components/usage/UsageReport").then((module) => ({ default: module.UsageReportDialog })),
  { warm: true },
);

export interface AcpHeaderInput {
  readonly projectId: string;
  readonly slot: string;
  readonly workspace: boolean;
  readonly session: AcpSession | undefined;
  readonly agentName: string;
  readonly importAgent: AcpAgentStatus | undefined;
  readonly project: { readonly id: string; readonly name: string } | null;
  readonly busy: boolean;
  readonly running: boolean;
  readonly canStart: boolean;
  readonly perform: (action: () => Promise<void>) => void;
  readonly onNewConversation: () => void;
  readonly onError: (message: string | null) => void;
}

export interface AcpHeader {
  readonly header: AssistantHeaderModel;
  readonly usage: ConversationUsage;
  readonly dialogs: ReactNode;
  readonly openHistory: () => void;
  readonly chatCount: number;
}

function openMcpSettings(): void {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("ai");
  settings.setSettingsScrollTarget("ai-mcp");
  settings.setSettingsOpen(true);
}

function savedCount(state: ReturnType<typeof useAcpSessionsStore.getState>, slot: string): number {
  const surface = acpSlotSurface(slot);
  let count = 0;
  for (const session of Object.values(state.sessions)) {
    if ((session.surface ?? session.projectId) === surface && !isDelegatedSession(session)) count++;
  }
  return count;
}

export function useAcpHeader(input: AcpHeaderInput): AcpHeader {
  const {
    projectId, slot, workspace, session, agentName, importAgent, project, busy, running, canStart,
    perform, onNewConversation, onError,
  } = input;
  const { t } = useTranslation(["common", "ai"]);
  const own = session && !isDelegatedSession(session) ? session : undefined;
  const chatCount = useAcpSessionsStore((state) => savedCount(state, slot));
  const activeId = useAcpSessionsStore((state) => state.activeByProject[slot] ?? null);
  const activeAgent = useAcpSessionsStore((state) => (activeId ? (state.sessions[activeId]?.agentId ?? null) : null));
  useEffect(() => {
    void useAcpSessionsStore.getState().loadSaved(slot).catch(() => {});
  }, [slot]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyMounted, setHistoryMounted] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const ownTree = useConversationTreeMode(
    workspace ? projectId : null,
    own ? { kind: "acp", sessionId: own.id, agentId: own.agentId } : null,
  );
  const [refreshing, setRefreshing] = useState(false);
  const floatAction = useFloatAction(running);

  const openHistory = useCallback(() => {
    setHistoryMounted(true);
    setHistoryOpen(true);
  }, []);

  const openSaved = useCallback((target: Pick<AcpSession, "id" | "agentId">) => {
    if (target.id === activeId) {
      const store = useAcpSessionsStore.getState();
      const shownAgent = store.composers[slot]?.agentId ?? null;
      if (shownAgent === target.agentId) return;
      useComposerDrafts.getState().moveDraft(acpComposerId(slot, shownAgent), acpPickComposerId(slot, target.agentId));
      store.setComposer(slot, { agentId: target.agentId });
      return;
    }
    perform(async () => {
      const state = useAcpSessionsStore.getState();
      const current = activeId ? state.sessions[activeId] : undefined;
      if (activeId && current?.status === "ready") await acpDisconnect(projectId, activeId);
      state.setComposer(slot, { agentId: target.agentId });
      await useAcpSessionsStore.getState().open(slot, target.id);
    });
  }, [activeId, perform, projectId, slot]);

  const refreshPlan = useMemo(() => {
    if (!own || !canRefreshPlan(own)) return undefined;
    return () => {
      setRefreshing(true);
      onError(null);
      void acpRefreshPlanUsage(projectId, own.id)
        .then((snapshot) => useAcpSessionsStore.getState().setSnapshot(snapshot))
        .catch((error: unknown) => onError(acpError(error)))
        .finally(() => setRefreshing(false));
    };
  }, [onError, own, projectId]);
  const usage = useMemo<ConversationUsage>(() => ({
    snapshot: toUsageSnapshot(session?.usage),
    ...(refreshPlan ? { onRefreshPlan: refreshPlan, refreshing } : {}),
  }), [refreshPlan, refreshing, session?.usage]);

  const header = useMemo<AssistantHeaderModel>(() => ({
    ...acpHeaderModel({
      session: session ?? null,
      agentName,
      busy,
      canStart,
      hasHistory: workspace || chatCount > 0,
      float: floatAction,
      onNewConversation,
      onOpenHistory: openHistory,
      onRename: (title) => {
        if (!own) return;
        perform(async () => {
          await renameConversation(projectId, own, title);
        });
      },
      onFork: () => {
        if (!own) return;
        perform(async () => {
          const snapshot = await acpFork(projectId, own.id);
          const store = useAcpSessionsStore.getState();
          store.setSnapshot(snapshot);
          await store.open(slot, snapshot.session.id);
        });
      },
      onExport: () => {
        if (!own) return;
        perform(async () => {
          const { exportConversation } = await import("./export-conversation");
          const saved = await exportConversation({
            projectId,
            session: useAcpSessionsStore.getState().sessions[own.id] ?? own,
            projectName: project?.name || null,
            agentName,
          });
          if (saved) toast.success(t(($) => $.ai.acp.export.saved));
        });
      },
      onSignOut: () => setSigningOut(true),
      onDelete: () => setDeleting(true),
      onUsageReport: () => setUsageOpen(true),
      onMcpServers: openMcpSettings,
      onAgentSetup: () => openCliAgentSettings(),
    }),
    host: (
      <Suspense fallback={null}>
        <UsageReportDialog current={usage} open={usageOpen} onOpenChange={setUsageOpen} />
      </Suspense>
    ),
  }), [
    agentName, busy, canStart, chatCount, floatAction, onNewConversation, openHistory, own, perform, project, projectId,
    session, slot, t, usage, usageOpen, workspace,
  ]);

  const openListed = useCallback((ref: AgentConversationRef) => {
    if (ref.kind === "acp") openSaved({ id: ref.sessionId, agentId: ref.agentId });
    else useAgentTabs.getState().showConversation(projectId, ref);
  }, [openSaved, projectId]);

  const dialogs = (
    <>
      {historyMounted && (
        <ConversationHistoryDialog
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          projectId={projectId}
          current={activeId && activeAgent ? { kind: "acp", sessionId: activeId, agentId: activeAgent } : null}
          {...(workspace ? { importAgent } : { filter: { acp: { surface: acpSlotSurface(slot) } } })}
          {...(workspace && slot !== projectId ? {} : { onOpen: openListed })}
        />
      )}
      {own && (
        <>
          <ConfirmationDialog
            open={signingOut}
            destructive
            title={t(($) => $.ai.acp.header.signOutTitle, { agent: agentName })}
            description={t(($) => $.ai.acp.header.signOutDescription, { agent: agentName })}
            confirmLabel={t(($) => $.ai.acp.signIn.signOut)}
            onCancel={() => setSigningOut(false)}
            onConfirm={() => {
              setSigningOut(false);
              perform(async () => {
                useAcpSessionsStore.getState().setSnapshot(await acpLogout(projectId, own.id));
              });
            }}
          >
            {own.usage?.auth?.label && (
              <p className="mt-2 select-text text-xs font-medium">
                {t(($) => $.ai.acp.header.signOutAccount, { account: own.usage.auth.label })}
              </p>
            )}
          </ConfirmationDialog>
          <DeleteConversationDialog
            agent={own.capabilities.delete ? agentName : null}
            open={deleting}
            tree={ownTree}
            onCancel={() => setDeleting(false)}
            onConfirm={(fromAgent) => {
              setDeleting(false);
              perform(async () => {
                await deleteConversation(slot, own, fromAgent, agentName);
                if (workspace) await discardConversationTree(projectId, { kind: "acp", sessionId: own.id, agentId: own.agentId });
              });
            }}
          />
        </>
      )}
    </>
  );

  return { header, usage, dialogs, openHistory, chatCount };
}
