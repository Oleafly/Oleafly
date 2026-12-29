import type { LibraryFolder, LibraryLayout, LibraryPlace } from "@oleafly/backend-port";
import { describe, expect, it } from "vitest";
import {
  canMove,
  createFolder,
  createWorkspace,
  EMPTY_LAYOUT,
  folderPath,
  indexLibrary,
  type LayoutChange,
  moveItems,
  movesTo,
  placeOf,
  placeProject,
  removeFolder,
  renameFolder,
  renameWorkspace,
  revertOf,
  setFolderColor,
  settledPlace,
  topOf,
  workspaceToFolder,
} from "./library-layout";

function folder(id: string, parent: string | null = null, workspace = "phd"): LibraryFolder {
  return { id, workspace, parent, name: id, color: "#cfbaf0" };
}

function at(name: string | null, workspace = "phd"): LibraryPlace {
  return { workspace, folder: name };
}

const LAYOUT: LibraryLayout = {
  version: 1,
  revision: 3,
  workspaces: [
    { id: "phd", name: "PhD" },
    { id: "own", name: "Personal" },
  ],
  folders: [folder("thesis"), folder("chapters", "thesis"), folder("drafts", "chapters"), folder("talks")],
  projects: {
    methods: at("chapters"),
    sketch: at("drafts"),
    slides: at("talks"),
    budget: at(null, "own"),
  },
};

function parentOf(layout: LibraryLayout, id: string) {
  const found = layout.folders.find((entry) => entry.id === id);
  return found && { workspace: found.workspace, parent: found.parent };
}

describe("where things are", () => {
  it("puts a project the layout has never seen in the first workspace", () => {
    expect(placeOf(LAYOUT, "brand-new")).toEqual(at(null));
    expect(placeOf(EMPTY_LAYOUT, "constructor")).toEqual(topOf("main"));
  });

  it("falls back to the workspace when a folder is gone, then to the first workspace", () => {
    expect(settledPlace(LAYOUT, at("gone", "own"))).toEqual(at(null, "own"));
    expect(settledPlace(LAYOUT, at("gone", "gone"))).toEqual(at(null));
    expect(settledPlace(LAYOUT, at("chapters", "own"))).toEqual(at("chapters"));
  });

  it("lists the path from the outside in and survives a loop", () => {
    expect(folderPath(LAYOUT, "drafts").map(({ id }) => id)).toEqual(["thesis", "chapters", "drafts"]);
    const loop = { ...LAYOUT, folders: [folder("a", "b"), folder("b", "a")] };
    expect(folderPath(loop, "a")).toHaveLength(2);
  });

  it("indexes direct and nested projects", () => {
    const projects = ["methods", "sketch", "slides", "budget", "loose"].map((id) => ({ id }));
    const index = indexLibrary(LAYOUT, projects);
    const ids = (items: readonly { id: string }[]) => items.map(({ id }) => id);
    expect(ids(index.folders(at(null)))).toEqual(["thesis", "talks"]);
    expect(ids(index.projects(at(null)))).toEqual(["loose"]);
    expect(ids(index.projects(at("thesis")))).toEqual([]);
    expect(ids(index.within("thesis"))).toEqual(["methods", "sketch"]);
    expect(ids(index.inWorkspace("phd"))).toEqual(["methods", "sketch", "slides", "loose"]);
  });
});

describe("moving", () => {
  it("moves a folder with everything in it to another workspace", () => {
    const next = moveItems({ folders: ["thesis"], projects: [] }, at(null, "own"))(LAYOUT);
    expect(parentOf(next, "thesis")).toEqual({ workspace: "own", parent: null });
    expect(parentOf(next, "drafts")).toEqual({ workspace: "own", parent: "chapters" });
    expect(placeOf(next, "sketch")).toEqual(at("drafts", "own"));
    expect(next.projects.sketch.workspace).toBe("own");
    expect(placeOf(next, "slides")).toEqual(at("talks"));
  });

  it("never puts a folder inside itself or its sub folders", () => {
    const items = { folders: ["thesis"], projects: [] };
    expect(canMove(LAYOUT, items, at("drafts"))).toBe(false);
    expect(moveItems(items, at("thesis"))(LAYOUT)).toBe(LAYOUT);
    expect(moveItems(items, at("drafts"))(LAYOUT)).toBe(LAYOUT);
  });

  it("offers exactly the places a move would change something", () => {
    const places = [null, "thesis", "chapters", "drafts", "talks"].map((id) => at(id)).concat(at(null, "own"));
    const choices = [["thesis"], ["chapters", "talks"], []].flatMap((folders) =>
      [[], ["sketch"], ["slides", "loose"], ["budget"]].map((projects) => ({ folders, projects })),
    );
    for (const items of choices) {
      const offered = movesTo(LAYOUT, items);
      for (const place of places) expect(offered(place)).toBe(moveItems(items, place)(LAYOUT) !== LAYOUT);
    }
  });

  it("keeps what is inside a selected folder inside it", () => {
    const next = moveItems({ folders: ["thesis", "chapters"], projects: ["sketch", "loose"] }, at("talks"))(LAYOUT);
    expect(parentOf(next, "thesis")?.parent).toBe("talks");
    expect(parentOf(next, "chapters")?.parent).toBe("thesis");
    expect(placeOf(next, "sketch").folder).toBe("drafts");
    expect(placeOf(next, "loose").folder).toBe("talks");
  });

  it("changes nothing when the items are already there or the target is gone", () => {
    expect(moveItems({ folders: ["talks"], projects: ["loose"] }, at(null))(LAYOUT)).toBe(LAYOUT);
    expect(moveItems({ folders: [], projects: ["loose"] }, at("gone"))(LAYOUT)).toBe(LAYOUT);
    expect(moveItems({ folders: [], projects: ["loose"] }, at(null, "gone"))(LAYOUT)).toBe(LAYOUT);
  });

  it("replaces an old entry when a new project reuses its id", () => {
    expect(placeOf(placeProject("sketch", at(null, "own"))(LAYOUT), "sketch")).toEqual(at(null, "own"));
  });
});

describe("folders and workspaces", () => {
  it("makes a folder around items", () => {
    const next = createFolder(folder("new"), { folders: ["talks"], projects: ["loose"] })(LAYOUT);
    expect(parentOf(next, "talks")?.parent).toBe("new");
    expect(placeOf(next, "loose").folder).toBe("new");
  });

  it("moves the contents of a removed folder up one level", () => {
    const next = removeFolder("chapters")(LAYOUT);
    expect(parentOf(next, "chapters")).toBeUndefined();
    expect(parentOf(next, "drafts")?.parent).toBe("thesis");
    expect(placeOf(next, "methods")).toEqual(at("thesis"));
  });

  it("turns a workspace into a folder, with projects the layout has never seen", () => {
    const next = workspaceToFolder("phd", { ...folder("kept", null, "own"), name: "PhD" }, ["loose", "budget"])(LAYOUT);
    expect(next.workspaces.map(({ id }) => id)).toEqual(["own"]);
    expect(parentOf(next, "thesis")).toEqual({ workspace: "own", parent: "kept" });
    expect(parentOf(next, "drafts")).toEqual({ workspace: "own", parent: "chapters" });
    expect(placeOf(next, "loose")).toEqual(at("kept", "own"));
    expect(placeOf(next, "budget")).toEqual(at(null, "own"));
  });

  it("removes an empty workspace without leaving an empty folder", () => {
    const layout = createWorkspace({ id: "new", name: "New" })(LAYOUT);
    expect(workspaceToFolder("new", folder("kept"), [])(layout)).toEqual(LAYOUT);
  });

  it("makes no folder for a workspace another window already removed", () => {
    expect(workspaceToFolder("gone", folder("kept"), ["loose"])(LAYOUT)).toBe(LAYOUT);
  });
});

describe("undo", () => {
  const changes: [string, LayoutChange][] = [
    ["a move", moveItems({ folders: ["thesis"], projects: ["loose"] }, at("talks"))],
    ["a move to another workspace", moveItems({ folders: ["thesis"], projects: ["slides"] }, at(null, "own"))],
    ["a new folder with items", createFolder(folder("new"), { folders: ["talks"], projects: ["loose", "methods"] })],
    ["a removed folder", removeFolder("chapters")],
    ["a new workspace", createWorkspace({ id: "new", name: "New" })],
    ["a workspace turned into a folder", workspaceToFolder("phd", folder("kept", null, "own"), ["loose"])],
    ["a color", setFolderColor("talks", "#ffffff")],
    ["a name with spaces around it", renameFolder("talks", "  Posters ")],
    ["a workspace name that is too long", renameWorkspace("own", "𝒳".repeat(300))],
    ["a project whose ID is an object method", placeProject("constructor", at("talks"))],
  ];

  it.each(changes)("puts back %s", (_name, change) => {
    const after = change(LAYOUT);
    expect(after).not.toEqual(LAYOUT);
    const undone = revertOf(LAYOUT, after)(after);
    expect(undone.workspaces).toEqual(LAYOUT.workspaces);
    expect([...undone.folders].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [...LAYOUT.folders].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(undone.projects).toEqual(LAYOUT.projects);
  });

  it("keeps the names the file will hold, so an undo still finds them", () => {
    const long = "𝒳".repeat(300);
    const next = [
      renameFolder("talks", "  Posters "),
      createFolder({ ...folder("new"), name: ` ${long}` }),
      createWorkspace({ id: "lab", name: long }),
    ].reduce((layout, change) => change(layout), LAYOUT);
    expect(next.folders.find(({ id }) => id === "talks")?.name).toBe("Posters");
    expect(next.folders.at(-1)?.name).toBe("𝒳".repeat(200));
    expect(next.workspaces.at(-1)?.name).toBe("𝒳".repeat(200));
  });

  it("keeps what another window changed in the meantime", () => {
    const after = moveItems({ folders: [], projects: ["methods", "slides"] }, at(null))(LAYOUT);
    const elsewhere = renameFolder("thesis", "Dissertation")(placeProject("slides", at(null, "own"))(after));
    const undone = revertOf(LAYOUT, after)(elsewhere);
    expect(placeOf(undone, "methods")).toEqual(at("chapters"));
    expect(placeOf(undone, "slides")).toEqual(at(null, "own"));
    expect(undone.folders[0].name).toBe("Dissertation");
  });

  it("keeps folders and projects in one piece when their old place is gone or moved", () => {
    const after = moveItems({ folders: ["chapters"], projects: ["loose"] }, at("talks"))(LAYOUT);
    const gone = removeFolder("thesis")(after);
    expect(revertOf(LAYOUT, after)(gone).folders.find(({ id }) => id === "chapters")?.parent).toBeNull();

    const inside = moveItems({ folders: [], projects: ["loose"] }, at("talks"))(LAYOUT);
    const out = moveItems({ folders: [], projects: ["loose"] }, at(null))(inside);
    const moved = moveItems({ folders: ["talks"], projects: [] }, at(null, "own"))(out);
    expect(revertOf(inside, out)(moved).projects.loose).toEqual(at("talks", "own"));
  });

  it("moves up what was added to a folder before its creation is undone", () => {
    const after = createFolder(folder("new"))(LAYOUT);
    const filled = placeProject("loose", at("new"))(after);
    expect(placeOf(revertOf(LAYOUT, after)(filled), "loose")).toEqual(at(null));
  });
});
