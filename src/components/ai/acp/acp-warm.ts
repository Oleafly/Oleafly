import { acpDisconnect, acpEvents, acpSessionDelete } from "@/lib/acp";
import {
  acpCancelStartInSlot, acpComposerId, acpSlotProject, acpStartInSlot, mergeAcpEvents, useAcpSessionsStore, type AcpPromptDraft,
} from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";

type State = ReturnType<typeof useAcpSessionsStore.getState>;

const ALIVE: ReadonlySet<string> = new Set(["connecting", "ready", "auth_required"]);
const wanted = new Map<string, string>();
const flights = new Map<string, { key: string; done: Promise<void> }>();

function warmKey(agentId: string, workspace: string): string {
  return `${agentId}\u0000${workspace}`;
}

function wantsWarm(slot: string, key: string, agentId: string): boolean {
  const state = useAcpSessionsStore.getState();
  return wanted.get(slot) === key && !state.activeByProject[slot] && state.composers[slot]?.agentId === agentId;
}

function removeWarm(slot: string, session: State["sessions"][string]): void {
  useComposerDrafts.getState().moveDraft(acpComposerId(slot, session.agentId, session.id), acpComposerId(slot, session.agentId));
  const project = acpSlotProject(slot);
  void acpSessionDelete(project, session.id, false)
    .catch(() => acpDisconnect(project, session.id))
    .catch(() => {})
    .finally(() => useAcpSessionsStore.getState().forgetSession(project, session.id));
}

function dropReplaced(state: State, previous: State): void {
  if (state.activeByProject === previous.activeByProject) return;
  for (const [slot, id] of Object.entries(previous.activeByProject)) {
    const session = id ? previous.sessions[id] : undefined;
    if (session && state.activeByProject[slot] !== id && previous.warm[session.id] !== undefined) removeWarm(slot, session);
  }
}

useAcpSessionsStore.subscribe(dropReplaced);

export function restartWarm(agentId: string): void {
  const state = useAcpSessionsStore.getState();
  for (const [slot, id] of Object.entries(state.activeByProject)) {
    const workspace = id ? state.warm[id] : undefined;
    if (!id || workspace === undefined || state.sessions[id]?.agentId !== agentId) continue;
    dropWarm(slot);
    void startWarm(slot, agentId, workspace);
  }
}

async function launch(slot: string, agentId: string, workspace: string, key: string): Promise<void> {
  if (!wantsWarm(slot, key, agentId)) return;
  const project = acpSlotProject(slot);
  const snapshot = await acpStartInSlot(slot, workspace, agentId).catch((error: unknown) => {
    if (wantsWarm(slot, key, agentId)) throw error;
    return null;
  });
  if (!snapshot) return;
  const id = snapshot.session.id;
  if (!wantsWarm(slot, key, agentId)) {
    await acpSessionDelete(project, id, false).catch(() => {});
    return;
  }
  const store = useAcpSessionsStore.getState();
  store.setSnapshot(snapshot);
  useAcpSessionsStore.setState((state) => ({ warm: { ...state.warm, [id]: workspace } }));
  useComposerDrafts.getState().moveDraft(acpComposerId(slot, agentId), acpComposerId(slot, agentId, id));
  store.setActive(slot, id);
  const page = await acpEvents(project, id, 0).catch(() => null);
  if (page) useAcpSessionsStore.setState((state) => ({ events: { ...state.events, [id]: mergeAcpEvents(state.events[id] ?? [], page.events) } }));
}

export function startWarm(slot: string, agentId: string, workspace: string): Promise<void> {
  const key = warmKey(agentId, workspace);
  wanted.set(slot, key);
  const current = flights.get(slot);
  if (current?.key === key) return current.done;
  if (current) void acpCancelStartInSlot(slot).catch(() => {});
  const done: Promise<void> = (current?.done ?? Promise.resolve())
    .catch(() => {})
    .then(() => launch(slot, agentId, workspace, key))
    .finally(() => {
      if (flights.get(slot)?.done === done) flights.delete(slot);
    });
  flights.set(slot, { key, done });
  return done;
}

export function dropWarm(slot: string): void {
  wanted.delete(slot);
  const state = useAcpSessionsStore.getState();
  const id = state.activeByProject[slot];
  if (id && state.warm[id] !== undefined) state.setActive(slot, null);
}

function adoptWarm(slot: string, agentId: string, workspace: string): string | null {
  const state = useAcpSessionsStore.getState();
  const id = state.activeByProject[slot];
  const session = id ? state.sessions[id] : undefined;
  if (!id || state.warm[id] !== workspace || session?.agentId !== agentId || !ALIVE.has(session.status)) return null;
  wanted.delete(slot);
  useAcpSessionsStore.setState(({ warm: { [id]: _adopted, ...warm } }) => ({ warm }));
  return id;
}

export async function startConversation(
  slot: string,
  agentId: string,
  workProjectId: string | null,
  draft?: AcpPromptDraft,
): Promise<void> {
  await flights.get(slot)?.done.catch(() => {});
  const store = useAcpSessionsStore.getState();
  const id = adoptWarm(slot, agentId, workProjectId ?? acpSlotProject(slot));
  if (!id) {
    await (draft ? store.startWithPrompt(slot, agentId, draft, workProjectId) : store.start(slot, agentId, workProjectId));
    return;
  }
  if (!draft) return;
  store.enqueue(id, draft);
  if (useAcpSessionsStore.getState().sessions[id]?.status === "ready") await store.dispatchQueued(slot, id);
}
