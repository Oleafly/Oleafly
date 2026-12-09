import { useMemo } from "react";
import { create } from "zustand";
import { announce } from "@/components/ui/announcer";
import { i18n } from "@/i18n";
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";

export type TerminalSplit = "sideBySide" | "stacked";

export interface TerminalGroup {
  readonly id: string;
  readonly terminalIds: readonly string[];
  readonly direction: TerminalSplit;
}

export const TERMINALS_PER_GROUP = 4;

export function terminalPaneId(id: string): string {
  return `terminal-pane-${id}`;
}

function single(id: string): TerminalGroup {
  return { id, terminalIds: [id], direction: "sideBySide" };
}

export function normalizeGroups(groups: readonly TerminalGroup[], tabIds: readonly string[]): TerminalGroup[] {
  const order = new Map(tabIds.map((id, index) => [id, index]));
  const seen = new Set<string>();
  const kept: TerminalGroup[] = [];
  for (const group of groups) {
    const terminalIds = group.terminalIds.filter((id) => {
      if (!order.has(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (terminalIds.length === 0) continue;
    kept.push(terminalIds.length === group.terminalIds.length ? group : { ...group, terminalIds });
  }
  for (const id of tabIds) if (!seen.has(id)) kept.push(single(id));
  const earliest = (group: TerminalGroup) => Math.min(...group.terminalIds.map((id) => order.get(id) ?? 0));
  return kept.sort((left, right) => earliest(left) - earliest(right));
}

export function listOrder(groups: readonly TerminalGroup[]): string[] {
  return groups.flatMap((group) => group.terminalIds);
}

export function groupOf(groups: readonly TerminalGroup[], id: string | null): TerminalGroup | undefined {
  return id === null ? undefined : groups.find((group) => group.terminalIds.includes(id));
}

export function withoutTerminals(groups: readonly TerminalGroup[], closing: ReadonlySet<string>): TerminalGroup[] {
  return groups.flatMap((group) => {
    const terminalIds = group.terminalIds.filter((id) => !closing.has(id));
    if (terminalIds.length === group.terminalIds.length) return [group];
    return terminalIds.length > 0 ? [{ ...group, terminalIds }] : [];
  });
}

export function splitGroups(
  groups: readonly TerminalGroup[],
  activeId: string,
  newId: string,
  direction: TerminalSplit,
): TerminalGroup[] {
  return withoutTerminals(groups, new Set([newId])).map((group) => {
    const at = group.terminalIds.indexOf(activeId);
    if (at < 0) return group;
    const terminalIds = [...group.terminalIds.slice(0, at + 1), newId, ...group.terminalIds.slice(at + 1)];
    return { ...group, terminalIds, direction };
  });
}

export function nextActiveAfterClose(
  groups: readonly TerminalGroup[],
  closing: ReadonlySet<string>,
  activeId: string | null,
  prefer?: string,
): string | null {
  const order = listOrder(groups);
  const remaining = order.filter((id) => !closing.has(id));
  if (activeId !== null && remaining.includes(activeId)) return activeId;
  if (prefer !== undefined && remaining.includes(prefer)) return prefer;
  if (remaining.length === 0 || activeId === null) return remaining[0] ?? null;
  const group = groupOf(groups, activeId)?.terminalIds ?? [];
  const at = group.indexOf(activeId);
  const sibling =
    group.slice(at + 1).find((id) => !closing.has(id)) ??
    group.slice(0, Math.max(0, at)).reverse().find((id) => !closing.has(id));
  if (sibling) return sibling;
  const position = order.slice(0, Math.max(0, order.indexOf(activeId))).filter((id) => !closing.has(id)).length;
  return remaining[position] ?? remaining[0];
}

export function cycleTerminals(groups: readonly TerminalGroup[], activeId: string | null, step: 1 | -1): string | null {
  const order = listOrder(groups);
  if (order.length < 2) return null;
  const at = Math.max(0, order.indexOf(activeId ?? ""));
  return order[(at + step + order.length) % order.length] ?? null;
}

export function splitLimitMessage(): string {
  return i18n.t(($) => $.workspace.terminal.splitLimit, { limit: TERMINALS_PER_GROUP });
}

export function splitRefusal(group: TerminalGroup | undefined, total: number): string | null {
  if (total >= TERMINAL_LIMIT) return terminalLimitMessage();
  if (group && group.terminalIds.length >= TERMINALS_PER_GROUP) return splitLimitMessage();
  return null;
}

interface TerminalGroupsState {
  groups: readonly TerminalGroup[];
}

export const useTerminalGroupsStore = create<TerminalGroupsState>(() => ({ groups: [] }));

export function currentTerminalGroups(): TerminalGroup[] {
  return normalizeGroups(
    useTerminalGroupsStore.getState().groups,
    useTerminalsStore.getState().tabs.map((tab) => tab.id),
  );
}

export function useTerminalGroups(): TerminalGroup[] {
  const tabs = useTerminalsStore((state) => state.tabs);
  const groups = useTerminalGroupsStore((state) => state.groups);
  return useMemo(() => normalizeGroups(groups, tabs.map((tab) => tab.id)), [groups, tabs]);
}

export function splitTerminal(direction: TerminalSplit): boolean {
  const terminals = useTerminalsStore.getState();
  const activeId = terminals.activeId;
  if (!terminals.projectId || activeId === null) return false;
  const groups = currentTerminalGroups();
  const group = groupOf(groups, activeId);
  if (!group) return false;
  const refusal = splitRefusal(group, terminals.tabs.length);
  if (refusal) {
    announce(refusal);
    return false;
  }
  const tab = terminals.addTerminal();
  if (!tab) return false;
  useTerminalGroupsStore.setState({ groups: splitGroups(groups, activeId, tab.id, direction) });
  if (group.terminalIds.length > 1 && group.direction !== direction) {
    announce(i18n.t(($) => $.workspace.terminal.relaid[direction]));
  }
  return true;
}

export function cycleTerminal(step: 1 | -1): void {
  const terminals = useTerminalsStore.getState();
  const next = cycleTerminals(currentTerminalGroups(), terminals.activeId, step);
  if (next !== null) terminals.activateTerminal(next);
}
