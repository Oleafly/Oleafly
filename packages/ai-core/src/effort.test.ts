import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  clampEffort,
  defaultEffortFor,
  EFFORT_LEVELS,
  effortChoicesFor,
  isEffortLevel,
  type EffortLevel,
  type ModelReasoningMetadata,
} from "./effort";
import { PROVIDERS } from "./providers";

interface EffortCase {
  provider: string;
  model: string;
  metadata: ModelReasoningMetadata | null;
  expected: EffortLevel[];
}

const cases: EffortCase[] = JSON.parse(
  readFileSync(
    join(process.cwd(), "crates/oleafly-agent/tests/fixtures/effort-cases.json"),
    "utf8",
  ),
);

const bundled: Record<string, Record<string, ModelReasoningMetadata>> = JSON.parse(
  readFileSync(join(process.cwd(), "src-tauri/resources/model-metadata.json"), "utf8"),
).providers;

describe("effortChoicesFor", () => {
  it.each(cases)("$provider $model", ({ provider, model, metadata, expected }) => {
    expect(effortChoicesFor(provider, model, metadata)).toEqual(expected);
  });

  it("ignores unknown option entries and effort names", () => {
    const metadata = {
      reasoning: true,
      reasoningOptions: [
        { type: "mystery" },
        { type: "effort", values: ["ultra", "high", "default", "low"] },
      ],
    } as unknown as ModelReasoningMetadata;
    expect(effortChoicesFor("openai", "gpt-6.1-sol", metadata)).toEqual(["low", "high"]);
  });

  it.each(
    PROVIDERS.filter(({ id }) => id !== "ollama").flatMap(({ id, models }) =>
      models.map((model) => ({ provider: id, model: model.id })),
    ),
  )("knows from the bundled list whether $provider $model thinks, and how little", ({ provider, model }) => {
    const metadata = bundled[provider][model];
    const choices = effortChoicesFor(provider, model, metadata);
    const offers = metadata.reasoning === true && provider !== "perplexity";
    expect(choices.length > 0).toBe(offers);
    if (offers) expect(["none", "minimal", "low"]).toContain(choices[0]);
  });
});

describe("defaultEffortFor", () => {
  it("names Max for the GLM models that always think and nothing elsewhere", () => {
    for (const model of ["glm-5.3", "GLM-5.3-Flash", "glm-6", "glm-5.10"]) {
      expect(defaultEffortFor("zai", model)).toBe("max");
    }
    for (const model of ["glm-5.2", "glm-4.6", "codegeex-4"]) expect(defaultEffortFor("zai", model)).toBeNull();
    expect(defaultEffortFor("openai", "glm-5.3")).toBeNull();
    expect(defaultEffortFor("anthropic", "claude-opus-5-5")).toBeNull();
  });
});

describe("clampEffort", () => {
  it("clamps to the nearest supported level, ties upward unless Low was asked for", () => {
    expect(clampEffort("xhigh", ["low", "medium", "high"])).toBe("high");
    expect(clampEffort("none", ["low", "medium", "high"])).toBe("low");
    expect(clampEffort("minimal", ["none", "low"])).toBe("low");
    expect(clampEffort("medium", ["low", "high"])).toBe("high");
    expect(clampEffort("low", ["none", "high"])).toBe("none");
    expect(clampEffort("low", ["minimal", "medium"])).toBe("minimal");
    expect(clampEffort("low", ["none", "medium", "high"])).toBe("medium");
    expect(clampEffort("high", ["high"])).toBe("high");
    expect(clampEffort("max", [])).toBeNull();
  });
});

describe("isEffortLevel", () => {
  it("accepts exactly the wire names", () => {
    for (const level of EFFORT_LEVELS) expect(isEffortLevel(level)).toBe(true);
    for (const value of ["off", "default", "", null, 3]) expect(isEffortLevel(value)).toBe(false);
  });
});
