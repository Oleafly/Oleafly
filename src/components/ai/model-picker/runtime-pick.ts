import type { RuntimeTarget } from "@/components/ai/assistant-contracts";
import type { ScopeModelChoice } from "@/components/ai/scope-model-memory";
import { acpError, acpSetConfigOption, acpSetModel } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { acpSlotProject, useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";

function carryDraft(target: RuntimeTarget, toComposerId: string | undefined): void {
  if (!target.fromComposerId || !toComposerId) return;
  useComposerDrafts.getState().moveDraft(target.fromComposerId, toComposerId);
}

function slotSession(slot: string, agentId: string) {
  const state = useAcpSessionsStore.getState();
  const session = state.sessions[state.activeByProject[slot] ?? ""];
  return session?.agentId === agentId ? session : undefined;
}

async function applyAgentModel(slot: string, agentId: string, modelId: string): Promise<void> {
  if (!slotSession(slot, agentId)) return;
  const { currentModelId, groupControls } = await import("@/components/ai/acp/acp-controls");
  const session = slotSession(slot, agentId);
  const model = session ? groupControls(session.controls).model : null;
  if (!session || !model || currentModelId(model) === modelId) return;
  const projectId = acpSlotProject(slot);
  const snapshot = await (model.kind === "config"
    ? acpSetConfigOption(projectId, session.id, model.option.id, modelId)
    : acpSetModel(projectId, session.id, modelId));
  useAcpSessionsStore.getState().setSnapshot(snapshot);
}

export function pickAgent(target: RuntimeTarget, agentId: string, toComposerId?: string, modelId?: string | null): void {
  useAcpSessionsStore.getState().setComposer(target.acpSlot, { agentId });
  carryDraft(target, toComposerId);
  target.setRuntime("acp");
  if (!modelId) return;
  applyAgentModel(target.acpSlot, agentId, modelId).catch((error: unknown) => {
    toast.error(acpError(error));
  });
}

export function pickBuiltInModel(target: RuntimeTarget, choice: ScopeModelChoice, toComposerId?: string): void {
  target.builtInMemory?.save(choice);
  carryDraft(target, toComposerId);
  target.setRuntime("built-in");
}
