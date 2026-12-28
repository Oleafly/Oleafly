// @vitest-environment jsdom
import type { LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn() }));

vi.mock("@/lib/tauri", () => ({
  libraryLayoutLoad: vi.fn(),
  libraryLayoutSave: vi.fn(async (revision: number, layout: LibraryLayout) => ({
    saved: true,
    layout: { ...layout, revision: revision + 1 },
  })),
}));
vi.mock("@/lib/toast", () => ({
  toast: { successUnique: mocks.success, infoUnique: mocks.info },
  notifyError: vi.fn(),
}));

import { BOOK_COLOR_OPTIONS } from "@/components/library/Book";
import { EMPTY_LAYOUT, placeOf, topOf } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";
import { useSettingsStore } from "@/store/settings";
import {
  addWorkspace,
  finishFolderRename,
  givenName,
  moveTo,
  movePrompt,
  moveToNewFolder,
  newFolder,
  newFolderInside,
  placePath,
  removeLibraryFolder,
  startFolderRename,
  startMove,
  startNewProject,
  turnWorkspaceIntoFolder,
} from "./library-organize";

const MAIN = topOf("main");
const PHD = { workspace: "main", folder: "phd" };
const DRAFTS = { workspace: "main", folder: "drafts" };
const LAYOUT: LibraryLayout = {
  ...EMPTY_LAYOUT,
  revision: 3,
  workspaces: [
    { id: "main", name: "" },
    { id: "teach", name: "Teaching" },
  ],
  folders: [
    { id: "phd", workspace: "main", parent: null, name: "PhD", color: "#cfbaf0" },
    { id: "drafts", workspace: "main", parent: "phd", name: "Drafts", color: "#fbf8cc" },
    { id: "ideas", workspace: "main", parent: null, name: "Ideas", color: "#a3c4f3" },
  ],
  projects: { thesis: PHD },
};

const layout = () => useLibraryLayoutStore.getState().layout;
const place = () => useLibraryLayoutStore.getState().place;
const folder = (id: string) => layout().folders.find((entry) => entry.id === id);
const named = (name: string) => layout().folders.find((entry) => entry.name === name);
const organize = () => useLibraryOrganizeStore.getState();
const select = (...keys: string[]) => useLibrarySelectionStore.getState().replace(new Set(keys));
const selected = () => [...useLibrarySelectionStore.getState().ids];
const said = () => mocks.success.mock.calls.map(([, message]) => message);
const undoLast = () => mocks.success.mock.lastCall?.[2].onClick();

function open(shown: LibraryLayout = LAYOUT, writable = true) {
  useLibraryLayoutStore.getState().adopt({ layout: shown, writable, recovery: null });
  useLibraryLayoutStore.getState().open(MAIN);
}

beforeEach(() => {
  vi.clearAllMocks();
  useFilesStore.setState({
    projects: [
      { id: "paper", name: "Research paper" },
      { id: "thesis", name: "Thesis" },
      { id: "talk", name: "Talk" },
    ] as ProjectInfo[],
  });
  useSettingsStore.setState({ newProjectOpen: false });
  useLibraryOrganizeStore.setState({ renaming: null, moving: null, expanded: new Set() });
  useLibrarySelectionStore.getState().clear();
  open();
});

describe("names of places", () => {
  it("spells out the way to a folder", () => {
    expect(placePath(LAYOUT, MAIN)).toBe("Default Workspace");
    expect(placePath(LAYOUT, topOf("teach"))).toBe("Teaching");
    expect(placePath(LAYOUT, DRAFTS)).toBe("Default Workspace › PhD › Drafts");
  });

  it("has a name for an imported folder or workspace without one", () => {
    expect(givenName({ kind: "folder", name: "  Talks " })).toBe("Talks");
    expect(givenName({ kind: "folder", name: " " })).toBe("New folder");
    expect(givenName({ kind: "workspace", name: "" })).toBe("Default Workspace");
  });

  it("asks where one item goes by its name, and counts several", () => {
    expect(movePrompt({ folders: ["phd"], projects: [] })).toContain("PhD");
    expect(movePrompt({ folders: [], projects: ["paper"] })).toContain("Research paper");
    expect(movePrompt({ folders: [], projects: ["gone"] })).toContain("gone");
    expect(movePrompt({ folders: ["phd"], projects: ["paper"] })).toContain("2");
  });
});

describe("moving things", () => {
  it("says what moved, clears the selection and takes it back", () => {
    select("paper", "folder:ideas");
    moveTo({ folders: ["ideas"], projects: ["paper"] }, PHD);
    expect([placeOf(layout(), "paper"), folder("ideas")?.parent, selected()]).toEqual([PHD, "phd", []]);
    expect(said()).toEqual(["Moved 2 items to “PhD”"]);
    undoLast();
    expect([placeOf(layout(), "paper"), folder("ideas")?.parent]).toEqual([MAIN, null]);
  });

  it("names a single item and does nothing for one that is already there", () => {
    moveTo({ folders: [], projects: ["thesis"] }, PHD);
    expect(said()).toEqual([]);
    moveTo({ folders: [], projects: ["thesis"] }, MAIN);
    expect(said()).toEqual(["Moved “Thesis” to “Default Workspace”"]);
  });

  it("puts one or several items in a new folder with a name", () => {
    moveToNewFolder(MAIN, { folders: [], projects: ["paper"] }, "Papers");
    moveToNewFolder(MAIN, { folders: ["ideas"], projects: ["talk"] }, "Later");
    expect(said()).toEqual(["Moved “Research paper” to “Papers”", "Moved 2 items to “Later”"]);
    expect(placeOf(layout(), "paper").folder).toBe(named("Papers")?.id);
    expect(folder("ideas")?.parent).toBe(named("Later")?.id);
  });

  it("moves the whole selection from one of its items, and only the item otherwise", () => {
    select("paper", "talk");
    startMove("paper");
    expect(organize().moving).toEqual(["paper", "talk"]);
    startMove("thesis");
    expect(organize().moving).toEqual(["thesis"]);
  });
});

describe("folders", () => {
  it("gives each new folder a free name and a color that nothing beside it has", () => {
    newFolder(MAIN);
    newFolder(MAIN);
    newFolder(MAIN);
    const made = layout().folders.slice(3);
    expect(made.map(({ name }) => name)).toEqual(["New folder", "New folder 2", "New folder 3"]);
    const beside = layout().folders.filter(({ parent }) => parent === null);
    expect(new Set(beside.map(({ color }) => color)).size).toBe(5);
    expect(organize().renaming).toBe(made[2].id);
  });

  it("starts the colors again when every one is taken", () => {
    const folders = BOOK_COLOR_OPTIONS.map(({ hex }, index) => ({
      id: `f${index}`,
      workspace: "main",
      parent: null,
      name: `Folder ${index}`,
      color: hex,
    }));
    open({ ...LAYOUT, folders, projects: {} });
    newFolder(MAIN);
    expect(named("New folder")?.color).toBe(BOOK_COLOR_OPTIONS[0].hex);
  });

  it("opens a folder to make another one in it", () => {
    newFolderInside(PHD);
    expect([place(), named("New folder")?.parent]).toEqual([PHD, "phd"]);
  });

  it("keeps the name when nothing was typed or it is the same", () => {
    const before = layout();
    for (const name of [null, "  ", "PhD", " PhD "]) finishFolderRename("phd", name);
    expect(layout()).toBe(before);
    finishFolderRename("phd", " Doctorate ");
    expect(folder("phd")?.name).toBe("Doctorate");
  });

  it("says whether a removed folder had something in it", () => {
    removeLibraryFolder("gone");
    expect(said()).toEqual([]);
    removeLibraryFolder("ideas");
    removeLibraryFolder("phd");
    expect(said()).toEqual(["Removed “Ideas”", "Removed “PhD”. Everything in it moved up."]);
    expect([placeOf(layout(), "thesis"), folder("drafts")?.parent]).toEqual([MAIN, null]);
  });
});

describe("workspaces", () => {
  it("opens a new one", () => {
    addWorkspace("Talks");
    const made = layout().workspaces.find(({ name }) => name === "Talks");
    expect(place()).toEqual(topOf(made?.id ?? ""));
  });

  it("becomes a folder in the other one, or goes when nothing is in it", () => {
    turnWorkspaceIntoFolder("teach");
    expect(layout().workspaces.map(({ id }) => id)).toEqual(["main"]);
    expect(named("Teaching")).toBeUndefined();
    open();
    turnWorkspaceIntoFolder("main");
    expect(folder("phd")?.parent).toBe(named("Default Workspace")?.id);
    expect(place()).toEqual(topOf("teach"));
    expect(said()).toEqual(["Removed “Teaching”", "“Default Workspace” is now a folder in “Teaching”"]);
  });

  it("stays when it is the only one", () => {
    open({ ...LAYOUT, workspaces: [LAYOUT.workspaces[0]] });
    const before = layout();
    turnWorkspaceIntoFolder("main");
    turnWorkspaceIntoFolder("gone");
    expect(layout()).toBe(before);
  });

  it("is where a new project starts", () => {
    startNewProject(PHD);
    expect([place(), useSettingsStore.getState().newProjectOpen]).toEqual([PHD, true]);
  });
});

it("changes nothing and says why while the arrangement can only be read", () => {
  open(LAYOUT, false);
  select("paper");
  const before = layout();
  moveTo({ folders: [], projects: ["paper"] }, PHD);
  moveToNewFolder(MAIN, { folders: [], projects: ["paper"] }, "Papers");
  newFolder(MAIN);
  newFolderInside(PHD);
  removeLibraryFolder("phd");
  addWorkspace("Talks");
  turnWorkspaceIntoFolder("teach");
  startMove("paper");
  startFolderRename("phd");
  expect([layout(), place(), selected()]).toEqual([before, MAIN, ["paper"]]);
  expect([organize().moving, organize().renaming]).toEqual([null, null]);
  expect(said()).toEqual([]);
  expect(mocks.info).toHaveBeenCalledTimes(9);
});
