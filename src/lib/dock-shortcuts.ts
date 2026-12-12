import { useSettingsStore } from "@/store/settings";
import { logError } from "@/lib/log";
import { isInsideTerminalDock } from "@/lib/terminal-keys";
import { openNewTerminal } from "@/lib/terminal-open";
import { terminalOwnsKey } from "@/lib/terminal-shortcut-guard";
import { matchesShortcut, useShortcutStore } from "@/store/shortcuts";
import { useTerminalsStore } from "@/store/terminals";
import { toggleZenMode } from "@/lib/zen-mode";

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
}

export function handleDockShortcut(event: KeyboardEvent): boolean {
  if (terminalOwnsKey(event)) return false;
  const bindings = useShortcutStore.getState().bindings;
  const settings = useSettingsStore.getState();
  if (matchesShortcut(event, bindings.toggleTerminal)) {
    event.preventDefault();
    event.stopPropagation();
    settings.setTerminalOpen(!settings.terminalOpen);
    return true;
  }
  if (matchesShortcut(event, bindings.toggleZenMode)) {
    event.preventDefault();
    event.stopPropagation();
    toggleZenMode();
    return true;
  }
  return false;
}

type Groups = typeof import("@/components/dock/terminal-groups");

function withGroups(run: (groups: Groups) => void): void {
  void import("@/components/dock/terminal-groups")
    .then(run)
    .catch((error: unknown) => logError("terminal shortcut", error));
}

export function handleTerminalTabShortcut(event: KeyboardEvent): boolean {
  const bindings = useShortcutStore.getState().bindings;
  if (matchesShortcut(event, bindings.newTerminal)) {
    consume(event);
    openNewTerminal();
    return true;
  }
  if (!isInsideTerminalDock(event.target)) return false;
  // Off macOS a focused terminal keeps Ctrl+PageDown and Ctrl+PageUp (vim's tab keys).
  if (terminalOwnsKey(event)) return false;
  const matches = (id: keyof typeof bindings) => matchesShortcut(event, bindings[id]);
  const step = (matches("nextTerminal") && 1) || (matches("previousTerminal") && -1);
  const split = (matches("splitTerminalSideBySide") && "sideBySide") || (matches("splitTerminalStacked") && "stacked");
  if (step || split) {
    consume(event);
    withGroups((groups) => (split ? groups.splitTerminal(split) : step && groups.cycleTerminal(step)));
    return true;
  }
  if (matchesShortcut(event, bindings.closeTerminal)) {
    const activeId = useTerminalsStore.getState().activeId;
    if (!activeId) return false;
    consume(event);
    if (event.repeat) return true;
    void import("@/lib/terminal-lifecycle")
      .then((lifecycle) => lifecycle.closeTerminals([activeId]))
      .catch((error: unknown) => logError("close terminal from shortcut", error));
    return true;
  }
  return false;
}
