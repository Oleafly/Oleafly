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
import { LIBRARY_ITEM } from "@/components/library/marquee-selection";
import { historyOwnerAt } from "@/lib/field-history";
import { EMPTY_LAYOUT, placeOf, topOf } from "@/lib/library-layout";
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

describe("Move to", () => {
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

function pointer(type: string, target: Element, at: Partial<PointerEventInit> = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, ...at });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" } });
  fireEvent(target, event);
}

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

  it("survives a folder that another computer removes during the drag", () => {
    render(<Library />);
    lift(openButton("Research paper"));
    const folder = folderButton("PhD");
    over(folder);
    act(() => useLibraryLayoutStore.getState().adopt({ layout: EMPTY_LAYOUT, writable: true, recovery: null }));
    drop();
    expect(layoutNow().projects).toEqual({});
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
