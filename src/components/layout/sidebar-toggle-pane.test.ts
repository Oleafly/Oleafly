// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PANE_LAYOUT,
  type PaneId,
  type PaneNode,
  type PaneShown,
  type PaneSplit,
  usePaneLayoutStore,
} from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";
import { sidebarTogglePane, useSidebarTogglePane } from "./sidebar-toggle-pane";

const SIDEBAR = { pane: "sidebar" } as const;
const EDITOR = { pane: "editor" } as const;
const PDF = { pane: "pdf" } as const;
const ASSISTANT = { pane: "assistant" } as const;
const TERMINAL = { pane: "terminal" } as const;

function only(...panes: readonly PaneId[]): PaneShown {
  const shows = (pane: PaneId) => panes.includes(pane);
  return { sidebar: shows("sidebar"), editor: shows("editor"), pdf: shows("pdf"), terminal: shows("terminal"), assistant: shows("assistant") };
}

function split(direction: "row" | "column", children: readonly PaneNode[], sizes = children.map(() => 100 / children.length)): PaneSplit {
  return { id: `${direction}-${children.length}`, direction, children, sizes };
}

const row = (...children: readonly PaneNode[]) => split("row", children);
const column = (...children: readonly PaneNode[]) => split("column", children);

describe("sidebarTogglePane", () => {
  it("names the one pane next to the sidebar in every view of the default layout", () => {
    const views: [PaneId[], PaneId | null][] = [
      [["sidebar", "editor", "pdf", "assistant", "terminal"], "editor"],
      [["sidebar", "editor", "assistant"], "editor"],
      [["sidebar", "pdf", "assistant"], "pdf"],
      [["sidebar", "pdf"], "pdf"],
      [["sidebar", "assistant"], "assistant"],
      [["sidebar", "terminal"], null],
      [["sidebar"], null],
    ];
    for (const [panes, expected] of views) expect(sidebarTogglePane(DEFAULT_PANE_LAYOUT, only(...panes))).toBe(expected);
  });

  it("keeps the same pane while the sidebar is closed, so the button that reopens it stays put", () => {
    expect(sidebarTogglePane(DEFAULT_PANE_LAYOUT, only("pdf", "assistant"))).toBe("pdf");
    expect(sidebarTogglePane(DEFAULT_PANE_LAYOUT, only("assistant"))).toBe("assistant");
  });

  it("gives it to the assistant only when the assistant itself sits next to the sidebar", () => {
    const shown = only("sidebar", "pdf", "assistant");
    expect(sidebarTogglePane(row(SIDEBAR, ASSISTANT, row(EDITOR, PDF)), shown)).toBe("assistant");
    expect(sidebarTogglePane(row(row(SIDEBAR, row(EDITOR, PDF)), ASSISTANT), shown)).toBe("pdf");
    expect(sidebarTogglePane(row(SIDEBAR, row(PDF, ASSISTANT)), shown)).toBe("pdf");
    expect(sidebarTogglePane(row(SIDEBAR, ASSISTANT, EDITOR), only("sidebar", "editor", "assistant"))).toBe("assistant");
  });

  it("picks the highest pane that touches the sidebar, and skips the terminal", () => {
    const all = only("sidebar", "editor", "pdf", "assistant", "terminal");
    expect(sidebarTogglePane(row(SIDEBAR, column(PDF, ASSISTANT), EDITOR), all)).toBe("pdf");
    expect(sidebarTogglePane(row(SIDEBAR, column(TERMINAL, ASSISTANT), EDITOR), all)).toBe("assistant");
    const low = row(split("column", [TERMINAL, SIDEBAR], [60, 40]), split("column", [PDF, ASSISTANT], [50, 50]), EDITOR);
    expect(sidebarTogglePane(low, all)).toBe("assistant");
  });

  it("falls back to the pane on the left when the sidebar is at the right edge", () => {
    expect(sidebarTogglePane(row(row(EDITOR, PDF), ASSISTANT, SIDEBAR), only("sidebar", "editor", "pdf", "assistant"))).toBe("assistant");
    expect(sidebarTogglePane(row(ASSISTANT, SIDEBAR, EDITOR), only("sidebar", "editor", "assistant"))).toBe("editor");
  });

  it("names none when no pane touches the sidebar's side", () => {
    expect(sidebarTogglePane(column(SIDEBAR, ASSISTANT), only("sidebar", "assistant"))).toBeNull();
    expect(sidebarTogglePane(row(ASSISTANT, EDITOR), only("assistant", "editor"))).toBeNull();
  });
});

describe("useSidebarTogglePane", () => {
  beforeEach(() => {
    usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
    useSettingsStore.setState({
      chatFloating: false,
      assistantOpen: true,
      workspaceHidden: true,
      viewMode: "split",
      showTree: true,
      terminalOpen: false,
    });
  });

  it("follows the view and the layout, and leaves the button to the title bar while the assistant floats", () => {
    const { result } = renderHook(() => useSidebarTogglePane());
    expect(result.current).toBe("assistant");

    act(() => useSettingsStore.setState({ chatFloating: true }));
    expect(result.current).toBeNull();

    act(() => useSettingsStore.setState({ chatFloating: false, workspaceHidden: false, viewMode: "pdf" }));
    expect(result.current).toBe("pdf");

    act(() => usePaneLayoutStore.getState().move("assistant", { kind: "pane", pane: "sidebar", side: "right" }));
    expect(result.current).toBe("assistant");
  });
});
