// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { selectActiveAgentTabId, selectAgentTabs, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { AgentTabsBar } from "@/components/ai/tabs/AgentTabsBar";
import { DEFAULT_PANE_LAYOUT, usePaneLayoutStore, type PaneId } from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";
import { EditorTabRow } from "@/components/editor/EditorTabStrip";
import { PaneReorderProvider } from "./pane-reorder";
import { SidebarCollapseToggle } from "./WorkspaceControls";

function TabsBar() {
  const tabs = useAgentTabs(selectAgentTabs("paper"));
  const activeId = useAgentTabs(selectActiveAgentTabId("paper"));
  return <AgentTabsBar projectId="paper" tabs={tabs} activeId={activeId} sidebarToggle={false} />;
}

function InWorkspace({ visible }: Readonly<{ visible: readonly PaneId[] }>) {
  const rootRef = useRef<HTMLDivElement>(null);
  return (
    <PaneReorderProvider rootRef={rootRef} visiblePanes={visible}>
      <div ref={rootRef}>
        <div id="assistant" data-panel="">
          <TabsBar />
        </div>
      </div>
    </PaneReorderProvider>
  );
}

beforeEach(() => {
  usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
  useSettingsStore.setState({ showTree: true, assistantOpen: true });
});

afterEach(() => {
  usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
});

describe("controls that point at a pane's side", () => {
  it("draws the sidebar toggle on the side the sidebar sits", () => {
    render(<SidebarCollapseToggle />);
    const toggle = () => screen.getByRole("button");
    expect(toggle().querySelector("svg.lucide-panel-left-close")).not.toBeNull();
    act(() => usePaneLayoutStore.getState().move("sidebar", { kind: "pane", pane: "assistant", side: "right" }));
    expect(toggle().querySelector("svg.lucide-panel-right-close")).not.toBeNull();
    act(() => useSettingsStore.setState({ showTree: false }));
    expect(toggle().querySelector("svg.lucide-panel-right")).not.toBeNull();
    act(() => usePaneLayoutStore.getState().reset());
    expect(toggle().querySelector("svg.lucide-panel-left")).not.toBeNull();
  });
});

describe("the editor's sidebar toggle", () => {
  it("shows only while the editor itself sits next to the sidebar", () => {
    useSettingsStore.setState({ viewMode: "split", workspaceHidden: false, chatFloating: false });
    render(
      <EditorTabRow toggle actions={null}>
        {null}
      </EditorTabRow>,
    );
    expect(screen.getByRole("button")).toBeInTheDocument();
    act(() => usePaneLayoutStore.getState().move("assistant", { kind: "pane", pane: "sidebar", side: "right" }));
    expect(screen.queryByRole("button")).toBeNull();
    act(() => useSettingsStore.setState({ assistantOpen: false }));
    expect(screen.getByRole("button")).toBeInTheDocument();
  });
});

describe("assistant tab bar as a pane bar", () => {
  it("can be grabbed inside the workspace and is plain elsewhere", () => {
    localStorage.clear();
    useAgentTabs.setState({ layouts: {} });
    const view = render(<InWorkspace visible={["editor", "assistant"]} />);
    expect(screen.getByTestId("agent-tabs-bar")).toHaveAttribute("data-pane-bar", "");
    view.unmount();
    render(<TabsBar />);
    expect(screen.getByTestId("agent-tabs-bar")).not.toHaveAttribute("data-pane-bar");
  });
});
