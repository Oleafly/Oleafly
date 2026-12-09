import { useMemo } from "react";
import type { ModelSelectorGroup } from "@/components/ai/ModelSelector";
import { deriveProviderState } from "@/components/ai/provider-config";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { configuredModelGroups } from "@/lib/ai-model-groups";
import { mergeModelProbes, probeKey, resolveModelTrust } from "@/lib/ai-model-state";
import { effectiveProviderKeys } from "@/lib/ai-providers";
import type { AppConfig } from "@/lib/tauri";
import { useLiveOllamaModels } from "./use-live-ollama-models";

const NO_GROUPS: readonly ModelSelectorGroup[] = [];
const NO_MODELS: readonly string[] = [];

export function configuredBuiltInGroups(
  config: AppConfig,
  liveOllama: readonly string[] = NO_MODELS,
): ModelSelectorGroup[] {
  const state = deriveProviderState(config);
  const probes = mergeModelProbes({}, config.ai_model_probes);
  return configuredModelGroups(
    { keys: state.keysMap, customProviders: state.customProviders, providerModels: state.providerModelsMap },
    {
      liveOllama,
      keep: { providerId: state.provider, modelId: state.model },
      dropEmpty: false,
      toModel: (providerId, stored) => {
        const trust = resolveModelTrust(stored, probes[probeKey(providerId, stored.id)]);
        return {
          id: stored.id,
          name: stored.name,
          trust: trust.trust,
          blockedReason: trust.reason,
          metadata: stored.metadata,
        };
      },
    },
  );
}

export function useConfiguredBuiltInGroups(): readonly ModelSelectorGroup[] {
  const { config } = useProviderConfig();
  const host = useMemo(() => (config ? effectiveProviderKeys(config).ollama : undefined), [config]);
  const liveOllama = useLiveOllamaModels(host);
  return useMemo(() => (config ? configuredBuiltInGroups(config, liveOllama) : NO_GROUPS), [config, liveOllama]);
}
