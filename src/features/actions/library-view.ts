import type { ActionLanguage, ActionRecord } from "@oleafly/actions";
import { fitsLanguage } from "./language";
import { PACKS, packGroup } from "./packs";
import { groupName, stepSummary } from "./step-text";
import { type ActionStore, groupKey } from "./store";

export interface ActionGroup {
  key: string;
  name: string;
  records: ActionRecord[];
}

/** Your own first, then the packs, then what the project brings. */
export function groupRecords(records: readonly ActionRecord[]): ActionGroup[] {
  const groups = new Map<string, ActionGroup>();
  for (const record of records) {
    const key = groupKey(record);
    const group = groups.get(key);
    if (group) group.records.push(record);
    else groups.set(key, { key, name: groupName(record), records: [record] });
  }
  const packs: string[] = PACKS.map(packGroup);
  const rank = ({ key, records: [first] }: ActionGroup) => {
    if (first.source === "project") return 1000;
    const pack = packs.indexOf(key);
    if (pack >= 0) return 500 + pack;
    return key === "" ? 0 : 1;
  };
  return [...groups.values()].sort((left, right) => rank(left) - rank(right));
}

/** Actions that can run here: their group is on and they fit the project. */
export function usableActions({ records, state }: Pick<ActionStore, "records" | "state">, language: ActionLanguage | null): ActionRecord[] {
  const off = new Set(state.offGroups);
  return records.filter((record) => !off.has(groupKey(record)) && fitsLanguage(record, language));
}

/** What a search looks through: the name, the group and the commands. */
export function searchText(record: ActionRecord): string {
  return `${record.name} ${groupName(record)} ${record.slash} ${record.steps.map(stepSummary).join(" ")}`;
}

export function matchesWords(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/u);
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}
