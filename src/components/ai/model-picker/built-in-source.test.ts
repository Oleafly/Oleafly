// @vitest-environment jsdom
import { render, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PickerModelGroup } from "@/components/ai/assistant-contracts";
import type { ModelSelectorGroup } from "@/components/ai/ModelSelector";
import { configuredModelGroups, isUnavailableModel } from "@/lib/ai-model-groups";
import type { ModelMetadata, StoredModel } from "@/lib/tauri";
import { builtInPickerSource, useBuiltInPickerSource } from "./built-in-source";

const METADATA: ModelMetadata = {
  name: "",
  contextWindow: 8000,
  inputModalities: ["text"],
  outputModalities: ["text"],
  reasoning: false,
  attachment: false,
  structuredOutput: false,
  status: "active",
};

const GROUPS: ModelSelectorGroup[] = [
  {
    id: "openai",
    name: "OpenAI",
    models: [
      { id: "sol", name: "GPT Sol", trust: "verified" },
      { id: "old", name: "GPT Old", trust: "blocked", blockedReason: "Breaks tools" },
    ],
  },
  { id: "lab", name: "Lab", models: [] },
];

describe("builtInPickerSource", () => {
  it("makes one ready provider entry per configured group, with its logo", () => {
    const source = builtInPickerSource(GROUPS);
    expect(source.id).toBe("built-in");
    expect(source.state).toBe("ready");
    expect(source.entries.map((entry) => [entry.id, entry.kind, entry.name, entry.readiness, entry.providerId, entry.testId])).toEqual([
      ["openai", "provider", "OpenAI", "ready", "openai", "ai-provider-openai"],
      ["lab", "provider", "Lab", "ready", "lab", "ai-provider-lab"],
    ]);
    const { container } = render(source.entries[1].logo(16));
    expect(container).toHaveTextContent("L");
  });

  it("lists a provider's models with their trust and test ids, blocked ones included for the picker to sort out", () => {
    const source = builtInPickerSource(GROUPS);
    expect(source.groupsFor("openai")).toEqual([
      {
        id: "openai",
        models: [
          { id: "sol", name: "GPT Sol", trust: "verified", metadata: undefined, testId: "ai-model-option-openai-sol" },
          { id: "old", name: "GPT Old", trust: "blocked", blockedReason: "Breaks tools", metadata: undefined, testId: "ai-model-option-openai-old" },
        ],
      },
    ]);
    expect(source.groupsFor("lab")).toEqual([{ id: "lab", models: [] }]);
    expect(source.groupsFor("missing")).toEqual([]);
  });

  it("marks the current model its provider no longer offers as unavailable", () => {
    const sol: StoredModel = { id: "sol", name: "GPT Sol", enabled: true, source: "fetched" };
    const groups = configuredModelGroups(
      { keys: { openai: "sk" }, customProviders: [], providerModels: { openai: [sol] } },
      { keep: { providerId: "openai", modelId: "gpt-retired" } },
    );
    const [group] = builtInPickerSource(groups).groupsFor("openai") as readonly PickerModelGroup[];
    expect(group.models.map((model) => [model.id, isUnavailableModel(model)])).toEqual([
      ["sol", false],
      ["gpt-retired", true],
    ]);
  });

  it("says it is loading while the provider settings are still being read", () => {
    expect(builtInPickerSource([], { loading: true }).state).toBe("loading");
  });
});

describe("useBuiltInPickerSource", () => {
  it("keeps the same source while the groups describe the same models", () => {
    const { result, rerender } = renderHook(({ groups }) => useBuiltInPickerSource(groups), {
      initialProps: { groups: GROUPS },
    });
    const first = result.current;
    rerender({ groups: GROUPS.map((group) => ({ ...group, models: [...group.models] })) });
    expect(result.current).toBe(first);
    rerender({ groups: GROUPS.slice(0, 1) });
    expect(result.current).not.toBe(first);
    expect(result.current.entries).toHaveLength(1);
  });

  it("builds a new source when a model's trust or details change, or loading ends", () => {
    const { result, rerender } = renderHook(({ groups, loading }) => useBuiltInPickerSource(groups, { loading }), {
      initialProps: { groups: GROUPS, loading: true },
    });
    const loadingSource = result.current;
    expect(loadingSource.state).toBe("loading");
    rerender({ groups: GROUPS, loading: false });
    const ready = result.current;
    expect(ready).not.toBe(loadingSource);
    expect(ready.state).toBe("ready");
    const trusted = GROUPS.map((group) => ({
      ...group,
      models: group.models.map((model) => ({ ...model, trust: "verified" as const })),
    }));
    rerender({ groups: trusted, loading: false });
    expect(result.current).not.toBe(ready);
    expect(result.current.groupsFor("openai")).toHaveLength(1);
    const detailed = trusted.map((group) => ({
      ...group,
      models: group.models.map((model) => ({ ...model, metadata: { ...METADATA, name: model.name } })),
    }));
    const before = result.current;
    rerender({ groups: detailed, loading: false });
    expect(result.current).not.toBe(before);
  });

  it("builds a new source when a kept model is offered again under the same name", () => {
    const offered: StoredModel = { id: "lab-1", name: "lab-1", enabled: true, source: "custom" };
    const lab = { id: "lab", name: "Lab", baseURL: "http://localhost:1234/v1", keyOptional: true };
    const kept = configuredModelGroups(
      { keys: {}, customProviders: [lab], providerModels: { lab: [] } },
      { keep: { providerId: "lab", modelId: "lab-1" }, dropEmpty: false },
    );
    const listed = configuredModelGroups({ keys: {}, customProviders: [lab], providerModels: { lab: [offered] } });
    const { result, rerender } = renderHook(({ groups }) => useBuiltInPickerSource(groups), {
      initialProps: { groups: kept },
    });
    const first = result.current;
    rerender({ groups: listed });
    expect(result.current).not.toBe(first);
    const [group] = result.current.groupsFor("lab") as readonly PickerModelGroup[];
    expect(isUnavailableModel(group.models[0])).toBe(false);
  });
});
