import type { LibraryLayout } from "@oleafly/backend-port";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  libraryLayoutSave: vi.fn(async (revision: number, layout: LibraryLayout) => ({
    saved: true,
    layout: { ...layout, revision: revision + 1 },
  })),
}));

import { DEFAULT_BOOK_COLOR } from "@/components/library/Book";
import type { ProjectArchive } from "@/features/project-import";
import { EMPTY_LAYOUT, folderPath, placeOf } from "@/lib/library-layout";
import type { LibraryArrangement, ProjectInfo } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { archiveFolderPath, finishImport, importTarget } from "./library-import";

const FOLDERS = [
  { name: "Thesis", parent: null, color: "#cfbaf0" },
  { name: "Drafts", parent: 0, color: "#a3c4f3" },
  { name: "Empty", parent: null, color: "#b9fbc0" },
];
const archive = (kind: LibraryArrangement["kind"], name = "PhD"): ProjectArchive => ({
  path: "/in.zip",
  projects: [
    { path: "Thesis/Drafts/Paper", name: "Paper", folder: 1 },
    { path: "Notes", name: "Notes", folder: null },
  ],
  arrangement: { kind, name, color: "#fde4cf", folders: [...FOLDERS] },
});
const ALL = { "Thesis/Drafts/Paper": "paper", Notes: "notes" };
const layoutNow = () => useLibraryLayoutStore.getState().layout;
const pathOf = (id: string) => folderPath(layoutNow(), placeOf(layoutNow(), id).folder).map(({ name }) => name);
const start = (layout: LibraryLayout, projects: string[] = ["mine"]) => {
  useFilesStore.setState({ projects: projects.map((id) => ({ id, name: id }) as ProjectInfo) });
  useLibraryLayoutStore.getState().adopt({ layout, writable: true, recovery: null });
};

beforeEach(() => start(EMPTY_LAYOUT));

describe("importing an exported workspace", () => {
  it("makes a new workspace beside the old one and opens it", () => {
    const made = archive("workspace");
    finishImport(made, importTarget(made), ALL);
    expect(layoutNow().workspaces.map(({ name }) => name)).toEqual(["", "PhD"]);
    expect(useLibraryLayoutStore.getState().place).toEqual({ workspace: layoutNow().workspaces[1].id, folder: null });
    expect(pathOf("paper")).toEqual(["Thesis", "Drafts"]);
    expect(placeOf(layoutNow(), "notes").workspace).toBe(layoutNow().workspaces[1].id);
    expect(placeOf(layoutNow(), "mine").workspace).toBe("main");
    expect(layoutNow().folders.map(({ name, color }) => [name, color])).toEqual(FOLDERS.map(({ name, color }) => [name, color]));
  });

  it("fills the default workspace of a library that is still empty", () => {
    start(EMPTY_LAYOUT, []);
    const made = archive("workspace");
    finishImport(made, importTarget(made), ALL);
    expect(layoutNow().workspaces).toEqual([{ id: "main", name: "PhD" }]);
    expect(pathOf("paper")).toEqual(["Thesis", "Drafts"]);
  });

  it("numbers a name that is taken, also the unnamed default one", () => {
    const made = archive("workspace", "Default Workspace");
    finishImport(made, importTarget(made), ALL);
    finishImport(made, importTarget(made), { Notes: "notes-2" });
    expect(layoutNow().workspaces.map(({ name }) => name)).toEqual(["", "Default Workspace 2", "Default Workspace 3"]);
  });

  it("puts an exported folder where the user is", () => {
    start({ ...EMPTY_LAYOUT, folders: [{ id: "here", workspace: "main", parent: null, name: "Here", color: "#fff" }] });
    useLibraryLayoutStore.getState().open({ workspace: "main", folder: "here" });
    const made = archive("folder");
    finishImport(made, importTarget(made), ALL);
    expect(layoutNow().workspaces).toHaveLength(1);
    expect(pathOf("paper")).toEqual(["Here", "PhD", "Thesis", "Drafts"]);
    expect(pathOf("notes")).toEqual(["Here", "PhD"]);
    expect(layoutNow().folders.find(({ name }) => name === "PhD")?.color).toBe("#fde4cf");
  });

  it("makes only the folders it needs, and a retry adds to the same workspace", () => {
    const made = archive("workspace");
    const target = importTarget(made);
    finishImport(made, target, {});
    expect(layoutNow()).toBe(EMPTY_LAYOUT);
    finishImport(made, target, { Notes: "notes" });
    expect(layoutNow().folders).toEqual([]);
    finishImport(made, target, ALL);
    expect(layoutNow().workspaces).toHaveLength(2);
    expect(pathOf("paper")).toEqual(["Thesis", "Drafts"]);
    expect(layoutNow().folders).toHaveLength(3);
  });

  it("gives names to a workspace and folders that come without one", () => {
    const made = archive("workspace", "  ");
    made.arrangement?.folders.splice(0, 1, { ...FOLDERS[0], name: "" });
    finishImport(made, importTarget(made), ALL);
    expect(layoutNow().workspaces.map(({ name }) => name)).toEqual(["", "Default Workspace 2"]);
    expect(pathOf("paper")).toEqual(["New folder", "Drafts"]);
    start(EMPTY_LAYOUT, []);
    const first = archive("workspace", "");
    finishImport(first, importTarget(first), ALL);
    expect(layoutNow().workspaces).toEqual([{ id: "main", name: "" }]);
    const folder = archive("folder", "");
    finishImport(folder, importTarget(folder), { Notes: "notes" });
    expect(pathOf("notes")).toEqual(["New folder"]);
  });

  it("takes only a plain color code from the archive", () => {
    const made = archive("folder");
    if (made.arrangement) made.arrangement.color = "red, url(x)";
    made.arrangement?.folders.splice(0, 1, { ...FOLDERS[0], color: "" });
    const [root, first, second] = importTarget(made).folders;
    expect([root.color, first.color, second.color]).toEqual([DEFAULT_BOOK_COLOR, DEFAULT_BOOK_COLOR, "#a3c4f3"]);
  });

  it("stays where it is when the folders cannot be changed", () => {
    const here = { id: "here", workspace: "main", parent: null, name: "Here", color: "#ffffff" };
    const layout = { ...EMPTY_LAYOUT, folders: [here] };
    useLibraryLayoutStore.getState().adopt({ layout, writable: false, recovery: null });
    useLibraryLayoutStore.getState().open({ workspace: "main", folder: "here" });
    const made = archive("workspace");
    finishImport(made, importTarget(made), ALL);
    expect(useLibraryLayoutStore.getState().place).toEqual({ workspace: "main", folder: "here" });
  });

  it("counts a library that only holds hidden documents as empty", () => {
    useFilesStore.setState({ projects: [{ id: "scratch", name: "scratch", loose_file: true } as ProjectInfo] });
    const made = archive("workspace");
    finishImport(made, importTarget(made), ALL);
    expect(layoutNow().workspaces).toEqual([{ id: "main", name: "PhD" }]);
  });

  it("can be taken back in one step", () => {
    const made = archive("workspace");
    finishImport(made, importTarget(made), ALL);
    useLibraryLayoutStore.getState().undo();
    expect(layoutNow().workspaces).toHaveLength(1);
    expect(layoutNow().folders).toEqual([]);
    expect(placeOf(layoutNow(), "paper")).toEqual({ workspace: "main", folder: null });
  });

  it("puts the projects of any other archive where the user is", () => {
    start({ ...EMPTY_LAYOUT, folders: [{ id: "here", workspace: "main", parent: null, name: "Here", color: "#fff" }] });
    useLibraryLayoutStore.getState().open({ workspace: "main", folder: "here" });
    const plain = { ...archive("workspace"), arrangement: null };
    finishImport(plain, importTarget(plain), { Notes: "notes" });
    expect(pathOf("notes")).toEqual(["Here"]);
    expect(archiveFolderPath(archive("workspace"), 1)).toBe("Thesis › Drafts");
    expect(archiveFolderPath(archive("workspace"), null)).toBeUndefined();
  });
});
