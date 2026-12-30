// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { runAppCommand } from "./app-commands";

const mocks = vi.hoisted(() => ({ view: null as object | null, format: vi.fn(async () => "formatted"), forward: vi.fn(async () => undefined), openPdf: vi.fn(async () => undefined), save: vi.fn(async () => undefined), preview: vi.fn(), log: vi.fn(), reveal: vi.fn() }));
vi.mock("./ipc", () => ({ openCompiledPdf: mocks.openPdf }));
vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => mocks.view }));
vi.mock("@/components/editor/cm/language-service-format", () => ({ formatWithLanguageService: mocks.format }));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: mocks.forward }));
vi.mock("@/lib/checkpoints", () => ({ checkpointSave: mocks.save }));
vi.mock("@/lib/compile-preview", () => ({ revealPreviewForCompile: mocks.reveal, showCompileLog: mocks.log, showPreviewPane: mocks.preview }));

const saveAll = vi.fn(async () => undefined);
const recompile = vi.fn(async (_options: { fromScratch?: boolean; despiteErrors?: boolean }): Promise<unknown> => ({ ok: true }));
const stopCompile = vi.fn(async () => undefined);
let stopped = false;
const run = (command: Parameters<typeof runAppCommand>[0]) => runAppCommand(command, "p", () => stopped);

beforeEach(async () => {
  await loadNamespace("automation");
  vi.clearAllMocks();
  stopped = false;
  mocks.view = null;
  useFilesStore.setState({ projectId: "p", projectName: "Thesis", saveAllDirty: saveAll as never });
  useCompileStore.setState({ status: "idle", recompile: recompile as never, stopCompile: stopCompile as never });
});
afterEach(() => vi.useRealTimers());

describe("Oleafly's own commands", () => {
  it("do what they say", async () => {
    for (const command of ["save-all", "show-pdf", "go-to-pdf", "open-pdf", "show-log", "save-version"] as const) expect(await run(command), command).toBeNull();
    expect(saveAll).toHaveBeenCalledTimes(2);
    expect(mocks.preview).toHaveBeenCalled();
    expect(mocks.forward).toHaveBeenCalled();
    expect(mocks.openPdf).toHaveBeenCalledWith("p", "Thesis");
    expect(mocks.log).toHaveBeenCalled();
    expect(mocks.save).toHaveBeenCalledWith("p");
  });

  it("format the open file, and say when they can't", async () => {
    expect(await run("format-document")).toBe("No file is open in the editor.");
    mocks.view = {};
    expect(await run("format-document")).toBeNull();
    mocks.format.mockResolvedValueOnce("unchanged");
    expect(await run("format-document")).toBeNull();
    mocks.format.mockResolvedValueOnce("failed");
    expect(await run("format-document")).toBe("Oleafly couldn't format this file.");
  });
});

describe("recompiling", () => {
  it("shows the preview, waits for the result and says when it failed", async () => {
    expect(await run("recompile")).toBeNull();
    expect(recompile).toHaveBeenLastCalledWith({});
    recompile.mockResolvedValueOnce({ ok: false });
    expect(await run("recompile-from-scratch")).toBe("The document didn't compile.");
    expect(recompile).toHaveBeenLastCalledWith({ fromScratch: true });
    expect(mocks.reveal).toHaveBeenCalledTimes(2);
  });

  it("counts a partial PDF as done only when errors were allowed", async () => {
    useCompileStore.setState({ partialOutput: { projectId: "p" } as never });
    recompile.mockResolvedValueOnce({ ok: false, has_pdf: false });
    expect(await run("recompile-despite-errors")).toBe("The document didn't compile.");
    expect(recompile).toHaveBeenLastCalledWith({ despiteErrors: true });
    useCompileStore.setState({ partialOutput: null });
    recompile.mockResolvedValueOnce({ ok: false, has_pdf: true });
    expect(await run("recompile-despite-errors")).toBeNull();
    recompile.mockResolvedValueOnce({ ok: false, has_pdf: true });
    expect(await run("recompile")).toBe("The document didn't compile.");
  });

  it("waits for a compile that is already going", async () => {
    useCompileStore.setState({ status: "compiling" });
    const result = run("recompile");
    await Promise.resolve();
    expect(recompile).not.toHaveBeenCalled();
    useCompileStore.setState({ status: "success" });
    expect(await result).toBeNull();
    expect(recompile).toHaveBeenCalledTimes(1);
  });

  it("says when nothing was compiled, and tries again while another compile is in the way", async () => {
    recompile.mockResolvedValueOnce(null);
    expect(await run("recompile")).toBe("The compile didn't run.");
    recompile.mockImplementationOnce(async () => {
      useCompileStore.setState({ status: "compiling" });
      setTimeout(() => useCompileStore.setState({ status: "success" }), 5);
      return null;
    });
    expect(await run("recompile")).toBeNull();
    expect(recompile).toHaveBeenCalledTimes(3);
  });

  it("stops waiting, and stops the compile, when the run is stopped", async () => {
    vi.useFakeTimers();
    useCompileStore.setState({ status: "compiling" });
    const waiting = run("recompile");
    stopped = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(await waiting).toBeNull();
    expect(recompile).not.toHaveBeenCalled();
    stopped = false;
    useCompileStore.setState({ status: "idle" });
    let end = (_value: unknown) => {};
    recompile.mockReturnValueOnce(new Promise((resolve) => { end = resolve; }));
    const compiling = run("recompile");
    await vi.advanceTimersByTimeAsync(210);
    expect(stopCompile).not.toHaveBeenCalled();
    stopped = true;
    await vi.advanceTimersByTimeAsync(210);
    expect(stopCompile).toHaveBeenCalledTimes(1);
    end({ ok: true });
    expect(await compiling).toBeNull();
  });
});
