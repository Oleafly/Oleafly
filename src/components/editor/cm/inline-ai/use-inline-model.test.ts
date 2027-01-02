import { describe, expect, it } from "vitest";
import { inlineEffort } from "./use-inline-model";

describe("inlineEffort", () => {
  it("defaults to Low, or the nearest level, and keeps a level the model offers", () => {
    expect(inlineEffort(["low", "medium", "high"], null)).toEqual({ fallback: "low", value: "low" });
    expect(inlineEffort(["medium", "high"], null)).toEqual({ fallback: "medium", value: "medium" });
    expect(inlineEffort(["none", "high"], null)).toEqual({ fallback: "none", value: "none" });
    expect(inlineEffort(["none", "high"], "high")).toEqual({ fallback: "none", value: "high" });
    expect(inlineEffort(["low", "medium", "high"], "high")).toEqual({ fallback: "low", value: "high" });
    expect(inlineEffort(["low", "high"], "medium")).toEqual({ fallback: "low", value: "low" });
  });

  it("keeps thinking On once chosen for a model that can only switch it, and falls back to Low elsewhere", () => {
    expect(inlineEffort(["none"], null)).toEqual({ fallback: "none", value: "none" });
    expect(inlineEffort(["none"], "auto")).toEqual({ fallback: "none", value: "auto" });
    expect(inlineEffort(["low", "high"], "auto")).toEqual({ fallback: "low", value: "low" });
    expect(inlineEffort([], "auto")).toEqual({ fallback: undefined, value: undefined });
  });
});
