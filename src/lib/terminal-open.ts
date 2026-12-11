import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";

const READY_WAIT_MS = 5000;
const AUTOSTART_SLOT = 1;
const autostarts = new Map<string, Promise<void>>();

function terminalsReady(projectId: string): boolean {
  const state = useTerminalsStore.getState();
  return state.projectId === projectId && !state.adopting;
}

export function whenTerminalsReady(projectId: string): Promise<boolean> {
  if (terminalsReady(projectId)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stop = useTerminalsStore.subscribe(() => {
      if (!terminalsReady(projectId)) return;
      window.clearTimeout(timer);
      stop();
      resolve(true);
    });
    const timer = window.setTimeout(() => {
      stop();
      resolve(false);
    }, READY_WAIT_MS);
  });
}

function addNewTerminal(): void {
  const terminals = useTerminalsStore.getState();
  if (terminals.projectId && terminals.tabs.length >= TERMINAL_LIMIT) {
    toast.infoUnique("terminal-limit", terminalLimitMessage());
    return;
  }
  terminals.addTerminal();
}

export function openNewTerminal(): void {
  useSettingsStore.getState().setTerminalOpen(true);
  const { projectId, adopting } = useTerminalsStore.getState();
  if (!projectId || !adopting) {
    addNewTerminal();
    return;
  }
  void whenTerminalsReady(projectId).then((ready) => {
    if (ready) addNewTerminal();
  });
}

export function projectTerminalStarted(projectId: string): Promise<void> {
  return autostarts.get(projectId) ?? Promise.resolve();
}

export function startProjectTerminal(projectId: string): () => void {
  const terminals = useTerminalsStore.getState();
  if (terminals.projectId !== projectId) terminals.setProject(projectId, true);
  const settings = useSettingsStore.getState();
  if (settings.terminalStartWithProject && !autostarts.has(projectId)) {
    const shell = { id: settings.terminalShell, path: settings.terminalShellPath };
    const started = import("@/lib/terminal-ipc")
      .then((ipc) => ipc.termSpawn(projectId, { shell, slot: AUTOSTART_SLOT }))
      .then(
        () => undefined,
        () => undefined,
      );
    autostarts.set(projectId, started);
    void started.then(() => autostarts.delete(projectId));
  }
  return () => {
    void import("@/lib/terminal-lifecycle")
      .then(({ forgetConfirmedLeave }) => forgetConfirmedLeave(projectId))
      .catch((error: unknown) => logError("forget the closed project", error));
    if (useFilesStore.getState().projectId !== null) return;
    if (useTerminalsStore.getState().projectId === projectId) useTerminalsStore.getState().setProject(null);
    void import("@/components/dock/terminal-layout")
      .then((layout) => layout.closeProjectTerminals(projectId))
      .catch((error: unknown) => logError("close project terminals", error));
  };
}
