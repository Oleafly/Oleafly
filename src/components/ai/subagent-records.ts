import type { TurnRecord } from "@oleafly/ai-core";

type SubagentItem = Extract<TurnRecord["items"][number]["item"], { type: "subAgentActivity" }>;

const itemsByRecord = new WeakMap<TurnRecord, SubagentItem[]>();

export function subagentItems(record: TurnRecord): SubagentItem[] {
  let items = itemsByRecord.get(record);
  if (!items) {
    items = record.items.flatMap(({ item }) => (item.type === "subAgentActivity" ? [item] : []));
    itemsByRecord.set(record, items);
  }
  return items;
}

export function hasSubagentItems(record: TurnRecord): boolean {
  return subagentItems(record).length > 0;
}
