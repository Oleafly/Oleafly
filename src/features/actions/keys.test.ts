// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appModalCoordinator } from "@/components/ui/use-modal-accessibility";
import { compileHooks, withoutCompileHooks } from "@/lib/compile-hooks";
import { announceSave } from "@/lib/save-hooks";
import { useFilesStore } from "@/store/files";
import { actionForKey, listenForActionKeys } from "./keys";
import { actionWithKeys, bindingOf, keysToImport } from "./key-bindings";
import { type ActionStore, useActionStore } from "./store";
import { testAction } from "./test-helpers";
import { watchTriggers } from "./triggers";

const mocks = vi.hoisted(() => ({ runAction: vi.fn(async (_action: unknown, _options?: unknown) => "ok"), runLastAgain: vi.fn(), stopProjectRuns: vi.fn(), toggle: vi.fn(), open: false }));
vi.mock("./runner", () => ({ runAction: mocks.runAction, runLastAgain: mocks.runLastAgain, stopProjectRuns: mocks.stopProjectRuns }));
vi.mock("./ActionsButton", () => ({ toggleActionsMenu: mocks.toggle, useActionsMenu: { getState: () => ({ open: mocks.open }) } }));

type Source = "mine" | "pack" | "project";
const record = (id: string, rest: Parameters<typeof testAction>[2] = {}, source: Source = "mine") => ({ ...testAction(id, [], rest), source, changed: false });
function setRecords(...records: ReturnType<typeof record>[]) {
  useActionStore.setState({ status: "ready", records, byId: new Map(records.map((entry) => [entry.id, entry])), state: { offGroups: [], offActions: [], askAlways: false } } satisfies Partial<ActionStore>);
}
const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
const ran = () => mocks.runAction.mock.calls.map(([action, options]) => [(action as { id: string }).id, options]);

let stop = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex" });
  stop = listenForActionKeys();
});
afterEach(() => stop());

describe("action keys", () => {
  it("reads the keys an action file holds and refuses ones that would block typing", () => {
    expect(bindingOf("Alt-Shift-F3")).toEqual({ key: "F3", alt: true, shift: true });
    expect(bindingOf("mod-alt--")).toEqual({ key: "-", mod: true, alt: true });
    expect(bindingOf("Mod-Space")).toEqual({ key: " ", mod: true });
    for (const keys of ["a", "Shift-a", "Alt-a", "", "Tab"]) expect(bindingOf(keys), keys).toBeNull();
  });

  it("starts your action before a pack's, and only where it fits", async () => {
    setRecords(record("pack", { keys: "Alt-Shift-F3" }, "pack"), record("mine", { keys: "Alt-Shift-F3" }), record("typst", { keys: "Alt-Shift-F4", languages: ["typst"] }), record("off", { keys: "Alt-Shift-F5", group: "Old" }));
    useActionStore.setState({ state: { offGroups: ["Old"], offActions: [], askAlways: false } });
    const event = key({ key: "F3", altKey: true, shiftKey: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(ran()).toEqual([["mine", undefined]]));
    expect(actionForKey(key({ key: "F4", altKey: true, shiftKey: true }))).toBeNull();
    expect(actionForKey(key({ key: "F5", altKey: true, shiftKey: true }))).toBeNull();
    expect(actionWithKeys({ key: "F3", alt: true, shift: true }, "pack")?.id).toBe("mine");
  });

  it("opens the menu and repeats the last run", async () => {
    setRecords();
    window.dispatchEvent(key({ key: "F9" }));
    window.dispatchEvent(key({ key: "F9", repeat: true }));
    expect(mocks.toggle).toHaveBeenCalledTimes(1);
    window.dispatchEvent(key({ key: "F9", shiftKey: true }));
    await vi.waitFor(() => expect(mocks.runLastAgain).toHaveBeenCalledTimes(1));
  });

  it("leaves keys that the app has to the app", async () => {
    setRecords(record("save", { keys: "Mod-s" }), record("palette", { keys: "Mod-k" }), record("menu", { keys: "F9" }));
    for (const name of ["s", "k", "F9"]) expect(actionForKey(key({ key: name, ctrlKey: name !== "F9" })), name).toBeNull();
    const taken = new Set<string>();
    expect(["Mod-s", "F9", "Alt-Shift-F7", "alt-shift-F7", "nonsense", ""].map((keys) => keysToImport(keys, taken))).toEqual(["", "", "Alt-Shift-F7", "", "", ""]);
    setRecords(record("mine", { keys: "Alt-Shift-F7" }));
    expect(keysToImport("Alt-Shift-F7", new Set())).toBe("");
  });

  it("starts nothing behind the command palette", async () => {
    setRecords(record("mine", { keys: "F8" }));
    const palette = appModalCoordinator.add(null);
    window.dispatchEvent(key({ key: "F8" }));
    window.dispatchEvent(key({ key: "F9" }));
    appModalCoordinator.remove(palette);
    await Promise.resolve();
    expect(mocks.runAction).not.toHaveBeenCalled();
    expect(mocks.toggle).not.toHaveBeenCalled();
  });

  it("stays out of the way of dialogs, tours and closed projects", async () => {
    setRecords(record("mine", { keys: "F8" }));
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    const blocked = key({ key: "F8" });
    window.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(false);
    document.body.innerHTML = "";
    useFilesStore.setState({ projectId: null });
    window.dispatchEvent(key({ key: "F8" }));
    await Promise.resolve();
    expect(mocks.runAction).not.toHaveBeenCalled();
  });
});

describe("automatic runs", () => {
  it("run around a compile the user started, and not around their own", async () => {
    setRecords(record("before", { runs: "beforeCompile" }), record("after", { runs: "afterCompile" }), record("shared", { runs: "afterCompile" }, "project"));
    const end = watchTriggers("p");
    await compileHooks.before?.();
    expect(ran()).toEqual([["before", { trigger: "beforeCompile" }]]);
    compileHooks.after?.(false);
    await withoutCompileHooks(async () => compileHooks.after?.(true));
    expect(mocks.runAction).toHaveBeenCalledTimes(1);
    compileHooks.after?.(true);
    await vi.waitFor(() => expect(ran().slice(1)).toEqual([["after", { trigger: "afterCompile" }]]));
    end();
    expect(compileHooks).toEqual({ before: null, after: null });
    await vi.waitFor(() => expect(mocks.stopProjectRuns).toHaveBeenCalledWith("p"));
  });

  it("don't hold up a compile when there is nothing to run", () => {
    setRecords(record("manual"));
    const end = watchTriggers("p");
    expect(compileHooks.before?.()).toBeNull();
    end();
  });

  it("run after a save that worked and once when a project opens", async () => {
    setRecords(record("open", { runs: "onOpen" }), record("save", { runs: "onSave" }));
    const end = watchTriggers("p");
    await vi.waitFor(() => expect(ran()).toEqual([["open", { trigger: "onOpen" }]]));
    announceSave("a.tex", Promise.reject(new Error("disk full")));
    announceSave("a.tex", Promise.resolve());
    await vi.waitFor(() => expect(ran().slice(1)).toEqual([["save", { trigger: "onSave" }]]));
    end();
  });
});
