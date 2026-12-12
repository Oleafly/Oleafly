import { i18n } from "@/i18n";
import type { TerminalExit } from "@/lib/terminal-ipc";
import {
  defaultTerminalTitle,
  isTerminalColorKey,
  normalizeTerminalTitle,
  readTerminalSlots,
  terminalTitlesKey,
  useTerminalsStore,
  type TerminalColorKey,
  type TerminalSlot,
  type TerminalTab,
} from "@/store/terminals";

function writeSlots(projectId: string, slots: Record<string, TerminalSlot>): void {
  try {
    const key = terminalTitlesKey(projectId);
    const stored: Record<string, string | TerminalSlot> = {};
    for (const [slotKey, slot] of Object.entries(slots)) {
      if (slot.color) stored[slotKey] = slot.title ? { title: slot.title, color: slot.color } : { color: slot.color };
      else if (slot.title) stored[slotKey] = slot.title;
    }
    if (Object.keys(stored).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(stored));
  } catch {
    return;
  }
}

function updateSlot(projectId: string, tab: TerminalTab, change: (slot: TerminalSlot) => void): void {
  const slots = readTerminalSlots(projectId);
  const slot = slots[String(tab.index)] ?? {};
  change(slot);
  if (slot.title || slot.color) slots[String(tab.index)] = slot;
  else delete slots[String(tab.index)];
  writeSlots(projectId, slots);
}

function updateTab(id: string, change: (tab: TerminalTab) => Partial<TerminalTab>): TerminalTab | null {
  const state = useTerminalsStore.getState();
  const tab = state.tabs.find((candidate) => candidate.id === id);
  if (!state.projectId || !tab) return null;
  const next = { ...tab, ...change(tab) };
  if (next.title !== tab.title || next.color !== tab.color) {
    useTerminalsStore.setState({ tabs: state.tabs.map((candidate) => (candidate.id === id ? next : candidate)) });
  }
  return next;
}

export function terminalLabel(tab: TerminalTab): string {
  if (tab.title !== defaultTerminalTitle(tab.index)) return tab.title;
  return (tab.busy && tab.program) || tab.title;
}

export function terminalTooltip(tab: TerminalTab): string {
  return tab.oscTitle || (tab.busy && tab.program) || tab.title;
}

export function terminalExitMessage(title: string, exit: TerminalExit | undefined): string | null {
  if (exit?.signal) return i18n.t(($) => $.workspace.terminal.stoppedBySignal, { title, signal: exit.signal });
  if (exit?.code) return i18n.t(($) => $.workspace.terminal.exitedWithCode, { title, code: exit.code });
  return null;
}

export function renameTerminal(id: string, title: string): void {
  const projectId = useTerminalsStore.getState().projectId;
  const tab = updateTab(id, (current) => ({ title: normalizeTerminalTitle(title, current.index) }));
  if (!projectId || !tab) return;
  updateSlot(projectId, tab, (slot) => {
    if (tab.title === defaultTerminalTitle(tab.index)) delete slot.title;
    else slot.title = tab.title;
  });
}

export function setTerminalColor(id: string, color: TerminalColorKey | null): void {
  const projectId = useTerminalsStore.getState().projectId;
  const tab = updateTab(id, () => ({ color: isTerminalColorKey(color) ? color : null }));
  if (!projectId || !tab) return;
  updateSlot(projectId, tab, (slot) => {
    if (tab.color) slot.color = tab.color;
    else delete slot.color;
  });
}
