import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetScroll,
  LATEST,
  rememberedScroll,
  rememberScroll,
  resolveTurn,
  ringNeighbour,
  selectionFor,
  sessionFor,
  useChangesSession,
} from "./changes-session";

const TURNS = [{ snapshotId: "s3" }, { snapshotId: "s2" }, { snapshotId: "s1" }];

beforeEach(() => {
  useChangesSession.setState({ sessions: {} });
});

describe("turn selection", () => {
  it("follows the newest turn while Latest turn is chosen", () => {
    expect(resolveTurn(TURNS, LATEST)?.snapshotId).toBe("s3");
    expect(resolveTurn([{ snapshotId: "s4" }, ...TURNS], LATEST)?.snapshotId).toBe("s4");
  });

  it("keeps a pinned turn when newer turns arrive and falls back to the newest once it is gone", () => {
    const pinned = { mode: "pinned", snapshotId: "s2" } as const;
    expect(resolveTurn([{ snapshotId: "s4" }, ...TURNS], pinned)?.snapshotId).toBe("s2");
    expect(resolveTurn([{ snapshotId: "s4" }, { snapshotId: "s1" }], pinned)?.snapshotId).toBe("s4");
    expect(resolveTurn([], pinned)).toBeNull();
  });

  it("chooses Latest turn for the newest turn and pins any other", () => {
    expect(selectionFor(TURNS, "s3")).toEqual(LATEST);
    expect(selectionFor(TURNS, "s1")).toEqual({ mode: "pinned", snapshotId: "s1" });
  });
});

describe("useChangesSession", () => {
  it("numbers reveal requests upward and settles only the one handled", () => {
    const store = useChangesSession.getState();
    const first = store.request("changes:chat:c1", "s1", "main.tex");
    const second = store.request("changes:chat:c1", "s2", null);
    expect(second).toBeGreaterThan(first);
    store.settle("changes:chat:c1", first);
    expect(sessionFor(useChangesSession.getState(), "changes:chat:c1").request).toEqual({ id: second, snapshotId: "s2", path: null });
    store.settle("changes:chat:c1", second);
    expect(sessionFor(useChangesSession.getState(), "changes:chat:c1").request).toBeNull();
  });

  it("keeps folds per conversation and turn, and collapse all touches only the files given", () => {
    const store = useChangesSession.getState();
    store.setCollapsed("a", "s1", ["main.tex"], true);
    store.setCollapsed("a", "s1", ["intro.tex", "refs.bib"], true);
    store.setCollapsed("a", "s1", ["intro.tex"], false);
    store.setCollapsed("b", "s1", ["main.tex"], false);
    const state = useChangesSession.getState();
    expect(sessionFor(state, "a").collapsed).toEqual({ s1: { "main.tex": true, "intro.tex": false, "refs.bib": true } });
    expect(sessionFor(state, "b").collapsed).toEqual({ s1: { "main.tex": false } });
    expect(sessionFor(state, "c").selection).toEqual(LATEST);
  });

  it("remembers the scroll position per conversation and turn", () => {
    rememberScroll("a", "s1", 120);
    rememberScroll("a", "s2", 40);
    expect(rememberedScroll("a", "s1")).toBe(120);
    expect(rememberedScroll("b", "s1")).toBeNull();
    forgetScroll("a", "s1");
    expect(rememberedScroll("a", "s1")).toBeNull();
    expect(rememberedScroll("a", "s2")).toBe(40);
  });
});

describe("ringNeighbour", () => {
  it("steps through the expanded files and wraps at either end", () => {
    const ring = ["a.tex", "b.tex", "c.tex"];
    expect(ringNeighbour(ring, "a.tex", "next")).toBe("b.tex");
    expect(ringNeighbour(ring, "c.tex", "next")).toBe("a.tex");
    expect(ringNeighbour(ring, "a.tex", "prev")).toBe("c.tex");
    expect(ringNeighbour(["a.tex"], "a.tex", "next")).toBe("a.tex");
    expect(ringNeighbour(ring, "gone.tex", "next")).toBeNull();
  });
});
