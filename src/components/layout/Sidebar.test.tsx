// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  textSearch: vi.fn(async () => [] as unknown[]),
  gotoLine: vi.fn(),
  openFile: vi.fn(async () => {}),
  revealEditor: vi.fn(),
}));
const sourceLabel = "Explorer";
const outlineLabel = "Outline";
const structureLabel = "Structure";

vi.mock("@/lib/tauri", () => ({ textSearch: mocks.textSearch }));
vi.mock("@/components/editor/cm/controller", () => ({ gotoLine: mocks.gotoLine }));
vi.mock("@/components/files/FileTree", () => ({
  FileTree: ({
    collapsed,
    onCollapsedChange,
  }: {
    collapsed: boolean;
    onCollapsedChange: (collapsed: boolean) => void;
  }) => (
    <button
      type="button"
      data-testid="file-tree"
      aria-expanded={!collapsed}
      onClick={() => onCollapsedChange(!collapsed)}
    >
      {sourceLabel}
    </button>
  ),
}));
vi.mock("@/components/layout/WorkspaceControls", () => ({
  SidebarViews: () => <div data-testid="sidebar-views" />,
}));
vi.mock("@/components/layout/DocumentOutline", () => ({
  DocumentOutline: ({
    collapsed,
    onCollapsedChange,
  }: {
    collapsed: boolean;
    onCollapsedChange: (collapsed: boolean) => void;
  }) => (
    <button
      type="button"
      data-testid="document-outline"
      aria-expanded={!collapsed}
      onClick={() => onCollapsedChange(!collapsed)}
    >
      {outlineLabel}
    </button>
  ),
}));
vi.mock("@/components/layout/Outline", () => ({
  Outline: ({
    collapsed,
    onCollapsedChange,
  }: {
    collapsed: boolean;
    onCollapsedChange: (collapsed: boolean) => void;
  }) => (
    <button
      type="button"
      data-testid="project-structure"
      aria-expanded={!collapsed}
      onClick={() => onCollapsedChange(!collapsed)}
    >
      {structureLabel}
    </button>
  ),
}));

import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { registry } from "@oleafly/registry";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { panelExpandSizesKey, panelLayoutKey } from "@/lib/panel-layout";
import { FilesPanel, ProjectSearch, Sidebar } from "./Sidebar";
import { reclaimExplorerFillerLayout } from "./SidebarSectionStack";

const copy = enShell.projectSearch;
const resizeLabel = (first: string, second: string) =>
  enWorkspace.explorer.resizeSections
    .replace("{{first}}", first)
    .replace("{{second}}", second);

const HIT = {
  project_id: "p1",
  project_name: "Paper",
  path: "chapters/intro.tex",
  line: 9,
  preview: "a matching line",
  ranges: [] as [number, number][],
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockClear();
  mocks.textSearch.mockResolvedValue([]);
  registry.railTabs.length = 0;
  useFilesStore.setState({
    projectId: "p1",
    openFile: mocks.openFile,
  } as unknown as ReturnType<typeof useFilesStore.getState>);
  useSettingsStore.setState({
    railTab: "files",
    revealEditor: mocks.revealEditor,
  } as unknown as ReturnType<typeof useSettingsStore.getState>);
});

afterEach(() => {
  registry.railTabs.length = 0;
  vi.useRealTimers();
});

describe("ProjectSearch", () => {
  it("hints at what to type before a query", () => {
    render(<ProjectSearch />);
    expect(screen.getByText(copy.title)).toBeInTheDocument();
    expect(screen.getByText(copy.hint)).toBeInTheDocument();
  });

  it("folds away like the other sidebar sections and keeps what was typed", () => {
    render(<ProjectSearch />);
    const header = screen.getByRole("button", { name: copy.title });
    expect(header).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByPlaceholderText(copy.placeholder), { target: { value: "matching" } });

    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByPlaceholderText(copy.placeholder)).toBeNull();

    fireEvent.click(header);
    expect(screen.getByPlaceholderText(copy.placeholder)).toHaveValue("matching");
  });

  it("shows focus in the search field with a tint, never a ring-colored border", () => {
    render(<ProjectSearch />);
    const field = screen.getByPlaceholderText(copy.placeholder);
    expect(field).toHaveClass("focus-visible:border-input", "focus-visible:bg-accent/40");
    expect(field.className).not.toMatch(/(?:^|\s)(?:focus|focus-visible):border-ring(?:\s|$)/u);
  });

  it("lists the hits of the active project and opens the one chosen", async () => {
    mocks.textSearch.mockResolvedValue([HIT]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ProjectSearch />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByPlaceholderText(copy.placeholder), "matching");
    await vi.advanceTimersByTimeAsync(250);
    expect(await screen.findByText("intro.tex")).toBeInTheDocument();
    expect(mocks.textSearch).toHaveBeenLastCalledWith(HIT.project_id, {
      mode: "ranked",
      branches: [{ all: [{ kind: "text", value: "matching" }], none: [] }],
    });
    expect(screen.getByText("a matching line")).toBeInTheDocument();
    const hit = screen.getByTestId("project-search-hit");
    expect(hit.querySelector("svg")).toHaveAttribute("data-file-kind", "tex");
    expect(within(hit).getByText(String(HIT.line))).toHaveClass("text-primary");
    await user.click(screen.getByText("intro.tex"));
    await vi.advanceTimersByTimeAsync(150);
    vi.useRealTimers();
    await waitFor(() =>
      expect(mocks.openFile).toHaveBeenCalledWith("chapters/intro.tex"),
    );
    expect(mocks.revealEditor).toHaveBeenCalled();
  });

  it("selects the match itself when the hit says where it sits on the line", async () => {
    mocks.textSearch.mockResolvedValue([{ ...HIT, columns: [405, 411] }]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ProjectSearch />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByPlaceholderText(copy.placeholder), "matching");
    await vi.advanceTimersByTimeAsync(250);
    await user.click(await screen.findByText("intro.tex"));
    await vi.advanceTimersByTimeAsync(150);
    vi.useRealTimers();
    await waitFor(() => expect(mocks.gotoLine).toHaveBeenCalledWith(9, 406, 412));
  });

  it("says when a query matched nothing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ProjectSearch />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByPlaceholderText(copy.placeholder), "zzzq");
    await vi.advanceTimersByTimeAsync(250);
    vi.useRealTimers();
    expect(await screen.findByText(copy.noResults)).toBeInTheDocument();
  });

  it("survives a failing search", async () => {
    mocks.textSearch.mockRejectedValue(new Error("index down"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<ProjectSearch />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.type(screen.getByPlaceholderText(copy.placeholder), "boom");
    await vi.advanceTimersByTimeAsync(250);
    vi.useRealTimers();
    expect(await screen.findByText(copy.noResults)).toBeInTheDocument();
  });

  it("says when a query has more OR combinations than the search runs", () => {
    render(<ProjectSearch />);
    const field = screen.getByPlaceholderText(copy.placeholder);
    fireEvent.change(field, { target: { value: "(a OR b) (c OR d)" } });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "(a OR b OR c OR d OR e OR f) (g OR h OR i OR j OR k OR l)" } });
    expect(screen.getByRole("status")).toHaveTextContent(enCommon.querySearch.issues.tooManyBranches);
  });
});

describe("Sidebar", () => {
  it("reclaims filler space without reopening a collapsed trailing section", () => {
    expect(reclaimExplorerFillerLayout([38, 40, 6, 16], 6)).toEqual([
      38, 56, 6, 0,
    ]);
  });

  it("keeps filler space when every Explorer section is collapsed", () => {
    expect(reclaimExplorerFillerLayout([6, 6, 6, 82], 6)).toBeNull();
  });

  it("stacks Explorer, Outline, and Structure without a redundant title row", async () => {
    render(<FilesPanel />);
    expect(screen.queryByRole("heading", { name: enShell.rail.files })).not.toBeInTheDocument();
    const sourceOutlineHandle = screen.getByLabelText(
      resizeLabel(enWorkspace.files.title, enWorkspace.outline.title),
    );
    expect(sourceOutlineHandle).toBeInTheDocument();
    expect(sourceOutlineHandle.firstElementChild).toHaveClass(
      "opacity-0",
      "group-hover:opacity-100",
      "group-focus-visible:opacity-100",
      "group-data-[separator=active]:opacity-100",
    );
    expect(
      screen.getByLabelText(
        resizeLabel(enWorkspace.outline.title, enWorkspace.structure.title),
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("file-tree")).toBeInTheDocument();
    expect(await screen.findByTestId("document-outline")).toBeInTheDocument();
    expect(screen.getByTestId("project-structure")).toBeInTheDocument();
    expect(screen.getByTestId("file-tree")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByTestId("document-outline")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByTestId("project-structure")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("shows or hides sections from a right-click menu and remembers the choice", async () => {
    const view = render(<FilesPanel />);
    expect(await screen.findByTestId("document-outline")).toBeInTheDocument();

    fireEvent.contextMenu(screen.getByTestId("explorer-sections-area"));
    const menu = await screen.findByTestId("explorer-sections-menu");
    expect(menu).toHaveTextContent(enWorkspace.explorer.sectionViews);
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: enWorkspace.outline.title }));

    await waitFor(() => expect(screen.queryByTestId("document-outline")).not.toBeInTheDocument());
    expect(screen.getByTestId("file-tree")).toBeInTheDocument();
    expect(localStorage.getItem("oleafly.sidebar.explorer.hidden")).toBe(JSON.stringify(["task-outputs-v", "document-outline-v"]));
    view.unmount();

    render(<FilesPanel />);
    expect(screen.queryByTestId("document-outline")).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getByTestId("explorer-sections-area"));
    const outline = await screen.findByRole("menuitemcheckbox", { name: enWorkspace.outline.title });
    expect(outline).toHaveAttribute("aria-checked", "false");
    fireEvent.click(outline);
    expect(await screen.findByTestId("document-outline")).toBeInTheDocument();
    expect(localStorage.getItem("oleafly.sidebar.explorer.hidden")).toBeNull();
  });

  it("keeps the collapsed Structure header clear of the window's bottom edge", async () => {
    render(<FilesPanel />);
    const stack = screen.getByTestId("explorer-stack");
    const structure = await screen.findByTestId("project-structure");
    expect(structure).toHaveAttribute("aria-expanded", "false");
    expect(stack).toHaveClass("pb-2.5");
    fireEvent.click(structure);
    await waitFor(() => expect(structure).toHaveAttribute("aria-expanded", "true"));
    expect(stack).not.toHaveClass("pb-2.5");
  });

  it("falls back to the files panel for an unknown rail tab", async () => {
    useSettingsStore.setState({ railTab: "nope" } as unknown as ReturnType<
      typeof useSettingsStore.getState
    >);
    render(<Sidebar />);
    expect(screen.getByTestId("sidebar-views")).toBeInTheDocument();
    expect(screen.getByTestId("file-tree")).toBeInTheDocument();
  });

  it("renders the panel a rail tab contributes", () => {
    registry.railTabs.push({
      id: "refs",
      label: "References",
      icon: () => null,
      section: "explore",
      order: 1,
      panel: () => <div data-testid="contributed-panel" />,
    });
    useSettingsStore.setState({ railTab: "refs" } as unknown as ReturnType<
      typeof useSettingsStore.getState
    >);
    render(<Sidebar />);
    expect(screen.getByTestId("contributed-panel")).toBeInTheDocument();
  });
});

describe("FilesPanel section expansion", () => {
  const explorerPanels = [
    "source-tree-v",
    "document-outline-v",
    "project-structure-v",
    "explorer-filler-v",
  ];
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute("data-panel") || this.hasAttribute("data-separator") ? 100 : 0;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const panelSize = (id: string) => {
    const size = document.getElementById(id)?.style.flexGrow;
    return size ? Number(size) : -1;
  };
  const layout = () =>
    ["source-tree-v", "document-outline-v", "project-structure-v", "explorer-filler-v"]
      .map((id) => `${id}=${panelSize(id)}`)
      .join(" ");
  const expectSize = async (id: string, predicate: (size: number) => boolean) => {
    await waitFor(() => expect(predicate(panelSize(id)), layout()).toBe(true));
  };
  const setOpen = async (
    user: ReturnType<typeof userEvent.setup>,
    testId: string,
    open: boolean,
  ) => {
    const toggle = await screen.findByTestId(testId);
    if (toggle.getAttribute("aria-expanded") !== String(open)) {
      await user.click(toggle);
    }
    await waitFor(() =>
      expect(screen.getByTestId(testId)).toHaveAttribute("aria-expanded", String(open)),
    );
  };

  it("keeps the hidden filler separator in layout order", () => {
    render(<FilesPanel />);
    const filler = document.getElementById("explorer-filler-resize");
    expect(filler).toHaveAttribute("aria-disabled", "true");
    expect(filler).not.toHaveClass("hidden");
    expect(filler).toHaveClass("invisible", "h-0");
  });

  it("lets section handles straddle the divider without taking layout space", () => {
    render(<FilesPanel />);
    for (const id of ["source-outline-resize", "outline-structure-resize"]) {
      const handle = document.getElementById(id);
      if (!handle) throw new Error(`missing ${id}`);
      expect(handle).toHaveClass("h-2.5", "-my-[5px]", "relative", "z-10");
      expect(handle).toHaveAttribute("tabindex", "0");
    }
  });

  it("collapses and reopens Explorer from its separator with Enter", async () => {
    localStorage.removeItem(panelLayoutKey("sidebar-explorer-sections-v3", explorerPanels));
    localStorage.removeItem(panelExpandSizesKey("sidebar-explorer-sections-v3"));
    render(<FilesPanel />);
    const separator = document.getElementById("source-outline-resize");
    if (!separator) throw new Error("missing Explorer separator");
    await expectSize("source-tree-v", (size) => size > 16);

    act(() => separator.focus());
    fireEvent.keyDown(separator, { key: "Enter" });
    await expectSize("source-tree-v", (size) => size <= 6.1);
    await waitFor(() =>
      expect(screen.getByTestId("file-tree")).toHaveAttribute("aria-expanded", "false"),
    );

    fireEvent.keyDown(separator, { key: "Enter" });
    await expectSize("source-tree-v", (size) => Math.abs(size - 16) < 0.01);
    await waitFor(() =>
      expect(screen.getByTestId("file-tree")).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("reopens Outline after Explorer reclaimed every spare pixel above it", async () => {
    localStorage.removeItem(panelLayoutKey("sidebar-explorer-sections-v3", explorerPanels));
    localStorage.removeItem(panelExpandSizesKey("sidebar-explorer-sections-v3"));
    render(<FilesPanel />);
    const user = userEvent.setup();

    for (const id of ["file-tree", "document-outline", "project-structure"]) {
      await setOpen(user, id, false);
    }
    for (const id of ["source-tree-v", "document-outline-v", "project-structure-v"]) {
      await expectSize(id, (size) => size <= 6.1);
    }
    await expectSize("explorer-filler-v", (size) => size > 60);

    await setOpen(user, "project-structure", true);
    await expectSize("project-structure-v", (size) => size >= 16);
    await expectSize("explorer-filler-v", (size) => size < 0.2);
    await setOpen(user, "project-structure", false);
    await expectSize("project-structure-v", (size) => size <= 6.1);

    await setOpen(user, "file-tree", true);
    await expectSize("source-tree-v", (size) => size >= 16);
    await expectSize("explorer-filler-v", (size) => size < 0.2);

    await setOpen(user, "document-outline", true);
    await expectSize("document-outline-v", (size) => size >= 16);
    expect(screen.getByTestId("file-tree")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("project-structure")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expectSize("project-structure-v", (size) => size <= 6.1);
    await expectSize("explorer-filler-v", (size) => size < 0.2);
  });
});
