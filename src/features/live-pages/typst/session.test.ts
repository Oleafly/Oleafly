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
  stop: vi.fn(async () => undefined),
}));
vi.mock("./backend", () => ({
  startTypstLive: vi.fn(async (_document: object, on: NonNullable<typeof engine.on>) => {
    engine.on = on;
    return { tinymist: "0.15.8", edit: engine.edit, pageOf: vi.fn(), sourceOf: vi.fn(async () => ({ path: "main.typ", line: 1, character: 2 })), stop: engine.stop };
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
const looks = vi.hoisted(() => ({ pages: ["a", "b", "c"], drawn: [] as number[], width: 100, incomplete: new Set<number>() }));
vi.mock("./renderer", () => ({
  TypstPages: {
    open: async () => ({
      merge: async () => looks.pages.map(() => ({ width: looks.width, height: 200 })),
      draw: async (page: number, _canvas: HTMLCanvasElement, _scale: number, key?: string) => {
        const now = looks.pages[page] ?? "";
        if (now !== key) looks.drawn.push(page);
        return now;
      },
      needsMore: async (page: number) => looks.incomplete.delete(page),
      semantics: async (page: number) => ({ key: looks.pages[page], html: "" }),
      close: vi.fn(),
    }),
  },
}));

import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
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

  it("counts a column the way the editor does", async () => {
    open("𝑥𝑦z", false);
    const session = await startTypstSession(target, host());
    expect(await session.sourceOf(0, 1, 1)).toEqual({ path: "main.typ", line: 1, column: 4 });
    session.stop();
  });
});
