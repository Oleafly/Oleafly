// @vitest-environment jsdom

import type { ReactNode } from "react";
import { FIRST_GROUP, groupsOf } from "@oleafly/workspace/groups";
import type { DropZone } from "@oleafly/workspace/layout";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useDiffStore } from "@/store/diff";
import { selectEditorGroups, useEditorGroups } from "@/store/editor-groups";
import { useFilesStore } from "@/store/files";
import { useNoteTabsStore } from "@/store/note-tabs";
import { DEFAULT_PANE_LAYOUT, usePaneLayoutStore } from "@/store/pane-layout";
import { useVisualModeStore } from "@/store/visual-mode";
import { currentEditorTabs, editorTabKey } from "../editor-tabs";
import { loadEditorGroups } from "./load-editor-groups";

vi.mock("../cm/controller", () => ({ wrapSelection: vi.fn(), getEditorView: vi.fn(() => null), gotoRange: vi.fn() }));
vi.mock("../markdown-keymap", () => ({ runMarkdownFormatting: vi.fn(), editorKeyTaken: vi.fn(() => false) }));
vi.mock("../CodeMirrorEditor", () => ({ CodeMirrorEditor: () => <div data-testid="codemirror" /> }));
vi.mock("./PassiveFileEditor", () => ({
  PassiveFileEditor: ({ path }: { path: string }) => (
    <div data-testid="passive-editor" data-path={path} className="cm-editor">
      <div className="cm-gutters"><div className="cm-railLine" /><div className="cm-foldGutter" /></div>
      <textarea className="cm-content" />
    </div>
  ),
}));
vi.mock("../diff/DiffView", () => ({ DiffView: () => <div data-testid="diff-view" /> }));
vi.mock("../SelectionActionMenu", () => ({ SelectionActionMenu: () => null }));
vi.mock("../ProofreadingNotifications", () => ({ ProofreadingNotifications: () => null }));
vi.mock("../EditorToolbar", () => ({
  EditorToolbar: () => <div data-testid="latex-toolbar" />,
  IconBtn: ({ title, children }: { title: string; children: ReactNode }) => <button type="button" aria-label={title}>{children}</button>,
  WysiwygModeSwitch: () => null,
}));
vi.mock("../EditorOutlineRail", () => ({ EditorOutlineRail: () => null }));
vi.mock("../Breadcrumbs", () => ({ Breadcrumbs: ({ path }: { path?: string }) => <div data-testid="breadcrumbs" data-path={path} /> }));
vi.mock("../EditorContextMenu", () => ({ EditorContextMenu: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/layout/WorkspaceControls", () => ({ SidebarCollapseToggle: () => <div data-testid="sidebar-toggle" /> }));
vi.mock("@/components/collab/CollabSlots", () => ({ CollabRemovedFileSlot: () => null }));

import { Editor } from "../Editor";

const PROJECT = "paper";
const original = HTMLElement.prototype.getBoundingClientRect;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

let boxes: Record<string, Box> = {};
const PANE: Box = { left: 0, top: 0, width: 1000, height: 700 };

function single() {
  boxes = { "strip:g1": { left: 0, top: 0, width: 1000, height: 36 }, "body:g1": { left: 0, top: 36, width: 1000, height: 664 } };
}

function row(right: string) {
  boxes = {
    "strip:g1": { left: 0, top: 0, width: 500, height: 36 },
    "body:g1": { left: 0, top: 36, width: 500, height: 664 },
    [`strip:${right}`]: { left: 501, top: 0, width: 499, height: 36 },
    [`body:${right}`]: { left: 501, top: 36, width: 499, height: 664 },
  };
}

function rectOf(element: HTMLElement): Box {
  if (element.hasAttribute("data-dock-host") || element.hasAttribute("data-group-frame") || element.dataset.split) return PANE;
  const strip = element.closest<HTMLElement>("[data-dock-strip]");
  if (element.dataset.dockStrip) return boxes[`strip:${element.dataset.dockStrip}`] ?? PANE;
  if (element.dataset.dockBody) return boxes[`body:${element.dataset.dockBody}`] ?? PANE;
  if (element.dataset.reorderItem && strip) {
    const own = boxes[`strip:${strip.dataset.dockStrip}`] ?? PANE;
    const index = [...strip.querySelectorAll("[data-reorder-item]")].indexOf(element);
    return { left: own.left + 8 + index * 132, top: own.top + 4, width: 128, height: 28 };
  }
  return { left: 0, top: 0, width: 0, height: 0 };
}

function domRect({ left, top, width, height }: Box): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function shape(): string[][] {
  const groups = selectEditorGroups(PROJECT)(useEditorGroups.getState());
  return groups ? groupsOf(groups.layout.root).map((group) => group.views) : [currentEditorTabs().map(editorTabKey)];
}

function direction(): string | null {
  const root = selectEditorGroups(PROJECT)(useEditorGroups.getState())?.layout.root;
  return root?.kind === "split" ? root.direction : null;
}

function focused(): string {
  return selectEditorGroups(PROJECT)(useEditorGroups.getState())?.focused ?? FIRST_GROUP;
}

function tab(key: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>("[data-reorder-item]")].find((item) => item.dataset.reorderItem === key);
  if (!element) throw new Error(`no tab ${key}`);
  return element;
}

function strips(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-dock-strip]")];
}

function drag(key: string, x: number, y: number) {
  const from = tab(key).getBoundingClientRect();
  fireEvent.pointerDown(tab(key), { button: 0, clientX: from.left + 10, clientY: from.top + 10 });
  fireEvent.pointerMove(window, { clientX: x, clientY: y });
}

function landing(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-dock-landing]");
}

function seed(open: readonly string[]) {
  useFilesStore.setState({
    projectId: PROJECT,
    projectKind: "",
    loading: false,
    files: Object.fromEntries(open.map((path) => [path, { content: "x\n", dirty: false }])),
    tree: open.map((path) => ({ path, is_dir: false })),
    openTabs: [...open],
    tabOrder: Object.fromEntries(open.map((path, index) => [path, index + 1])),
    assistantTabs: [],
    activePath: open[0] ?? null,
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
  });
}

async function splitRight(): Promise<string> {
  (await loadEditorGroups()).dockEditorTab("f:c.tex", { groupId: FIRST_GROUP, zone: "right" });
  const right = focused();
  row(right);
  return right;
}

beforeAll(async () => {
  await loadEditorGroups();
});

beforeEach(() => {
  localStorage.clear();
  single();
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    return domRect(rectOf(this));
  };
  useEditorGroups.setState({ projectId: null, groups: null });
  useDiffStore.setState({ diffs: [], activeKey: null });
  useNoteTabsStore.setState({ tabs: [], active: null });
  useVisualModeStore.setState({ projectId: null, kinds: {}, files: {}, markdownSplitLayout: "split" });
  usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
  seed(["a.tex", "b.tex", "c.tex"]);
});

afterEach(async () => {
  HTMLElement.prototype.getBoundingClientRect = original;
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe("editor groups in the editor pane", () => {
  it("draws one strip and no group parts while there is one group", () => {
    render(<Editor />);

    expect(strips()).toHaveLength(1);
    expect(document.querySelector("[data-group-frame]")).toBeNull();
    expect(document.querySelector("[data-editor-group]")).toBeNull();
    expect(screen.getAllByTestId("codemirror")).toHaveLength(1);
  });

  const zones: [DropZone, number, number, string, string[][], Box][] = [
    ["right", 990, 400, "row", [["f:a.tex", "f:c.tex"], ["f:b.tex"]], { left: 504, top: 40, width: 492, height: 656 }],
    ["left", 10, 400, "row", [["f:b.tex"], ["f:a.tex", "f:c.tex"]], { left: 4, top: 40, width: 492, height: 656 }],
    ["bottom", 500, 690, "column", [["f:a.tex", "f:c.tex"], ["f:b.tex"]], { left: 4, top: 372, width: 992, height: 324 }],
    ["top", 500, 45, "column", [["f:b.tex"], ["f:a.tex", "f:c.tex"]], { left: 4, top: 40, width: 992, height: 324 }],
  ];

  it.each(zones)("splits the editor when a tab is dropped on its %s, showing where it lands first", (_zone, x, y, way, expected, mark) => {
    render(<Editor />);

    drag("f:b.tex", x, y);
    const shown = landing();
    expect(shown).toHaveClass("border-2", "border-primary", "bg-primary/15");
    expect(document.querySelector('[data-drag-mark="origin"]')).toHaveClass("border-2", "border-dashed");
    expect(shown?.className).not.toMatch(/\b(outline|ring)\b|\b(outline|ring)-/u);
    expect(shown?.style.left).toBe(`${mark.left}px`);
    expect(shown?.style.top).toBe(`${mark.top}px`);
    expect(shown?.style.width).toBe(`${mark.width}px`);
    expect(shown?.style.height).toBe(`${mark.height}px`);
    fireEvent.pointerUp(window);

    expect(landing()).toBeNull();
    expect(direction()).toBe(way);
    expect(shape()).toEqual(expected);
    expect(strips()).toHaveLength(2);
    expect(useFilesStore.getState().activePath).toBe("b.tex");
  });

  it("offers nothing in the middle of the tab's own group or outside the pane", () => {
    render(<Editor />);

    drag("f:b.tex", 500, 400);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    drag("f:b.tex", 1400, 900);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);

    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:c.tex"]]);
  });

  it("moves a tab onto another group's strip at the place it is dropped", async () => {
    const right = await splitRight();
    render(<Editor />);

    drag("f:a.tex", 700, 18);
    expect(landing()?.style).toMatchObject({ left: "641px", top: "4px", width: "128px", height: "28px" });
    fireEvent.pointerMove(window, { clientX: 505, clientY: 18 });
    expect(landing()?.style).toMatchObject({ left: "509px", top: "4px", width: "128px", height: "28px" });
    fireEvent.pointerUp(window);

    expect(shape()).toEqual([["f:b.tex"], ["f:a.tex", "f:c.tex"]]);
    expect(focused()).toBe(right);
    expect(useFilesStore.getState().activePath).toBe("a.tex");
  });

  it("moves a tab dropped in the middle of another group's editor", async () => {
    const right = await splitRight();
    render(<Editor />);

    drag("f:b.tex", 750, 400);
    fireEvent.pointerUp(window);

    expect(shape()).toEqual([["f:a.tex"], ["f:c.tex", "f:b.tex"]]);
    expect(focused()).toBe(right);
  });

  it("reorders a tab along its own group's strip", async () => {
    await splitRight();
    render(<Editor />);

    drag("f:b.tex", 4, 18);
    fireEvent.pointerUp(window);

    expect(shape()).toEqual([["f:b.tex", "f:a.tex"], ["f:c.tex"]]);
  });

  it("removes a group when its last tab closes, back to one strip", async () => {
    await splitRight();
    render(<Editor />);
    expect(strips()).toHaveLength(2);

    fireEvent.click(within(tab("f:c.tex")).getByRole("button", { name: en.shell.closeFile.replace("{{name}}", "c.tex") }));

    expect(strips()).toHaveLength(1);
    expect(shape()).toEqual([["f:a.tex", "f:b.tex"]]);
    expect(document.querySelector("[data-group-frame]")).toBeNull();
  });

  it("splits right and down from a tab's menu when its group has another tab", async () => {
    render(<Editor />);

    fireEvent.contextMenu(tab("f:b.tex"));
    fireEvent.click(await screen.findByTestId("editor-tab-split-right"));
    await waitFor(() => expect(shape()).toEqual([["f:a.tex", "f:c.tex"], ["f:b.tex"]]));
    expect(direction()).toBe("row");
    row(focused());

    fireEvent.contextMenu(tab("f:b.tex"));
    await screen.findByTestId("editor-tab-menu-close");
    expect(screen.queryByTestId("editor-tab-split-right")).toBeNull();
    expect(screen.queryByTestId("editor-tab-split-down")).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    fireEvent.contextMenu(tab("f:c.tex"));
    fireEvent.click(await screen.findByTestId("editor-tab-split-down"));
    await waitFor(() => expect(shape()).toEqual([["f:a.tex"], ["f:c.tex"], ["f:b.tex"]]));
    expect(useFilesStore.getState().activePath).toBe("c.tex");
  });

  it("greys out a split without room and says why, and still splits the other way", async () => {
    boxes = { "strip:g1": { left: 0, top: 0, width: 500, height: 36 }, "body:g1": { left: 0, top: 36, width: 500, height: 664 } };
    render(<Editor />);

    fireEvent.contextMenu(tab("f:b.tex"));
    const right = await screen.findByTestId("editor-tab-split-right");
    expect(right).toHaveAttribute("aria-disabled", "true");
    expect(right).toHaveTextContent(en.shell.splitRight);
    expect(right).toHaveTextContent(enCommon.paneSplit.needsWidth);
    expect(screen.getByTestId("editor-tab-split-down")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(right);
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:c.tex"]]);
    fireEvent.click(screen.getByTestId("editor-tab-split-down"));
    await waitFor(() => expect(shape()).toEqual([["f:a.tex", "f:c.tex"], ["f:b.tex"]]));
  });

  it("greys out Split down with its reason when the group is too short", async () => {
    boxes = { "strip:g1": { left: 0, top: 0, width: 1000, height: 36 }, "body:g1": { left: 0, top: 36, width: 1000, height: 300 } };
    render(<Editor />);

    fireEvent.contextMenu(tab("f:b.tex"));
    const down = await screen.findByTestId("editor-tab-split-down");
    expect(down).toHaveAttribute("aria-disabled", "true");
    expect(down).toHaveTextContent(enCommon.paneSplit.needsHeight);
    expect(screen.getByTestId("editor-tab-split-right")).not.toHaveAttribute("aria-disabled");
  });

  it("shows another group's file in its own editor, and focuses that group when clicked", async () => {
    const right = await splitRight();
    render(<Editor />);

    const main = document.querySelector<HTMLElement>("[data-editor-main]");
    expect(main?.style.left).toBe("501px");
    const other = document.querySelector<HTMLElement>(`[data-editor-group="${FIRST_GROUP}"]`);
    expect(other?.style.width).toBe("500px");
    expect(within(other as HTMLElement).getByTestId("passive-editor")).toHaveAttribute("data-path", "a.tex");
    expect(document.querySelector(`[data-editor-group="${right}"]`)).toBeNull();

    fireEvent.pointerDown(other as HTMLElement);

    expect(focused()).toBe(FIRST_GROUP);
    expect(useFilesStore.getState().activePath).toBe("a.tex");
    expect(main?.style.left).toBe("0px");
    expect(document.querySelector(`[data-editor-group="${right}"] [data-testid="passive-editor"]`)).toHaveAttribute("data-path", "c.tex");
  });

  describe("a press in another group's editor", () => {
    const settle = () => act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

    async function otherEditor() {
      await splitRight();
      const right = focused();
      render(<Editor />);
      const part = (selector: string) =>
        document.querySelector<HTMLElement>(`[data-editor-group="${FIRST_GROUP}"] ${selector}`) as HTMLElement;
      return { right, part };
    }

    it.each(["pointerup", "pointercancel", "dragend"])("reaches that editor before its group takes the focus, which waits for %s", async (release) => {
      const { right, part } = await otherEditor();

      fireEvent.pointerDown(part(".cm-content"), { button: 0 });
      act(() => part(".cm-content").focus());
      await settle();
      expect(focused()).toBe(right);
      fireEvent(window, new Event(release));
      expect(focused()).toBe(right);
      await settle();
      expect(focused()).toBe(FIRST_GROUP);
    });

    it.each([
      ["the current block's line jump", ".cm-railLine"],
      ["a fold arrow fold", ".cm-foldGutter"],
    ])("lets a click on %s first", async (_name, control) => {
      const { right, part } = await otherEditor();

      fireEvent.pointerDown(part(control), { button: 0 });
      fireEvent(window, new Event("pointerup"));
      expect(focused()).toBe(right);
      await settle();
      expect(focused()).toBe(FIRST_GROUP);
    });

    it("leaves the focus alone when the press moves none into that editor", async () => {
      const { right, part } = await otherEditor();

      fireEvent.pointerDown(part(".cm-content"), { button: 0 });
      fireEvent(window, new Event("pointerup"));
      await settle();
      expect(focused()).toBe(right);
    });

    it("cancels a pending focus switch when the group unmounts", async () => {
      const right = await splitRight();
      const { unmount } = render(<Editor />);
      const group = document.querySelector<HTMLElement>(`[data-editor-group="${FIRST_GROUP}"]`) as HTMLElement;
      const rail = group.querySelector<HTMLElement>(".cm-railLine") as HTMLElement;

      fireEvent.pointerDown(rail, { button: 0 });
      fireEvent(window, new Event("pointerup"));
      unmount();
      await settle();
      expect(focused()).toBe(right);
    });

    it.each([
      [".cm-gutters", 0],
      ["[data-testid=breadcrumbs]", 0],
      [".cm-foldGutter", 2],
    ])("focuses the group at once when it is on %s with button %i", async (selector, button) => {
      const { part } = await otherEditor();

      fireEvent.pointerDown(part(selector), { button });
      expect(focused()).toBe(FIRST_GROUP);
    });

    it.each([
      ["the keyboard", null],
      ["a right click", { button: 2 }],
      ["a Control click, which opens the menu on a Mac", { button: 0, ctrlKey: true }],
    ])("focuses the group at once when the focus comes from %s", async (_name, press) => {
      const { part } = await otherEditor();

      if (press) fireEvent.pointerDown(part(".cm-content"), press);
      act(() => part(".cm-content").focus());
      expect(focused()).toBe(FIRST_GROUP);
    });
  });

  it("keeps the toolbar and breadcrumbs of a group that loses focus, so nothing moves", async () => {
    await splitRight();
    render(<Editor />);

    const other = document.querySelector<HTMLElement>(`[data-editor-group="${FIRST_GROUP}"]`) as HTMLElement;
    expect(within(other).getByTestId("latex-toolbar").closest("[inert]")).not.toBeNull();
    expect(within(other).getByTestId("breadcrumbs")).toHaveAttribute("data-path", "a.tex");
    const main = document.querySelector<HTMLElement>("[data-editor-main]") as HTMLElement;
    expect(within(main).getByTestId("latex-toolbar")).toBeInTheDocument();
  });

  it("opens a file that is already open in another group there, and new files in the focused group", async () => {
    const right = await splitRight();
    render(<Editor />);

    act(() => useFilesStore.getState().setActive("a.tex"));
    expect(focused()).toBe(FIRST_GROUP);

    useFilesStore.setState((s) => ({ files: { ...s.files, "d.tex": { content: "d\n", dirty: false } } }));
    await act(async () => {
      await useFilesStore.getState().openFile("d.tex");
    });
    expect(shape()).toEqual([["f:a.tex", "f:b.tex", "f:d.tex"], ["f:c.tex"]]);
    expect(focused()).toBe(FIRST_GROUP);
    expect(right).not.toBe(FIRST_GROUP);
  });
});
