import { i18n } from "@/i18n";
import { acpSessionDelete, acpSessionRename, type AcpSession } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { acpSlotProject, useAcpSessionsStore } from "@/store/acp-sessions";

export async function deleteConversation(
  slot: string,
  session: Pick<AcpSession, "id">,
  fromAgent: boolean,
  agentName: string,
): Promise<void> {
  const outcome = await acpSessionDelete(acpSlotProject(slot), session.id, fromAgent);
  const store = useAcpSessionsStore.getState();
  await store.loadSaved(slot).catch(() => {});
  store.forgetSession(slot, session.id);
  if (outcome.agentError) {
    toast.error(i18n.t(($) => $.ai.acp.history.deleteAgentFailed, { agent: agentName, error: outcome.agentError }));
  }
}

export async function renameConversation(
  projectId: string,
  session: Pick<AcpSession, "id" | "title">,
  title: string,
): Promise<AcpSession | null> {
  const trimmed = title.trim();
  if (!trimmed || trimmed === session.title) return null;
  const saved = await acpSessionRename(projectId, session.id, trimmed);
  useAcpSessionsStore.setState((state) => state.sessions[saved.id]
    ? { sessions: { ...state.sessions, [saved.id]: { ...state.sessions[saved.id], title: saved.title, titleLocked: true } } }
    : state);
  return saved;
}
