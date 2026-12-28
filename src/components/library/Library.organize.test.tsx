// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  load: vi.fn(),
  recycle: vi.fn(async () => {}),
  success: vi.fn(),
  info: vi.fn(),
  notifyError: vi.fn(),
}));

vi.mock("@/components/library/HomeDock", () => ({ HomeDock: () => null }));
vi.mock("@/components/layout/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("@/components/layout/LeafLogo", () => ({ LeafLogo: () => null }));
vi.mock("@/components/library/ProjectImportMenu", () => ({
  ProjectImportMenu: ({ trigger }: { trigger: (busy: boolean) => ReactNode }) => trigger(false),
}));
vi.mock("@/components/library/ProjectImportDialog", () => ({ ProjectImportDialog: () => null }));
vi.mock("@/lib/tauri", () => ({
  appendAppLog: vi.fn(async () => {}),
  recycleProject: mocks.recycle,
  removeLinkedProject: vi.fn(async () => {}),
  libraryLayoutLoad: mocks.load,
  libraryLayoutSave: mocks.save,
  cancelCopyIntoLibrary: vi.fn(async () => {}),
  revealInDir: vi.fn(async () => {}),
}));
vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.success,
    successUnique: mocks.success,
    info: mocks.info,
    infoUnique: mocks.info,
    error: vi.fn(),
    update: vi.fn(),
    dismiss: vi.fn(),
  },
  notifyError: mocks.notifyError,
}));

import type { LibraryLayout } from "@oleafly/backend-port";
import { Library } from "@/components/library/Library";
import { DROP_TARGET, workspaceTarget } from "@/components/library/library-drag";
import { turnWorkspaceIntoFolder } from "@/components/library/library-organize";
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { historyOwnerAt } from "@/lib/field-history";
import { EMPTY_LAYOUT, placeOf, renameFolder, topOf } from "@/lib/library-layout";
import { isMac } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useHomeViewStore } from "@/store/home-view";
import { useLibraryDragStore } from "@/store/library-drag";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";
import { useSettingsStore } from "@/store/settings";

const MOD = isMac ? { metaKey: true } : { ctrlKey: true };
const openProject = vi.fn(async () => {});

function project(id: string, name: string) {
  return {
    id,
    name,
    main_doc: "main.tex",
    engine: "tectonic",
    kind: "document",
    color: "#287fd1",
    created_at: 1,
    updated_at: 1,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
    location: { kind: "library" },
  };
}

const LAYOUT: LibraryLayout = {
  ...EMPTY_LAYOUT,
  revision: 4,
  workspaces: [
    { id: "main", name: "" },
    { id: "teach", name: "Teaching" },
  ],
  folders: [
    { id: "phd", workspace: "main", parent: null, name: "PhD", color: "#cfbaf0" },
    { id: "drafts", workspace: "main", parent: "phd", name: "Drafts", color: "#fbf8cc" },
    { id: "empty", workspace: "main", parent: null, name: "Ideas", color: "#a3c4f3" },
  ],
  projects: {
    thesis: { workspace: "main", folder: "phd" },
    chapter: { workspace: "main", folder: "drafts" },
    slides: { workspace: "teach", folder: null },
  },
};

const layoutNow = () => useLibraryLayoutStore.getState().layout;
const placeNow = () => useLibraryLayoutStore.getState().place;
const item = (key: string) => document.querySelector(`[${LIBRARY_ITEM}="${key}"]`);
const itemsShown = () =>
  [...document.querySelectorAll(`[${LIBRARY_ITEM}]`)].map((element) => element.getAttribute(LIBRARY_ITEM));
const folderButton = (name: string) => screen.getByRole("button", { name: `Open folder ${name}` });
const press = (key: string, init: object = {}) => fireEvent.keyDown(document.body, { key, ...init });

async function settled() {
  await act(async () => {
    await vi.waitFor(() => expect(useLibraryLayoutStore.getState().layout.revision).toBeGreaterThan(0));
  });
}

function pointer(type: string, target: Element, at: Partial<PointerEventInit> = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, ...at });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" } });
  fireEvent(target, event);
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  mocks.save.mockImplementation(async (revision: number, layout: LibraryLayout) => ({
    saved: true,
    layout: { ...layout, revision: revision + 1 },
  }));
  useLibrarySelectionStore.getState().clear();
  useLibraryOrganizeStore.setState({ renaming: null, moving: null, expanded: new Set(), switching: false });
  useHomeViewStore.setState({ page: "library" });
  useSettingsStore.setState({ bgPattern: "none", hoverPreview: false, homeProjectLayout: "grid", newProjectOpen: false });
  useFilesStore.setState({
    projectsLoaded: true,
    projects: [
      project("paper", "Research paper"),
      project("notes", "Lecture notes"),
      project("thesis", "Thesis"),
      project("chapter", "Chapter one"),
      project("slides", "Course slides"),
    ] as never,
    refreshProjects: vi.fn(async () => {}),
    openProject,
  });
  useLibraryLayoutStore.getState().adopt({ layout: LAYOUT, writable: true, recovery: null });
  useLibraryLayoutStore.getState().open(topOf("main"));
});

afterEach(cleanup);

describe("folders on the home screen", () => {
  it("shows folders first, then only the projects that are in none", () => {
    render(<Library />);
    expect(itemsShown()).toEqual(["folder:phd", "folder:empty", "notes", "paper"]);
    expect(within(item("folder:phd") as HTMLElement).getByText("1 folder, 1 project")).toBeInTheDocument();
    expect(within(item("folder:empty") as HTMLElement).getByText("No projects")).toBeInTheDocument();
  });

  it("opens a folder, a folder inside it, and goes back up with the path and Escape", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    expect(itemsShown()).toEqual(["folder:drafts", "thesis"]);
    fireEvent.click(folderButton("Drafts"));
    expect(itemsShown()).toEqual(["chapter"]);
    const path = screen.getByTestId("folder-path");
    expect(within(path).getByRole("heading", { name: "Drafts" })).toBeInTheDocument();
    fireEvent.click(within(path).getByRole("button", { name: "PhD" }));
    expect(placeNow().folder).toBe("phd");
    press("Escape");
    expect(placeNow()).toEqual(topOf("main"));
    expect(screen.queryByTestId("folder-path")).toBeNull();
    press("Escape");
    expect(placeNow()).toEqual(topOf("main"));
  });

  it("opens a project from its cover on the folder", () => {
    render(<Library />);
    fireEvent.click(within(item("folder:phd") as HTMLElement).getByRole("button", { name: "Open Thesis" }));
    expect(openProject).toHaveBeenCalledWith("thesis");
    expect(placeNow()).toEqual(topOf("main"));
  });

  it.each(["grid", "list"] as const)("selects a folder or its cover with a modifier click in the %s, and opens it with a plain one", (homeProjectLayout) => {
    useSettingsStore.setState({ homeProjectLayout });
    render(<Library />);
    fireEvent.click(folderButton("PhD"), MOD);
    expect(placeNow()).toEqual(topOf("main"));
    expect([...useLibrarySelectionStore.getState().ids]).toEqual(["folder:phd"]);
    expect(item("folder:phd")).toHaveAttribute("data-selected", "true");
    const cover = within(item("folder:phd") as HTMLElement).queryByRole("button", { name: "Open Thesis" });
    fireEvent.click(cover ?? folderButton("PhD"), MOD);
    expect(useLibrarySelectionStore.getState().ids.size).toBe(0);
    expect(openProject).not.toHaveBeenCalled();
    fireEvent.click(folderButton("PhD"));
    expect(placeNow().folder).toBe("phd");
  });

  it("says when a folder is empty", () => {
    render(<Library />);
    fireEvent.click(folderButton("Ideas"));
    expect(screen.getByText("This folder is empty")).toBeInTheDocument();
  });

  it("shows what is inside a folder below its row in the list", () => {
    useSettingsStore.setState({ homeProjectLayout: "list" });
    render(<Library />);
    fireEvent.click(screen.getByRole("button", { name: "Show what is in PhD" }));
    fireEvent.click(screen.getByRole("button", { name: "Show what is in Drafts" }));
    expect(itemsShown()).toEqual(["folder:phd", "folder:drafts", "chapter", "thesis", "folder:empty", "notes", "paper"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide what is in PhD" }));
    expect(itemsShown()).toEqual(["folder:phd", "folder:empty", "notes", "paper"]);
  });

  it("looks like it always did for a library without folders", () => {
    useLibraryLayoutStore.getState().adopt({ layout: EMPTY_LAYOUT, writable: true, recovery: null });
    render(<Library />);
    expect(itemsShown()).toEqual(["chapter", "notes", "paper", "slides", "thesis"]);
    expect(screen.queryByTestId("folder-path")).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("making and changing folders", () => {
  it("keeps New folder in the middle of the toolbar with and without a selection", async () => {
    render(<Library />);
    const buttons = () =>
      [...(screen.getByTestId("new-folder-button").closest(".order-2")?.querySelectorAll("button") ?? [])].map(
        (button) => button.dataset.testid,
      );
    expect(buttons()).toEqual(["open-folder-button", "new-folder-button", "import-project-button"]);
    act(() => useLibrarySelectionStore.getState().replace(new Set(["paper"])));
    await screen.findByTestId("bulk-delete-button");
    expect(buttons()).toEqual(["move-selected-button", "new-folder-button", "bulk-delete-button"]);
  });

  it("makes a folder around the selection, names it in place, and undoes it", async () => {
    render(<Library />);
    act(() => useLibrarySelectionStore.getState().replace(new Set(["paper", "notes"])));
    fireEvent.click(screen.getByTestId("new-folder-button"));
    const field = await screen.findByRole("textbox", { name: "Folder name" });
    expect(field).toHaveValue("New folder");
    fireEvent.change(field, { target: { value: "  Grants " } });
    fireEvent.keyDown(field, { key: "Enter" });
    const made = layoutNow().folders.find(({ name }) => name === "Grants");
    expect(placeOf(layoutNow(), "paper").folder).toBe(made?.id);
    expect(placeOf(layoutNow(), "notes").folder).toBe(made?.id);
    act(() => historyOwnerAt(document.body)?.(false));
    act(() => historyOwnerAt(document.body)?.(false));
    expect(layoutNow().folders).toHaveLength(3);
    expect(placeOf(layoutNow(), "paper")).toEqual(topOf("main"));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  });

  it("numbers a second new folder and keeps the name when Escape is pressed", async () => {
    render(<Library />);
    for (let made = 0; made < 2; made += 1) {
      fireEvent.click(screen.getByTestId("new-folder-button"));
      fireEvent.keyDown(await screen.findByRole("textbox", { name: "Folder name" }), { key: "Escape" });
    }
    expect(layoutNow().folders.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["New folder", "New folder 2"]),
    );
  });

  it("counts only projects that the library shows when a folder is removed or a workspace becomes one", () => {
    const hidden = { ...project("scratch", "Scratch"), loose_file: true };
    useFilesStore.setState({ projects: [...useFilesStore.getState().projects, hidden] as never });
    const projects = { ...LAYOUT.projects, scratch: { workspace: "main", folder: "empty" } };
    useLibraryLayoutStore.getState().adopt({ layout: { ...LAYOUT, projects }, writable: true, recovery: null });
    render(<Library />);
    fireEvent.contextMenu(folderButton("Ideas"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove folder" }));
    expect(mocks.success).toHaveBeenLastCalledWith("library-organize", "Removed “Ideas”", expect.anything());

    const moved = { slides: topOf("main"), scratch: topOf("teach") };
    useLibraryLayoutStore.getState().adopt({ layout: { ...LAYOUT, projects: moved }, writable: true, recovery: null });
    act(() => turnWorkspaceIntoFolder("teach"));
    expect(layoutNow().folders).toHaveLength(LAYOUT.folders.length);
    expect(mocks.success).toHaveBeenLastCalledWith("library-organize", "Removed “Teaching”", expect.anything());
  });

  it("moves what is inside up when a folder is removed, and never deletes a project", () => {
    render(<Library />);
    fireEvent.contextMenu(folderButton("PhD"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove folder" }));
    expect(layoutNow().folders.map(({ id }) => id)).toEqual(["drafts", "empty"]);
    expect(placeOf(layoutNow(), "thesis")).toEqual(topOf("main"));
    expect(placeOf(layoutNow(), "chapter").folder).toBe("drafts");
    expect(mocks.recycle).not.toHaveBeenCalled();
  });

  it("deletes only the selected projects when folders are selected with them", async () => {
    render(<Library />);
    act(() => useLibrarySelectionStore.getState().replace(new Set(["folder:phd", "paper"])));
    fireEvent.click(await screen.findByTestId("bulk-delete-button"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Recycle Bin|Delete|Move/ }));
    await waitFor(() => expect(mocks.recycle).toHaveBeenCalledTimes(1));
    expect(mocks.recycle).toHaveBeenCalledWith("paper");
  });

  it("goes back and says so when the folders cannot be saved", async () => {
    mocks.save.mockRejectedValueOnce(new Error("disk full"));
    render(<Library />);
    fireEvent.contextMenu(folderButton("PhD"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove folder" }));
    expect(layoutNow().folders).toHaveLength(2);
    await waitFor(() => expect(layoutNow().folders).toHaveLength(3));
    expect(mocks.notifyError).toHaveBeenCalledWith("save the library layout", expect.any(Error), expect.any(String));
  });
});

describe("keys on the home screen", () => {
  it("renames only with F2 alone, once per press", () => {
    render(<Library />);
    folderButton("PhD").focus();
    for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }, { repeat: true }]) {
      press("F2", init);
      expect(useLibraryOrganizeStore.getState().renaming).toBeNull();
    }
  });

  it.each([
    ["grid", "Enter"],
    ["grid", "Escape"],
    ["list", "Enter"],
  ] as const)("goes back to the folder in the %s when %s ends a rename that began with a key", (layout, key) => {
    useSettingsStore.setState({ homeProjectLayout: layout });
    render(<Library />);
    folderButton("PhD").focus();
    press("F2");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder name" }), { key });
    expect(folderButton("PhD")).toHaveFocus();
  });

  it("goes back to the open folder when a key ends the rename of its title", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    press("F2");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder name" }), { key: "Enter" });
    expect(screen.getByRole("button", { name: "Actions for folder PhD" })).toHaveFocus();
  });

  it("leaves the look of a folder alone after a rename that began with the pointer", () => {
    render(<Library />);
    fireEvent.pointerDown(folderButton("PhD"));
    act(() => useLibraryOrganizeStore.getState().rename("phd"));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder name" }), { key: "Enter" });
    expect(folderButton("PhD")).not.toHaveFocus();
  });

  it("goes back one step for one press of Escape, however long it is held", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    fireEvent.click(folderButton("Drafts"));
    press("Escape");
    press("Escape", { repeat: true });
    expect(placeNow().folder).toBe("phd");
  });

  it("takes a number from the number pad only when it types one", () => {
    render(<Library />);
    press("ArrowDown", { ...MOD, code: "Numpad2" });
    expect(placeNow().workspace).toBe("main");
    press("2", { ...MOD, code: "Numpad2" });
    expect(placeNow().workspace).toBe("teach");
    press("&", { ...MOD, code: "Digit1" });
    expect(placeNow().workspace).toBe("main");
  });

  it("leaves a project that waits for recovery where it is", () => {
    const [first, ...rest] = useFilesStore.getState().projects;
    const waiting = { ...rest[1], recovery_pending: true };
    useFilesStore.setState({ projects: [{ ...first, recovery_pending: true }, rest[0], waiting] });
    render(<Library />);
    within(item("paper") as HTMLElement).getAllByRole("button")[0].focus();
    press("m");
    expect(useLibraryOrganizeStore.getState().moving).toBeNull();
    pointer("pointerdown", within(item("folder:phd") as HTMLElement).getByRole("button", { name: "Open Thesis" }));
    document.elementsFromPoint = () => [];
    pointer("pointermove", document.body, { clientX: 40, clientY: 40 });
    expect([...useLibraryDragStore.getState().keys]).toEqual(["folder:phd"]);
    act(() => void window.dispatchEvent(new Event("blur")));
  });

  it("leaves undo to what is open over the library, and redo to everything else", async () => {
    render(<Library />);
    act(() => {
      useLibraryLayoutStore.getState().change(renameFolder("phd", "Doctorate"));
    });
    const undo = (redo: boolean) => historyOwnerAt(document.body)?.(redo);
    expect(undo(true)).toBe(false);
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "alertdialog");
    document.body.append(dialog);
    expect(undo(false)).toBe(false);
    dialog.remove();
    expect(layoutNow().folders[0].name).toBe("Doctorate");
    act(() => {
      expect(undo(false)).toBeUndefined();
    });
    expect(layoutNow().folders[0].name).toBe("PhD");
    await settled();
  });
});

describe("folders that cannot be changed", () => {
  const items = () => screen.getAllByRole("menuitem");
  const names = (off: boolean) =>
    items()
      .filter((entry) => entry.hasAttribute("data-disabled") === off)
      .map((entry) => entry.textContent?.trim());

  beforeEach(() => {
    document.elementsFromPoint = () => [];
    useLibraryLayoutStore.getState().adopt({ layout: LAYOUT, writable: false, recovery: null });
    useLibraryLayoutStore.getState().open(topOf("main"));
  });

  it("offers only what does not change them in the menus", () => {
    render(<Library />);
    fireEvent.contextMenu(folderButton("PhD"));
    expect(names(false)).toEqual(["Open folder", "Export folder as zip"]);
    expect(names(true)).toEqual([
      "New project inside",
      "New folder inside",
      "Rename",
      "Folder color",
      expect.stringContaining("Move to"),
      "Remove folder",
    ]);
    press("Escape");
    fireEvent.contextMenu(screen.getByRole("button", { name: "Open Research paper" }));
    expect(names(true)).toEqual([expect.stringContaining("Move to")]);
  });

  it("turns off the buttons that would change them", async () => {
    render(<Library />);
    expect(screen.getByTestId("new-folder-button")).toBeDisabled();
    act(() => useLibrarySelectionStore.getState().replace(new Set(["paper"])));
    expect(await screen.findByTestId("bulk-delete-button")).toBeEnabled();
    expect(screen.getByTestId("move-selected-button")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Default Workspace" }));
    expect(screen.getByRole("button", { name: "New workspace" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Rename workspace" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Turn into a folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Export workspace as zip" })).toBeEnabled();
  });

  it.each([
    ["F2", () => press("F2")],
    ["M", () => press("m")],
    ["a double click on the name", () => fireEvent.doubleClick(screen.getByRole("heading", { name: "PhD" }))],
    [
      "a drag",
      () => {
        const target = screen.getByRole("button", { name: "Open Thesis" });
        pointer("pointerdown", target, { clientX: 10, clientY: 10 });
        pointer("pointermove", target, { clientX: 40, clientY: 40 });
      },
    ],
  ])("says why instead of starting %s", (_name, start) => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    act(() => useLibrarySelectionStore.getState().replace(new Set(["thesis"])));
    mocks.info.mockClear();
    start();
    expect(useLibraryOrganizeStore.getState()).toMatchObject({ renaming: null, moving: null });
    expect(useLibraryDragStore.getState().keys.size).toBe(0);
    expect(mocks.info).toHaveBeenCalledWith("library-layout-locked", expect.stringContaining("newer version of Oleafly"));
  });
});

describe("searching over folders", () => {
  const search = () => screen.getByRole("combobox", { name: "Search projects" });
  const type = (value: string) => fireEvent.change(search(), { target: { value } });

  it("finds folders and projects in every workspace, and says where they are", () => {
    render(<Library />);
    type("drafts");
    expect(itemsShown()).toEqual(["folder:drafts"]);
    expect(item("folder:drafts")).toHaveTextContent("PhD");
    type("chapter");
    expect(itemsShown()).toEqual(["chapter"]);
  });

  it.each([
    ["a folder that was found", () => fireEvent.click(folderButton("Drafts")), { workspace: "main", folder: "drafts" }],
    ["another workspace", () => press("2", { ...MOD, code: "Digit2" }), topOf("teach")],
    ["a place opened from somewhere else", () => act(() => useLibraryLayoutStore.getState().open({ workspace: "main", folder: "phd" })), { workspace: "main", folder: "phd" }],
  ])("ends with %s, and keeps the order", (_name, go, place) => {
    render(<Library />);
    type("drafts sort:name-asc");
    expect(itemsShown()).toEqual(["folder:drafts"]);
    go();
    expect(placeNow()).toEqual(place);
    expect((search() as HTMLInputElement).value.trim()).toBe("sort:name-asc");
    expect(itemsShown()).not.toEqual(["folder:drafts"]);
  });

  it("ends with Escape and stays where it began", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    type("drafts");
    press("Escape");
    expect(search()).toHaveValue("");
    expect(placeNow().folder).toBe("phd");
  });
});

describe("leaving the library", () => {
  it("forgets what was open there, and keeps what a command opens on the way in", () => {
    const view = render(<Library />);
    const open = { renaming: "phd", moving: ["paper"], switching: true, naming: "rename", importing: true } as const;
    const closed = { renaming: null, moving: null, switching: false, naming: null, importing: false };
    act(() => useLibraryOrganizeStore.setState(open));
    act(() => useHomeViewStore.getState().goTo("tools"));
    expect(useLibraryOrganizeStore.getState()).toMatchObject(closed);
    act(() => {
      useHomeViewStore.getState().goTo("library");
      useLibraryOrganizeStore.getState().rename("phd");
    });
    expect(useLibraryOrganizeStore.getState().renaming).toBe("phd");
    view.unmount();
    expect(useLibraryOrganizeStore.getState()).toMatchObject(closed);
  });
});

describe("shortcuts that screen readers can read out", () => {
  it("names the key of Move to and of each workspace", () => {
    render(<Library />);
    fireEvent.contextMenu(folderButton("PhD"));
    expect(screen.getByRole("menuitem", { name: /^Move to/ })).toHaveAttribute("aria-keyshortcuts", "M");
    press("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Default Workspace" }));
    expect(screen.getByRole("button", { name: /^Teaching/ })).toHaveAttribute(
      "aria-keyshortcuts",
      isMac ? "Meta+2" : "Control+2",
    );
  });
});

describe("exporting", () => {
  it("is off for a folder or a workspace without a project", () => {
    useLibraryLayoutStore.getState().adopt({
      layout: { ...LAYOUT, workspaces: [...LAYOUT.workspaces, { id: "bare", name: "Bare" }] },
      writable: true,
      recovery: null,
    });
    render(<Library />);
    fireEvent.contextMenu(folderButton("Ideas"));
    expect(screen.getByRole("menuitem", { name: "Export folder as zip" })).toHaveAttribute("data-disabled");
    press("Escape");
    fireEvent.click(folderButton("PhD"));
    fireEvent.contextMenu(folderButton("Drafts"));
    expect(screen.getByRole("menuitem", { name: "Export folder as zip" })).not.toHaveAttribute("data-disabled");
    press("Escape");
    act(() => useLibraryLayoutStore.getState().open(topOf("bare")));
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Bare" }));
    expect(screen.getByRole("button", { name: "Export workspace as zip" })).toBeDisabled();
  });
});

describe("Move to", () => {
  it("says where the item is, and not that a folder is already inside itself", async () => {
    render(<Library />);
    act(() => useLibraryOrganizeStore.getState().move(["folder:phd"]));
    await screen.findByPlaceholderText("Move “PhD” to");
    const options = screen.getAllByRole("option").map((option) => [
      option.textContent?.trim(),
      option.getAttribute("aria-disabled"),
    ]);
    expect(options).toEqual([
      ["Default WorkspaceAlready here", "true"],
      ["Ideas", "false"],
      ["PhD", "true"],
      ["Drafts", "true"],
      ["Teaching", "false"],
    ]);
  });

  it("tells a folder and a workspace with the same id apart", async () => {
    const twins = { ...LAYOUT, folders: LAYOUT.folders.map((folder) => (folder.id === "empty" ? { ...folder, id: "teach" } : folder)) };
    useLibraryLayoutStore.getState().adopt({ layout: twins, writable: true, recovery: null });
    render(<Library />);
    act(() => useLibraryOrganizeStore.getState().move(["paper"]));
    await screen.findByPlaceholderText("Move “Research paper” to");
    const values = screen.getAllByRole("option").map((option) => option.getAttribute("data-value"));
    expect(new Set(values).size).toBe(values.length);
  });

  it("opens with M, lists every place, and moves with Enter", async () => {
    render(<Library />);
    act(() => useLibrarySelectionStore.getState().replace(new Set(["paper"])));
    press("m");
    const field = await screen.findByPlaceholderText("Move “Research paper” to");
    fireEvent.change(field, { target: { value: "teach" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(placeOf(layoutNow(), "paper")).toEqual(topOf("teach"));
    expect(mocks.success).toHaveBeenCalledWith(
      "library-organize",
      "Moved “Research paper” to “Teaching”",
      expect.anything(),
    );
    await settled();
  });

  it("offers a new folder for a name nobody has, and says when nothing fits", async () => {
    render(<Library />);
    act(() => useLibraryOrganizeStore.getState().move(["paper"]));
    const field = await screen.findByPlaceholderText("Move “Research paper” to");
    fireEvent.change(field, { target: { value: "Reviews" } });
    fireEvent.click(screen.getByRole("option", { name: "New folder “Reviews”" }));
    const made = layoutNow().folders.find(({ name }) => name === "Reviews");
    expect(placeOf(layoutNow(), "paper").folder).toBe(made?.id);

    act(() => useLibraryLayoutStore.getState().open({ workspace: "main", folder: "drafts" }));
    act(() => useLibraryOrganizeStore.getState().move(["folder:phd"]));
    fireEvent.change(await screen.findByPlaceholderText("Move “PhD” to"), { target: { value: "zzz" } });
    expect(screen.getByText("No folder or workspace has that name")).toBeInTheDocument();
  });
});

describe("workspaces", () => {
  it("switches with the number keys and remembers the folder of each", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    press("2", { ...MOD, code: "Digit2" });
    expect(itemsShown()).toEqual(["slides"]);
    expect(screen.getByTestId("workspace-name")).toHaveTextContent("Teaching");
    press("1", { ...MOD, code: "Digit1" });
    expect(placeNow().folder).toBe("phd");
    press("9", { ...MOD, code: "Digit9" });
    expect(placeNow().folder).toBe("phd");
  });

  it("renames the focused folder, or the open one, with F2", () => {
    render(<Library />);
    folderButton("PhD").focus();
    press("F2");
    expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveValue("PhD");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Folder name" }), { key: "Escape" });
    fireEvent.click(folderButton("PhD"));
    press("F2");
    expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveValue("PhD");
  });

  it("opens the folder with the keyboard right after Tab leaves its name", () => {
    render(<Library />);
    folderButton("PhD").focus();
    press("F2");
    const field = screen.getByRole("textbox", { name: "Folder name" });
    fireEvent.blur(field, { relatedTarget: folderButton("PhD") });
    fireEvent.click(folderButton("PhD"));
    expect(placeNow().folder).toBe("phd");
  });

  it("does not open the folder with the press that ends its name", () => {
    render(<Library />);
    folderButton("PhD").focus();
    press("F2");
    fireEvent.pointerDown(folderButton("PhD"));
    fireEvent.pointerUp(folderButton("PhD"));
    fireEvent.click(folderButton("PhD"));
    expect(screen.queryByRole("textbox", { name: "Folder name" })).toBeNull();
    expect(placeNow()).toEqual(topOf("main"));
  });

  it("shows Back only below the first level, and the count as a badge that says what it counts", () => {
    render(<Library />);
    fireEvent.click(folderButton("PhD"));
    expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
    expect(screen.getByTestId("folder-count")).toHaveTextContent(/^\d+1 folder, \d+ projects?$/);
    fireEvent.click(folderButton("Drafts"));
    expect(screen.getByRole("button", { name: "Back to PhD" })).toBeInTheDocument();
    expect(screen.getByTestId("folder-count")).toHaveTextContent(/^\d+ projects?$/);
  });

  it("starts with Default Workspace, which can be renamed", () => {
    render(<Library />);
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Default Workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Rename workspace" }));
    const field = screen.getByRole("textbox", { name: "Workspace name" });
    expect(field).toHaveValue("Default Workspace");
    fireEvent.change(field, { target: { value: "Research" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByTestId("workspace-name")).toHaveTextContent("Research");
    expect(layoutNow().workspaces[0].name).toBe("Research");
  });

  it("makes a workspace and turns it into a folder again", () => {
    render(<Library />);
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Default Workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "New workspace" }));
    const field = screen.getByRole("textbox", { name: "Workspace name" });
    fireEvent.change(field, { target: { value: "Reviews" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByTestId("workspace-name")).toHaveTextContent("Reviews");
    expect(screen.getByText("“Reviews” is empty")).toBeInTheDocument();

    act(() => useLibraryLayoutStore.getState().open(topOf("teach")));
    fireEvent.click(screen.getByRole("button", { name: "Workspace: Teaching" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn into a folder" }));
    const made = layoutNow().folders.find(({ name }) => name === "Teaching");
    expect(placeOf(layoutNow(), "slides")).toEqual({ workspace: "main", folder: made?.id });
    expect(layoutNow().workspaces.map(({ name }) => name)).toEqual(["", "Reviews"]);
  });
});

describe("dragging", () => {
  let under: Element | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    under = null;
    document.elementsFromPoint = () => (under ? [under] : []);
  });

  afterEach(() => {
    act(() => window.dispatchEvent(new Event("blur")));
    vi.useRealTimers();
  });

  const lift = (target: Element) => {
    pointer("pointerdown", target, { clientX: 10, clientY: 10 });
    pointer("pointermove", target, { clientX: 40, clientY: 40 });
  };
  const over = (target: Element | null) => {
    under = target;
    pointer("pointermove", document.body, { clientX: 60, clientY: 60 });
  };
  const drop = () => {
    pointer("pointerup", document.body, { buttons: 0 });
    act(() => {
      vi.runOnlyPendingTimers();
    });
  };
  const openButton = (name: string) => screen.getByRole("button", { name: `Open ${name}` });

  it("puts a project in the folder it is dropped on, and a click after it opens nothing", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    expect(useLibraryDragStore.getState()).toMatchObject({ over: "folder:phd", hint: "Move to PhD" });
    pointer("pointerup", document.body, { buttons: 0 });
    fireEvent.click(folderButton("PhD"));
    expect(placeOf(layoutNow(), "paper").folder).toBe("phd");
    expect(placeNow()).toEqual(topOf("main"));
    expect(openProject).not.toHaveBeenCalled();
  });

  it("moves the whole selection, folders included", () => {
    render(<Library />);
    act(() => useLibrarySelectionStore.getState().replace(new Set(["folder:empty", "paper", "notes"])));
    lift(openButton("Lecture notes"));
    expect(useLibraryDragStore.getState().keys.size).toBe(3);
    over(folderButton("PhD"));
    drop();
    expect(layoutNow().folders.find(({ id }) => id === "empty")?.parent).toBe("phd");
    expect(placeOf(layoutNow(), "paper").folder).toBe("phd");
    expect(placeOf(layoutNow(), "notes").folder).toBe("phd");
    expect(useLibrarySelectionStore.getState().ids.size).toBe(0);
  });

  it("makes a folder when a project is held over another one", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(openButton("Lecture notes"));
    act(() => void vi.advanceTimersByTime(319));
    expect(useLibraryDragStore.getState().making).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(useLibraryDragStore.getState().making).toBe("notes");
    drop();
    const { folder } = placeOf(layoutNow(), "paper");
    expect(folder).not.toBeNull();
    expect(placeOf(layoutNow(), "notes").folder).toBe(folder);
  });

  it("changes nothing when a project is let go on another one too soon", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(openButton("Lecture notes"));
    drop();
    expect(layoutNow()).toBe(LAYOUT);
  });

  it("opens a folder that is held over, and drops into what is open", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    act(() => void vi.advanceTimersByTime(900));
    expect(placeNow().folder).toBe("phd");
    over(item("thesis")?.parentElement ?? null);
    drop();
    expect(placeOf(layoutNow(), "paper").folder).toBe("phd");
  });

  it("never puts a folder inside itself", () => {
    render(<Library />);
    lift(folderButton("PhD"));
    over(folderButton("PhD"));
    expect(useLibraryDragStore.getState().over).toBeNull();
    drop();
    expect(layoutNow()).toBe(LAYOUT);
  });

  it("leaves a project in its folder when it is let go on its own row or on a row that cannot take it", () => {
    useSettingsStore.setState({ homeProjectLayout: "list" });
    useLibraryOrganizeStore.setState({ expanded: new Set(["phd"]) });
    render(<Library />);
    lift(openButton("Thesis"));
    over(item("thesis"));
    expect(useLibraryDragStore.getState().hint).toBeNull();
    drop();
    lift(folderButton("Drafts"));
    over(item("thesis"));
    drop();
    expect(layoutNow()).toBe(LAYOUT);
  });

  it("takes a project out of its folder when it is let go beside the rows", () => {
    useSettingsStore.setState({ homeProjectLayout: "list" });
    useLibraryOrganizeStore.setState({ expanded: new Set(["phd"]) });
    render(<Library />);
    lift(openButton("Thesis"));
    over(item("thesis")?.parentElement ?? null);
    drop();
    expect(placeOf(layoutNow(), "thesis")).toEqual(topOf("main"));
  });

  it("drops into a folder that opened under a pointer that never moved again", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    act(() => void vi.advanceTimersByTime(900));
    expect(useLibraryDragStore.getState()).toMatchObject({ over: null, hint: "Move to PhD" });
    drop();
    expect(placeOf(layoutNow(), "paper").folder).toBe("phd");
  });

  it("keeps the keys away from what is being dragged", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    press("2", { ...MOD, code: "Digit2" });
    press("m");
    expect(placeNow().workspace).toBe("main");
    expect(useLibraryOrganizeStore.getState().moving).toBeNull();
    expect(historyOwnerAt(document.body)?.(false)).toBe(false);
  });

  it("follows what the wheel brings under the pointer", () => {
    render(<Library />);
    const scroller = item("paper")?.closest(".overflow-auto") as HTMLElement;
    scroller.getBoundingClientRect = () => new DOMRect(0, -400, 800, 1_000);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    under = folderButton("Ideas");
    fireEvent.wheel(document.body, { deltaY: 120 });
    act(() => void vi.advanceTimersToNextFrame());
    expect(scroller.scrollTop).toBe(120);
    expect(useLibraryDragStore.getState().over).toBe("folder:empty");
    act(() => void vi.advanceTimersByTime(900));
    expect(placeNow().folder).toBe("empty");
  });

  it("opens the workspace list while something is held over it, and drops in a workspace", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(screen.getByRole("button", { name: "Workspace: Default Workspace" }));
    act(() => void vi.advanceTimersByTime(250));
    const row = document.querySelector(`[${DROP_TARGET}="${workspaceTarget("teach")}"]`);
    expect(row).not.toBeNull();
    over(row);
    drop();
    expect(placeOf(layoutNow(), "paper")).toEqual(topOf("teach"));
    expect(useLibraryOrganizeStore.getState().switching).toBe(false);
  });

  it.each([
    ["Escape", () => press("Escape")],
    ["another app taking over", () => act(() => void window.dispatchEvent(new Event("blur")))],
    ["a button let go outside the window", () => pointer("pointermove", document.body, { buttons: 0 })],
  ])("puts everything back after %s", (_name, stop) => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    stop();
    expect(useLibraryDragStore.getState().keys.size).toBe(0);
    drop();
    act(() => void vi.advanceTimersByTime(2_000));
    expect(layoutNow()).toBe(LAYOUT);
    expect(placeNow()).toEqual(topOf("main"));
  });

  it.each([
    ["the pointer is cancelled", () => pointer("pointercancel", document.body, { buttons: 0 })],
    ["another app takes over", () => act(() => void window.dispatchEvent(new Event("blur")))],
    ["the button is let go outside the window", () => pointer("pointermove", document.body, { buttons: 0 })],
    ["the library closes", () => cleanup()],
  ])("leaves the next click from the keyboard alone after %s", (_name, stop) => {
    render(<Library />);
    const clicked = vi.fn();
    document.body.addEventListener("click", clicked);
    lift(openButton("Research paper"));
    stop();
    fireEvent.click(document.body);
    document.body.removeEventListener("click", clicked);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("opens nothing when the button is let go over a card after Escape", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    press("Escape");
    pointer("pointerup", folderButton("PhD"), { buttons: 0 });
    fireEvent.click(folderButton("PhD"));
    expect(placeNow()).toEqual(topOf("main"));
  });

  it("survives a folder that another computer removes during the drag", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    const folder = folderButton("PhD");
    over(folder);
    act(() => useLibraryLayoutStore.getState().adopt({ layout: EMPTY_LAYOUT, writable: true, recovery: null }));
    drop();
    expect(layoutNow().projects).toEqual({});
  });

  it("lifts nothing for a finger, a small move, another pointer or a press beside the cards", () => {
    render(<Library />);
    const paper = openButton("Research paper");
    const nothing = () => expect(useLibraryDragStore.getState().keys.size).toBe(0);
    const touch = new MouseEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, clientX: 10, clientY: 10 });
    Object.defineProperties(touch, { pointerId: { value: 1 }, pointerType: { value: "touch" } });
    fireEvent(paper, touch);
    pointer("pointermove", paper, { clientX: 40, clientY: 40 });
    nothing();
    lift(item("paper")?.parentElement as HTMLElement);
    nothing();
    pointer("pointerdown", paper, { clientX: 10, clientY: 10 });
    pointer("pointermove", paper, { clientX: 12, clientY: 12 });
    nothing();
    const other = new MouseEvent("pointermove", { bubbles: true, buttons: 1, clientX: 90, clientY: 90 });
    Object.defineProperties(other, { pointerId: { value: 2 }, pointerType: { value: "mouse" } });
    fireEvent(paper, other);
    nothing();
    const scroller = item("paper")?.closest(".overflow-auto") as HTMLElement;
    fireEvent.wheel(document.body, { deltaY: 120 });
    expect(scroller.scrollTop).toBe(0);
  });

  it("opens the row of a folder that is held over in the list, without leaving where you are", () => {
    useSettingsStore.setState({ homeProjectLayout: "list" });
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    act(() => void vi.advanceTimersByTime(900));
    expect(placeNow()).toEqual(topOf("main"));
    expect(useLibraryOrganizeStore.getState().expanded.has("phd")).toBe(true);
    expect(itemsShown()).toContain("thesis");
    over(folderButton("Drafts"));
    drop();
    expect(placeOf(layoutNow(), "paper").folder).toBe("drafts");
  });

  it("goes nowhere when a folder that is held over is removed before it opens", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    act(() => {
      useLibraryLayoutStore.getState().adopt({ layout: EMPTY_LAYOUT, writable: true, recovery: null });
      vi.advanceTimersByTime(900);
    });
    expect(placeNow()).toEqual(topOf("main"));
  });

  it("lands the picture under the pointer on the folder before the project moves", async () => {
    let land = () => {};
    const animate = vi.fn(() => ({ finished: new Promise<void>((done) => { land = done; }), cancel: vi.fn() }));
    render(<Library />);
    lift(openButton("Research paper"));
    over(folderButton("PhD"));
    Element.prototype.animate = animate as never;
    try {
      pointer("pointerup", document.body, { buttons: 0 });
      expect(animate).toHaveBeenCalledTimes(1);
      expect(placeOf(layoutNow(), "paper").folder).toBeNull();
      await act(async () => land());
      expect(placeOf(layoutNow(), "paper").folder).toBe("phd");
      expect(useLibraryDragStore.getState().keys.size).toBe(0);
    } finally {
      Reflect.deleteProperty(Element.prototype, "animate");
    }
  });

  it("lifts one project out of a folder by its cover", () => {
    render(<Library />);
    lift(within(item("folder:phd") as HTMLElement).getByRole("button", { name: "Open Thesis" }));
    expect([...useLibraryDragStore.getState().keys]).toEqual(["thesis"]);
    over(folderButton("Ideas"));
    drop();
    expect(placeOf(layoutNow(), "thesis").folder).toBe("empty");
  });
});
