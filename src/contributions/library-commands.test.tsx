// @vitest-environment jsdom
import type { LibraryLayout } from "@oleafly/backend-port";
import { type AppContext, commandLabel, commandsFor } from "@oleafly/registry";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  libraryLayoutSave: vi.fn(async (revision: number, layout: LibraryLayout) => ({
    saved: true,
    layout: { ...layout, revision: revision + 1 },
  })),
}));

import { EMPTY_LAYOUT, topOf } from "@/lib/library-layout";
import type { ProjectInfo } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useHomeViewStore } from "@/store/home-view";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";
import { folderEntries, projectDetails, registerLibraryCommands } from "./library-commands";

const HOME: AppContext = { projectId: null, projectKind: null, theme: "light" };
const LAYOUT: LibraryLayout = {
  ...EMPTY_LAYOUT,
  workspaces: [
    { id: "main", name: "" },
    { id: "teach", name: "Teaching" },
  ],
  folders: [
    { id: "phd", workspace: "main", parent: null, name: "PhD", color: "#cfbaf0" },
    { id: "drafts", workspace: "main", parent: "phd", name: "Drafts", color: "#a3c4f3" },
  ],
  projects: { paper: { workspace: "main", folder: "drafts" } },
};
const commands = (ctx = HOME) => commandsFor("palette", ctx).filter(({ id }) => id.startsWith("library."));
const labels = (ctx = HOME) => commands(ctx).map((command) => commandLabel(command, ctx));
const command = (id: string) => {
  const found = commands().find((entry) => entry.id === `library.${id}`);
  if (!found) throw new Error(`${id} is not offered`);
  return found;
};
const layoutNow = () => useLibraryLayoutStore.getState().layout;
const start = (layout: LibraryLayout, ids = ["paper", "notes"]) => {
  useFilesStore.setState({ projects: ids.map((id) => ({ id, name: id, updated_at: 1 }) as ProjectInfo) });
  useLibraryLayoutStore.getState().adopt({ layout, writable: true, recovery: null });
  useLibraryLayoutStore.getState().open(topOf("main"));
};

beforeAll(registerLibraryCommands);
beforeEach(() => {
  useHomeViewStore.getState().goTo("library");
  useLibrarySelectionStore.getState().clear();
  useLibraryOrganizeStore.setState({ renaming: null, moving: null, switching: false, naming: null, importing: false });
  start(LAYOUT);
});

describe("workspace and folder commands", () => {
  it("shows none of them inside a project", () => {
    expect(labels({ ...HOME, projectId: "paper" })).toEqual([]);
  });

  it("offers what fits the place", () => {
    expect(labels()).toEqual([
      "New folder",
      "New workspace",
      "Go to workspace",
      "Go to folder",
      "Move a project to a folder",
      "Rename workspace",
      "Export workspace as zip",
      "Turn workspace into a folder",
      "Import a project or workspace",
      "Show projects as a list",
      "Change how folders look",
    ]);
    useLibraryLayoutStore.getState().open({ workspace: "main", folder: "drafts" });
    useLibrarySelectionStore.getState().replace(new Set(["paper"]));
    expect(labels()).toEqual(
      expect.arrayContaining([
        "New folder with 1 item",
        "Go up one folder",
        "Move selected to",
        "Rename folder",
        "Folder color",
        "Move folder to",
        "Export folder as zip",
        "Remove folder",
      ]),
    );
  });

  it("offers a new user only what already makes sense", () => {
    start(EMPTY_LAYOUT, []);
    expect(labels()).toEqual(["New folder", "Import a project or workspace", "Change how folders look"]);
  });

  it("makes a folder and starts naming it, from any page of Home", () => {
    useHomeViewStore.getState().goTo("tools");
    command("new-folder").run(HOME);
    expect(useHomeViewStore.getState().page).toBe("library");
    expect(layoutNow().folders).toHaveLength(3);
    expect(useLibraryOrganizeStore.getState().renaming).toBe(layoutNow().folders[2].id);
  });

  it("opens the switcher ready to name a workspace, and forgets that when it closes", () => {
    command("new-workspace").run(HOME);
    expect(useLibraryOrganizeStore.getState()).toMatchObject({ switching: true, naming: "new" });
    useLibraryOrganizeStore.getState().setSwitching(false);
    expect(useLibraryOrganizeStore.getState().naming).toBeNull();
    command("rename-workspace").run(HOME);
    expect(useLibraryOrganizeStore.getState()).toMatchObject({ switching: true, naming: "rename" });
  });

  it("lists workspaces and folders to go to, and opens the chosen one", () => {
    expect(command("go-to-workspace").choices?.(HOME).map(({ label, current }) => [label, current])).toEqual([
      ["Default Workspace", true],
      ["Teaching", false],
    ]);
    const folders = command("go-to-folder").choices?.(HOME) ?? [];
    expect(folders.map(({ label }) => label)).toEqual(["Default Workspace › PhD", "Default Workspace › PhD › Drafts"]);
    folders[1].run();
    expect(useLibraryLayoutStore.getState().place).toEqual({ workspace: "main", folder: "drafts" });
    command("go-up").run(HOME);
    expect(useLibraryLayoutStore.getState().place.folder).toBe("phd");
  });

  it("works on the open folder", () => {
    useLibraryLayoutStore.getState().open({ workspace: "main", folder: "phd" });
    command("color-folder")
      .choices?.(HOME)
      .find(({ label }) => label === "Mint")
      ?.run();
    expect(layoutNow().folders[0].color).toBe("#98f5e1");
    command("move-folder").run(HOME);
    expect(useLibraryOrganizeStore.getState().moving).toEqual(["folder:phd"]);
    command("remove-folder").run(HOME);
    expect(layoutNow().folders.map(({ id }) => id)).toEqual(["drafts"]);
    command("undo").run(HOME);
    expect(layoutNow().folders).toHaveLength(2);
  });

  it("finds folders by name with where they are, and carries their actions", () => {
    const drafts = folderEntries()[1];
    expect([drafts.label, drafts.hint]).toEqual(["Drafts", "Default Workspace › PhD"]);
    drafts.command.run(HOME);
    expect(useLibraryLayoutStore.getState().place.folder).toBe("drafts");
    const actions = drafts.actions?.() ?? [];
    expect(actions.map(({ label }) => label)).toEqual([
      "New project inside",
      "New folder inside",
      "Rename",
      "Move to",
      "Export folder as zip",
      "Remove folder",
    ]);
    actions[2].run();
    expect(useLibraryOrganizeStore.getState().renaming).toBe("drafts");
  });

  it("says which folder a project is in and moves it from its row", () => {
    expect(projectDetails("paper").hint).toBe("Default Workspace › PhD › Drafts");
    expect(projectDetails("notes").hint).toBeUndefined();
    projectDetails("notes").actions?.()[0].run();
    expect(useLibraryOrganizeStore.getState().moving).toEqual(["notes"]);
    start({ ...LAYOUT, workspaces: LAYOUT.workspaces.slice(0, 1) });
    expect(projectDetails("paper").hint).toBe("PhD › Drafts");
  });
});
