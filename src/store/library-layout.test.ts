// @vitest-environment jsdom
import type { LibraryFolder, LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFolder, EMPTY_LAYOUT, moveItems, placeOf, renameFolder, topOf } from "@/lib/library-layout";
import { projectCreated } from "@/lib/project-created";
import { libraryLayoutLoad, libraryLayoutSave } from "@/lib/tauri";
import { useToastStore } from "@/store/toast";
import { useLibraryLayoutStore } from "./library-layout";

vi.mock("@/lib/tauri", () => ({ libraryLayoutLoad: vi.fn(), libraryLayoutSave: vi.fn() }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

const load = vi.mocked(libraryLayoutLoad);
const save = vi.mocked(libraryLayoutSave);
const store = () => useLibraryLayoutStore.getState();
let disk: LibraryLayout;

const FOLDER: LibraryFolder = { id: "thesis", workspace: "main", parent: null, name: "Thesis", color: "#cfbaf0" };

function saveToDisk(base: number, layout: LibraryLayout) {
  if (base !== disk.revision) return { saved: false, layout: disk };
  disk = { ...layout, revision: base + 1 };
  return { saved: true, layout: disk };
}

beforeEach(async () => {
  await vi.waitFor(() => expect(store().layout.revision).toBeGreaterThanOrEqual(0));
  localStorage.clear();
  disk = EMPTY_LAYOUT;
  save.mockReset().mockImplementation(async (base, layout) => saveToDisk(base, layout));
  load.mockReset().mockImplementation(async () => ({ layout: disk, writable: true }));
  useToastStore.setState({ toasts: [] });
  store().adopt({ layout: disk, writable: true });
  store().open(topOf("main"));
});

describe("library layout store", () => {
  it("shows a change at once and saves it", async () => {
    store().change(createFolder(FOLDER));
    expect(store().layout.folders).toEqual([FOLDER]);
    await vi.waitFor(() => expect(disk.folders).toEqual([FOLDER]));
    expect(disk.revision).toBe(1);
  });

  it("saves changes made while another save is running", async () => {
    store().change(createFolder(FOLDER));
    store().change(renameFolder("thesis", "Dissertation"));
    store().change(moveItems({ folders: [], projects: ["methods"] }, { workspace: "main", folder: "thesis" }));
    await vi.waitFor(() => expect(placeOf(disk, "methods").folder).toBe("thesis"));
    expect(disk.folders[0].name).toBe("Dissertation");
    expect(store().layout).toEqual(disk);
  });

  it("applies a change again on top of another window's change", async () => {
    disk = { ...disk, revision: 7, folders: [{ ...FOLDER, id: "talks", name: "Talks" }] };
    store().change(createFolder(FOLDER));
    await vi.waitFor(() => expect(disk.revision).toBe(8));
    expect(disk.folders.map(({ id }) => id)).toEqual(["talks", "thesis"]);
    expect(store().layout).toEqual(disk);
  });

  it("loads what another window saved, once", async () => {
    disk = { ...disk, revision: 4, folders: [FOLDER] };
    store().noteRevision(4);
    await vi.waitFor(() => expect(store().layout.folders).toEqual([FOLDER]));
    store().noteRevision(4);
    store().noteRevision(2);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["reads", async (older: LibraryLayout) => ({ layout: older, writable: true })],
    ["fails to read", async () => Promise.reject(new Error("the file is busy"))],
  ])("loads again when a newer save is announced while it %s the older one", async (_how, answer) => {
    const older = { ...disk, revision: 6 };
    load.mockImplementationOnce(async () => {
      disk = { ...disk, revision: 7, folders: [FOLDER] };
      store().noteRevision(7);
      return answer(older);
    });
    store().noteRevision(6);
    await vi.waitFor(() => expect(store().layout.revision).toBe(7));
    expect(store().layout.folders).toEqual([FOLDER]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("turns read-only, keeps the undo and says why when a newer Oleafly saved the layout", async () => {
    store().change(createFolder(FOLDER));
    await vi.waitFor(() => expect(disk.folders).toEqual([FOLDER]));
    disk = { ...disk, revision: 9 };
    load.mockImplementation(async () => ({ layout: disk, writable: false }));
    store().noteRevision(9);
    await vi.waitFor(() => expect(store().locked).toBe("newer"));
    expect(store().notice).toBe("newer");
    expect(store().undo()).toBe(true);
    expect(store().undoable).toBe(1);
    expect(store().layout.folders).toEqual([FOLDER]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("looks at the disk again after a save is refused", async () => {
    save.mockRejectedValue(new Error("saved by a newer version"));
    load.mockImplementation(async () => ({ layout: { ...disk, revision: 3, folders: [FOLDER] }, writable: false }));
    store().change(createFolder({ ...FOLDER, id: "talks" }));
    await vi.waitFor(() => expect(store().locked).toBe("newer"));
    expect(store().layout.folders).toEqual([FOLDER]);
    expect(store().change(renameFolder("thesis", "Dissertation"))).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("goes back to the saved layout and says so when a save fails", async () => {
    save.mockRejectedValue(new Error("disk full"));
    store().change(createFolder(FOLDER));
    await vi.waitFor(() => expect(store().layout.folders).toEqual([]));
    expect(useToastStore.getState().toasts.map(({ kind }) => kind)).toEqual(["error"]);
    expect(store().undo()).toBe(false);
  });

  it("undoes the change behind a notice, and the newest one from the keyboard", async () => {
    const undoFolder = store().change(createFolder(FOLDER));
    store().change(renameFolder("thesis", "Dissertation"));
    expect(store().undo()).toBe(true);
    expect(store().layout.folders[0].name).toBe("Thesis");
    undoFolder?.();
    undoFolder?.();
    expect(store().layout.folders).toEqual([]);
    expect(store().undo()).toBe(false);
    await vi.waitFor(() => expect(disk.folders).toEqual([]));
  });

  it("never writes a layout from a newer version or one it could not read", () => {
    for (const state of [{ layout: disk, writable: false }, null]) {
      store().adopt(state);
      expect(store().change(createFolder(FOLDER))).toBeNull();
      expect(store().layout.folders).toEqual([]);
    }
    expect(save).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toHaveLength(1);
  });

  it("puts a new project where the person is, and a copy beside its source", async () => {
    store().change(createFolder(FOLDER));
    store().open({ workspace: "main", folder: "thesis" });
    projectCreated("draft");
    expect(placeOf(store().layout, "draft").folder).toBe("thesis");
    store().open(topOf("main"));
    projectCreated("draft-copy", "draft");
    expect(placeOf(store().layout, "draft-copy").folder).toBe("thesis");
    projectCreated("loose");
    expect(store().layout.projects.loose).toBeUndefined();
    store().undo();
    expect(placeOf(store().layout, "draft").folder).toBeNull();
  });

  it("returns to the last folder of each workspace, and up when that folder is gone", async () => {
    const layout: LibraryLayout = {
      ...disk,
      revision: 9,
      workspaces: [{ id: "main", name: "" }, { id: "own", name: "Personal" }],
      folders: [FOLDER],
    };
    disk = layout;
    store().adopt({ layout, writable: true });
    store().open({ workspace: "main", folder: "thesis" });
    store().openWorkspace("own");
    expect(store().place).toEqual(topOf("own"));
    store().openWorkspace("main");
    expect(store().place.folder).toBe("thesis");
    disk = { ...layout, revision: 10, folders: [] };
    store().noteRevision(10);
    await vi.waitFor(() => expect(store().place).toEqual(topOf("main")));
  });

  it.each([
    [{ workspace: "teach", folders: { teach: "talks" } }, { workspace: "teach", folder: "talks" }],
    [{ workspace: "teach", folders: { teach: "gone" } }, topOf("teach")],
    [{ workspace: "teach", folders: null }, topOf("teach")],
    [{ workspace: 4, folders: { teach: "talks" } }, topOf("main")],
    ["teach", topOf("main")],
    [null, topOf("main")],
  ])("opens where the person left off, whatever was kept: %j", async (kept, expected) => {
    localStorage.setItem("oleafly.library.place", JSON.stringify(kept));
    sessionStorage.clear();
    vi.resetModules();
    const { useLibraryLayoutStore: fresh } = await import("./library-layout");
    const layout: LibraryLayout = {
      ...EMPTY_LAYOUT,
      workspaces: [...EMPTY_LAYOUT.workspaces, { id: "teach", name: "Teaching" }],
      folders: [{ ...FOLDER, id: "talks", workspace: "teach" }],
    };
    fresh.getState().adopt({ layout, writable: true });
    expect(fresh.getState().place).toEqual(expected);
  });

  it("starts empty and read-only when the arrangement could not be loaded", () => {
    store().adopt(undefined);
    expect(store().locked).toBeNull();
    store().adopt(null);
    expect([store().layout, store().locked, store().notice]).toEqual([EMPTY_LAYOUT, "unreadable", "unreadable"]);
  });
});
