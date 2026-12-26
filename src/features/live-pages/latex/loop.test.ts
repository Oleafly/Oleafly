import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveEngine } from "./backend";
import type { LiveFrame } from "../frame";
import { LiveLoop, PASS_IDLE_MS, STUCK_MS, TAIL_IDLE_MS, TEXT_IDLE_MS } from "./loop";
import { LiveSources } from "./sources";

const FRAME: LiveFrame = {
  published: true,
  pageCount: 1,
  changed: [],
  pages: [],
  rasters: [],
  aborted: null,
  tailPending: false,
  rerun: null,
  problems: null,
  texMs: 1,
};

function setup(answers: { compile?: Partial<LiveFrame>; pass?: Partial<LiveFrame>[] } = {}) {
  const calls: string[] = [];
  const held: (() => void)[] = [];
  let hold = false;
  const answer = async <T,>(name: string, value: T): Promise<T> => {
    calls.push(name);
    if (hold) await new Promise<void>((resolve) => held.push(resolve));
    return value;
  };
  const passes = [...(answers.pass ?? [])];
  const cut = { runs: 0 };
  const engine: LiveEngine = {
    compile: () => answer("compile", { ...FRAME, ...answers.compile, ...(cut.runs-- > 0 ? { published: false } : {}) }),
    finish: () => answer("tail", FRAME),
    pass: () => answer("pass", { ...FRAME, rerun: false, ...passes.shift() }),
    draw: async () => [],
    text: async () => new Uint8Array(),
    cancel: async () => {
      calls.push("cancel");
    },
    pageOf: async () => null,
    sourceOf: async () => null,
    stop: async () => undefined,
  };
  const text = {
    asked: false,
    wanted: () => text.asked,
    read: async () => {
      await answer("text", null);
      text.asked = false;
    },
  };
  const sink = { frame: vi.fn(), lost: vi.fn(), busy: vi.fn() };
  const sources = new LiveSources();
  sources.set("main.tex", "text");
  const loop = new LiveLoop(engine, sources, () => ({ first: 0, last: 0, scale: 1 }), sink, text);
  return {
    calls,
    cut,
    engine,
    loop,
    sink,
    sources,
    text,
    hold: () => {
      hold = true;
    },
    release: async () => {
      hold = false;
      for (const go of held.splice(0)) go();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

describe("LiveLoop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("settles soon when the pages wait for a bibliography, however long a pass takes", async () => {
    const { calls, hold, loop, release } = setup();
    loop.changed("document");
    await settle();
    hold();
    await settle(PASS_IDLE_MS + 4000);
    await release();
    calls.length = 0;
    loop.settleAgain();
    await settle(PASS_IDLE_MS);
    expect(calls).toEqual([]);
    loop.settleAgain(true);
    await settle(PASS_IDLE_MS);
    expect(calls).toEqual(["pass"]);
  });

  it("typesets an edit again when its run was cut short, but only once", async () => {
    const { calls, cut, loop } = setup();
    cut.runs = 1;
    loop.changed("page");
    await settle();
    expect(calls).toEqual(["compile", "compile"]);
    calls.length = 0;
    cut.runs = 9;
    loop.changed("page");
    await settle();
    expect(calls).toEqual(["compile", "compile"]);
  });

  it("typesets the pages in view at once, the rest after a pause, then settles the numbers", async () => {
    const { calls, loop } = setup({ compile: { tailPending: true } });
    loop.changed("document");
    await settle();
    expect(calls).toEqual(["compile"]);
    await settle(TAIL_IDLE_MS);
    expect(calls).toEqual(["compile", "tail"]);
    await settle(PASS_IDLE_MS);
    expect(calls).toEqual(["compile", "tail", "pass"]);
    await settle(60_000);
    expect(calls).toHaveLength(3);
    expect(loop.idle).toBe(true);
  });

  it("reads the words only when asked, after a pause and before it settles the numbers", async () => {
    const { calls, loop, text } = setup({ compile: { tailPending: true } });
    loop.changed("document");
    text.asked = true;
    loop.textAsked();
    await settle(TAIL_IDLE_MS);
    expect(calls).toEqual(["compile", "tail"]);
    await settle(TEXT_IDLE_MS - 1);
    expect(calls).toHaveLength(2);
    await settle(1);
    expect(calls).toEqual(["compile", "tail", "text"]);
    await settle(PASS_IDLE_MS);
    expect(calls).toEqual(["compile", "tail", "text", "pass"]);
  });

  it("stops typesetting the rest when a page has to be drawn, once every page was typeset", async () => {
    const { calls, hold, loop, release } = setup({ compile: { tailPending: true } });
    loop.changed("document");
    await settle();
    hold();
    await settle(TAIL_IDLE_MS);
    loop.makeWay();
    expect(calls).toEqual(["compile", "tail"]);
    await release();
    loop.changed("page");
    await settle();
    hold();
    await settle(TAIL_IDLE_MS);
    calls.length = 0;
    loop.makeWay();
    expect(calls).toEqual(["cancel"]);
    await release();
  });

  it("puts a pass off while the reader scrolls", async () => {
    const { calls, loop } = setup();
    loop.changed("page");
    await settle(PASS_IDLE_MS - 100);
    loop.makeWay();
    await settle(PASS_IDLE_MS - 100);
    expect(calls).toEqual(["compile"]);
    await settle(100);
    expect(calls).toEqual(["compile", "pass"]);
  });

  it("passes again while the document asks for it, but not forever", async () => {
    const again = { rerun: true };
    const { calls, loop } = setup({ pass: [again, again, again, again, again, again] });
    loop.changed("document");
    await settle(120_000);
    expect(calls.filter((call) => call === "pass")).toHaveLength(4);
  });

  it("lets a slow pass wait for a long pause, and never cuts it short", async () => {
    const { calls, engine, hold, loop, release } = setup();
    const pass = engine.pass;
    engine.pass = async () => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      return pass();
    };
    loop.changed("document");
    await settle(PASS_IDLE_MS + 4000);
    expect(calls).toEqual(["compile", "pass"]);
    loop.changed("document");
    await settle(15_000);
    expect(calls).toEqual(["compile", "pass", "compile"]);
    hold();
    await settle(9000);
    expect(calls).toEqual(["compile", "pass", "compile", "pass"]);
    loop.changed("page");
    expect(calls).not.toContain("cancel");
    await release();
    expect(calls.at(-1)).toBe("compile");
  });

  it("types without a full pass when the edit stays on its page", async () => {
    const { calls, loop } = setup();
    loop.changed("document");
    await settle(PASS_IDLE_MS);
    calls.length = 0;
    loop.changed("page");
    await settle(60_000);
    expect(calls).toEqual(["compile"]);
  });

  it("merges edits made during a compile into the next one", async () => {
    const { calls, hold, loop, release } = setup();
    hold();
    loop.changed("document");
    await settle();
    loop.changed("page");
    loop.changed("page");
    expect(calls).toEqual(["compile"]);
    await release();
    expect(calls).toEqual(["compile", "compile"]);
  });

  it("waits longer before the pages out of view when the document is slow", async () => {
    const { calls, engine, loop } = setup();
    engine.compile = async () => {
      calls.push("compile");
      const first = calls.length === 1;
      if (first) await new Promise((resolve) => setTimeout(resolve, 2000));
      return { ...FRAME, tailPending: !first };
    };
    loop.changed("page");
    await settle(2000);
    loop.changed("page");
    await settle(900);
    expect(calls).toEqual(["compile", "compile"]);
    await settle(200);
    expect(calls).toEqual(["compile", "compile", "tail"]);
  });

  it("lets an edit interrupt the pages out of view", async () => {
    const { calls, hold, loop, release } = setup({ compile: { tailPending: true } });
    loop.changed("document");
    await settle();
    hold();
    await settle(TAIL_IDLE_MS);
    loop.changed("page");
    expect(calls).toEqual(["compile", "tail", "cancel"]);
    await release();
    expect(calls.slice(3)).toEqual(["compile"]);
  });

  it("ends a run that is stuck once the text changes", async () => {
    const { calls, hold, loop } = setup();
    hold();
    loop.changed("document");
    await settle(STUCK_MS - 100);
    loop.changed("page");
    expect(calls).not.toContain("cancel");
    await settle(200);
    loop.changed("page");
    expect(calls).toContain("cancel");
  });

  it("reports an engine that stopped, once", async () => {
    const { engine, loop, sink } = setup();
    engine.compile = () => Promise.reject(new Error("gone"));
    loop.changed("document");
    await settle(60_000);
    expect(sink.lost).toHaveBeenCalledTimes(1);
    loop.changed("page");
    await settle(60_000);
    expect(sink.lost).toHaveBeenCalledTimes(1);
  });
});
