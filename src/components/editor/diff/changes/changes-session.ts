import { create } from "zustand";
import type { ReviewConversation } from "@/features/pdf-review/model";

export interface ChangesTarget {
  projectId: string | null;
  conversation: ReviewConversation | null;
}

export function changesKey(conversation: ReviewConversation | null): string {
  if (!conversation) return "changes:none";
  return `changes:${conversation.kind}:${conversation.kind === "chat" ? conversation.chatId : conversation.sessionId}`;
}

export type TurnSelection = { mode: "latest" } | { mode: "pinned"; snapshotId: string };

export interface RevealRequest {
  id: number;
  snapshotId: string;
  path: string | null;
}

export interface ChangesSession {
  selection: TurnSelection;
  request: RevealRequest | null;
  collapsed: Readonly<Record<string, Readonly<Record<string, boolean>>>>;
}

export const LATEST: TurnSelection = { mode: "latest" };
export const EMPTY_SESSION: ChangesSession = { selection: LATEST, request: null, collapsed: {} };

interface ChangesSessionState {
  sessions: Readonly<Record<string, ChangesSession>>;
  request: (key: string, snapshotId: string, path: string | null) => number;
  select: (key: string, selection: TurnSelection) => void;
  settle: (key: string, id: number) => void;
  setCollapsed: (key: string, snapshotId: string, paths: readonly string[], collapsed: boolean) => void;
}

let lastRequest = 0;
const scrolls = new Map<string, number>();

function patched(
  sessions: ChangesSessionState["sessions"],
  key: string,
  change: (session: ChangesSession) => Partial<ChangesSession>,
): Pick<ChangesSessionState, "sessions"> {
  const current = sessions[key] ?? EMPTY_SESSION;
  return { sessions: { ...sessions, [key]: { ...current, ...change(current) } } };
}

export const useChangesSession = create<ChangesSessionState>((set) => ({
  sessions: {},
  request: (key, snapshotId, path) => {
    lastRequest += 1;
    const id = lastRequest;
    set((state) => patched(state.sessions, key, () => ({ request: { id, snapshotId, path } })));
    return id;
  },
  select: (key, selection) => set((state) => patched(state.sessions, key, () => ({ selection }))),
  settle: (key, id) =>
    set((state) => patched(state.sessions, key, (session) => (session.request?.id === id ? { request: null } : {}))),
  setCollapsed: (key, snapshotId, paths, collapsed) =>
    set((state) =>
      patched(state.sessions, key, (session) => ({
        collapsed: {
          ...session.collapsed,
          [snapshotId]: { ...session.collapsed[snapshotId], ...Object.fromEntries(paths.map((path) => [path, collapsed])) },
        },
      })),
    ),
}));

export function sessionFor(state: Pick<ChangesSessionState, "sessions">, key: string): ChangesSession {
  return state.sessions[key] ?? EMPTY_SESSION;
}

export function resolveTurn<T extends { snapshotId: string }>(turns: readonly T[], selection: TurnSelection): T | null {
  if (selection.mode === "pinned") {
    const pinned = turns.find((turn) => turn.snapshotId === selection.snapshotId);
    if (pinned) return pinned;
  }
  return turns[0] ?? null;
}

export function ringNeighbour(ring: readonly string[], from: string, dir: "next" | "prev"): string | null {
  const at = ring.indexOf(from);
  if (at < 0) return null;
  return ring[(at + (dir === "next" ? 1 : -1) + ring.length) % ring.length];
}

export function selectionFor(turns: readonly { snapshotId: string }[], snapshotId: string): TurnSelection {
  return turns[0]?.snapshotId === snapshotId ? LATEST : { mode: "pinned", snapshotId };
}

export function rememberScroll(key: string, snapshotId: string, top: number): void {
  scrolls.set(`${key}\n${snapshotId}`, top);
}

export function rememberedScroll(key: string, snapshotId: string): number | null {
  return scrolls.get(`${key}\n${snapshotId}`) ?? null;
}

export function forgetScroll(key: string, snapshotId: string): void {
  scrolls.delete(`${key}\n${snapshotId}`);
}
