import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  replies: new Map<string, unknown>(),
  invoke: vi.fn(),
  channels: [] as { onmessage: (message: unknown) => void }[],
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: app.invoke,
  Channel: class {
    onmessage: (message: unknown) => void = () => undefined;
    constructor() {
      app.channels.push(this);
    }
  },
}));

import { installLatexLive, latexLiveInstallStatus, removeLatexLive, startLatexLive, wallClock } from "./backend";

function reply(head: object, pixels: number[] = []): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(head));
  const body = new Uint8Array(4 + json.length + pixels.length);
  new DataView(body.buffer).setUint32(0, json.length, true);
  body.set(json, 4);
  body.set(pixels, 4 + json.length);
  return body.buffer;
}

const call = { projectId: "p1", session: 7 };

beforeEach(() => {
  vi.clearAllMocks();
  app.replies.clear();
  app.channels = [];
  app.invoke.mockImplementation(async (command: string) => app.replies.get(command));
});

async function start() {
  app.replies.set("latex_live_start", { session: 7, bibliography: true });
  const started = await startLatexLive("p1", "main.tex", true);
  app.invoke.mockClear();
  return started;
}

describe("the live LaTeX engine", () => {
  it("starts a session with the document, whether it is offline and the local time", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-26T10:00:00Z") });
    app.replies.set("latex_live_start", { session: 7, bibliography: true });
    const { bibliography } = await startLatexLive("p1", "main.tex", true);
    expect(bibliography).toBe(true);
    expect(app.invoke).toHaveBeenCalledExactlyOnceWith("latex_live_start", {
      projectId: "p1",
      mainDoc: "main.tex",
      offline: true,
      clock: wallClock(),
    });
    vi.useRealTimers();
  });

  it("gives the engine the time on the wall, because it reads its clock as UTC", () => {
    const noon = new Date("2026-12-26T12:00:00Z");
    vi.spyOn(noon, "getTimezoneOffset").mockReturnValue(-330);
    expect(wallClock(noon)).toBe(Date.parse("2026-12-26T17:30:00Z") / 1000);
  });

  it("sends an edit with the pages in view, and reads the pages that come back", async () => {
    const { engine } = await start();
    const sources = { texts: { "main.tex": "one" }, edits: {} } as never;
    const view = { first: 0, last: 1, scale: 2 };
    app.replies.set(
      "latex_live_compile",
      reply({ published: true, pageCount: 1, rasters: [{ index: 0, at: null, width: 1, height: 1, bytes: 4 }] }, [1, 2, 3, 4]),
    );
    const frame = await engine.compile(sources, view);
    expect(app.invoke).toHaveBeenCalledExactlyOnceWith("latex_live_compile", { ...call, sources, view });
    expect(frame).toMatchObject({ published: true, pageCount: 1, rasters: [{ index: 0, width: 1 }] });
  });

  it("typesets the rest until nothing is left, and then the whole document again", async () => {
    const { engine } = await start();
    app.replies.set("latex_live_finish", reply({ pageCount: 9, rasters: [] }));
    expect(await engine.finish()).toMatchObject({ pageCount: 9 });
    app.replies.set("latex_live_finish", new ArrayBuffer(0));
    expect(await engine.finish()).toBeNull();
    app.replies.set("latex_live_pass", reply({ pageCount: 10, rerun: false, rasters: [] }));
    expect(await engine.pass()).toMatchObject({ pageCount: 10, rerun: false });
  });

  it("asks for pictures and the words of the pages", async () => {
    const { engine } = await start();
    app.replies.set("latex_live_draw", reply({ rasters: [{ index: 4, at: null, width: 1, height: 1, bytes: 4 }] }, [9, 8, 7, 6]));
    expect((await engine.draw([4], 1.5)).map(({ index, pixels }) => [index, [...pixels]])).toEqual([[4, [9, 8, 7, 6]]]);
    expect(app.invoke).toHaveBeenLastCalledWith("latex_live_draw", { ...call, pages: [4], scale: 1.5 });
    app.replies.set("latex_live_text", Uint8Array.from([37, 80, 68, 70]).buffer);
    expect([...(await engine.text())]).toEqual([37, 80, 68, 70]);
  });

  it("finds places both ways, and cancels and stops its own session", async () => {
    const { engine } = await start();
    const place = { page: 2, x: 1, y: 2, width: 3, height: 4 };
    app.replies.set("latex_live_page_of", place);
    app.replies.set("latex_live_source_of", { path: "a.tex", line: 5 });
    expect(await engine.pageOf("a.tex", 5)).toEqual(place);
    expect(await engine.sourceOf(2, 10, 20)).toEqual({ path: "a.tex", line: 5 });
    await engine.cancel();
    await engine.stop();
    expect(app.invoke.mock.calls).toEqual([
      ["latex_live_page_of", { ...call, path: "a.tex", line: 5 }],
      ["latex_live_source_of", { ...call, page: 2, x: 10, y: 20 }],
      ["latex_live_cancel", call],
      ["latex_live_stop", call],
    ]);
  });
});

describe("the download of the live LaTeX engine", () => {
  it("tells how far it has got", async () => {
    app.replies.set("latex_live_install", { installed: true });
    const progress = vi.fn();
    expect(await installLatexLive(progress)).toEqual({ installed: true });
    expect(app.invoke).toHaveBeenCalledExactlyOnceWith("latex_live_install", { onProgress: app.channels[0] });
    app.channels[0]?.onmessage({ phase: "downloading", receivedBytes: 1, totalBytes: 2 });
    expect(progress).toHaveBeenCalledExactlyOnceWith({ phase: "downloading", receivedBytes: 1, totalBytes: 2 });
  });

  it("can be looked up and removed", async () => {
    app.replies.set("latex_live_status", { installed: true });
    app.replies.set("latex_live_remove", { installed: false });
    expect(await latexLiveInstallStatus()).toEqual({ installed: true });
    expect(await removeLatexLive()).toEqual({ installed: false });
  });
});
