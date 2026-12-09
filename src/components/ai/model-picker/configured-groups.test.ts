// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/tauri";
import { configuredBuiltInGroups, useConfiguredBuiltInGroups } from "./configured-groups";

const mocks = vi.hoisted(() => ({
  config: null as AppConfig | null,
  listOllamaModels: vi.fn(async (_host: string): Promise<string[]> => []),
}));

vi.mock("@/hooks/use-provider-config", () => ({
  useProviderConfig: () => ({ config: mocks.config, failed: false }),
}));

vi.mock("@/lib/ollama", () => ({ listOllamaModels: mocks.listOllamaModels }));

function config(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ai_provider: "anthropic",
    ai_model: "claude-sonnet-5-5",
    ai_keys: { anthropic: "key", openai: "key" },
    ai_provider_models: {
      anthropic: [
        { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", enabled: true, source: "builtin" },
        { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", enabled: false, source: "builtin" },
        { id: "claude-opus-5-5", name: "Claude Opus 5.5", enabled: true, source: "builtin" },
      ],
    },
    ai_model_probes: {
      "anthropic/claude-opus-5-5": { verdict: "blocked", reason: "Loops on tools", probedAt: 1 },
    },
    ...overrides,
  } as AppConfig;
}

describe("configuredBuiltInGroups", () => {
  it("lists configured providers only, with their enabled models and probe verdicts", () => {
    const groups = configuredBuiltInGroups(config());
    expect(groups.map((group) => group.id)).toEqual(["openai", "anthropic"]);
    const anthropic = groups.find((group) => group.id === "anthropic");
    expect(anthropic?.models.map((model) => [model.id, model.trust])).toEqual([
      ["claude-opus-5-5", "blocked"],
      ["claude-sonnet-5-5", undefined],
    ]);
    expect(anthropic?.models.find((model) => model.id === "claude-opus-5-5")?.blockedReason).toBe("Loops on tools");
  });

  it("shows a provider's catalog models when it has no list of its own", () => {
    const openai = configuredBuiltInGroups(config()).find((group) => group.id === "openai");
    expect(openai?.models.length).toBeGreaterThan(0);
    expect(openai?.models.every((model) => model.trust === undefined)).toBe(true);
  });
});

describe("useConfiguredBuiltInGroups", () => {
  it("is empty until the provider settings load, then lists the configured groups", () => {
    mocks.config = null;
    const { result, rerender } = renderHook(() => useConfiguredBuiltInGroups());
    expect(result.current).toEqual([]);
    mocks.config = config({ ai_keys: { anthropic: "key" } });
    rerender();
    expect(result.current.map((group) => group.id)).toEqual(["anthropic"]);
    expect(mocks.listOllamaModels).not.toHaveBeenCalled();
  });

  it("lists the models Ollama has installed, as the assistant does", async () => {
    mocks.listOllamaModels.mockResolvedValue(["llama-local:8b", "mistral-local:7b"]);
    mocks.config = config({ ai_provider: "ollama", ai_model: "llama-local:8b", ai_keys: { ollama: "http://localhost:11434" } });
    const { result } = renderHook(() => useConfiguredBuiltInGroups());
    await waitFor(() =>
      expect(result.current.find((group) => group.id === "ollama")?.models.map((model) => model.id)).toEqual([
        "llama-local:8b",
        "mistral-local:7b",
      ]),
    );
    expect(mocks.listOllamaModels).toHaveBeenCalledWith("http://localhost:11434");
  });
});
