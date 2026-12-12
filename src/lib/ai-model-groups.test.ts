import { describe, expect, it } from "vitest";
import { getProvider } from "@/lib/ai-providers";
import type { CustomProvider, StoredModel } from "@/lib/tauri";
import { configuredModelGroups, configuredProviders, isUnavailableModel, type ModelGroupSource } from "./ai-model-groups";

function stored(id: string, enabled = true, extra: Partial<StoredModel> = {}): StoredModel {
  return { id, name: id.toUpperCase(), enabled, source: "fetched", ...extra };
}

function source(overrides: Partial<ModelGroupSource> = {}): ModelGroupSource {
  return { keys: {}, customProviders: [], providerModels: {}, ...overrides };
}

const lmStudio: CustomProvider = {
  id: "lmstudio",
  name: "LM Studio",
  baseURL: "http://localhost:1234/v1",
  keyOptional: true,
};

describe("configured model groups", () => {
  it("lists providers with a key, or a key-optional custom provider, in catalog order", () => {
    const providers = configuredProviders(
      source({
        keys: { openai: "", anthropic: "•••", groq: "  " },
        customProviders: [lmStudio, { id: "lab", name: "Lab", baseURL: "http://lab.test/v1" }],
      }),
    );
    expect(providers.map((provider) => provider.id)).toEqual(["anthropic", "lmstudio"]);
  });

  it("uses enabled stored models, and the catalog when nothing is stored", () => {
    const groups = configuredModelGroups(
      source({
        keys: { openai: "sk", anthropic: "sk" },
        providerModels: { openai: [stored("a"), stored("b", false)] },
      }),
    );
    expect(groups.map((group) => group.id)).toEqual(["openai", "anthropic"]);
    expect(groups[0].models).toEqual([{ id: "a", name: "A" }]);
    expect(groups[1].models.map((model) => model.id)).toEqual(
      getProvider("anthropic")?.models.map((model) => model.id),
    );
  });

  it("lists the catalog's models first, under their catalog names", () => {
    const zai = getProvider("zai");
    const [first, second] = zai?.models ?? [];
    const groups = configuredModelGroups(
      source({
        keys: { zai: "sk" },
        providerModels: {
          zai: [
            stored("glm-4.5"),
            stored(second.id, true, { name: second.id }),
            stored("my-tune", true, { source: "custom", name: "My tune" }),
            stored(first.id, true, { name: first.id }),
          ],
        },
      }),
    );
    expect(groups[0].models).toEqual([
      { id: first.id, name: first.name },
      { id: second.id, name: second.name },
      { id: "glm-4.5", name: "GLM-4.5" },
      { id: "my-tune", name: "My tune" },
    ]);
  });

  it("an empty stored list leaves a provider without models; dropEmpty false keeps the group", () => {
    const empty = source({ keys: { openai: "sk" }, providerModels: { openai: [] } });
    expect(configuredModelGroups(empty).find((group) => group.id === "openai")).toBeUndefined();
    expect(configuredModelGroups(empty, { dropEmpty: false })).toEqual([
      { id: "openai", name: "OpenAI", models: [] },
    ]);
  });

  it("live Ollama tags replace the stored Ollama list", () => {
    const withOllama = source({
      keys: { ollama: "http://127.0.0.1:11434" },
      providerModels: { ollama: [stored("llama3.2")] },
    });
    expect(configuredModelGroups(withOllama, { liveOllama: ["glm-ocr", "llava"] })[0].models).toEqual([
      { id: "glm-ocr", name: "glm-ocr" },
      { id: "llava", name: "llava" },
    ]);
    expect(configuredModelGroups(withOllama, { liveOllama: [] })[0].models).toEqual([
      { id: "llama3.2", name: "Llama 3.2" },
    ]);
  });

  it("keeps the active model listed last, marked unavailable, when its provider no longer lists it", () => {
    const groups = configuredModelGroups(
      source({ keys: { openai: "sk" }, providerModels: { openai: [stored("a")] } }),
      { keep: { providerId: "openai", modelId: "gpt-legacy" } },
    );
    const kept = groups[0].models.at(-1);
    expect(kept).toEqual({ id: "gpt-legacy", name: "gpt-legacy", unavailable: true });
    expect(kept && isUnavailableModel(kept)).toBe(true);
    expect(isUnavailableModel(groups[0].models[0])).toBe(false);
    const unchanged = configuredModelGroups(
      source({ keys: { openai: "sk" }, providerModels: { openai: [stored("a")] } }),
      { keep: { providerId: "openai", modelId: "a" } },
    );
    expect(unchanged[0].models).toHaveLength(1);
    expect(isUnavailableModel(unchanged[0].models[0])).toBe(false);
  });

  it("keeps a hidden active model as a plain row with its stored name and facts", () => {
    const metadata = {
      name: "Hidden",
      inputModalities: ["text"],
      outputModalities: ["text"],
      toolCall: true,
      reasoning: false,
      attachment: false,
      structuredOutput: false,
      status: "active" as const,
    };
    const groups = configuredModelGroups(
      source({
        keys: { openai: "sk" },
        providerModels: { openai: [stored("a"), stored("gpt-6-luna", false), stored("quiet", false, { metadata })] },
      }),
      {
        keep: { providerId: "openai", modelId: "quiet" },
        toModel: (_providerId, model) => ({ id: model.id, name: model.name, metadata: model.metadata }),
      },
    );
    expect(groups[0].models.at(-1)).toEqual({ id: "quiet", name: "QUIET", metadata });
    const luna = getProvider("openai")?.models.find((model) => model.id === "gpt-6-luna");
    expect(luna?.name).toBeTruthy();
    const catalogName = configuredModelGroups(
      source({ keys: { openai: "sk" }, providerModels: { openai: [stored("gpt-6-luna", false)] } }),
      { keep: { providerId: "openai", modelId: "gpt-6-luna" } },
    );
    expect(catalogName[0].models).toEqual([{ id: "gpt-6-luna", name: luna?.name }]);
  });

  it("calls a kept model unavailable only when the provider's own list leaves it out", () => {
    const unlisted = configuredModelGroups(source({ customProviders: [lmStudio] }), {
      keep: { providerId: "lmstudio", modelId: "typed-by-hand" },
    });
    expect(unlisted[0].models).toEqual([{ id: "typed-by-hand", name: "typed-by-hand" }]);
    const ollama = (modelId: string) =>
      configuredModelGroups(
        source({ keys: { ollama: "http://localhost:11434" }, providerModels: { ollama: [stored("llama", false)] } }),
        { liveOllama: ["qwen:7b"], keep: { providerId: "ollama", modelId } },
      )[0].models;
    expect(ollama("llama")).toEqual([
      { id: "qwen:7b", name: "qwen:7b" },
      { id: "llama", name: "llama", unavailable: true },
    ]);
    expect(
      configuredModelGroups(
        source({ keys: { ollama: "http://localhost:11434" } }),
        { liveOllama: ["qwen:7b"], include: () => false, keep: { providerId: "ollama", modelId: "qwen:7b" } },
      )[0].models,
    ).toEqual([{ id: "qwen:7b", name: "qwen:7b" }]);
  });

  it("keeps nothing for a blank active model, so no phantom row appears", () => {
    const withCustom = source({
      customProviders: [lmStudio],
      providerModels: { lmstudio: [stored("qwen")] },
    });
    for (const modelId of ["", "  "]) {
      const groups = configuredModelGroups(withCustom, { keep: { providerId: "lmstudio", modelId } });
      expect(groups).toEqual([{ id: "lmstudio", name: "LM Studio", models: [{ id: "qwen", name: "QWEN" }] }]);
    }
    const empty = source({ customProviders: [lmStudio], providerModels: { lmstudio: [] } });
    expect(configuredModelGroups(empty, { keep: { providerId: "lmstudio", modelId: "" } })).toEqual([]);
  });

  it("include filters models and toModel decorates them", () => {
    const metadata = {
      name: "Vision",
      inputModalities: ["text", "image"],
      outputModalities: ["text"],
      toolCall: true,
      reasoning: false,
      attachment: true,
      structuredOutput: false,
      status: "active" as const,
    };
    const groups = configuredModelGroups(
      source({
        keys: { openai: "sk", anthropic: "sk" },
        providerModels: { openai: [stored("sees", true, { metadata }), stored("blind")], anthropic: [stored("x")] },
      }),
      {
        toModel: (providerId, model) => ({ id: model.id, name: `${providerId}:${model.name}`, metadata: model.metadata }),
        include: (_providerId, model) => model.metadata?.inputModalities.includes("image") === true,
      },
    );
    expect(groups).toEqual([{ id: "openai", name: "OpenAI", models: [{ id: "sees", name: "openai:SEES", metadata }] }]);
  });
});
