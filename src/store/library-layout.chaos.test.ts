// @vitest-environment jsdom
import type { LibraryLayout } from "@oleafly/backend-port";
import { expect, it, vi } from "vitest";

const backend = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/tauri", () => ({ libraryLayoutLoad: backend.load, libraryLayoutSave: backend.save }));
vi.mock("@/lib/log", () => ({ logError: vi.fn(async () => {}) }));
vi.mock("@/lib/toast", () => ({ notifyError: vi.fn(), toast: { infoUnique: vi.fn() } }));

import {
  createFolder,
  createWorkspace,
  EMPTY_LAYOUT,
  folderPath,
  type LayoutChange,
  moveItems,
  removeFolder,
  renameFolder,
  workspaceToFolder,
} from "@/lib/library-layout";

const PROJECTS = Array.from({ length: 12 }, (_, index) => `p${index}`);
const WINDOWS = 3;
const STEPS = 120;

function randomFrom(seed: number) {
  let state = seed + 1;
  const next = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  return { below, chance: (share: number) => next() < share, pick: <T>(items: readonly T[]) => items[below(items.length)] };
}

function randomChange(random: ReturnType<typeof randomFrom>, layout: LibraryLayout, id: string): LayoutChange {
  const folders = layout.folders.map((folder) => folder.id);
  const workspace = random.pick(layout.workspaces).id;
  const home = random.chance(0.5) ? null : (random.pick(layout.folders.filter((f) => f.workspace === workspace))?.id ?? null);
  const items = {
    folders: folders.filter(() => random.chance(0.15)),
    projects: PROJECTS.filter(() => random.chance(0.2)),
  };
  const folder = { id, workspace, parent: home, name: id, color: "#ffffff" };
  switch (random.below(8)) {
    case 0:
      return createWorkspace({ id: `w-${id}`, name: id });
    case 1:
      return layout.workspaces.length > 1
        ? workspaceToFolder(workspace, { ...folder, workspace: layout.workspaces.find((w) => w.id !== workspace)?.id ?? workspace, parent: null }, PROJECTS)
        : createFolder(folder);
    case 2:
      return removeFolder(random.pick(folders) ?? "gone");
    case 3:
      return renameFolder(random.pick(folders) ?? "gone", `renamed ${id}`);
    case 4:
      return createFolder(folder, items);
    default:
      return moveItems(items, { workspace, folder: home });
  }
}

function problemsIn(layout: LibraryLayout): string[] {
  const workspaces = new Set(layout.workspaces.map((workspace) => workspace.id));
  const folders = new Map(layout.folders.map((folder) => [folder.id, folder]));
  const problems: string[] = [];
  if (workspaces.size === 0 || workspaces.size !== layout.workspaces.length) problems.push("workspaces");
  if (folders.size !== layout.folders.length) problems.push("a folder is listed twice");
  for (const folder of layout.folders) {
    if (!workspaces.has(folder.workspace)) problems.push(`${folder.id} is in no workspace`);
    if (folder.parent !== null && folders.get(folder.parent)?.workspace !== folder.workspace) problems.push(`${folder.id} has no parent`);
    if (folderPath(layout, folder.id)[0]?.parent !== null) problems.push(`${folder.id} is in a loop`);
  }
  for (const [project, place] of Object.entries(layout.projects)) {
    if (!workspaces.has(place.workspace)) problems.push(`${project} is in no workspace`);
    if (place.folder !== null && folders.get(place.folder)?.workspace !== place.workspace) problems.push(`${project} is in a missing folder`);
  }
  return problems;
}

async function run(seed: number) {
  const random = randomFrom(seed);
  let disk: LibraryLayout = EMPTY_LAYOUT;
  let failing = true;
  const windows: (typeof import("./library-layout"))["useLibraryLayoutStore"][] = [];
  const waiting = async () => {
    for (let turns = random.below(6); turns > 0; turns -= 1) await Promise.resolve();
    if (failing && random.chance(0.08)) throw new Error("the disk is busy");
  };
  const tell = (revision: number) => {
    for (const store of windows) {
      void (async () => {
        for (let turns = random.below(8); turns > 0; turns -= 1) await Promise.resolve();
        store.getState().noteRevision(revision);
      })();
    }
  };
  backend.load.mockImplementation(async () => {
    await waiting();
    return { layout: disk, writable: true };
  });
  backend.save.mockImplementation(async (base: number, layout: LibraryLayout) => {
    await waiting();
    if (base !== disk.revision) return { saved: false, layout: disk };
    disk = { ...layout, revision: base + 1 };
    tell(disk.revision);
    return { saved: true, layout: disk };
  });
  for (let index = 0; index < WINDOWS; index += 1) {
    vi.resetModules();
    const { useLibraryLayoutStore } = await import("./library-layout");
    useLibraryLayoutStore.getState().adopt({ layout: disk, writable: true });
    windows.push(useLibraryLayoutStore);
  }
  for (let step = 0; step < STEPS; step += 1) {
    const store = random.pick(windows).getState();
    if (random.chance(0.2)) store.undo();
    else {
      const undo = store.change(randomChange(random, store.layout, `f${step}`));
      if (random.chance(0.1)) undo?.();
    }
    expect(problemsIn(store.layout), `seed ${seed} step ${step}`).toEqual([]);
    if (random.chance(0.6)) await Promise.resolve();
  }
  failing = false;
  await vi.waitFor(() => {
    for (const store of windows) store.getState().noteRevision(disk.revision);
    for (const store of windows) expect(store.getState().layout).toEqual(disk);
  });
  expect(problemsIn(disk), `seed ${seed}`).toEqual([]);
}

it("keeps three windows in step through failed saves, races and undo, without breaking the folders", async () => {
  for (let seed = 1; seed <= 25; seed += 1) await run(seed);
});
