import { createElement, useRef } from "react";
import type { PickerEntry, PickerModelGroup, PickerSource } from "@/components/ai/assistant-contracts";
import type { ModelSelectorGroup } from "@/components/ai/ModelSelector";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { isUnavailableModel } from "@/lib/ai-model-groups";

interface BuiltInSourceOptions {
  readonly loading?: boolean;
}

function providerEntry(group: ModelSelectorGroup): PickerEntry {
  return {
    id: group.id,
    kind: "provider",
    name: group.name,
    logo: (size) => createElement(ProviderLogo, { providerId: group.id, size }),
    readiness: "ready",
    providerId: group.id,
    testId: `ai-provider-${group.id}`,
  };
}

function pickerModels(group: ModelSelectorGroup): PickerModelGroup {
  return {
    id: group.id,
    models: group.models.map((model) => ({
      id: model.id,
      name: model.name,
      trust: model.trust,
      blockedReason: model.blockedReason,
      metadata: model.metadata,
      testId: `ai-model-option-${group.id}-${model.id}`,
      ...(isUnavailableModel(model) ? { unavailable: true } : {}),
    })),
  };
}

export function builtInPickerSource(
  groups: readonly ModelSelectorGroup[],
  options: BuiltInSourceOptions = {},
): PickerSource {
  const byId = new Map(groups.map((group) => [group.id, group]));
  return {
    id: "built-in",
    entries: groups.map(providerEntry),
    state: options.loading ? "loading" : "ready",
    groupsFor: (entryId) => {
      const group = byId.get(entryId);
      return group ? [pickerModels(group)] : [];
    },
  };
}

function sameModels(left: ModelSelectorGroup["models"], right: ModelSelectorGroup["models"]): boolean {
  return (
    left.length === right.length &&
    left.every((model, index) => {
      const other = right[index];
      return (
        model.id === other.id &&
        model.name === other.name &&
        model.trust === other.trust &&
        model.blockedReason === other.blockedReason &&
        model.metadata === other.metadata &&
        isUnavailableModel(model) === isUnavailableModel(other)
      );
    })
  );
}

function sameGroups(left: readonly ModelSelectorGroup[], right: readonly ModelSelectorGroup[]): boolean {
  return (
    left.length === right.length &&
    left.every((group, index) => {
      const other = right[index];
      return group.id === other.id && group.name === other.name && sameModels(group.models, other.models);
    })
  );
}

export function useBuiltInPickerSource(
  groups: readonly ModelSelectorGroup[],
  options: BuiltInSourceOptions = {},
): PickerSource {
  const loading = options.loading === true;
  const kept = useRef<{ groups: readonly ModelSelectorGroup[]; loading: boolean; source: PickerSource } | null>(null);
  const held = kept.current;
  if (held?.loading === loading && sameGroups(held.groups, groups)) return held.source;
  const source = builtInPickerSource(groups, { loading });
  kept.current = { groups, loading, source };
  return source;
}
