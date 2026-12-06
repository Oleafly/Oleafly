import { isTauri } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { logError } from "@/lib/log";
import { WINDOW_CLOSED_EVENT } from "@/lib/tauri-windows";
import { currentWindowLabel, listenHere } from "@/lib/window-events";
import { lfLineEndings, noteVersion } from "./notes-service";

export const NOTE_PRESENCE_EVENT = "notes:presence";
export const NOTE_FOLLOW_EVENT = "notes:follow";

export const FOLLOW_MIN_INTERVAL_MS = 40;
export const FOLLOW_MAX_INTERVAL_MS = 400;
export const PEER_WRITE_GRACE_MS = 300;
export const FOLLOW_APPLY_SHARE = 3;
const KEPT_WRITES = 16;

export interface NotePresence {
  kind: "hello" | "here" | "gone";
  note: string;
  window: string;
}

export type FollowMessage =
  | { kind: "text"; note: string; window: string; seq: number; text: string }
  | { kind: "write"; note: string; window: string; seq: number; version: string };

export interface FollowReceiver {
  receive(message: FollowMessage): void;
  greet(window: string): void;
}

export interface FollowTransport {
  self(): string | null;
  peers(note: string): readonly string[];
  send(to: readonly string[], message: FollowMessage): void;
  attach(note: string, receiver: FollowReceiver): () => void;
  shown(note: string, visible: boolean): void;
}

export interface NoteFollowHost {
  text(): string | null;
  saved(): string;
  show(text: string, base: string | null): void;
  adoptSaved(text: string, version: string): void;
  changed(): void;
}

export interface NoteFollow {
  changed(): void;
  flush(): void;
  writing(text: string): void;
  peerWrite(text: string, version: string): boolean;
  awaitsPeer(text: string): boolean;
  shown(visible: boolean): void;
  close(): void;
}

let clock = 0;

function nextSeq(): number {
  clock = Math.max(clock + 1, Date.now());
  return clock;
}

function same(left: string | null, right: string | null): boolean {
  if (left === right) return true;
  return left !== null && right !== null && lfLineEndings(left) === lfLineEndings(right);
}

function bump<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value as K);
}

export function createTauriFollowTransport(): FollowTransport {
  const peers = new Map<string, Set<string>>();
  const receivers = new Map<string, Set<FollowReceiver>>();
  const visible = new Map<string, number>();
  let ready: Promise<void> | null = null;
  const self = () => currentWindowLabel();
  const announce = (presence: NotePresence) => {
    void emit(NOTE_PRESENCE_EVENT, presence).catch((error: unknown) => logError("tell other windows about a note", error));
  };
  const onPresence = ({ kind, note, window }: NotePresence) => {
    const me = self();
    if (window === me) return;
    if (kind === "gone") {
      peers.get(note)?.delete(window);
      return;
    }
    let known = peers.get(note);
    if (!known) {
      known = new Set();
      peers.set(note, known);
    }
    known.add(window);
    if (kind !== "hello" || me === null || (visible.get(note) ?? 0) === 0) return;
    announce({ kind: "here", note, window: me });
    for (const receiver of receivers.get(note) ?? []) receiver.greet(window);
  };
  const onFollow = (message: FollowMessage) => {
    if (message.window === self()) return;
    for (const receiver of receivers.get(message.note) ?? []) receiver.receive(message);
  };
  const forget = (window: string) => {
    for (const known of peers.values()) known.delete(window);
  };
  const start = (): Promise<void> => {
    ready ??= Promise.all([
      listen<NotePresence>(NOTE_PRESENCE_EVENT, ({ payload }) => onPresence(payload)),
      listenHere<FollowMessage>(NOTE_FOLLOW_EVENT, ({ payload }) => onFollow(payload)),
      listen<string>(WINDOW_CLOSED_EVENT, ({ payload }) => forget(payload)),
    ]).then(
      () => undefined,
      (error: unknown) => {
        void logError("follow notes in other windows", error);
      },
    );
    return ready;
  };
  return {
    self,
    peers: (note) => [...(peers.get(note) ?? [])],
    send: (to, message) => {
      for (const label of to) {
        void emitTo(label, NOTE_FOLLOW_EVENT, message).catch((error: unknown) =>
          logError("send a note to another window", error),
        );
      }
    },
    attach: (note, receiver) => {
      let known = receivers.get(note);
      if (!known) {
        known = new Set();
        receivers.set(note, known);
      }
      known.add(receiver);
      return () => {
        known.delete(receiver);
        if (known.size === 0) receivers.delete(note);
      };
    },
    shown: (note, shown) => {
      const me = self();
      if (me === null) return;
      const before = visible.get(note) ?? 0;
      const after = Math.max(0, before + (shown ? 1 : -1));
      if (after === 0) visible.delete(note);
      else visible.set(note, after);
      if (before === 0 && after > 0) void start().then(() => announce({ kind: "hello", note, window: me }));
      if (before > 0 && after === 0) announce({ kind: "gone", note, window: me });
    },
  };
}

let shared: FollowTransport | null = null;

export function followTransport(): FollowTransport | null {
  if (!isTauri()) return null;
  shared ??= createTauriFollowTransport();
  return shared;
}

export function createNoteFollow(
  note: string,
  host: () => NoteFollowHost,
  transport: FollowTransport | null,
): NoteFollow {
  if (!transport) {
    return {
      changed: () => undefined,
      flush: () => undefined,
      writing: () => undefined,
      peerWrite: () => false,
      awaitsPeer: () => false,
      shown: () => undefined,
      close: () => undefined,
    };
  }
  let visible = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSent = Number.NEGATIVE_INFINITY;
  let interval = FOLLOW_MIN_INTERVAL_MS;
  let sentText: string | null = null;
  let sentSeq = 0;
  let common: string | null = null;
  const seen = new Map<string, number>();
  const applied = new Map<string, number>();
  const writes = new Map<string, { window: string; seq: number }>();
  const waited = new Set<string>();
  const inbox = new Map<string, { seq: number; text: string }>();
  let applying: ReturnType<typeof setTimeout> | null = null;
  let applyCost = 0;
  let appliedAt = Number.NEGATIVE_INFINITY;

  const sendTo = (to: readonly string[], again: boolean): string | null => {
    const me = transport.self();
    if (closed || to.length === 0 || me === null) return null;
    const started = performance.now();
    const text = host().text();
    if (text === null || (!again && text === sentText)) return text;
    if (text !== sentText) {
      sentText = text;
      sentSeq = nextSeq();
    }
    common = text;
    transport.send(to, { kind: "text", note, window: me, seq: sentSeq, text });
    const cost = performance.now() - started;
    interval = Math.min(FOLLOW_MAX_INTERVAL_MS, Math.max(FOLLOW_MIN_INTERVAL_MS, cost * 4));
    lastSent = performance.now();
    return text;
  };

  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    sendTo(transport.peers(note), false);
  };

  const follow = (window: string, seq: number, text: string): boolean => {
    const shown = host().text();
    if (shown === null) return false;
    if (!same(shown, text)) {
      const base = common ?? host().saved();
      const own = !same(shown, base);
      host().show(text, own ? base : null);
      if (own) host().changed();
    }
    common = text;
    applied.set(window, Math.max(seq, applied.get(window) ?? Number.NEGATIVE_INFINITY));
    return true;
  };

  const applyInbox = () => {
    applying = null;
    if (closed) return;
    const latest = [...inbox.entries()].sort((left, right) => left[1].seq - right[1].seq);
    inbox.clear();
    const started = performance.now();
    for (const [window, message] of latest) follow(window, message.seq, message.text);
    appliedAt = performance.now();
    applyCost = appliedAt - started;
  };

  const receiver: FollowReceiver = {
    receive: (message) => {
      if (message.kind === "write") {
        bump(writes, message.version, { window: message.window, seq: message.seq }, KEPT_WRITES);
        return;
      }
      if (message.seq <= (seen.get(message.window) ?? Number.NEGATIVE_INFINITY)) return;
      seen.set(message.window, message.seq);
      inbox.set(message.window, { seq: message.seq, text: message.text });
      applying ??= setTimeout(applyInbox, Math.max(0, appliedAt + applyCost * FOLLOW_APPLY_SHARE - performance.now()));
    },
    greet: (window) => {
      if (visible) sendTo([window], true);
    },
  };
  const detach = transport.attach(note, receiver);

  return {
    changed: () => {
      if (closed || timer !== null || transport.peers(note).length === 0) return;
      const wait = Math.max(0, lastSent + interval - performance.now());
      timer = setTimeout(() => {
        timer = null;
        sendTo(transport.peers(note), false);
      }, wait);
    },
    flush,
    writing: (text) => {
      const me = transport.self();
      const to = transport.peers(note);
      if (closed || me === null || to.length === 0) return;
      if (timer !== null) flush();
      if (text !== sentText) {
        const shown = sendTo(to, false);
        if (shown !== text) {
          sentText = text;
          sentSeq = nextSeq();
        }
      }
      transport.send(to, { kind: "write", note, window: me, seq: sentSeq, version: noteVersion(text) });
    },
    peerWrite: (text, version) => {
      const write = writes.get(noteVersion(text));
      if (!write || closed) return false;
      const known = write.seq <= (applied.get(write.window) ?? Number.NEGATIVE_INFINITY);
      if (!known && !follow(write.window, write.seq, text)) return false;
      if (!known) seen.set(write.window, Math.max(write.seq, seen.get(write.window) ?? Number.NEGATIVE_INFINITY));
      host().adoptSaved(text, version);
      return true;
    },
    awaitsPeer: (text) => {
      const version = noteVersion(text);
      if (closed || writes.has(version) || waited.has(version) || transport.peers(note).length === 0) return false;
      waited.add(version);
      if (waited.size > KEPT_WRITES) waited.delete(waited.values().next().value as string);
      return true;
    },
    shown: (next) => {
      if (closed || next === visible) return;
      visible = next;
      transport.shown(note, next);
    },
    close: () => {
      if (closed) return;
      closed = true;
      if (timer !== null) clearTimeout(timer);
      if (applying !== null) clearTimeout(applying);
      timer = null;
      applying = null;
      detach();
      if (visible) transport.shown(note, false);
      visible = false;
    },
  };
}
