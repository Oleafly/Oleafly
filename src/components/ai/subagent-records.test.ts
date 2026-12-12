import type { TurnRecord } from "@oleafly/ai-core";
import { describe, expect, it } from "vitest";
import { hasSubagentItems, subagentItems } from "./subagent-records";

function record(items: TurnRecord["items"]): TurnRecord {
  return { items } as unknown as TurnRecord;
}

describe("subagent records", () => {
  it("lists a record's subagent items once and says whether it has any", () => {
    const update = { type: "subAgentActivity", agentId: "a1", label: "Searcher", kind: "started" };
    const withAgent = record([{ item: { type: "text", text: "hi" } }, { item: update }] as unknown as TurnRecord["items"]);
    const plain = record([{ item: { type: "text", text: "hi" } }] as unknown as TurnRecord["items"]);

    expect(subagentItems(withAgent)).toEqual([update]);
    expect(subagentItems(withAgent)).toBe(subagentItems(withAgent));
    expect(hasSubagentItems(withAgent)).toBe(true);
    expect(hasSubagentItems(plain)).toBe(false);
  });
});
