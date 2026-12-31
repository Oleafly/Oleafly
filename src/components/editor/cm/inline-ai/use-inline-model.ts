import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { clampEffort, effortChoicesFor, pickActiveProvider, type EffortLevel } from "@oleafly/ai-core";
import type { ModelPickerModel } from "@/components/ai/assistant-contracts";
import type { ModelSelectorGroup } from "@/components/ai/ModelSelector";
import { AUTO_EFFORT, chosenEffortLabel, effortControl, thinkingSwitch } from "@/components/ai/composer/EffortSelector";
import { useBuiltInPickerSource } from "@/components/ai/model-picker/built-in-source";
import { useConfiguredBuiltInGroups } from "@/components/ai/model-picker/configured-groups";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { useProviderConfig } from "@/hooks/use-provider-config";
import type { ProviderOverride } from "@/lib/agent-backend";
import { effortMetadata } from "@/lib/ai-model-state";
import { effectiveProviderKeys } from "@/lib/ai-providers";
import { aiFeaturesReady, type CliAgentRoute, cliAgentRoute } from "@/lib/ai-route";
import { runsOnLocalModel } from "@/lib/local-model";
import { listOllamaModelDetails, switchableThinkingModels } from "@/lib/ollama";
import type { AppConfig } from "@/lib/tauri";
import { type InlineEffort, type InlineModel, useInlineEditStore } from "@/store/inlineEdit";

const NO_THINKING: ReadonlySet<string> = new Set();

export interface InlineModelChoice {
  readonly picker: ModelPickerModel;
  readonly effortControl: ToolbarControl | null;
  readonly model: ProviderOverride | undefined;
  readonly local: boolean;
  readonly effort: EffortLevel | undefined;
  readonly ready: boolean;
  readonly loaded: boolean;
}

export function inlineEffort(
  levels: readonly EffortLevel[],
  saved: InlineEffort | null,
): { fallback: EffortLevel | undefined; value: InlineEffort | undefined } {
  const fallback = levels.length > 0 ? (clampEffort("low", levels) ?? undefined) : undefined;
  if (saved === AUTO_EFFORT && thinkingSwitch(levels)) return { fallback, value: AUTO_EFFORT };
  if (saved && saved !== AUTO_EFFORT && levels.includes(saved)) return { fallback, value: saved };
  return { fallback, value: fallback };
}

function useOllamaThinking(host: string | undefined): ReadonlySet<string> {
  const [models, setModels] = useState<ReadonlySet<string>>(NO_THINKING);
  useEffect(() => {
    if (!host) {
      setModels(NO_THINKING);
      return;
    }
    let live = true;
    listOllamaModelDetails(host)
      .then((found) => {
        if (live) setModels(switchableThinkingModels(found));
      })
      .catch(() => {
        if (live) setModels(NO_THINKING);
      });
    return () => {
      live = false;
    };
  }, [host]);
  return models;
}

interface Chosen {
  readonly providerId: string;
  readonly modelId: string;
}

function chosenModel(
  groups: readonly ModelSelectorGroup[],
  config: AppConfig | null,
  agent: CliAgentRoute | null,
  saved: InlineModel | null,
): { chosen: Chosen | null; stored: ModelSelectorGroup["models"][number] | undefined } {
  const listed = (provider: string, model: string) =>
    groups.find((group) => group.id === provider)?.models.find((entry) => entry.id === model);
  if (saved && listed(saved.provider, saved.model)) {
    return { chosen: { providerId: saved.provider, modelId: saved.model }, stored: listed(saved.provider, saved.model) };
  }
  if (!config || agent) return { chosen: null, stored: undefined };
  const { providerId, modelId } = pickActiveProvider(config);
  return { chosen: { providerId, modelId }, stored: listed(providerId, modelId) };
}

function effortLevels(
  chosen: Chosen,
  stored: ModelSelectorGroup["models"][number] | undefined,
  thinking: ReadonlySet<string>,
  config: AppConfig | null,
): EffortLevel[] {
  return effortChoicesFor(
    chosen.providerId,
    chosen.modelId,
    effortMetadata(stored, chosen.providerId, chosen.modelId, thinking, config?.ai_custom_providers ?? []),
  );
}

export function useInlineModel(busy: boolean, onOpenSettings: () => void): InlineModelChoice {
  const { t } = useTranslation(["common", "ai"]);
  const { config } = useProviderConfig();
  const groups = useConfiguredBuiltInGroups();
  const source = useBuiltInPickerSource(groups, { loading: config === null });
  const saved = useInlineEditStore((state) => state.model);
  const savedEffort = useInlineEditStore((state) => state.effort);
  const host = config ? effectiveProviderKeys(config).ollama : undefined;
  const thinking = useOllamaThinking(host);
  const agent = config ? cliAgentRoute(config) : null;

  return useMemo(() => {
    const { chosen, stored } = chosenModel(groups, config, agent, saved);
    const levels = chosen ? effortLevels(chosen, stored, thinking, config) : [];
    const { fallback, value: chosenEffort } = inlineEffort(levels, savedEffort);
    const effort = chosenEffort === AUTO_EFFORT ? undefined : chosenEffort;
    const label = agent ? agent.agent : (stored?.name ?? chosen?.modelId ?? "");
    const picker: ModelPickerModel = {
      runtime: "built-in",
      sources: agent ? [] : [source],
      selectedEntryId: agent ? null : (chosen?.providerId ?? null),
      selectedModelId: agent ? null : (chosen?.modelId ?? null),
      selectedLabel: label,
      effortLabel: chosenEffortLabel(t, effort, levels),
      disabled: busy || agent !== null,
      onPick: (entryId, modelId) => {
        if (modelId) useInlineEditStore.getState().setModel({ provider: entryId, model: modelId });
      },
      onOpenProviderSettings: onOpenSettings,
    };
    const control =
      levels.length > 0
        ? effortControl({
            t,
            levels,
            defaultLevel: fallback,
            value: chosenEffort,
            shortcut: false,
            disabled: busy,
            onChange: (next) => useInlineEditStore.getState().setEffort(next ?? AUTO_EFFORT),
          })
        : null;
    return {
      picker,
      effortControl: control,
      model: chosen && !agent ? { provider_id: chosen.providerId, model_id: chosen.modelId } : undefined,
      local:
        chosen !== null &&
        !agent &&
        runsOnLocalModel(chosen.providerId, chosen.modelId, config?.ai_custom_providers ?? []),
      effort: levels.length > 0 ? effort : undefined,
      ready: config ? aiFeaturesReady(config) : true,
      loaded: config !== null,
    };
  }, [agent, busy, config, groups, onOpenSettings, saved, savedEffort, source, t, thinking]);
}
