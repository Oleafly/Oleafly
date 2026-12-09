import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { announce } from "@/components/ui/announcer";
import { acpError, acpUsable, type AcpAgentStatus, type AcpSession } from "@/lib/acp";
import { sharedReads } from "@/lib/shared-read";
import { gitIsInitialized } from "@/lib/tauri";
import { acpComposerId, attachAcpListeners, useAcpSessionsStore, type AcpPromptDraft } from "@/store/acp-sessions";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { promptMentions } from "./acp-attachments";
import { acpDraftId, restoreDraft } from "./AcpComposer";
import type { AcpConversation } from "./conversation";

const STUCK_AFTER_MS = 10_000;
const gitReads = sharedReads<boolean>();
const catalogRefreshes = sharedReads<boolean>();

function refreshCatalog(): Promise<boolean> {
  return catalogRefreshes("catalog", () => useAcpSessionsStore.getState().refreshCatalog());
}

export function useAcpLifecycle(slot: string, projectId: string, onError: (message: string | null) => void): void {
  useEffect(() => {
    let disposed = false;
    let detach: (() => void) | undefined;
    useAcpSessionsStore.getState().setError(slot, null);
    void (async () => {
      detach = await attachAcpListeners();
      if (disposed) {
        detach();
        return;
      }
      const state = useAcpSessionsStore.getState();
      await Promise.all([refreshCatalog(), state.loadProject(projectId)]);
      if (disposed) return;
      const id = useAcpSessionsStore.getState().activeByProject[slot];
      if (id) await state.open(slot, id);
    })().catch((error: unknown) => {
      if (!disposed) onError(acpError(error));
    });
    const refresh = () => {
      void refreshCatalog().catch(() => {});
    };
    window.addEventListener("oleafly:acp-catalog-changed", refresh);
    return () => {
      disposed = true;
      detach?.();
      window.removeEventListener("oleafly:acp-catalog-changed", refresh);
    };
  }, [onError, projectId, slot]);
}

export function useGitRepository(projectId: string): boolean {
  const [gitRepository, setGitRepository] = useState(false);
  useEffect(() => {
    let current = true;
    setGitRepository(false);
    gitReads(projectId, () => gitIsInitialized(projectId))
      .then((initialized) => {
        if (current) setGitRepository(initialized);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [projectId]);
  return gitRepository;
}

export function useDefaultAgent(
  slot: string,
  agentId: string | null,
  shownAgentId: string | undefined,
  catalog: readonly AcpAgentStatus[],
): void {
  useEffect(() => {
    if (!catalog.length) return;
    if (agentId && (agentId === shownAgentId || catalog.some((agent) => agent.definition.id === agentId))) return;
    const preferred = shownAgentId ?? (catalog.find((agent) => acpUsable(agent)) ?? catalog[0]).definition.id;
    useComposerDrafts.getState().moveDraft(acpComposerId(slot, null), acpComposerId(slot, preferred));
    useAcpSessionsStore.getState().setComposer(slot, { agentId: preferred });
  }, [catalog, agentId, shownAgentId, slot]);
}

export function useStuckCancel(session: AcpSession | undefined): boolean {
  const [stuck, setStuck] = useState<string | null>(null);
  const cancelling = session?.status === "cancelling" ? session.id : null;
  useEffect(() => {
    if (!cancelling) return;
    const timer = setTimeout(() => setStuck(cancelling), STUCK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [cancelling]);
  return cancelling !== null && stuck === cancelling;
}

function lastTurnStopped(conversation: AcpConversation): boolean {
  const messages = conversation.getMessages();
  for (let index = messages.length - 1; index >= 0; index--) {
    const turn = messages[index].msg.turn;
    if (turn) return turn.status === "stopped";
  }
  return false;
}

export function useTurnAnnouncement(running: boolean, conversation: AcpConversation, agent: string): void {
  const { t } = useTranslation(["ai"]);
  const announced = useRef(false);
  useEffect(() => {
    if (running) {
      announced.current = true;
      return;
    }
    if (!announced.current) return;
    announced.current = false;
    announce(
      lastTurnStopped(conversation)
        ? t(($) => $.ai.chat.timeline.stopped, { agent })
        : t(($) => $.ai.chat.timeline.finished, { agent }),
    );
  }, [agent, conversation, running, t]);
}

interface AcpHandoffInput {
  readonly enabled: boolean;
  readonly slot: string;
  readonly agentId: string | null;
  readonly selectedAgent: AcpAgentStatus | undefined;
  readonly session: AcpSession | undefined;
  readonly focusComposer: () => void;
  readonly startWithDraft: (draft: AcpPromptDraft) => void;
  readonly onError: (message: string | null) => void;
}

export function useAcpHandoff(input: AcpHandoffInput): void {
  const { enabled, slot, agentId, selectedAgent, session, focusComposer, startWithDraft, onError } = input;
  const pending = useAgentHandoffStore((state) => enabled && state.target === "acp" && state.pendingPrompt !== null);
  useEffect(() => {
    if (!pending || !agentId || !selectedAgent) return;
    const handoff = useAgentHandoffStore.getState().consume();
    if (!handoff) return;
    const draftId = acpDraftId(slot, agentId, session);
    const typed = useComposerDrafts.getState().drafts[draftId]?.text ?? "";
    let text = handoff.prompt;
    if (typed.trim()) text = handoff.prompt ? `${typed.trimEnd()}\n\n${handoff.prompt}` : typed;
    const status = session?.status;
    const queued = status === "connecting" || status === "running" || status === "cancelling";
    const sendable = !session || status === "ready" || queued;
    if (!handoff.autoSend || !acpUsable(selectedAgent) || !sendable) {
      useComposerDrafts.getState().setText(draftId, text);
      useComposerDrafts.getState().addContext(draftId, handoff.context);
      focusComposer();
      return;
    }
    const draft: AcpPromptDraft = {
      text,
      attachments: [],
      mentions: promptMentions(text, useFilesStore.getState().tree),
      selections: [],
      skill: null,
      context: [...handoff.context],
    };
    if (!session) {
      startWithDraft(draft);
    } else if (queued) {
      useAcpSessionsStore.getState().enqueue(session.id, draft);
    } else {
      void useAcpSessionsStore.getState().sendPrompt(slot, session.id, draft).then((sent) => {
        if (!sent) restoreDraft(slot, draftId, draft);
      }).catch((error: unknown) => {
        restoreDraft(slot, draftId, draft);
        onError(acpError(error));
      });
    }
  }, [agentId, focusComposer, onError, pending, selectedAgent, session, slot, startWithDraft]);
}
