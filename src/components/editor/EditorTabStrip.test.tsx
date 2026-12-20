// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { installContextMenuKey } from "@/lib/context-menu-key";
import { showInFileManagerLabel } from "@/lib/file-manager-label";
import { useDiffStore } from "@/store/diff";
import { useFilesStore } from "@/store/files";
import { useLinkedTabsStore } from "@/store/linked-tabs";
import { CloseAssistantTabsButton, EditorTabStrip } from "./EditorTabStrip";
import { layOutStrip } from "@/lib/test-scroll-geometry";

const copyFileReference = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/features/file-links", () => ({ copyFileReference }));

const shell = en.shell;
const CLEAN = { content: "x\n", dirty: false };
const STRIP_NAMES = ["intro.tex", "refs.bib", "methods.tex", "results.tex"];

function seed(assistantTabs: string[] = []) {
  useFilesStore.setState({
    projectId: "project",
    files: { "intro.tex": CLEAN, "methods.tex": CLEAN, "results.tex": CLEAN },
    openTabs: ["intro.tex", "methods.tex", "results.tex"],
    tabOrder: { "intro.tex": 1, "methods.tex": 3, "results.tex": 4 },
    assistantTabs,
    activePath: "intro.tex",
    changedOnDisk: [],
  });
  useDiffStore.setState({
    diffs: [{ path: "refs.bib", side: "staged", order: 2 }],
    activeKey: null,
  });
}

function renderStrip() {
  return render(
    <>
      <EditorTabStrip diffFocused={false} />
      <CloseAssistantTabsButton />
    </>,
  );
}

function tabRow(name: string): HTMLElement {
  const row = screen.getByText(name).parentElement;
  if (!row) throw new Error(`no tab row for ${name}`);
  return row;
}

function visibleTabs(): string[] {
  return STRIP_NAMES.filter((name) => screen.queryByText(name) !== null);
}

async function openMenu(name: string) {
  fireEvent.contextMenu(screen.getByText(name));
  await screen.findByTestId("editor-tab-menu-close");
  return screen.getByTestId("editor-tab-menu");
}

function middleClick(element: HTMLElement) {
  return fireEvent(
    element,
    new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
  );
}

function box(left: number, width: number): DOMRect {
  return { left, top: 0, width, height: 28, right: left + width, bottom: 28, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
}

function stripKeys(): string[] {
  return [...document.querySelectorAll("[data-reorder-item]")].map((row) => row.getAttribute("data-reorder-item") ?? "");
}

beforeEach(() => seed());

describe("editor tab menu", () => {
  it("offers every close action on right click", async () => {
    renderStrip();

    const menu = await openMenu("methods.tex");

    for (const label of [
      "Close",
      shell.closeOthers,
      shell.closeLeft,
      shell.closeRight,
      shell.closeAll,
      shell.closeAssistantTabs,
    ]) {
      expect(within(menu).getByRole("menuitem", { name: label })).toBeInTheDocument();
    }
  });

  it("copies a file tab's path and offers no path for a diff tab", async () => {
    renderStrip();
    const files = enWorkspace.files;

    const menu = await openMenu("methods.tex");
    expect(within(menu).getByRole("menuitem", { name: showInFileManagerLabel() })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: files.copyRelativePath }));
    await waitFor(() => expect(copyFileReference).toHaveBeenCalledWith("methods.tex", "relativePath"));
    await waitFor(() => expect(screen.queryByTestId("editor-tab-menu")).not.toBeInTheDocument());

    const diffMenu = await openMenu("refs.bib");
    expect(within(diffMenu).queryByRole("menuitem", { name: files.copyPath })).not.toBeInTheDocument();
  });

  it("opens the same menu from the keyboard", () => {
    const uninstall = installContextMenuKey(window);
    try {
      renderStrip();
      const tab = screen.getByText("methods.tex").closest("button") as HTMLButtonElement;
      tab.focus();

      fireEvent.keyDown(tab, { key: "F10", shiftKey: true });

      expect(screen.getByTestId("editor-tab-menu")).toBeInTheDocument();
    } finally {
      uninstall();
    }
  });

  it("closes the other tabs, files and diffs alike, and keeps the clicked one", async () => {
    renderStrip();

    await openMenu("methods.tex");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close-others"));

    expect(visibleTabs()).toEqual(["methods.tex"]);
    expect(useFilesStore.getState()).toMatchObject({
      openTabs: ["methods.tex"],
      activePath: "methods.tex",
    });
    expect(useDiffStore.getState().diffs).toEqual([]);
  });

  it("closes to the left and to the right in the order the strip shows", async () => {
    const { unmount } = renderStrip();
    await openMenu("methods.tex");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close-left"));
    expect(visibleTabs()).toEqual(["methods.tex", "results.tex"]);
    unmount();

    seed();
    renderStrip();
    await openMenu("refs.bib");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close-right"));
    expect(visibleTabs()).toEqual(["intro.tex", "refs.bib"]);
  });

  it("closes one diff tab or every tab from a diff tab's menu", async () => {
    const { unmount } = renderStrip();
    await openMenu("refs.bib");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close"));
    expect(visibleTabs()).toEqual(["intro.tex", "methods.tex", "results.tex"]);
    unmount();

    seed();
    renderStrip();
    await openMenu("refs.bib");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close-all"));
    expect(visibleTabs()).toEqual([]);
  });

  it("disables the close actions that have nothing to close", async () => {
    renderStrip();

    await openMenu("intro.tex");

    expect(screen.getByTestId("editor-tab-menu-close-left")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("editor-tab-menu-close-assistant")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    for (const testId of [
      "editor-tab-menu-close",
      "editor-tab-menu-close-others",
      "editor-tab-menu-close-right",
      "editor-tab-menu-close-all",
    ]) {
      expect(screen.getByTestId(testId)).not.toHaveAttribute("aria-disabled");
    }
  });

  it("closes the files the assistant opened from any tab's menu", async () => {
    seed(["methods.tex", "results.tex"]);
    renderStrip();

    await openMenu("intro.tex");
    fireEvent.click(screen.getByTestId("editor-tab-menu-close-assistant"));

    expect(visibleTabs()).toEqual(["intro.tex", "refs.bib"]);
    expect(useFilesStore.getState().assistantTabs).toEqual([]);
  });
});

describe("linked folder tabs in the strip", () => {
  beforeEach(() => {
    useLinkedTabsStore.setState({
      tabs: [
        { id: "r1/data/survey.csv", projectId: "project", rootId: "r1", relativePath: "data/survey.csv", order: 5 },
        { id: "r1/other.md", projectId: "elsewhere", rootId: "r1", relativePath: "other.md", order: 6 },
      ],
      active: null,
    });
  });

  afterEach(() => useLinkedTabsStore.setState({ tabs: [], active: null }));

  it("shows this project's linked tab by its file name, brings it forward, and closes it", () => {
    renderStrip();
    expect(screen.queryByText("other.md")).toBeNull();
    fireEvent.click(screen.getByText("survey.csv"));
    expect(useLinkedTabsStore.getState().active).toBe("r1/data/survey.csv");
    expect(stripKeys().at(-1)).toBe("l:r1/data/survey.csv");
    expect(document.querySelector("[data-active-tab]")).toHaveTextContent("survey.csv");
    fireEvent.click(screen.getByRole("button", { name: shell.closeFile.replace("{{name}}", "survey.csv") }));
    expect(useLinkedTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(["r1/other.md"]);
  });
});

describe("reordering editor tabs", () => {
  it("drags a tab between two others without activating it", () => {
    renderStrip();
    const rows = STRIP_NAMES.map(tabRow);
    rows.forEach((row, index) => {
      row.getBoundingClientRect = () => box(index * 100, 90);
    });
    const strip = rows[0].parentElement as HTMLElement;
    strip.getBoundingClientRect = () => box(0, 400);

    fireEvent.pointerDown(screen.getByText("results.tex"), { button: 0, clientX: 310, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 120, clientY: 10 });
    expect(strip.querySelector("[data-reorder-drop]")).toHaveAttribute("data-reorder-drop", "1");
    fireEvent.pointerUp(window);
    fireEvent.click(screen.getByText("results.tex"));

    expect(stripKeys()).toEqual(["f:intro.tex", "f:results.tex", "d:staged:refs.bib", "f:methods.tex"]);
    expect(useFilesStore.getState().activePath).toBe("intro.tex");
  });

  it("moves the focused tab with Alt and the arrow keys", () => {
    renderStrip();
    const methods = screen.getByText("methods.tex");
    methods.focus();

    fireEvent.keyDown(methods, { key: "ArrowLeft", altKey: true });
    fireEvent.keyDown(screen.getByText("methods.tex"), { key: "ArrowLeft", altKey: true });

    expect(stripKeys()).toEqual(["f:methods.tex", "f:intro.tex", "d:staged:refs.bib", "f:results.tex"]);
    expect(screen.getByText("methods.tex")).toHaveFocus();
  });
});

describe("a strip with more tabs than fit", () => {
  async function settle() {
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("scrolls the strip to the open tab when it opens or another tab is picked", async () => {
    renderStrip();
    const strip = tabRow("intro.tex").parentElement as HTMLElement;
    const rows = () => [...strip.children].filter((row) => row.textContent !== "");
    const restore = layOutStrip(strip, rows, { itemWidth: 150, viewWidth: 200 });
    try {
      act(() => useFilesStore.setState({ activePath: "results.tex" }));
      await settle();
      expect(tabRow("results.tex")).toHaveAttribute("data-active-tab");
      expect(tabRow("intro.tex")).not.toHaveAttribute("data-active-tab");
      expect(strip.scrollLeft).toBe((rows().indexOf(tabRow("results.tex")) + 1) * 150 - 200);

      act(() =>
        useFilesStore.setState((state) => ({
          openTabs: [...state.openTabs, "appendix.tex"],
          tabOrder: { ...state.tabOrder, "appendix.tex": 5 },
          activePath: "appendix.tex",
        })),
      );
      await settle();
      expect(strip.scrollLeft).toBe((rows().indexOf(tabRow("appendix.tex")) + 1) * 150 - 200);

      act(() => useFilesStore.setState({ activePath: "intro.tex" }));
      await settle();
      expect(strip.scrollLeft).toBe(0);
    } finally {
      restore();
    }
  });

  it("fades the edge past which tabs are hidden instead of cutting a name off", () => {
    renderStrip();
    const strip = tabRow("intro.tex").parentElement as HTMLElement;
    Object.defineProperty(strip, "scrollWidth", { configurable: true, value: 900 });
    Object.defineProperty(strip, "clientWidth", { configurable: true, value: 300 });
    fireEvent.scroll(strip);
    expect(strip).toHaveAttribute("data-overflow-end");
    expect(strip).not.toHaveAttribute("data-overflow-start");
    expect(strip).toHaveClass("sideways-fade");
  });
});

describe("middle click on an editor tab", () => {
  it("closes the tab and stops the middle button from starting autoscroll", () => {
    renderStrip();
    const row = tabRow("results.tex");

    expect(fireEvent.mouseDown(row, { button: 1 })).toBe(false);
    expect(fireEvent.mouseDown(row, { button: 0 })).toBe(true);
    expect(middleClick(row)).toBe(false);

    expect(visibleTabs()).toEqual(["intro.tex", "refs.bib", "methods.tex"]);
  });

  it("closes a diff tab too", () => {
    renderStrip();

    middleClick(tabRow("refs.bib"));

    expect(useDiffStore.getState().diffs).toEqual([]);
    expect(visibleTabs()).toEqual(["intro.tex", "methods.tex", "results.tex"]);
  });
});

describe("tabs the assistant opened", () => {
  it("marks only the assistant's tabs, with a label screen readers announce", () => {
    seed(["methods.tex"]);
    renderStrip();

    expect(screen.getAllByTestId("editor-tab-assistant-mark")).toHaveLength(1);
    expect(within(tabRow("methods.tex")).getByText(shell.assistantTab)).toBeInTheDocument();
    expect(within(tabRow("intro.tex")).queryByText(shell.assistantTab)).toBeNull();
  });

  it("shows no close button while the assistant has no tabs open", () => {
    renderStrip();

    expect(screen.queryByTestId("editor-close-assistant-tabs")).toBeNull();
  });

  it("closes every assistant tab in one click and names how many", () => {
    seed(["methods.tex", "results.tex"]);
    renderStrip();

    const button = screen.getByLabelText(
      shell.closeAssistantTabsCount_other.replace("{{count}}", "2"),
    );
    expect(button).toHaveTextContent("2");
    fireEvent.click(button);

    expect(visibleTabs()).toEqual(["intro.tex", "refs.bib"]);
    expect(screen.queryByTestId("editor-close-assistant-tabs")).toBeNull();
  });

  it("names a single assistant tab without a count", () => {
    seed(["results.tex"]);
    renderStrip();

    expect(screen.getByLabelText(shell.closeAssistantTabsCount_one)).toBeInTheDocument();
  });
});
