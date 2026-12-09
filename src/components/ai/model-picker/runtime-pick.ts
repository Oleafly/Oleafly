import type { RuntimeTarget } from "@/components/ai/assistant-contracts";
import type { ScopeModelChoice } from "@/components/ai/scope-model-memory";
import { acpError } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";

function carryDraft(target: RuntimeTarget, toComposerId: string | undefined): void {
  if (!target.fromComposerId || !toComposerId) return;
  useComposerDrafts.getState().moveDraft(target.fromComposerId, toComposerId);
}

export function pickAgent(target: RuntimeTarget, agentId: string, toComposerId?: string, modelId?: string | null): void {
  useAcpSessionsStore.getState().setComposer(target.acpSlot, { agentId });
  carryDraft(target, toComposerId);
  target.setRuntime("acp");
  if (!modelId) return;
  import("@/components/ai/acp/acp-choices")
    .then(({ applyAgentModel }) => applyAgentModel(target.acpSlot, agentId, modelId))
    .catch((error: unknown) => {
      toast.error(acpError(error));
    });
}

export function pickBuiltInModel(target: RuntimeTarget, choice: ScopeModelChoice, toComposerId?: string): void {
  target.builtInMemory?.save(choice);
  carryDraft(target, toComposerId);
  target.setRuntime("built-in");
}
