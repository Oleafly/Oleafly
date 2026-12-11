import { useTerminalsStore } from "@/store/terminals";
import { termForeground } from "./terminal-ipc";

interface TerminalSessionRecord {
  projectId: string;
  sessionId: string;
}

const sessions = new Map<string, TerminalSessionRecord>();

export function registerTerminalSession(tabId: string, projectId: string, sessionId: string): () => void {
  const record: TerminalSessionRecord = { projectId, sessionId };
  sessions.set(tabId, record);
  return () => {
    if (sessions.get(tabId) === record) sessions.delete(tabId);
  };
}

export function terminalSessionFor(tabId: string): { projectId: string; sessionId: string } | undefined {
  return sessions.get(tabId);
}

export interface TerminalTabJob {
  tabId: string | null;
  process: string | null;
}

function tabsBySession(): Map<string, string> {
  const found = new Map<string, string>();
  for (const tab of useTerminalsStore.getState().tabs) if (tab.sessionId) found.set(tab.sessionId, tab.id);
  for (const [tabId, record] of sessions) found.set(record.sessionId, tabId);
  return found;
}

export async function terminalJobs(projectId: string | null, tabIds?: readonly string[]): Promise<TerminalTabJob[]> {
  const tabs = tabsBySession();
  const asked = tabIds && [...tabs].flatMap(([sessionId, tabId]) => (tabIds.includes(tabId) ? [sessionId] : []));
  if (asked?.length === 0) return [];
  try {
    const jobs = await termForeground(projectId, asked);
    return jobs.map((job) => ({ tabId: tabs.get(job.id) ?? null, process: job.process }));
  } catch {
    return [];
  }
}
