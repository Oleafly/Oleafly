import { create } from "zustand";
import {
  currentTerminalGroups,
  listOrder,
  nextActiveAfterClose,
  useTerminalGroupsStore,
  withoutTerminals,
} from "@/components/dock/terminal-groups";
import { termKill } from "@/lib/terminal-ipc";
import { terminalJobs, terminalSessionFor } from "@/lib/terminal-sessions";
import { useFolderAccessStore } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";
import { useTerminalsStore } from "@/store/terminals";

export type TerminalStopReason = "close-tab" | "close-project" | "quit" | "restart";

export type TerminalPrompt =
  | {
      kind: "stop";
      reason: TerminalStopReason;
      jobs: ReadonlyArray<{ title: string | null; process: string | null }>;
    }
  | { kind: "launch"; title: string; description: string; commandLine: string };

export type ActiveTerminalPrompt = TerminalPrompt & { id: number };

interface TerminalPromptState {
  prompt: ActiveTerminalPrompt | null;
  host: symbol | null;
  answer(id: number, ok: boolean): void;
}

const CONFIRMED_LEAVE_MS = 60_000;
const PROMPT_HOST_WAIT_MS = 5_000;

let nextPromptId = 1;
const hosts: symbol[] = [];
const resolvers = new Map<number, (ok: boolean) => void>();
const hostWaiters = new Set<() => void>();
const confirmedLeaves = new Map<string, number>();

function unattendedAnswer(prompt: TerminalPrompt): boolean {
  return prompt.kind === "stop";
}

export const useTerminalPromptStore = create<TerminalPromptState>((set, get) => ({
  prompt: null,
  host: null,
  answer: (id, ok) => {
    const resolve = resolvers.get(id);
    resolvers.delete(id);
    if (get().prompt?.id === id) set({ prompt: null });
    resolve?.(ok);
  },
}));

export function requestTerminalPrompt(prompt: TerminalPrompt): Promise<boolean> {
  if (hosts.length === 0) return Promise.resolve(unattendedAnswer(prompt));
  const store = useTerminalPromptStore.getState();
  if (store.prompt) store.answer(store.prompt.id, false);
  const id = nextPromptId;
  nextPromptId += 1;
  return new Promise<boolean>((resolve) => {
    resolvers.set(id, resolve);
    useTerminalPromptStore.setState({ prompt: { ...prompt, id } });
  });
}

export function registerTerminalPromptHost(id = Symbol("terminal prompts")): () => void {
  hosts.push(id);
  useTerminalPromptStore.setState({ host: hosts[0] });
  for (const wake of hostWaiters) wake();
  return () => {
    const index = hosts.indexOf(id);
    if (index < 0) return;
    hosts.splice(index, 1);
    useTerminalPromptStore.setState({ host: hosts[0] ?? null });
    if (hosts.length > 0) return;
    const open = useTerminalPromptStore.getState().prompt;
    if (open) useTerminalPromptStore.getState().answer(open.id, unattendedAnswer(open));
  };
}

export function waitForTerminalPromptHost(timeoutMs: number): Promise<boolean> {
  if (hosts.length > 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      hostWaiters.delete(wake);
      resolve(true);
    };
    const timer = setTimeout(() => {
      hostWaiters.delete(wake);
      resolve(hosts.length > 0);
    }, timeoutMs);
    hostWaiters.add(wake);
  });
}

export async function confirmStopTerminals(request: {
  reason: TerminalStopReason;
  projectId?: string;
  tabIds?: readonly string[];
  mountPrompts?: () => void;
}): Promise<boolean> {
  if (!useSettingsStore.getState().terminalConfirmClose) return true;
  const projectId = request.projectId ?? (request.tabIds ? useTerminalsStore.getState().projectId : null);
  const leaving = request.reason === "close-project" ? projectId : null;
  const confirmedAt = leaving ? confirmedLeaves.get(leaving) : undefined;
  if (confirmedAt !== undefined && Date.now() - confirmedAt < CONFIRMED_LEAVE_MS) return true;
  const jobs = await terminalJobs(projectId, request.tabIds).catch(() => []);
  if (jobs.length === 0) return true;
  if (hosts.length === 0 && request.mountPrompts) {
    request.mountPrompts();
    await waitForTerminalPromptHost(PROMPT_HOST_WAIT_MS);
  }
  const tabs = useTerminalsStore.getState().tabs;
  const ok = await requestTerminalPrompt({
    kind: "stop",
    reason: request.reason,
    jobs: jobs.map((job) => ({
      title: tabs.find((tab) => tab.id === job.tabId)?.title ?? null,
      process: job.process,
    })),
  });
  if (ok && leaving) confirmedLeaves.set(leaving, Date.now());
  return ok;
}

export function forgetConfirmedLeave(projectId: string): void {
  confirmedLeaves.delete(projectId);
}

export function requestCloseTerminals(tabIds: readonly string[], close: () => void): Promise<boolean> {
  if (!useSettingsStore.getState().terminalConfirmClose) {
    close();
    return Promise.resolve(true);
  }
  return confirmStopTerminals({ reason: "close-tab", tabIds }).then((ok) => {
    if (ok) close();
    return ok;
  });
}

function stopSessions(tabIds: readonly string[]): void {
  const state = useTerminalsStore.getState();
  const stopping = new Map<string, string>();
  for (const id of tabIds) {
    const live = terminalSessionFor(id);
    if (live) stopping.set(live.sessionId, live.projectId);
    const adopted = state.tabs.find((tab) => tab.id === id)?.sessionId;
    if (adopted && state.projectId) stopping.set(adopted, state.projectId);
  }
  for (const [sessionId, projectId] of stopping) void termKill(projectId, sessionId).catch(() => {});
}

export function closeTerminalTabs(tabIds: readonly string[], prefer?: string): void {
  const closing = new Set(tabIds);
  stopSessions(tabIds);
  const state = useTerminalsStore.getState();
  const tabs = state.tabs.filter((tab) => !closing.has(tab.id));
  if (tabs.length === 0) useSettingsStore.getState().setTerminalOpen(false);
  if (tabs.length < state.tabs.length) {
    const groups = currentTerminalGroups();
    useTerminalsStore.setState({ tabs, activeId: nextActiveAfterClose(groups, closing, state.activeId, prefer) });
    useTerminalGroupsStore.setState({ groups: withoutTerminals(groups, closing) });
  }
  for (const id of tabIds) useFolderAccessStore.getState().forgetTerminal(id);
}

export function closeTerminals(tabIds: readonly string[], prefer?: string): Promise<boolean> {
  return requestCloseTerminals(tabIds, () => closeTerminalTabs(tabIds, prefer));
}

export type TerminalsAround = "others" | "above" | "below";

const AROUND: Readonly<Record<TerminalsAround, (index: number, anchor: number) => boolean>> = {
  others: (index, anchor) => index !== anchor,
  above: (index, anchor) => index < anchor,
  below: (index, anchor) => index > anchor,
};

export function terminalsAround(id: string, which: TerminalsAround): string[] {
  const order = listOrder(currentTerminalGroups());
  const anchor = order.indexOf(id);
  return anchor < 0 ? [] : order.filter((_other, index) => AROUND[which](index, anchor));
}

export function closeTerminalsAround(id: string, which: TerminalsAround): void {
  const ids = terminalsAround(id, which);
  if (ids.length > 0) void closeTerminals(ids, id);
}

export function resetTerminalLifecycleForTest(): void {
  confirmedLeaves.clear();
  const open = useTerminalPromptStore.getState().prompt;
  if (open) useTerminalPromptStore.getState().answer(open.id, false);
}
