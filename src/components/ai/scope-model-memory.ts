import { effectiveProviderKeys, isProviderConfigured } from "@/lib/ai-providers";
import type { AppConfig } from "@/lib/tauri";

export interface ScopeModelChoice {
  providerId: string;
  modelId: string;
}

export interface AssistantScopeModelMemory {
  read(): ScopeModelChoice | null;
  save(choice: ScopeModelChoice): void;
}

let workspaceChoice: ScopeModelChoice | null = null;
const tabChoices = new Map<string, ScopeModelChoice>();

export const workspaceSessionMemory: AssistantScopeModelMemory = {
  read: () => workspaceChoice,
  save: (choice) => {
    workspaceChoice = { providerId: choice.providerId, modelId: choice.modelId };
  },
};

export function tabModelMemory(tabId: string): AssistantScopeModelMemory {
  return {
    read: () => tabChoices.get(tabId) ?? workspaceChoice,
    save: (choice) => {
      workspaceSessionMemory.save(choice);
      tabChoices.set(tabId, { providerId: choice.providerId, modelId: choice.modelId });
    },
  };
}

export function forgetTabModel(tabId: string): void {
  tabChoices.delete(tabId);
}

export function rememberedModel(memory: AssistantScopeModelMemory | undefined, cfg: AppConfig): ScopeModelChoice | null {
  const saved = memory?.read() ?? null;
  if (!saved?.providerId || !saved.modelId) return null;
  if (!isProviderConfigured(saved.providerId, effectiveProviderKeys(cfg), cfg.ai_custom_providers ?? [])) return null;
  const enabled = (cfg.ai_provider_models?.[saved.providerId] ?? []).filter((model) => model.enabled);
  if (enabled.length > 0 && !enabled.some((model) => model.id === saved.modelId)) return null;
  return { providerId: saved.providerId, modelId: saved.modelId };
}
