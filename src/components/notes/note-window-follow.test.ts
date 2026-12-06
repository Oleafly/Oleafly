import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  label: "main" as string | null,
  emit: vi.fn(async (_event: string, _payload?: unknown) => {}),
  emitTo: vi.fn(async (_target: string, _event: string, _payload?: unknown) => {}),
  global: new Map<string, (event: { payload: unknown }) => void>(),
  here: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: tauri.emit,
  emitTo: tauri.emitTo,
  listen: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
    tauri.global.set(event, handler);
    return () => tauri.global.delete(event);
  }),
}));
vi.mock("@/lib/window-events", () => ({
  currentWindowLabel: () => tauri.label,
  listenHere: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
    tauri.here.set(event, handler);
    return () => tauri.here.delete(event);
  }),
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn(async () => {}) }));

import { WINDOW_CLOSED_EVENT } from "@/lib/tauri-windows";
import {
  createNoteFollow,
  createTauriFollowTransport,
  FOLLOW_APPLY_SHARE,
  FOLLOW_MIN_INTERVAL_MS,
  type FollowMessage,
  type FollowReceiver,
  type FollowTransport,
  NOTE_FOLLOW_EVENT,
  NOTE_PRESENCE_EVENT,
  type NoteFollowHost,
} from "./note-window-follow";
import { noteVersion } from "./notes-service";

const NOTE = "note-1";

function fakeTransport(self: string | null = "main") {
  const sent: { to: readonly string[]; message: FollowMessage }[] = [];
  const peers = new Set<string>();
  const shown: boolean[] = [];
  let receiver: FollowReceiver | null = null;
  const transport: FollowTransport = {
    self: () => self,
    peers: () => [...peers],
    send: (to, message) => {
      sent.push({ to: [...to], message });
    },
    attach: (_note, attached) => {
      receiver = attached;
      return () => {
        receiver = null;
      };
    },
    shown: (_note, visible) => {
      shown.push(visible);
    },
  };
  return {
    transport,
    sent,
    peers,
    shown,
    receive: (message: FollowMessage) => receiver?.receive(message),
    greet: (window: string) => receiver?.greet(window),
    attached: () => receiver !== null,
  };
}

function fakeHost(start: string) {
  const state = {
    shown: start as string | null,
    saved: start,
    shows: [] as { text: string; base: string | null }[],
    adopted: [] as { text: string; version: string }[],
    changed: 0,
  };
  const host: NoteFollowHost = {
    text: () => state.shown,
    saved: () => state.saved,
    show: (text, base) => {
      state.shows.push({ text, base });
      state.shown = base === null ? text : `${text}+mine`;
    },
    adoptSaved: (text, version) => {
      state.adopted.push({ text, version });
      state.saved = text;
    },
    changed: () => {
      state.changed += 1;
    },
  };
  return { host, state };
}

function text(window: string, seq: number, body: string): FollowMessage {
  return { kind: "text", note: NOTE, window, seq, text: body };
}

function write(window: string, seq: number, body: string): FollowMessage {
  return { kind: "write", note: NOTE, window, seq, version: noteVersion(body) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  tauri.label = "main";
  tauri.emit.mockClear();
  tauri.emitTo.mockClear();
  tauri.global.clear();
  tauri.here.clear();
});

describe("sharing a note's text with other windows", () => {
  it("sends nothing while no other window shows the note", () => {
    const fake = fakeTransport();
    const { host } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    follow.changed();
    vi.runAllTimers();
    expect(fake.sent).toEqual([]);
  });

  it("sends the latest text once per interval to every window that shows the note", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.peers.add("project-2");
    state.shown = "AB";
    follow.changed();
    state.shown = "ABC";
    follow.changed();
    vi.advanceTimersByTime(0);
    expect(fake.sent.map((entry) => entry.message)).toEqual([expect.objectContaining({ kind: "text", text: "ABC" })]);
    expect(fake.sent[0].to).toEqual(["project-2"]);
    state.shown = "ABCD";
    follow.changed();
    vi.advanceTimersByTime(FOLLOW_MIN_INTERVAL_MS - 1);
    expect(fake.sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(fake.sent.at(-1)?.message).toMatchObject({ kind: "text", text: "ABCD" });
    follow.changed();
    vi.runAllTimers();
    expect(fake.sent).toHaveLength(2);
  });

  it("gives each new text a later number than the last one", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.peers.add("project-2");
    state.shown = "AB";
    follow.flush();
    state.shown = "ABC";
    follow.flush();
    const [first, second] = fake.sent.map((entry) => entry.message.seq);
    expect(second).toBeGreaterThan(first);
  });

  it("sends nothing while this editor can't share its text", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.peers.add("project-2");
    state.shown = null;
    follow.changed();
    vi.runAllTimers();
    expect(fake.sent).toEqual([]);
  });

  it("greets a window that opens the note with the text, only while the note is shown here", () => {
    const fake = fakeTransport();
    const { host } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.greet("project-3");
    expect(fake.sent).toEqual([]);
    follow.shown(true);
    expect(fake.shown).toEqual([true]);
    fake.greet("project-3");
    fake.greet("project-3");
    expect(fake.sent.map((entry) => entry.to)).toEqual([["project-3"], ["project-3"]]);
    expect(fake.sent[0].message).toMatchObject({ kind: "text", text: "A", window: "main" });
  });

  it("announces a save with the number of the text it shares, sending that text first when needed", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.peers.add("project-2");
    state.shown = "AB";
    follow.changed();
    follow.writing("AB");
    expect(fake.sent.map((entry) => entry.message.kind)).toEqual(["text", "write"]);
    const [shared, wrote] = fake.sent.map((entry) => entry.message);
    expect(wrote).toMatchObject({ kind: "write", seq: shared.seq, version: noteVersion("AB") });
    state.shown = "ABC";
    follow.writing("ABC");
    const [, , next, nextWrite] = fake.sent.map((entry) => entry.message);
    expect(next).toMatchObject({ kind: "text", text: "ABC" });
    expect(nextWrite).toMatchObject({ kind: "write", seq: next.seq });
  });

  it("announces nothing when no other window shows the note", () => {
    const fake = fakeTransport();
    const { host } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    follow.writing("AB");
    expect(fake.sent).toEqual([]);
  });
});

describe("following another window's text", () => {
  it("shows a peer's text when nothing here changed, without saving it again", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(text("project-2", 5, "AB"));
    expect(state.shows).toEqual([]);
    vi.runAllTimers();
    expect(state.shows).toEqual([{ text: "AB", base: null }]);
    expect(state.changed).toBe(0);
  });

  it("applies only the newest text from a window and ignores an older one", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(text("project-2", 5, "AB"));
    fake.receive(text("project-2", 6, "ABC"));
    fake.receive(text("project-2", 4, "stale"));
    vi.runAllTimers();
    expect(state.shows).toEqual([{ text: "ABC", base: null }]);
    fake.receive(text("project-2", 6, "ABC again"));
    vi.runAllTimers();
    expect(state.shows).toHaveLength(1);
  });

  it("waits between updates in proportion to how long the last one took to show", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const slow: NoteFollowHost = {
      ...host,
      show: (shown, base) => {
        host.show(shown, base);
        vi.advanceTimersByTime(30);
      },
    };
    createNoteFollow(NOTE, () => slow, fake.transport);
    fake.receive(text("project-2", 5, "AB"));
    vi.advanceTimersByTime(0);
    expect(state.shows).toHaveLength(1);
    fake.receive(text("project-2", 6, "ABC"));
    fake.receive(text("project-2", 7, "ABCD"));
    vi.advanceTimersByTime(30 * FOLLOW_APPLY_SHARE - 1);
    expect(state.shows).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(state.shows.map((entry) => entry.text)).toEqual(["AB", "ABCD"]);
  });

  it("merges a peer's text into edits made here and saves the result", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    createNoteFollow(NOTE, () => host, fake.transport);
    state.shown = "A mine";
    fake.receive(text("project-2", 5, "AB"));
    vi.runAllTimers();
    expect(state.shows).toEqual([{ text: "AB", base: "A" }]);
    expect(state.changed).toBe(1);
    fake.receive(text("project-2", 6, "ABC"));
    vi.runAllTimers();
    expect(state.shows.at(-1)).toEqual({ text: "ABC", base: "AB" });
  });

  it("does nothing when the peer's text is what this window shows, even with other line endings", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("one\ntwo");
    createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(text("project-2", 5, "one\r\ntwo"));
    vi.runAllTimers();
    expect(state.shows).toEqual([]);
  });

  it("leaves the text alone while this editor can't follow", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    createNoteFollow(NOTE, () => host, fake.transport);
    state.shown = null;
    fake.receive(text("project-2", 5, "AB"));
    vi.runAllTimers();
    expect(state.shows).toEqual([]);
  });
});

describe("a save from another window", () => {
  it("is taken as saved here without a review when this window already shows it", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(text("project-2", 5, "AB"));
    vi.runAllTimers();
    fake.receive(write("project-2", 5, "AB"));
    expect(follow.peerWrite("AB", "v9")).toBe(true);
    expect(state.adopted).toEqual([{ text: "AB", version: "v9" }]);
    expect(state.shows).toHaveLength(1);
  });

  it("brings in a save this window has not seen yet", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(write("project-2", 10, "AB"));
    expect(follow.peerWrite("AB", "v2")).toBe(true);
    expect(state.shows).toEqual([{ text: "AB", base: null }]);
    expect(state.adopted).toEqual([{ text: "AB", version: "v2" }]);
  });

  it("keeps newer text it already follows when an older save lands", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(write("project-2", 10, "AB"));
    fake.receive(text("project-2", 12, "ABC"));
    vi.runAllTimers();
    expect(follow.peerWrite("AB", "v2")).toBe(true);
    expect(state.shows).toEqual([{ text: "ABC", base: null }]);
    expect(state.shown).toBe("ABC");
    expect(state.adopted).toEqual([{ text: "AB", version: "v2" }]);
  });

  it("is taken as saved while this window types, when this window already showed it", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    fake.receive(text("project-2", 5, "AB"));
    vi.runAllTimers();
    state.shown = "AB mine";
    fake.receive(write("project-2", 5, "AB"));
    expect(follow.peerWrite("AB", "v2")).toBe(true);
    expect(state.shows).toEqual([{ text: "AB", base: null }]);
    expect(state.shown).toBe("AB mine");
    expect(state.adopted).toEqual([{ text: "AB", version: "v2" }]);
    expect(state.changed).toBe(0);
  });

  it("merges a save it has not shown into edits made here and saves the result", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    state.shown = "A mine";
    fake.receive(write("project-2", 7, "AB"));
    expect(follow.peerWrite("AB", "v2")).toBe(true);
    expect(state.shows).toEqual([{ text: "AB", base: "A" }]);
    expect(state.changed).toBe(1);
    expect(state.adopted).toEqual([{ text: "AB", version: "v2" }]);
  });

  it("goes the usual way when the save is unknown or this editor can't follow", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    expect(follow.peerWrite("AB", "v2")).toBe(false);
    fake.receive(write("project-2", 10, "AB"));
    state.shown = null;
    expect(follow.peerWrite("AB", "v2")).toBe(false);
    expect(state.adopted).toEqual([]);
  });

  it("counts a text as shown only once it was applied", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    state.shown = null;
    fake.receive(text("project-2", 5, "AB"));
    vi.runAllTimers();
    state.shown = "A";
    fake.receive(write("project-2", 5, "AB"));
    expect(follow.peerWrite("AB", "v2")).toBe(true);
    expect(state.shows).toEqual([{ text: "AB", base: null }]);
  });

  it("is waited for once when a disk change arrives before its announcement", () => {
    const fake = fakeTransport();
    const { host } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    expect(follow.awaitsPeer("AB")).toBe(false);
    fake.peers.add("project-2");
    expect(follow.awaitsPeer("AB")).toBe(true);
    expect(follow.awaitsPeer("AB")).toBe(false);
    fake.receive(write("project-2", 3, "ABC"));
    expect(follow.awaitsPeer("ABC")).toBe(false);
  });
});

describe("closing a follow", () => {
  it("detaches, says the note is gone and ignores later texts", () => {
    const fake = fakeTransport();
    const { host, state } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, fake.transport);
    follow.shown(true);
    fake.peers.add("project-2");
    fake.receive(text("project-2", 5, "AB"));
    follow.close();
    vi.runAllTimers();
    expect(fake.attached()).toBe(false);
    expect(fake.shown).toEqual([true, false]);
    expect(state.shows).toEqual([]);
    follow.changed();
    follow.writing("AB");
    vi.runAllTimers();
    expect(fake.sent).toEqual([]);
  });

  it("does nothing at all without a transport", () => {
    const { host } = fakeHost("A");
    const follow = createNoteFollow(NOTE, () => host, null);
    follow.shown(true);
    follow.changed();
    follow.writing("AB");
    expect(follow.peerWrite("AB", "v1")).toBe(false);
    expect(follow.awaitsPeer("AB")).toBe(false);
    follow.close();
  });
});

describe("the window transport", () => {
  async function presence(payload: unknown) {
    tauri.global.get(NOTE_PRESENCE_EVENT)?.({ payload });
  }

  it("says hello when a note is first shown and gone when the last editor hides it", async () => {
    const transport = createTauriFollowTransport();
    transport.shown(NOTE, true);
    transport.shown(NOTE, true);
    await vi.waitFor(() => expect(tauri.emit).toHaveBeenCalledTimes(1));
    expect(tauri.emit).toHaveBeenCalledWith(NOTE_PRESENCE_EVENT, { kind: "hello", note: NOTE, window: "main" });
    transport.shown(NOTE, false);
    expect(tauri.emit).toHaveBeenCalledTimes(1);
    transport.shown(NOTE, false);
    expect(tauri.emit).toHaveBeenLastCalledWith(NOTE_PRESENCE_EVENT, { kind: "gone", note: NOTE, window: "main" });
  });

  it("answers a newcomer and lets the editors greet it, but never answers an answer", async () => {
    const transport = createTauriFollowTransport();
    const greet = vi.fn();
    transport.attach(NOTE, { receive: vi.fn(), greet });
    transport.shown(NOTE, true);
    await vi.waitFor(() =>
      expect(tauri.emit).toHaveBeenCalledWith(NOTE_PRESENCE_EVENT, expect.objectContaining({ kind: "hello" })),
    );
    tauri.emit.mockClear();
    await presence({ kind: "hello", note: NOTE, window: "project-2" });
    expect(tauri.emit).toHaveBeenCalledWith(NOTE_PRESENCE_EVENT, { kind: "here", note: NOTE, window: "main" });
    expect(greet).toHaveBeenCalledWith("project-2");
    expect(transport.peers(NOTE)).toEqual(["project-2"]);
    tauri.emit.mockClear();
    await presence({ kind: "here", note: NOTE, window: "project-3" });
    expect(tauri.emit).not.toHaveBeenCalled();
    expect(transport.peers(NOTE)).toEqual(["project-2", "project-3"]);
    await presence({ kind: "hello", note: NOTE, window: "main" });
    expect(transport.peers(NOTE)).toEqual(["project-2", "project-3"]);
  });

  it("forgets a window that hides the note or closes", async () => {
    const transport = createTauriFollowTransport();
    transport.shown(NOTE, true);
    await vi.waitFor(() => expect(tauri.global.has(WINDOW_CLOSED_EVENT)).toBe(true));
    await presence({ kind: "here", note: NOTE, window: "project-2" });
    await presence({ kind: "here", note: NOTE, window: "project-3" });
    await presence({ kind: "gone", note: NOTE, window: "project-2" });
    expect(transport.peers(NOTE)).toEqual(["project-3"]);
    tauri.global.get(WINDOW_CLOSED_EVENT)?.({ payload: "project-3" });
    expect(transport.peers(NOTE)).toEqual([]);
  });

  it("hands a note's messages to its editors only, skips its own, and sends to each window", async () => {
    const transport = createTauriFollowTransport();
    const receive = vi.fn();
    const detach = transport.attach(NOTE, { receive, greet: vi.fn() });
    transport.shown(NOTE, true);
    await vi.waitFor(() => expect(tauri.here.has(NOTE_FOLLOW_EVENT)).toBe(true));
    const message = text("project-2", 1, "AB");
    tauri.here.get(NOTE_FOLLOW_EVENT)?.({ payload: message });
    tauri.here.get(NOTE_FOLLOW_EVENT)?.({ payload: text("main", 2, "mine") });
    tauri.here.get(NOTE_FOLLOW_EVENT)?.({ payload: { ...message, note: "other" } });
    expect(receive).toHaveBeenCalledTimes(1);
    expect(receive).toHaveBeenCalledWith(message);
    transport.send(["project-2", "project-3"], message);
    expect(tauri.emitTo.mock.calls).toEqual([
      ["project-2", NOTE_FOLLOW_EVENT, message],
      ["project-3", NOTE_FOLLOW_EVENT, message],
    ]);
    detach();
    tauri.here.get(NOTE_FOLLOW_EVENT)?.({ payload: message });
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it("stays quiet outside a window", () => {
    tauri.label = null;
    const transport = createTauriFollowTransport();
    transport.shown(NOTE, true);
    expect(tauri.emit).not.toHaveBeenCalled();
    expect(transport.self()).toBeNull();
  });
});
