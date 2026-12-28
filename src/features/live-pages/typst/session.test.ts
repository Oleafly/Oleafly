// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(), emitTo: vi.fn() }));

const engine = vi.hoisted(() => ({
  on: null as null | {
    pages: (data: { fresh: boolean; bytes: Uint8Array }) => void;
    notice: (notice: object) => void;
  },
  edits: [] as { files: Record<string, string>; removed: readonly string[] }[],
  edit: vi.fn(),
  pageOf: vi.fn(async () => ({ page: 1, x: 0, y: 0, width: 1, height: 1 })),
  stop: vi.fn(async () => undefined),
}));
vi.mock("./backend", () => ({
  startTypstLive: vi.fn(async (_document: object, on: NonNullable<typeof engine.on>) => {
    engine.on = on;
    return { tinymist: "0.15.8", edit: engine.edit, pageOf: engine.pageOf, sourceOf: vi.fn(async () => ({ path: "main.typ", line: 1, character: 2 })), stop: engine.stop };
  }),
}));
const problems = vi.hoisted(() => ({ found: null as null | object[], changed: null as null | (() => void) }));
vi.mock("./problems", () => ({
  typstProblems: () => problems.found,
  watchTypstProblems: (changed: () => void) => {
    problems.changed = changed;
    return () => undefined;
  },
}));
const looks = vi.hoisted(() => ({ pages: ["a", "b", "c"], drawn: [] as number[], width: 100, incomplete: new Set<number>(), opens: true, merges: true, reads: 0 }));
const logError = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/lib/log", async (original) => ({ ...(await original<object>()), logError }));
vi.mock("./renderer", () => ({
  TypstPages: {
    open: async () => looks.opens ? ({
      merge: async () => {
        if (!looks.merges) throw new Error("unreachable");
        return looks.pages.map(() => ({ width: looks.width, height: 200 }));
      },
      draw: async (page: number, _canvas: HTMLCanvasElement, _scale: number, key?: string) => {
        const now = looks.pages[page] ?? "";
        if (now !== key) looks.drawn.push(page);
        return now;
      },
      needsMore: async (page: number) => looks.incomplete.delete(page),
      semantics: async (page: number) => {
        looks.reads += 1;
        return { key: looks.pages[page], html: `<span class="typst-content-text" style="font-size: calc(var(--data-text-height) * 10)">page ${looks.pages[page]}</span>` };
      },
      close: vi.fn(),
    }) : Promise.reject(new Error("no renderer")),
  },
}));

import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { LivePages } from "../pages";
import type { LiveFrame, LiveView } from "../frame";
import type { LiveHost } from "../session";
import { startTypstLive } from "./backend";
import { startTypstSession, TEXT_REST_MS } from "./session";

const target = { projectId: "p1", mainDoc: "main.typ", offline: false, engine: "typst", variant: null, key: "k" } as const;
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
let view: LiveView;
let held: LivePages;
let frames: LiveFrame[];
const host = (): LiveHost => ({
  view: () => view,
  holds: (page, scale) => held.holds(page, scale),
  heldPages: () => held.held(),
  stage: vi.fn(),
  frame: (frame, at) => {
    frames.push(frame);
    held.apply(frame, at.scale);
  },
  busy: vi.fn(),
  textChanged: vi.fn(),
  clear: vi.fn(),
  lost: vi.fn(),
  rested: vi.fn(),
});
const send = (fresh = false) => engine.on?.pages({ fresh, bytes: new Uint8Array() });
const open = (content: string, dirty = true) =>
  useFilesStore.setState({ files: { "main.typ": { content, dirty } } } as never);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  problems.found = null;
  engine.edits = [];
  engine.edit.mockImplementation(async (files: Record<string, string>, removed: readonly string[]) => {
    engine.edits.push({ files, removed });
    return "ok";
  });
  looks.pages = ["a", "b", "c"];
  looks.drawn = [];
  looks.opens = true;
  looks.merges = true;
  looks.reads = 0;
  view = { first: 0, last: 1, scale: 2 };
  held = new LivePages();
  frames = [];
  open("saved", false);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a live Typst document", () => {
  it("draws the pages in view, then only the ones an edit changes", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    expect(frames[0]).toMatchObject({ pageCount: 3, pages: [{ index: 0, width: 100, height: 200 }, { index: 1 }, { index: 2 }] });
    expect(looks.drawn).toEqual([0, 1]);
    looks.drawn = [];
    looks.pages = ["a", "b2", "c"];
    send();
    await settle();
    expect(looks.drawn).toEqual([1]);
    expect(frames.at(-1)?.rasters.map(({ index }) => index)).toEqual([1]);
    expect(frames.at(-1)?.pages).toEqual([]);
    session.stop();
  });

  it("draws a changed page on another canvas, so the one on screen never goes blank", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    const first = held.canvasOf(0);
    looks.pages = ["a2", "b", "c"];
    send();
    await settle();
    const second = held.canvasOf(0);
    expect(second).not.toBe(first);
    looks.pages = ["a3", "b", "c"];
    send();
    await settle();
    expect(held.canvasOf(0)).toBe(first);
    session.stop();
  });

  it("sends unsaved text at the start and as it is typed, and the newest when typing outruns it", async () => {
    open("unsaved");
    let release = () => {};
    const session = await startTypstSession(target, host());
    await settle();
    expect(engine.edits).toEqual([{ files: { "main.typ": "unsaved" }, removed: [] }]);
    engine.edit.mockImplementationOnce(async (files: Record<string, string>) => {
      engine.edits.push({ files, removed: [] });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    for (const text of ["one", "two", "three"]) {
      const before = useFilesStore.getState().files;
      open(text);
      session.filesChanged(useFilesStore.getState(), before);
    }
    await settle();
    release();
    await settle();
    expect(engine.edits.slice(1).map(({ files }) => files["main.typ"])).toEqual(["one", "three"]);
    session.stop();
  });

  it("draws a page again that got something its quick picture leaves out, once typing rests", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    looks.drawn = [];
    looks.incomplete.add(1);
    await settle(TEXT_REST_MS);
    expect(looks.drawn).toEqual([1]);
    expect(frames.at(-1)?.rasters.map(({ index }) => index)).toEqual([1]);
    session.stop();
  });

  it("goes back to the file on disk when a file is closed or changes outside the editor", async () => {
    open("unsaved");
    const session = await startTypstSession(target, host());
    await settle();
    const before = useFilesStore.getState().files;
    useFilesStore.setState({ files: {} } as never);
    session.filesChanged(useFilesStore.getState(), before);
    await settle();
    expect(engine.edits.at(-1)).toEqual({ files: {}, removed: ["main.typ"] });
    await session.folderChanged({ projectId: "p1", paths: ["data.csv", "photo.png"], rescan: false } as never);
    expect(engine.edits.at(-1)).toEqual({ files: {}, removed: ["data.csv"] });
    session.stop();
  });

  it("offers a page's words once typing rests", async () => {
    const on = host();
    const session = await startTypstSession(target, on);
    send(true);
    await settle(TEXT_REST_MS - 1);
    expect(session.text?.keyOf(0)).toBeNull();
    expect(session.text?.document()).toBeNull();
    await settle(1);
    expect(on.textChanged).toHaveBeenCalled();
    expect(session.text?.keyOf(0)).toBe("a");
    expect(session.text?.document()?.numPages).toBe(3);
    expect(session.text?.keyOf(2)).toBeNull();
    vi.mocked(on.textChanged).mockClear();
    await session.draw([2], 2);
    expect(session.text?.keyOf(2)).toBe("c");
    expect(on.textChanged).toHaveBeenCalledOnce();
    send();
    await settle();
    expect(session.text?.keyOf(0)).toBeNull();
    session.stop();
  });

  it("keeps the pages when the document has an error, and says so until it is fixed", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    problems.found = [{ severity: "error", path: "main.typ", line: 1, message: "unclosed delimiter" }];
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    expect(frames.at(-1)).toMatchObject({ published: false, aborted: "error", problems: [{ severity: "error" }] });
    engine.on?.notice({ kind: "compileStatus", status: "CompileSuccess" });
    expect(frames.at(-1)).toMatchObject({ published: true, pageCount: 3, problems: [] });
    session.stop();
  });

  it("starts again when the first try fails, before it calls that an error", async () => {
    open("typed");
    const session = await startTypstSession(target, host());
    await settle();
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    await settle(400);
    expect(frames).toEqual([]);
    expect(startTypstLive).toHaveBeenCalledTimes(1);
    await settle(200);
    expect(startTypstLive).toHaveBeenCalledTimes(2);
    expect(engine.stop).toHaveBeenCalledTimes(1);
    expect(engine.edits.at(-1)?.files).toEqual({ "main.typ": "typed" });
    send(true);
    await settle();
    expect(frames.at(-1)).toMatchObject({ published: true, pageCount: 3 });
    session.stop();
  });

  it("leaves an error nothing explains to a PDF build, and shows the pages when that could build it", async () => {
    const recompile = vi.fn(async () => undefined);
    useCompileStore.setState({ status: "idle", recompile } as never);
    const session = await startTypstSession(target, host());
    for (const wait of [0, 500, 1500]) {
      await settle(wait);
      engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    }
    expect(startTypstLive).toHaveBeenCalledTimes(3);
    expect(recompile).toHaveBeenCalledExactlyOnceWith({ origin: "automatic" });
    useCompileStore.setState({ status: "compiling" });
    expect(frames).toEqual([]);
    useCompileStore.setState({ status: "error" });
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ published: false, aborted: "error" });
    await settle(10_000);
    expect(startTypstLive).toHaveBeenCalledTimes(3);
    useCompileStore.setState({ status: "compiling" });
    useCompileStore.setState({ status: "success" });
    await settle();
    expect(startTypstLive).toHaveBeenCalledTimes(4);
    session.stop();
  });

  it("starts again when it says nothing and the PDF build is long over", async () => {
    useCompileStore.setState({ status: "compiling" });
    const session = await startTypstSession(target, host());
    engine.on?.notice({ kind: "compileStatus", status: "Compiling" });
    useCompileStore.setState({ status: "error" });
    await settle(2900);
    expect(startTypstLive).toHaveBeenCalledTimes(1);
    await settle(200);
    expect(startTypstLive).toHaveBeenCalledTimes(2);
    engine.on?.notice({ kind: "compileStatus", status: "CompileSuccess" });
    send(true);
    await settle(10_000);
    expect(startTypstLive).toHaveBeenCalledTimes(2);
    expect(frames.at(-1)).toMatchObject({ published: true, pageCount: 3 });
    session.stop();
  });

  it("has the PDF build fetch a package the editor couldn't", async () => {
    const recompile = vi.fn(async () => undefined);
    useCompileStore.setState({ status: "error", recompile } as never);
    const session = await startTypstSession(target, host());
    problems.found = [{ severity: "error", path: "main.typ", line: 1, message: "failed to download package (error sending request)" }];
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    expect(frames.at(-1)?.problems).toEqual(problems.found);
    expect(recompile).toHaveBeenCalledOnce();
    useCompileStore.setState({ status: "compiling" });
    useCompileStore.setState({ status: "success" });
    await settle();
    expect(startTypstLive).toHaveBeenCalledTimes(2);
    session.stop();
  });

  it("keeps what the editor said about an error until the page is back", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    problems.found = [{ severity: "error", path: "main.typ", line: 3, message: "unknown variable: x" }];
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    expect(frames.at(-1)?.problems).toEqual(problems.found);
    const shown = frames.length;
    problems.found = null;
    problems.changed?.();
    await settle(100);
    expect(frames).toHaveLength(shown);
    engine.on?.notice({ kind: "compileStatus", status: "CompileSuccess" });
    expect(frames.at(-1)?.problems).toEqual([]);
    await settle(5000);
    expect(startTypstLive).toHaveBeenCalledTimes(1);
    session.stop();
  });

  it("reads the words of a page again only when it looks different", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle(TEXT_REST_MS);
    const words = await session.text?.read(1);
    expect(words).toMatchObject({ width: 100, height: 200, links: [] });
    expect(await session.text?.read(1)).toBe(words);
    looks.pages = ["a", "b2", "c"];
    expect(await session.text?.read(1)).not.toBe(words);
    expect(looks.reads).toBe(3);
    await expect(session.text?.read(9)).rejects.toThrow("no page 9");
    session.wantText(true);
    session.compiled();
    session.stop();
  });

  it("lists the headings Tinymist tells of", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    engine.on?.notice({ kind: "outline", items: [{ title: "Methods", position: { page_no: 2, x: 0, y: 40 }, children: [] }] });
    await settle(TEXT_REST_MS);
    const outline = await session.text?.outline();
    expect(outline?.items.map(({ title }) => title)).toEqual(["Methods"]);
    expect(await outline?.placeOf(outline.items[0]?.id ?? "")).toEqual({ page: 1, y: 40 });
    session.stop();
  });

  it("finds the place of a line in the text the editor has, or in a file that isn't open", async () => {
    useIndexStore.setState({ texts: { "part.typ": "indexed" } } as never);
    open("typed");
    const session = await startTypstSession(target, host());
    expect(await session.pageOf("main.typ", 1, 2)).toMatchObject({ page: 1 });
    await session.pageOf("part.typ", 3, null);
    expect(engine.pageOf.mock.calls).toEqual([
      ["main.typ", "typed", 1, 2],
      ["part.typ", "indexed", 3, null],
    ]);
    expect(await session.pageOf("unknown.typ", 1, null)).toBeNull();
    session.stop();
  });

  it("redraws a page just outside the view after the ones in it", async () => {
    const session = await startTypstSession(target, host());
    send(true);
    await settle();
    held.draw(await session.draw([2], 2), 2);
    frames = [];
    looks.pages = ["a", "b2", "c2"];
    send();
    await settle();
    expect(frames.map(({ rasters }) => rasters.map(({ index }) => index))).toEqual([[1], [2]]);
    session.stop();
  });

  it("says that the engine is lost when an edit or the page data breaks it", async () => {
    const on = host();
    engine.edit.mockRejectedValue(new Error("gone"));
    open("typed");
    const session = await startTypstSession(target, on);
    await settle();
    expect(on.lost).toHaveBeenCalledOnce();
    expect(on.busy).toHaveBeenLastCalledWith(false);
    looks.merges = false;
    send(true);
    await settle();
    expect(on.lost).toHaveBeenCalledTimes(2);
    session.stop();
    send(true);
    await settle();
    expect(on.lost).toHaveBeenCalledTimes(2);
  });

  it("passes on that the engine rests, and says so when it won't stop", async () => {
    const on = host();
    const session = await startTypstSession(target, on);
    engine.on?.notice({ kind: "idle" });
    expect(on.rested).toHaveBeenCalledOnce();
    engine.stop.mockRejectedValueOnce(new Error("stuck"));
    session.stop();
    await settle();
    expect(logError).toHaveBeenCalledExactlyOnceWith("stop live Typst pages", expect.any(Error));
  });

  it("leaves no engine behind when its pages can't be drawn, or it is closed during a new start", async () => {
    looks.opens = false;
    await expect(startTypstSession(target, host())).rejects.toThrow("no renderer");
    expect(engine.stop).toHaveBeenCalledOnce();
    looks.opens = true;
    const session = await startTypstSession(target, host());
    engine.on?.notice({ kind: "compileStatus", status: "CompileError" });
    const starting = vi.mocked(startTypstLive).getMockImplementation();
    let begin: () => void = () => undefined;
    vi.mocked(startTypstLive).mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (begin = resolve));
      return (starting as typeof startTypstLive)(...args);
    });
    engine.stop.mockClear();
    await settle(600);
    session.stop();
    begin();
    await settle();
    expect(engine.stop).toHaveBeenCalledTimes(2);
  });

  it("counts a column the way the editor does", async () => {
    open("𝑥𝑦z", false);
    const session = await startTypstSession(target, host());
    expect(await session.sourceOf(0, 1, 1)).toEqual({ path: "main.typ", line: 1, column: 4 });
    session.stop();
  });
});
