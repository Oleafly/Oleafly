import { termKill, termList, type TerminalSessionInfo } from "@/lib/terminal-ipc";
import type { TerminalTab } from "@/store/terminals";
import type { TerminalGroup, TerminalSplit } from "./terminal-groups";

const LAYOUT_KEY_PREFIX = "oleafly.terminal.layout.";

export interface TerminalLayout {
  groups: Array<{ direction: TerminalSplit; slots: number[] }>;
  active: number | null;
}

function layoutKey(projectId: string): string {
  return `${LAYOUT_KEY_PREFIX}${projectId}`;
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function readGroup(value: unknown): TerminalLayout["groups"][number] | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.direction !== "sideBySide" && record.direction !== "stacked") return null;
  if (!Array.isArray(record.slots)) return null;
  const slots = record.slots.filter(isSlot);
  return slots.length > 0 ? { direction: record.direction, slots } : null;
}

export function readTerminalLayout(projectId: string): TerminalLayout | null {
  try {
    const raw = sessionStorage.getItem(layoutKey(projectId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const groups = Array.isArray(record.groups) ? record.groups.flatMap((group) => readGroup(group) ?? []) : [];
    return { groups, active: isSlot(record.active) ? record.active : null };
  } catch {
    return null;
  }
}

export function writeTerminalLayout(
  projectId: string,
  tabs: readonly TerminalTab[],
  groups: readonly TerminalGroup[],
  activeId: string | null,
): void {
  try {
    if (tabs.length === 0) {
      forgetTerminalLayout(projectId);
      return;
    }
    const slotOf = new Map(tabs.map((tab) => [tab.id, tab.index]));
    const layout: TerminalLayout = {
      groups: groups.map((group) => ({
        direction: group.direction,
        slots: group.terminalIds.flatMap((id) => slotOf.get(id) ?? []),
      })),
      active: (activeId && slotOf.get(activeId)) || null,
    };
    sessionStorage.setItem(layoutKey(projectId), JSON.stringify(layout));
  } catch {
    return;
  }
}

export function adoptionOrder(
  sessions: readonly TerminalSessionInfo[],
  layout: TerminalLayout | null,
): TerminalSessionInfo[] {
  const order = new Map<number, number>();
  for (const slot of layout?.groups.flatMap((group) => group.slots) ?? []) {
    if (!order.has(slot)) order.set(slot, order.size);
  }
  const rank = (session: TerminalSessionInfo) => order.get(session.slot) ?? order.size + session.slot;
  return [...sessions].sort((left, right) => rank(left) - rank(right));
}

export function restoredGroups(tabs: readonly TerminalTab[], layout: TerminalLayout | null): TerminalGroup[] {
  const idOf = new Map(tabs.map((tab) => [tab.index, tab.id]));
  return (layout?.groups ?? []).flatMap((group) => {
    const terminalIds = group.slots.flatMap((slot) => idOf.get(slot) ?? []);
    const [first] = terminalIds;
    return first ? [{ id: first, terminalIds, direction: group.direction }] : [];
  });
}

function forgetTerminalLayout(projectId: string): void {
  try {
    sessionStorage.removeItem(layoutKey(projectId));
  } catch {
    return;
  }
}

export async function closeProjectTerminals(projectId: string): Promise<void> {
  forgetTerminalLayout(projectId);
  const sessions = await termList(projectId).catch(() => []);
  await Promise.all(sessions.map((session) => termKill(projectId, session.id).catch(() => {})));
}
