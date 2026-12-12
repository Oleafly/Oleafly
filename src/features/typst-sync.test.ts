import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  logError: vi.fn(),
  compiledSources: null as null | { fsEpoch: number; texts: Record<string, string> },
  listeners: [] as ((state: { projectId: string | null; engine: { id: string }; engineLoaded: boolean }) => void)[],
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError, logWarning: vi.fn() }));
vi.mock("@/store/compile", () => ({
  useCompileStore: { getState: () => ({ compiledSources: mocks.compiledSources }) },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: {
    subscribe: (listener: (state: { projectId: string | null; engine: { id: string }; engineLoaded: boolean }) => void) => {
      mocks.listeners.push(listener);
      return () => {
        mocks.listeners = mocks.listeners.filter((entry) => entry !== listener);
      };
    },
  },
}));

import { holdUntilAnswered, typstForward, typstForwardLines, typstInverse, typstInverseHeld, watchTypstSyncProject } from "./typst-sync";

function emit(projectId: string | null, engine = "typst", engineLoaded = true) {
  for (const listener of [...mocks.listeners]) listener({ projectId, engine: { id: engine }, engineLoaded });
}

describe("typst sync bridge", () => {
  beforeEach(() => {
    mocks.invoke.mockReset().mockResolvedValue(null);
    mocks.logError.mockReset();
    mocks.compiledSources = null;
  });

  it("asks for a forward jump with the compiled sources", async () => {
    mocks.compiledSources = { fsEpoch: 3, texts: { "main.typ": "= A\nBody", "refs.bib": "@a{}" } };
    const rect = { page: 2, x: 70, y: 87, width: 96, height: 12 };
    mocks.invoke.mockResolvedValueOnce(rect);

    await expect(
      typstForward({ projectId: "p", mainDoc: "main.typ", file: "main.typ", line: 2, column: 3 }),
    ).resolves.toEqual(rect);

    expect(mocks.invoke).toHaveBeenCalledWith("typst_sync_forward", {
      request: {
        projectId: "p",
        mainDoc: "main.typ",
        file: "main.typ",
        line: 2,
        column: 3,
        sources: { "main.typ": "= A\nBody", "refs.bib": "@a{}" },
      },
    });
  });

  it("asks for all the lines of a file with one copy of the compiled sources", async () => {
    mocks.compiledSources = { fsEpoch: 3, texts: { "main.typ": "= A\nBody" } };
    const rect = { page: 2, x: 70, y: 87, width: 96, height: 12 };
    mocks.invoke.mockResolvedValueOnce([rect, null]);

    await expect(typstForwardLines({ projectId: "p", mainDoc: "main.typ", file: "main.typ", lines: [1, 2] })).resolves.toEqual([rect, null]);

    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("typst_sync_forward_lines", {
      request: { projectId: "p", mainDoc: "main.typ", file: "main.typ", lines: [1, 2], sources: { "main.typ": "= A\nBody" } },
    });
  });

  it("sends no sources when the compile kept no snapshot", async () => {
    await typstInverse({ projectId: "p", mainDoc: "main.typ", page: 1, x: 10, y: 20 });

    expect(mocks.invoke).toHaveBeenCalledWith("typst_sync_inverse", {
      request: { projectId: "p", mainDoc: "main.typ", page: 1, x: 10, y: 20, sources: {} },
    });
  });

  it("stops the preview server when its project closes or stops being Typst", async () => {
    watchTypstSyncProject("p");
    watchTypstSyncProject("p");
    emit("p");
    expect(mocks.invoke).not.toHaveBeenCalled();

    emit("q");
    expect(mocks.invoke).toHaveBeenCalledWith("typst_sync_stop", { projectId: "p" });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);

    emit(null);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);

    watchTypstSyncProject("q");
    emit("q", "latex");
    expect(mocks.invoke).toHaveBeenLastCalledWith("typst_sync_stop", { projectId: "q" });
  });

  it("keeps the preview server while the project's engine reloads", async () => {
    watchTypstSyncProject("r");
    emit("r", "unknown", false);
    emit("r");
    expect(mocks.invoke).not.toHaveBeenCalled();

    emit("r", "unknown", false);
    emit("r", "markdown");
    expect(mocks.invoke).toHaveBeenCalledWith("typst_sync_stop", { projectId: "r" });
  });

  it("logs a failed stop instead of raising it", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("gone"));
    watchTypstSyncProject("p");
    emit(null);
    await vi.waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("typst sync stop", expect.any(Error)));
  });
});

describe("a Typst click while the sync service starts", () => {
  const hit = { file: "main.typ", line: 4, column: 2 };
  const status = () => {
    const hide = vi.fn();
    return { hide, show: vi.fn(() => hide), missed: vi.fn() };
  };

  it("is held, with a short status, until the service answers, then lands", async () => {
    const shown = status();
    const lookup = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(hit);
    const found = await holdUntilAnswered({
      lookup,
      answered: false,
      wanted: () => true,
      status: shown,
      retryMs: 5,
      delayMs: 0,
      waitMs: 2_000,
    });
    expect(found).toEqual(hit);
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(shown.show).toHaveBeenCalledOnce();
    expect(shown.hide).toHaveBeenCalledOnce();
    expect(shown.missed).not.toHaveBeenCalled();
  });

  it("says so when the service never answers in time, instead of dropping the click", async () => {
    const shown = status();
    const found = await holdUntilAnswered({
      lookup: async () => null,
      answered: false,
      wanted: () => true,
      status: shown,
      retryMs: 5,
      delayMs: 0,
      waitMs: 30,
    });
    expect(found).toBeNull();
    expect(shown.missed).toHaveBeenCalledOnce();
    expect(shown.hide).toHaveBeenCalledOnce();
  });

  it("asks once and shows nothing once the service has answered before, as for a click on blank space", async () => {
    const shown = status();
    const lookup = vi.fn(async () => null);
    expect(await holdUntilAnswered({ lookup, answered: true, wanted: () => true, status: shown, delayMs: 0 })).toBeNull();
    expect(lookup).toHaveBeenCalledOnce();
    expect(shown.show).not.toHaveBeenCalled();
    expect(shown.missed).not.toHaveBeenCalled();
  });

  it("lets a newer click take over without reporting the older one", async () => {
    const shown = status();
    let wanted = true;
    const lookup = vi.fn(async () => {
      wanted = false;
      return null;
    });
    expect(
      await holdUntilAnswered({ lookup, answered: false, wanted: () => wanted, status: shown, retryMs: 5, delayMs: 50, waitMs: 2_000 }),
    ).toBeNull();
    expect(lookup).toHaveBeenCalledOnce();
    expect(shown.missed).not.toHaveBeenCalled();
    expect(shown.show).not.toHaveBeenCalled();
  });

  it("asks again until the service answers when the project's sync was cold, then lands without waiting next time", async () => {
    mocks.invoke.mockResolvedValueOnce(null).mockResolvedValue({ file: "main.typ", line: 2, column: 0 });
    const target = { projectId: "cold", mainDoc: "main.typ", page: 1, x: 10, y: 20 };
    expect(await typstInverseHeld(target, () => true)).toEqual({ file: "main.typ", line: 2, column: 0 });
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "typst_sync_inverse")).toHaveLength(2);
    mocks.invoke.mockClear().mockResolvedValue(null);
    expect(await typstInverseHeld(target, () => true)).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });
});
