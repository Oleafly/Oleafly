import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  replies: new Map<string, unknown>(),
  invoke: vi.fn(),
  send: (_message: unknown): void => undefined,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: app.invoke,
  Channel: class {
    set onmessage(take: (message: unknown) => void) {
      app.send = take;
    }
  },
}));

import { readPageData, startTypstLive } from "./backend";

const document = { projectId: "p1", mainDoc: "main.typ", offline: false, typstVariant: "review" };
const call = { projectId: "p1", session: 3 };
const data = (kind: string, ...bytes: number[]) => Uint8Array.from([...new TextEncoder().encode(`${kind},`), ...bytes]);

beforeEach(() => {
  vi.clearAllMocks();
  app.replies.clear();
  app.replies.set("typst_live_start", { session: 3, tinymist: "0.15.8" });
  app.invoke.mockImplementation(async (command: string) => app.replies.get(command));
});

describe("page data from Tinymist", () => {
  it("is a whole document or what changed, however the bytes arrive", () => {
    const whole = data("new", 1, 44, 2);
    for (const message of [whole, whole.slice().buffer, [...whole]]) {
      const { fresh, bytes } = readPageData(message);
      expect(fresh).toBe(true);
      expect([...bytes]).toEqual([1, 44, 2]);
    }
    expect(readPageData(data("diff-v1", 7)).fresh).toBe(false);
  });
});

describe("a live Tinymist", () => {
  it("keeps page data and what it says about the document apart", async () => {
    const pages = vi.fn();
    const notice = vi.fn();
    const engine = await startTypstLive(document, { pages, notice });
    expect(engine.tinymist).toBe("0.15.8");
    expect(app.invoke).toHaveBeenCalledExactlyOnceWith("typst_live_start", { ...document, messages: expect.anything() });
    app.send(data("diff-v1", 5).buffer);
    expect(pages).toHaveBeenCalledExactlyOnceWith({ fresh: false, bytes: Uint8Array.from([5]) });
    expect(notice).not.toHaveBeenCalled();
    app.send({ kind: "compileStatus", status: "CompileError" });
    expect(notice).toHaveBeenCalledExactlyOnceWith({ kind: "compileStatus", status: "CompileError" });
    expect(pages).toHaveBeenCalledOnce();
  });

  it("gets edits, answers for places both ways, and stops", async () => {
    const engine = await startTypstLive(document, { pages: vi.fn(), notice: vi.fn() });
    app.invoke.mockClear();
    const place = { page: 0, x: 1, y: 2, width: 3, height: 4 };
    app.replies.set("typst_live_edit", "ok");
    app.replies.set("typst_live_page_of", place);
    app.replies.set("typst_live_source_of", { path: "main.typ", line: 2, character: 4 });
    expect(await engine.edit({ "main.typ": "= Hi" }, ["old.typ"])).toBe("ok");
    expect(await engine.pageOf("main.typ", "= Hi", 1, null)).toEqual(place);
    expect(await engine.sourceOf(0, 10, 20)).toEqual({ path: "main.typ", line: 2, character: 4 });
    await engine.stop();
    expect(app.invoke.mock.calls).toEqual([
      ["typst_live_edit", { ...call, files: { "main.typ": "= Hi" }, removed: ["old.typ"] }],
      ["typst_live_page_of", { ...call, place: { path: "main.typ", text: "= Hi", line: 1, column: null } }],
      ["typst_live_source_of", { ...call, page: 0, x: 10, y: 20 }],
      ["typst_live_stop", call],
    ]);
  });
});
