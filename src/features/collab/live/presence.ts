import { type ChangeDesc, ChangeSet, EditorSelection } from "@codemirror/state";
import { type DocumentSession, type RemoteChange, subscribeEdits } from "@oleafly/editor/document-session";
import { logError } from "@/lib/log";
import type { LivePeer } from "./live-store";

export interface Spot {
  head: number;
  anchor: number;
}

export interface LoggedChange {
  changes: ChangeDesc;
  at: number;
  remote: boolean;
}

export const ECHO_WINDOW_MS = 5_000;
export const ECHO_CHANGES = 64;

export function mapSpot(spot: Spot, changes: ChangeDesc, remote = false): Spot {
  if (spot.head === spot.anchor) {
    const at = changes.mapPos(spot.head, remote ? 1 : -1);
    return { head: at, anchor: at };
  }
  const range = EditorSelection.range(spot.anchor, spot.head).map(changes);
  return { head: range.head, anchor: range.anchor };
}

export function logChange(
  recent: readonly LoggedChange[],
  changes: ChangeDesc,
  at: number,
  remote: boolean,
): LoggedChange[] {
  const kept = recent.filter((entry) => at - entry.at <= ECHO_WINDOW_MS).slice(1 - ECHO_CHANGES);
  kept.push({ changes, at, remote });
  return kept;
}

export function lagsBehind(report: Spot, shown: Spot, recent: readonly LoggedChange[], now: number): boolean {
  const fresh = recent.filter((entry) => now - entry.at <= ECHO_WINDOW_MS);
  for (let start = fresh.length; start >= 0; start -= 1) {
    let spot: Spot | null = report;
    for (let index = start; spot && index < fresh.length; index += 1) {
      const { changes, remote } = fresh[index];
      spot = Math.max(spot.head, spot.anchor) <= changes.length ? mapSpot(spot, changes, remote) : null;
    }
    if (spot?.head === shown.head && spot.anchor === shown.anchor) return true;
  }
  return false;
}

export interface SpotTracker {
  place(id: string, spot: Spot): void;
  spotOf(id: string): Spot | undefined;
  lagsBehind(id: string, report: Spot): boolean;
  forget(id: string): void;
  stop(): void;
}

export function trackSpots(session: Pick<DocumentSession, "subscribe" | "subscribeLocal" | "text">): SpotTracker {
  let recent: readonly LoggedChange[] = [];
  const shown = new Map<string, Spot>();
  const record = ({ edits }: RemoteChange, remote: boolean) => {
    try {
      const grown = edits.reduce((total, edit) => total + edit.insert.length - (edit.to - edit.from), 0);
      const changes = ChangeSet.of(edits, session.text().length - grown);
      recent = logChange(recent, changes, Date.now(), remote);
      for (const [id, spot] of shown) shown.set(id, mapSpot(spot, changes, remote));
    } catch (error) {
      recent = [];
      shown.clear();
      void logError("collab caret tracking", error);
    }
  };
  const stop = subscribeEdits(
    session,
    (change) => record(change, true),
    (change) => record(change, false),
  );
  return {
    place: (id, spot) => shown.set(id, spot),
    spotOf: (id) => shown.get(id),
    lagsBehind: (id, report) => {
      const spot = shown.get(id);
      return spot !== undefined && lagsBehind(report, spot, recent, Date.now());
    },
    forget: (id) => shown.delete(id),
    stop,
  };
}

export interface Presence {
  path: string | null;
  cursor: number | null;
  anchor: number | null;
}

export const PRESENCE_INTERVAL_MS = 150;
export const PRESENCE_KEEP_ALIVE_MS = 15_000;
export const PRESENCE_ANNOUNCE_JITTER_MS = 250;

const peerJoinedListeners = new Set<() => void>();

export function announcePeerJoined(): void {
  for (const listener of peerJoinedListeners) listener();
}

export interface PresencePublisher {
  schedule(): void;
  dispose(): void;
}

const sameAs = (a: Presence | null, b: Presence) =>
  a !== null && a.path === b.path && a.cursor === b.cursor && a.anchor === b.anchor;

export function createPresencePublisher(
  read: () => Presence | null,
  send: (presence: Presence) => void,
  leave: () => void,
): PresencePublisher {
  let lastAt = Number.NEGATIVE_INFINITY;
  let lastSent: Presence | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let announce: ReturnType<typeof setTimeout> | null = null;
  const resend = () => {
    if (disposed || lastSent === null) return;
    lastSent = read() ?? lastSent;
    send(lastSent);
  };
  const keepAlive = setInterval(resend, PRESENCE_KEEP_ALIVE_MS);
  const onPeerJoined = () => {
    if (disposed || lastSent === null || announce !== null) return;
    announce = setTimeout(() => {
      announce = null;
      resend();
    }, Math.floor(Math.random() * PRESENCE_ANNOUNCE_JITTER_MS));
  };
  peerJoinedListeners.add(onPeerJoined);

  const publish = () => {
    timer = null;
    if (disposed) return;
    lastAt = Date.now();
    const presence = read();
    if (presence === null) {
      if (lastSent === null) return;
      lastSent = null;
      leave();
      return;
    }
    if (sameAs(lastSent, presence)) return;
    lastSent = presence;
    send(presence);
  };

  return {
    schedule: () => {
      if (disposed || timer !== null) return;
      const wait = lastAt + PRESENCE_INTERVAL_MS - Date.now();
      if (wait <= 0) publish();
      else timer = setTimeout(publish, wait);
    },
    dispose: () => {
      disposed = true;
      clearInterval(keepAlive);
      peerJoinedListeners.delete(onPeerJoined);
      if (announce !== null) clearTimeout(announce);
      announce = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

export interface PeerCursor {
  id: string;
  name: string | null;
  hue: number;
  head: number;
  anchor: number;
}

export function peerCursors(peers: Readonly<Record<string, LivePeer>>, path: string | null): PeerCursor[] {
  if (!path) return [];
  const cursors: PeerCursor[] = [];
  for (const peer of Object.values(peers)) {
    if (peer.path !== path || peer.cursor === null) continue;
    cursors.push({
      id: peer.deviceId,
      name: peer.person?.display_name ?? null,
      hue: peer.hue,
      head: peer.cursor,
      anchor: peer.anchor ?? peer.cursor,
    });
  }
  return cursors;
}

export function inOrder(scope: string): (call: () => Promise<void>) => void {
  let last = Promise.resolve();
  return (call) => {
    last = last.then(call).catch((error: unknown) => logError(scope, error));
  };
}
