import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeSet } from "@codemirror/state";
import { LocalDocumentSession } from "@oleafly/editor/document-session";
import { ECHO_CHANGES, ECHO_WINDOW_MS, lagsBehind, type LoggedChange, logChange, mapSpot } from "./late-spots";
import {
  announcePeerJoined,
  createPresencePublisher,
  PRESENCE_ANNOUNCE_JITTER_MS,
  PRESENCE_INTERVAL_MS,
  PRESENCE_KEEP_ALIVE_MS,
  type Presence,
  trackSpots,
} from "./presence";

let current: Presence;
const send = vi.fn();
const leave = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  current = { path: "main.tex", cursor: 1, anchor: 1 };
  send.mockClear();
  leave.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("presence publisher", () => {
  it("sends at most once per 150 ms and always the latest selection", () => {
    expect(PRESENCE_INTERVAL_MS).toBe(150);
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    expect(send).toHaveBeenCalledWith({ path: "main.tex", cursor: 1, anchor: 1 });
    current = { path: "main.tex", cursor: 2, anchor: 2 };
    publisher.schedule();
    current = { path: "main.tex", cursor: 3, anchor: 1 };
    publisher.schedule();
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(149);
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 3, anchor: 1 });
  });

  it("repeats the last presence every 15 seconds so others keep seeing an idle person", () => {
    expect(PRESENCE_KEEP_ALIVE_MS).toBe(15_000);
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PRESENCE_KEEP_ALIVE_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 1, anchor: 1 });
    publisher.dispose();
    vi.advanceTimersByTime(PRESENCE_KEEP_ALIVE_MS * 2);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("repeats where the caret is now, after someone else's edit moved it without a send", () => {
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    current = { path: "main.tex", cursor: 9, anchor: 9 };
    vi.advanceTimersByTime(PRESENCE_KEEP_ALIVE_MS);
    expect(send).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 9, anchor: 9 });
    announcePeerJoined();
    current = { path: "main.tex", cursor: 12, anchor: 12 };
    vi.advanceTimersByTime(PRESENCE_ANNOUNCE_JITTER_MS);
    expect(send).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 12, anchor: 12 });
    publisher.dispose();
  });

  it("does not repeat an unchanged presence", () => {
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    vi.advanceTimersByTime(200);
    publisher.schedule();
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledTimes(1);
    current = { path: null, cursor: null, anchor: null };
    publisher.schedule();
    expect(send).toHaveBeenLastCalledWith({ path: null, cursor: null, anchor: null });
  });

  it("sends nothing after it is disposed", () => {
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    current = { path: "b.tex", cursor: 0, anchor: 0 };
    publisher.schedule();
    publisher.dispose();
    vi.advanceTimersByTime(500);
    publisher.schedule();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("stays under ten frames a second while the selection moves a hundred times a second", () => {
    const publisher = createPresencePublisher(() => current, send, leave);
    for (let tick = 1; tick <= 500; tick += 1) {
      current = { path: "main.tex", cursor: tick, anchor: tick };
      publisher.schedule();
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(PRESENCE_INTERVAL_MS);
    publisher.dispose();
    expect(send.mock.calls.length).toBeGreaterThanOrEqual(30);
    expect(send.mock.calls.length).toBeLessThanOrEqual(5 * 10);
    expect(send).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 500, anchor: 500 });
  });

  it("never sends a leave while the person stays visible", () => {
    const publisher = createPresencePublisher(() => current, send, leave);
    publisher.schedule();
    vi.advanceTimersByTime(PRESENCE_KEEP_ALIVE_MS * 2);
    publisher.dispose();
    expect(leave).not.toHaveBeenCalled();
  });

  it("sends its last presence again soon after a new peer appears, so the newcomer sees who is here", () => {
    const own = vi.fn();
    const publisher = createPresencePublisher(() => current, own, leave);
    announcePeerJoined();
    vi.advanceTimersByTime(PRESENCE_ANNOUNCE_JITTER_MS);
    expect(own).not.toHaveBeenCalled();
    publisher.schedule();
    expect(own).toHaveBeenCalledTimes(1);
    announcePeerJoined();
    announcePeerJoined();
    vi.advanceTimersByTime(PRESENCE_ANNOUNCE_JITTER_MS);
    expect(own).toHaveBeenCalledTimes(2);
    expect(own).toHaveBeenLastCalledWith({ path: "main.tex", cursor: 1, anchor: 1 });
    announcePeerJoined();
    publisher.dispose();
    vi.advanceTimersByTime(PRESENCE_ANNOUNCE_JITTER_MS);
    announcePeerJoined();
    vi.advanceTimersByTime(PRESENCE_ANNOUNCE_JITTER_MS);
    expect(own).toHaveBeenCalledTimes(2);
  });
});

function inserts(length: number, at: number, text: string, when: number, remote = false): LoggedChange {
  return { changes: ChangeSet.of({ from: at, insert: text }, length), at: when, remote };
}

describe("late positions", () => {
  const typed = [inserts(20, 2, "a", 0), inserts(21, 3, "b", 10), inserts(22, 4, "c", 20)];

  it("spots a position sent before the last few of your edits reached the sender", () => {
    expect(lagsBehind({ head: 13, anchor: 13 }, { head: 13, anchor: 13 }, typed, 30)).toBe(true);
    expect(lagsBehind({ head: 12, anchor: 12 }, { head: 13, anchor: 13 }, typed, 30)).toBe(true);
    expect(lagsBehind({ head: 11, anchor: 11 }, { head: 13, anchor: 13 }, typed, 30)).toBe(true);
    expect(lagsBehind({ head: 10, anchor: 10 }, { head: 13, anchor: 13 }, typed, 30)).toBe(true);
  });

  it("treats anything your edits can't explain as a real move", () => {
    expect(lagsBehind({ head: 14, anchor: 14 }, { head: 13, anchor: 13 }, typed, 30)).toBe(false);
    expect(lagsBehind({ head: 9, anchor: 9 }, { head: 13, anchor: 13 }, typed, 30)).toBe(false);
    expect(lagsBehind({ head: 12, anchor: 10 }, { head: 13, anchor: 13 }, typed, 30)).toBe(false);
  });

  it("forgets edits older than the window", () => {
    expect(lagsBehind({ head: 10, anchor: 10 }, { head: 13, anchor: 13 }, typed, 20 + ECHO_WINDOW_MS)).toBe(false);
    expect(lagsBehind({ head: 12, anchor: 12 }, { head: 13, anchor: 13 }, typed, 20 + ECHO_WINDOW_MS)).toBe(true);
  });

  it("skips a starting point the position doesn't fit in", () => {
    const shrunk = [{ changes: ChangeSet.of({ from: 0, to: 15 }, 20), at: 0, remote: false }];
    expect(lagsBehind({ head: 18, anchor: 18 }, { head: 3, anchor: 3 }, shrunk, 1)).toBe(true);
    expect(lagsBehind({ head: 25, anchor: 25 }, { head: 5, anchor: 5 }, shrunk, 1)).toBe(false);
  });

  it("keeps the newest edits within the window and the count", () => {
    let log: LoggedChange[] = [];
    for (let index = 0; index < ECHO_CHANGES + 10; index += 1) log = logChange(log, ChangeSet.empty(0), index, false);
    expect(log).toHaveLength(ECHO_CHANGES);
    expect(log.at(-1)?.at).toBe(ECHO_CHANGES + 9);
    expect(logChange(log, ChangeSet.empty(0), ECHO_CHANGES + 10 + ECHO_WINDOW_MS, true)).toHaveLength(1);
  });

  it("moves a caret past text a collaborator inserts at it, and keeps it before text you insert there", () => {
    const insert = ChangeSet.of({ from: 4, insert: "ab" }, 10);
    expect(mapSpot({ head: 4, anchor: 4 }, insert, true)).toEqual({ head: 6, anchor: 6 });
    expect(mapSpot({ head: 4, anchor: 4 }, insert, false)).toEqual({ head: 4, anchor: 4 });
    expect(mapSpot({ head: 8, anchor: 4 }, insert, true)).toEqual({ head: 10, anchor: 6 });
    expect(lagsBehind({ head: 5, anchor: 5 }, { head: 6, anchor: 6 }, [inserts(10, 4, "a", 0, true), inserts(11, 5, "b", 1, true)], 2)).toBe(true);
  });
});

describe("spot tracker", () => {
  it("follows a shown spot through local and remote edits and spots a late copy of it", () => {
    const session = new LocalDocumentSession("notes.md", "first line\nsecond line");
    const spots = trackSpots(session);
    spots.place("bob", { head: 11, anchor: 11 });
    session.applyLocal([{ from: 5, to: 5, insert: "ab" }], 0);
    session.pushRemote([{ from: 0, to: 0, insert: "> " }]);
    expect(spots.lagsBehind("bob", { head: 11, anchor: 11 })).toBe(true);
    expect(spots.lagsBehind("bob", { head: 13, anchor: 13 })).toBe(true);
    expect(spots.lagsBehind("bob", { head: 12, anchor: 12 })).toBe(false);
    expect(spots.lagsBehind("carol", { head: 13, anchor: 13 })).toBe(false);
    spots.forget("bob");
    expect(spots.lagsBehind("bob", { head: 13, anchor: 13 })).toBe(false);
    spots.stop();
  });
});
