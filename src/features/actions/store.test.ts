// @vitest-environment jsdom
import { fingerprint, parseActionFile, programStep, serializeActionFile } from "@oleafly/actions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testAction } from "./test-helpers";

const disk = new Map<string, { text: string | null; modifiedMs: number }>();
let clock = 0;

const mocks = vi.hoisted(() => ({ logError: vi.fn(async () => undefined), readFileContent: vi.fn(async () => ""), fail: false }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError, logWarning: mocks.logError, logInfo: mocks.logError }));
vi.mock("@/lib/tauri", async (original) => ({ ...(await original<typeof import("@/lib/tauri")>()), readFileContent: mocks.readFileContent }));
vi.mock("./ipc", () => ({
  listActionFiles: async () => [...disk].sort(([left], [right]) => left.localeCompare(right)).map(([name, file]) => ({ name, error: null, ...file })),
  writeActionFile: async (name: string, text: string) => {
    if (mocks.fail) throw new Error("disk full");
    put(name, text);
  },
}));

function put(name: string, text: string | null) {
  clock += 1;
  disk.set(name, { text, modifiedMs: clock });
}
const json = (name: string): unknown => JSON.parse(disk.get(name)?.text ?? "null");

async function open() {
  const store = await import("./store");
  const { useFilesStore } = await import("@/store/files");
  const { currentSystem } = await import("./system");
  await store.loadActions();
  const state = () => store.useActionStore.getState();
  return { ...store, useFilesStore, currentSystem, state, ids: () => state().records.filter((record) => record.source !== "pack").map((record) => record.id) };
}

beforeEach(() => {
  vi.resetModules();
  disk.clear();
  mocks.fail = false;
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("action store", () => {
  it("starts with the packs and keeps new actions in one file", async () => {
    const store = await open();
    expect(store.state().records.length).toBeGreaterThan(20);
    await store.saveAction(testAction("a", [programStep("make")]), { seen: true });
    expect(store.ids()).toEqual(["a"]);
    expect(parseActionFile(disk.get("my-actions.json")?.text ?? "").actions.map((action) => action.id)).toEqual(["a"]);
    expect(json("_approvals.json")).toEqual({ a: fingerprint([programStep("make")], store.currentSystem()) });
  });

  it("agrees to nothing the user hasn't seen", async () => {
    const store = await open();
    await store.saveActions([testAction("imported", [programStep("rm -rf x")])]);
    await store.saveAction({ ...testAction("imported", [programStep("rm -rf x")]), pinned: true });
    expect(store.state().approvals).toEqual({});
    await store.approveAction("imported", "what was on screen");
    expect(store.state().approvals).toEqual({ imported: "what was on screen" });
  });

  it("agrees to a written action only when what it reuses was agreed to", async () => {
    const store = await open();
    await store.saveActions([testAction("imported", [programStep("rm -rf x")])]);
    const outer = testAction("outer", [programStep("make"), { kind: "action", action: "imported" }]);
    await store.saveAction(outer, { seen: true });
    expect(store.state().approvals).toEqual({});
    await store.approveAction("imported", fingerprint([programStep("rm -rf x")], store.currentSystem()));
    await store.saveAction({ ...outer, name: "Again" }, { seen: true });
    expect(store.state().approvals.outer).toBe(fingerprint([programStep("make"), programStep("rm -rf x")], store.currentSystem()));
  });

  it("refuses an action its file couldn't hold", async () => {
    const store = await open();
    await expect(store.saveAction(testAction("a", Array.from({ length: 51 }, () => programStep("x"))))).rejects.toThrow("up to 50 steps");
    await expect(store.saveAction(testAction("a", [programStep("x".repeat(70_000))]))).rejects.toThrow("up to 50 steps");
    expect(disk.size).toBe(0);
  });

  it("changes, removes and restores a pack action", async () => {
    const store = await open();
    const count = store.findAction("pack.wordCount");
    if (!count) throw new Error("missing pack action");
    await store.saveAction({ ...count, steps: [programStep("texcount -brief x")] }, { seen: true });
    expect(store.findAction("pack.wordCount")).toMatchObject({ source: "pack", changed: true, group: "pack:check" });
    await store.deleteAction("pack.wordCount");
    expect(store.findAction("pack.wordCount")).toBeUndefined();
    expect(json("_state.json")).toMatchObject({ offActions: ["pack.wordCount"] });
    await store.restoreAction("pack.wordCount");
    expect(store.findAction("pack.wordCount")).toMatchObject({ changed: false, steps: count.steps });
  });

  it("writes what is off in the same order, whichever was turned off first", async () => {
    const store = await open();
    for (const group of ["pack:share", "Änderungen", "pack:build", "Figures"]) await store.setGroupEnabled(group, false);
    expect(json("_state.json")).toMatchObject({ offGroups: ["Änderungen", "Figures", "pack:build", "pack:share"] });
  });

  it("runs changes one after another without losing one", async () => {
    const store = await open();
    await Promise.all([
      store.saveAction(testAction("a", [])),
      store.saveAction(testAction("b", [])),
      store.setGroupEnabled("pack:share", false),
      store.saveAction(testAction("c", [])),
      store.setAskAlways(true),
      store.deleteAction("b"),
    ]);
    expect(store.ids()).toEqual(["a", "c"]);
    expect(store.state().state).toEqual({ offGroups: ["pack:share"], offActions: [], askAlways: true });
  });

  it("never writes over a file that has a problem", async () => {
    const good = serializeActionFile([testAction("a", [programStep("x")])]);
    put("my-actions.json", good);
    const store = await open();
    expect(store.ids()).toEqual(["a"]);
    const broken = good.replace('"actions": [', '"actions": [,');
    put("my-actions.json", broken);
    await store.loadActions();
    // The actions that worked stay usable while the typo is fixed.
    expect(store.ids()).toEqual(["a"]);
    await expect(store.saveAction(testAction("b", []))).rejects.toThrow("my-actions.json");
    expect(disk.get("my-actions.json")?.text).toBe(broken);
  });

  it("edits an action in the file it came from and drops a second one with its id", async () => {
    put("a-team.json", serializeActionFile([testAction("shared", [programStep("one")])]));
    put("b-team.json", serializeActionFile([testAction("shared", [programStep("two")]), testAction("other", [])]));
    const store = await open();
    expect(store.ids()).toEqual(["shared", "other"]);
    await store.saveAction({ ...testAction("other", []), name: "Renamed" });
    expect(disk.get("b-team.json")?.text).toContain("Renamed");
    expect(disk.has("my-actions.json")).toBe(false);
  });

  it("keeps what is on disk when a write fails", async () => {
    const store = await open();
    await store.saveAction(testAction("a", []));
    mocks.fail = true;
    await expect(store.saveAction(testAction("b", []))).rejects.toThrow("disk full");
    expect(store.ids()).toEqual(["a"]);
    mocks.fail = false;
    await store.saveAction(testAction("c", []));
    expect(store.ids()).toEqual(["a", "c"]);
  });

  it("reads a project's actions with their own approvals", async () => {
    const store = await open();
    const text = serializeActionFile([testAction("plots", [programStep("python plots.py")], { keys: "Mod-s", runs: "onOpen", pinned: true })]);
    mocks.readFileContent.mockResolvedValue(text);
    store.useFilesStore.setState({ projectId: "p1", tree: [{ path: "oleafly-actions.json", is_dir: false }] as never, files: {} });
    await store.loadActions();
    expect(store.findAction("project:plots")).toMatchObject({ source: "project", keys: "", runs: "manual", pinned: false });
    await store.approveAction("project:plots", "seen");
    expect(store.state().approvals).toEqual({ "project:p1:plots": "seen" });
    store.useFilesStore.setState({ projectId: "p2" });
    const { approvalKey } = await import("./store-engine");
    expect(approvalKey("project:plots")).toBe("project:p2:plots");
  });

  describe("with a project's file", () => {
    const written: string[] = [];
    async function openProject(shared: string | Error, mine: Parameters<typeof serializeActionFile>[0] = []) {
      written.length = 0;
      if (mine.length > 0) put("my-actions.json", serializeActionFile(mine));
      const store = await open();
      if (shared instanceof Error) mocks.readFileContent.mockRejectedValue(shared);
      else mocks.readFileContent.mockResolvedValue(shared);
      store.useFilesStore.setState({
        projectId: "p1", tree: [{ path: "oleafly-actions.json", is_dir: false }] as never, files: {},
        writeProjectFile: async (_id, _path, text) => {
          written.push(text);
          mocks.readFileContent.mockResolvedValue(text);
        },
      });
      await store.loadActions();
      return store;
    }
    const names = (text: string | null | undefined) => parseActionFile(text ?? "").actions.map((action) => `${action.id}:${action.name}`);

    it("moves an action without taking the place of another one", async () => {
      const store = await openProject(serializeActionFile([testAction("count", [programStep("theirs")], { name: "Theirs" })]), [testAction("count", [programStep("mine")], { name: "Mine" })]);
      const theirs = store.findAction("project:count");
      if (!theirs) throw new Error("missing");
      await store.saveAction(theirs, { target: "mine" });
      expect(names(disk.get("my-actions.json")?.text)).toEqual(["count:Mine", "count-2:Theirs"]);
      expect(names(written.at(-1))).toEqual([]);
    });

    it("leaves an action here that others of yours run, when it is shared", async () => {
      const store = await openProject(serializeActionFile([]), [testAction("part", []), testAction("alone", []), testAction("whole", [{ kind: "action", action: "part" }])]);
      for (const id of ["part", "alone"]) await store.saveAction(testAction(id, []), { target: "project" });
      expect(names(written.at(-1))).toEqual(["part:part", "alone:alone"]);
      expect(names(disk.get("my-actions.json")?.text)).toEqual(["part:part", "whole:whole"]);
    });

    it("never writes over one it couldn't read", async () => {
      const store = await openProject(new Error("not UTF-8"));
      await expect(store.saveAction(testAction("a", []), { target: "project" })).rejects.toThrow("oleafly-actions.json has a mistake");
      expect(written).toEqual([]);
    });
  });

  it("takes files from a settings export, but never what was agreed to", async () => {
    const store = await open();
    await store.importActionSettingsFiles([
      { name: "my-actions.json", text: serializeActionFile([testAction("a", [programStep("x")])]) },
      { name: "_approvals.json", text: JSON.stringify({ a: fingerprint([programStep("x")], store.currentSystem()) }) },
    ]);
    expect(store.ids()).toEqual(["a"]);
    expect(store.state().approvals).toEqual({});
    expect(store.actionSettingsFiles().map((file) => file.name)).toEqual(["my-actions.json"]);
  });
});
