import { describe, expect, it } from "vitest";
import { modelKey } from "@/lib/ai-model-state";
import type { ModelMetadata, StoredModel } from "@/lib/tauri";
import {
  customModelKeys,
  isNewModel,
  pickerModelClass,
  pickerOrder,
  rankModelSearch,
} from "./picker-rules";

const metadata = (overrides: Partial<ModelMetadata> = {}): ModelMetadata => ({
  name: "Model",
  contextWindow: 128000,
  outputLimit: 16384,
  inputModalities: ["text", "image"],
  outputModalities: ["text"],
  toolCall: true,
  reasoning: false,
  attachment: true,
  structuredOutput: true,
  status: "active",
  ...overrides,
});

const stored = (id: string, enabled = true, source: StoredModel["source"] = "builtin"): StoredModel => ({
  id,
  name: id,
  enabled,
  source,
});

describe("picker model classes", () => {
  const NOW = Date.parse("2026-12-06T12:00:00Z");
  const facts = (overrides: Partial<Parameters<typeof pickerModelClass>[2]> = {}) => ({
    favorite: false,
    custom: false,
    active: false,
    now: NOW,
    listed: new Set<string>(),
    ...overrides,
  });

  it("keys custom models by provider and id", () => {
    expect(
      customModelKeys({
        openai: [stored("gpt-6-luna"), stored("my-tune", true, "custom")],
        lab: [stored("lab-1", true, "custom")],
        empty: undefined,
      }),
    ).toEqual(new Set([modelKey("openai", "my-tune"), modelKey("lab", "lab-1")]));
  });

  it("keeps a curated provider's catalog models current and folds the rest as legacy", () => {
    expect(pickerModelClass("openai", { id: "gpt-6-luna" }, facts())).toBe("current");
    expect(pickerModelClass("openai", { id: "gpt-4o" }, facts())).toBe("legacy");
    expect(pickerModelClass("openai", { id: "gpt-4o" }, facts({ favorite: true }))).toBe("current");
    expect(pickerModelClass("openai", { id: "my-tune" }, facts({ custom: true }))).toBe("current");
    expect(pickerModelClass("openai", { id: "gpt-4o" }, facts({ active: true }))).toBe("legacy");
  });

  it("keeps a model released in the last 30 days current until the catalog catches up", () => {
    const recent = metadata({ releaseDate: "2026-11-20" });
    expect(pickerModelClass("openai", { id: "gpt-7", metadata: recent }, facts())).toBe("current");
    expect(pickerModelClass("openai", { id: "gpt-7", metadata: metadata({ releaseDate: "2026-10-01" }) }, facts())).toBe(
      "legacy",
    );
    expect(pickerModelClass("openai", { id: "gpt-7", metadata: metadata({ releaseDate: "2027-01-01" }) }, facts())).toBe(
      "legacy",
    );
  });

  it("folds deprecated models everywhere unless they are favorites", () => {
    const old = metadata({ status: "deprecated" });
    expect(pickerModelClass("openai", { id: "gpt-6-luna", metadata: old }, facts())).toBe("legacy");
    expect(pickerModelClass("lab", { id: "lab-1", metadata: old }, facts())).toBe("legacy");
    expect(pickerModelClass("openai", { id: "gpt-6-luna", metadata: old }, facts({ favorite: true }))).toBe("current");
  });

  it("keeps every model current for custom providers, Ollama and agents, which have no catalog", () => {
    expect(pickerModelClass("lab", { id: "anything" }, facts())).toBe("current");
    expect(pickerModelClass("ollama", { id: "mistral-nemo:12b" }, facts())).toBe("current");
    expect(pickerModelClass(null, { id: "gpt-6.1-sol" }, facts())).toBe("current");
  });

  it("folds a dated snapshot whose undated model is listed beside it, on every kind of provider", () => {
    const listed = new Set(["gpt-6-luna", "gpt-6-luna-2026-11-20", "lab-1", "lab-1-20261120", "claude-sonnet-5-5"]);
    const recent = metadata({ releaseDate: "2026-11-20" });
    expect(pickerModelClass("openai", { id: "gpt-6-luna-2026-11-20", metadata: recent }, facts({ listed }))).toBe(
      "legacy",
    );
    expect(pickerModelClass("lab", { id: "lab-1-20261120" }, facts({ listed }))).toBe("legacy");
    expect(pickerModelClass("lab", { id: "lab-1@20261120" }, facts({ listed }))).toBe("legacy");
    expect(pickerModelClass(null, { id: "lab-1-2026-11-20" }, facts({ listed }))).toBe("legacy");
    expect(pickerModelClass("lab", { id: "lab-1-20261120" }, facts({ listed, favorite: true }))).toBe("current");
    expect(pickerModelClass("lab", { id: "lab-1-20261120" }, facts())).toBe("current");
    expect(pickerModelClass("lab", { id: "claude-sonnet-5-5-20261120" }, facts({ listed }))).toBe("legacy");
    expect(pickerModelClass("lab", { id: "lab-1-8192" }, facts({ listed }))).toBe("current");
    expect(pickerModelClass("lab", { id: "lab-1-20261320" }, facts({ listed }))).toBe("current");
    expect(pickerModelClass("lab", { id: "lab-1-2026-11" }, facts({ listed }))).toBe("current");
  });

  it("leaves out blocked models and models that cannot answer in text, unless one is the active model", () => {
    expect(pickerModelClass("openai", { id: "gpt-6-luna", trust: "blocked" }, facts())).toBe("excluded");
    const embedding = metadata({ outputModalities: ["embedding"] });
    const speech = metadata({ inputModalities: ["audio"], outputModalities: ["text"] });
    expect(pickerModelClass("openai", { id: "gpt-6-luna", metadata: embedding }, facts())).toBe("excluded");
    expect(pickerModelClass("openai", { id: "gpt-6-luna", metadata: speech }, facts())).toBe("excluded");
    expect(pickerModelClass("openai", { id: "gpt-6-luna", trust: "blocked" }, facts({ active: true }))).toBe("current");
  });

  it("reads missing or empty modalities as text", () => {
    const shown = (inputModalities: string[], outputModalities: string[]) =>
      pickerModelClass("lab", { id: "x", metadata: metadata({ inputModalities, outputModalities }) }, facts());
    expect(pickerModelClass("lab", { id: "x" }, facts())).toBe("current");
    expect(shown([], [])).toBe("current");
    expect(shown(["text", "image"], ["text"])).toBe("current");
    expect(shown(["text"], ["image"])).toBe("excluded");
  });

  it("marks a model new for seven days after its release, never before it or once deprecated", () => {
    expect(isNewModel(metadata({ releaseDate: "2026-12-01" }), NOW)).toBe(true);
    expect(isNewModel(metadata({ releaseDate: "2026-11-28" }), NOW)).toBe(false);
    expect(isNewModel(metadata({ releaseDate: "2026-12-09" }), NOW)).toBe(false);
    expect(isNewModel(metadata({ releaseDate: "2026-12-05", status: "deprecated" }), NOW)).toBe(false);
    expect(isNewModel(metadata({ releaseDate: "soon" }), NOW)).toBe(false);
    expect(isNewModel(undefined, NOW)).toBe(false);
  });
});

describe("picker order", () => {
  const models = [
    { id: "a", favorite: false, legacy: false },
    { id: "b", favorite: false, legacy: true },
    { id: "c", favorite: true, legacy: false },
    { id: "d", favorite: true, legacy: true },
    { id: "e", favorite: false, legacy: false },
    { id: "f", favorite: false, legacy: true },
  ];

  it("puts favorites first, keeps the rest in list order and folds the legacy models that are not favorites", () => {
    const order = pickerOrder(
      models,
      (model) => model.favorite,
      (model) => model.legacy,
    );
    expect(order.shown.map((model) => model.id)).toEqual(["c", "d", "a", "e"]);
    expect(order.folded.map((model) => model.id)).toEqual(["b", "f"]);
  });

  it("folds nothing when no model is legacy", () => {
    const order = pickerOrder(
      models,
      () => false,
      () => false,
    );
    expect(order.shown.map((model) => model.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(order.folded).toEqual([]);
  });
});

describe("ranked model search", () => {
  const atlas = ["5.5", "5", "4.8", "4.7", "4.6", "4.5"].map((version) => ({
    name: `Neo Atlas ${version}`,
    id: `neo-atlas-${version}`,
    about: ["lab", "Lab"],
    favorite: false,
  }));
  const names = (query: string, candidates = atlas) => rankModelSearch(candidates, query).map((model) => model.name);

  it("keeps the list order for equal matches, wherever the match falls", () => {
    expect(names("atlas 4")).toEqual(["Neo Atlas 4.8", "Neo Atlas 4.7", "Neo Atlas 4.6", "Neo Atlas 4.5"]);
  });

  it("ranks a word start above a match inside a word", () => {
    expect(names("atlas 5")).toEqual(["Neo Atlas 5.5", "Neo Atlas 5", "Neo Atlas 4.5"]);
  });

  it("gives short tokens no gapped match", () => {
    expect(names("atlas 5.")).toEqual(["Neo Atlas 5.5"]);
  });

  it("puts an exact name first, ahead of newer models that extend it", () => {
    expect(names("  neo   ATLAS 5 ")[0]).toBe("Neo Atlas 5");
  });

  it("ranks whole words above letters found with gaps", () => {
    const hub = { name: "Neo Atlas 5", id: "neo-atlas-5", about: ["Relay Hub", "OpenRouter"], favorite: false };
    const rely = { name: "Neo Rely", id: "neo-rely", about: ["Lab"], favorite: false };
    expect(names("rely neo", [hub, rely])).toEqual(["Neo Rely", "Neo Atlas 5"]);
    expect(names("relay neo", [rely, hub])).toEqual(["Neo Atlas 5"]);
  });

  it("leaves out a model when any word matches nothing, and searches ids and providers too", () => {
    expect(names("atlas zebra")).toEqual([]);
    expect(names("neo-atlas-4.6")).toEqual(["Neo Atlas 4.6"]);
    expect(names("lab").length).toBe(6);
  });

  it("lifts favorites by a fixed bonus and puts them first on a tie", () => {
    const starred = atlas.map((model) => ({ ...model, favorite: model.name === "Neo Atlas 4.5" }));
    expect(names("atlas 4", starred)[0]).toBe("Neo Atlas 4.5");
    expect(names("atlas 5", starred)).toEqual(["Neo Atlas 4.5", "Neo Atlas 5.5", "Neo Atlas 5"]);
    const plain = { name: "Lab one", id: "a", about: [], favorite: false };
    const favorite = { name: "Zeta", id: "b", about: ["x", "xlab"], favorite: true };
    expect(names("lab", [plain, favorite])).toEqual(["Zeta", "Lab one"]);
  });

  it("returns everything in order for an empty query", () => {
    expect(names("   ")).toEqual(atlas.map((model) => model.name));
  });
});
