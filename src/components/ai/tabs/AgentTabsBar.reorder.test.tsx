// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectActiveAgentTabId, selectAgentTabs, useAgentTabs } from "./agent-tabs";
import { AgentTabsBar } from "./AgentTabsBar";

const reorder = vi.hoisted(() => ({ land: (_next: string[]) => {} }));

vi.mock("@/components/layout/strip-reorder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/layout/strip-reorder")>()),
  useStripReorder: (_order: readonly string[], onReorder: (next: string[]) => void) => {
    reorder.land = onReorder;
    return {
      dragging: null,
      strip: { ref: { current: null }, "data-reorder-strip": "" },
      item: (id: string) => ({ "data-reorder-item": id, onPointerDown: () => {}, onKeyDown: () => {} }),
      indicator: null,
    };
  },
}));

const PROJECT = "paper";

function Bar() {
  const tabs = useAgentTabs(selectAgentTabs(PROJECT));
  const activeId = useAgentTabs(selectActiveAgentTabId(PROJECT));
  return <AgentTabsBar projectId={PROJECT} tabs={tabs} activeId={activeId} sidebarToggle={false} />;
}

function order(): string[] {
  return useAgentTabs.getState().tabs(PROJECT).map((tab) => tab.id);
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
});

describe("dragging agent tabs", () => {
  it("lands a tab dragged across several others where it was dropped", () => {
    const [a] = order();
    const b = useAgentTabs.getState().openTab(PROJECT).id;
    const c = useAgentTabs.getState().openTab(PROJECT).id;
    const d = useAgentTabs.getState().openTab(PROJECT).id;
    render(<Bar />);

    act(() => reorder.land([b, c, a, d]));
    expect(order()).toEqual([b, c, a, d]);

    act(() => reorder.land([d, b, c, a]));
    expect(order()).toEqual([d, b, c, a]);

    act(() => reorder.land([d, b, c, a]));
    expect(order()).toEqual([d, b, c, a]);
  });
});
