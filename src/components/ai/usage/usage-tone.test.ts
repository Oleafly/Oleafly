import { describe, expect, it } from "vitest";
import { contextFraction, hasUsage, usageTone, usageTooltipLine, windowTone } from "./usage-tone";

describe("usage tone", () => {
  it("grades context use at 75 and 90 percent", () => {
    expect(usageTone(0.74)).toBe("normal");
    expect(usageTone(0.75)).toBe("warning");
    expect(usageTone(0.9)).toBe("warning");
    expect(usageTone(0.901)).toBe("critical");
    expect(usageTone(Number.NaN)).toBe("normal");
  });

  it("grades a plan window by its status before its utilization", () => {
    expect(windowTone({ id: "a", label: "5h", utilization: 0.1, status: "blocked" })).toBe("critical");
    expect(windowTone({ id: "a", label: "5h", utilization: 0.1, status: "warning" })).toBe("warning");
    expect(windowTone({ id: "a", label: "5h", utilization: 0.95 })).toBe("critical");
  });

  it("says a chat has usage as soon as any part of the meter has something to show", () => {
    expect(hasUsage({})).toBe(false);
    expect(hasUsage({ notes: ["Cache usage is in the report."] })).toBe(false);
    expect(hasUsage({ session: { inputTokens: 0, outputTokens: 0, turns: 0, steps: 0 } })).toBe(false);
    expect(hasUsage({ lastTurn: {} })).toBe(false);
    expect(hasUsage({ lastTurn: { steps: 0 } })).toBe(false);
    expect(hasUsage({ plan: { windows: [] } })).toBe(false);
    expect(hasUsage({ credit: { source: "provider" } })).toBe(false);
    expect(hasUsage({ models: [] })).toBe(false);

    expect(hasUsage({ context: { used: 0, size: 200_000 } })).toBe(true);
    expect(hasUsage({ lastTurn: { inputTokens: 0 } })).toBe(true);
    expect(hasUsage({ lastTurn: { outputTokens: 12 } })).toBe(true);
    expect(hasUsage({ lastTurn: { steps: 2 } })).toBe(true);
    expect(hasUsage({ session: { inputTokens: 120 } })).toBe(true);
    expect(hasUsage({ session: { steps: 1 } })).toBe(true);
    expect(hasUsage({ session: { costUsd: 0.01 } })).toBe(true);
    expect(hasUsage({ models: [{ model: "glm", tokens: 40 }] })).toBe(true);
    expect(hasUsage({ plan: { windows: [{ id: "5h", label: "5h", utilization: 0.2 }] } })).toBe(true);
    expect(hasUsage({ credit: { remainingUsd: 0, source: "provider" } })).toBe(true);
    expect(hasUsage({ budget: { spentUsd: 0 } })).toBe(true);
    expect(hasUsage({ planMarkdown: "Plan" })).toBe(true);
  });

  it("reads the share of the context window, or nothing when unknown", () => {
    expect(contextFraction({ context: { used: 50, size: 200 } })).toBe(0.25);
    expect(contextFraction({ context: { used: 500, size: 200 } })).toBe(1);
    expect(contextFraction({ context: { used: 5, size: 0 } })).toBeNull();
    expect(contextFraction({ context: { used: 5, size: -1 } })).toBeNull();
    expect(contextFraction({ context: { used: 5, size: Number.NaN } })).toBeNull();
    expect(contextFraction({ context: { used: Number.NaN, size: 200 } })).toBeNull();
    expect(contextFraction({})).toBeNull();
  });

  it("words the share of the context window for the model trigger's tooltip, or nothing when unknown", () => {
    expect(usageTooltipLine({ context: { used: 160_000, size: 200_000 } })).toBe("80% of the context window used");
    expect(usageTooltipLine({ context: { used: 1, size: 3 } })).toBe("33% of the context window used");
    expect(usageTooltipLine({ context: { used: 5, size: 0 } })).toBeNull();
    expect(usageTooltipLine({})).toBeNull();
  });
});
