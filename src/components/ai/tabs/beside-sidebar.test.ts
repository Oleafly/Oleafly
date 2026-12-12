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
import { assistantBesideSidebar, useAssistantBesideSidebar } from "./beside-sidebar";

const ALL: PaneShown = { sidebar: true, editor: true, pdf: true, terminal: true, assistant: true };

function shown(hidden: readonly PaneId[]): PaneShown {
  return { ...ALL, ...Object.fromEntries(hidden.map((pane) => [pane, false])) };
}

function row(id: string, children: readonly PaneNode[]): PaneSplit {
  return { id, direction: "row", children, sizes: children.map(() => 100 / children.length) };
}

function column(id: string, children: readonly PaneNode[]): PaneSplit {
  return { id, direction: "column", children, sizes: children.map(() => 100 / children.length) };
}

const DOCUMENT = row("document", [{ pane: "editor" }, { pane: "pdf" }]);

describe("assistantBesideSidebar", () => {
  it("is on in the assistant-only view, with the sidebar shown or closed", () => {
    expect(assistantBesideSidebar(DEFAULT_PANE_LAYOUT, shown(["editor", "pdf"]))).toBe(true);
    expect(assistantBesideSidebar(DEFAULT_PANE_LAYOUT, shown(["editor", "pdf", "sidebar"]))).toBe(true);
  });

  it("is off when the editor shows, since its own bar has the toggle, or a pane sits in between", () => {
    expect(assistantBesideSidebar(DEFAULT_PANE_LAYOUT, ALL)).toBe(false);
    expect(assistantBesideSidebar(DEFAULT_PANE_LAYOUT, shown(["editor"]))).toBe(false);
    expect(assistantBesideSidebar(DEFAULT_PANE_LAYOUT, shown(["editor", "pdf", "assistant"]))).toBe(false);
  });

  it("follows the assistant to the sidebar's side, nested in a column or a row", () => {
    const left = column("vertical", [row("band", [{ pane: "sidebar" }, { pane: "assistant" }, DOCUMENT]), { pane: "terminal" }]);
    expect(assistantBesideSidebar(left, shown(["editor"]))).toBe(true);

    const stacked = column("vertical", [row("band", [{ pane: "sidebar" }, column("stack", [DOCUMENT, { pane: "assistant" }])]), { pane: "terminal" }]);
    expect(assistantBesideSidebar(stacked, shown(["editor", "pdf"]))).toBe(true);

    const inner = row("band", [{ pane: "sidebar" }, row("pair", [{ pane: "pdf" }, { pane: "assistant" }])]);
    expect(assistantBesideSidebar(inner, shown(["editor"]))).toBe(false);
    expect(assistantBesideSidebar(inner, shown(["editor", "pdf"]))).toBe(true);

    const mirrored = row("band", [DOCUMENT, { pane: "assistant" }, { pane: "sidebar" }]);
    expect(assistantBesideSidebar(mirrored, shown(["editor", "pdf"]))).toBe(true);
  });

  it("is off when the sidebar and the assistant share no row", () => {
    const apart = column("vertical", [{ pane: "sidebar" }, { pane: "assistant" }]);
    expect(assistantBesideSidebar(apart, shown(["editor", "pdf"]))).toBe(false);
    expect(assistantBesideSidebar(row("band", [{ pane: "assistant" }]), shown(["editor"]))).toBe(false);
  });
});

describe("useAssistantBesideSidebar", () => {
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

  it("reads the layout and leaves the toggle to the title bar while the assistant floats", () => {
    const { result } = renderHook(() => useAssistantBesideSidebar());
    expect(result.current).toBe(true);

    act(() => useSettingsStore.setState({ chatFloating: true }));
    expect(result.current).toBe(false);
  });
});
