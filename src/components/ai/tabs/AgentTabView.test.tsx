// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useAgentTabFrame } from "./agent-tab-frame";
import { type AgentTab, selectAgentTabs, useAgentTabs } from "./agent-tabs";
import { AgentTabView, SPLIT_MIN_REM } from "./AgentTabView";

vi.mock("./AgentTabContent", () => ({
  AgentTabContent: ({ tab, visible }: { tab: AgentTab; visible: boolean }) => {
    const frame = useAgentTabFrame();
    return (
      <div
        data-testid="chat"
        data-tab={tab.id}
        data-visible={String(visible)}
        data-frame={frame ? `${frame.tabId}:${frame.shown}` : "none"}
      />
    );
  },
}));
const changes = vi.hoisted(() => ({ value: true }));

vi.mock("./use-tab-changes", () => ({ useTabHasChanges: () => changes.value }));
vi.mock("./AgentTabDiff", () => ({
  AgentTabDiff: ({ tab }: { tab: AgentTab }) => <div data-testid="diff" data-tab={tab.id} />,
}));

const PROJECT = "paper";

function areaWidth(pixels: number) {
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-agent-tab-area")) return { width: pixels, height: 600, top: 0, left: 0 } as DOMRect;
    return original.call(this);
  });
}

function View({ shown = true }: Readonly<{ shown?: boolean }>) {
  const [tab] = useAgentTabs(selectAgentTabs(PROJECT));
  return <AgentTabView tab={tab} shown={shown} />;
}

function tab(): AgentTab {
  return useAgentTabs.getState().tabs(PROJECT)[0];
}

function panel(testId: string): HTMLElement {
  return screen.getByTestId(testId).closest("[data-agent-tab-view]") as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
  changes.value = true;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentTabView", () => {
  it("switches between the chat and its diff with a segmented control, keeping both mounted once shown", async () => {
    render(<View />);

    const switcher = screen.getByRole("radiogroup", { name: enAi.tabs.view.label });
    expect(switcher).toHaveClass("bg-muted");
    const chat = screen.getByRole("radio", { name: enAi.tabs.view.chat });
    expect(chat).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "true");
    expect(screen.queryByTestId("diff")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));
    expect(tab().view).toBe("diff");
    await screen.findByTestId("diff");
    expect(panel("diff")).not.toHaveAttribute("aria-hidden");
    expect(panel("chat")).toHaveAttribute("aria-hidden", "true");
    expect(panel("chat")).toHaveAttribute("inert");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "false");

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.chat }));
    expect(tab().view).toBe("chat");
    expect(screen.getByTestId("diff")).toBeInTheDocument();
    expect(panel("diff")).toHaveAttribute("aria-hidden", "true");
  });

  it("tells the chat whether its tab is on screen", () => {
    const { rerender } = render(<View shown={false} />);
    const id = tab().id;
    expect(screen.getByTestId("chat")).toHaveAttribute("data-frame", `${id}:false`);
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "false");

    rerender(<View shown />);
    expect(screen.getByTestId("chat")).toHaveAttribute("data-frame", `${id}:true`);
  });

  it("offers Chat, Diff and Both, each with an icon and its label", () => {
    render(<View />);

    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([enAi.tabs.view.chat, enAi.tabs.view.diff, enAi.tabs.view.both]);
    expect(radios[0].querySelector("svg.lucide-bot-message-square")).not.toBeNull();
    expect(radios[1].querySelector("svg.lucide-file-diff")).not.toBeNull();
    expect(radios[2].querySelector("svg.lucide-columns-2")).not.toBeNull();
    expect(screen.queryByRole("button", { name: /side by side/i })).toBeNull();
  });

  it("shows the chat and its diff side by side when Both is chosen in a wide pane", async () => {
    areaWidth(SPLIT_MIN_REM * 16);
    render(<View />);
    const both = screen.getByRole("radio", { name: enAi.tabs.view.both });
    expect(both).not.toHaveAttribute("aria-disabled");
    expect(both).toHaveAttribute("aria-checked", "false");

    fireEvent.click(both);

    expect(tab().split).toBe(true);
    expect(both).toHaveAttribute("aria-checked", "true");
    await screen.findByTestId("diff");
    const area = document.querySelector("[data-agent-tab-area]");
    expect(area).toHaveAttribute("data-split");
    expect(area).toHaveClass("grid", "grid-cols-2");
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");
    expect(panel("diff")).not.toHaveAttribute("aria-hidden");
    expect(panel("diff")).toHaveClass("border-l");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.diff })).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));
    expect(tab()).toMatchObject({ view: "diff", split: false });
    expect(panel("chat")).toHaveAttribute("aria-hidden", "true");

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.chat }));
    expect(tab()).toMatchObject({ view: "chat", split: false });
  });

  it("turns Both off while the pane is narrow, shows the saved view and says why", async () => {
    areaWidth(SPLIT_MIN_REM * 16 - 1);
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { split: true, view: "chat" });
    render(<View />);

    const both = screen.getByRole("radio", { name: enAi.tabs.view.both });
    expect(both).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
    expect(document.querySelector("[data-agent-tab-area]")).not.toHaveAttribute("data-split");
    expect(screen.queryByTestId("diff")).toBeNull();

    fireEvent.click(both);
    expect(tab().split).toBe(true);
    expect(screen.queryByTestId("diff")).toBeNull();

    fireEvent.mouseEnter(both.parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(enAi.tabs.sideBySideNarrow);
  });

  it("turns Diff and Both off while the chat has no changes and falls back to Chat", async () => {
    areaWidth(SPLIT_MIN_REM * 16);
    changes.value = false;
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { view: "diff", split: true });
    render(<View />);

    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.diff })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.both })).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByTestId("diff")).toBeNull();
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));
    expect(tab()).toMatchObject({ view: "diff", split: true });

    fireEvent.mouseEnter(screen.getByRole("radio", { name: enAi.tabs.view.diff }).parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(enAi.tabs.view.noChanges);
  });

  it("gives Both the no changes reason, not the narrow one, when the chat has no changes", async () => {
    areaWidth(SPLIT_MIN_REM * 16 - 1);
    changes.value = false;
    render(<View />);

    fireEvent.mouseEnter(screen.getByRole("radio", { name: enAi.tabs.view.both }).parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(enAi.tabs.view.noChanges);
  });

  it("comes back to the saved Diff view once the changes arrive", () => {
    changes.value = false;
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { view: "diff" });
    const view = render(<View />);
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");

    changes.value = true;
    view.rerender(<View />);

    expect(screen.getByRole("radio", { name: enAi.tabs.view.diff })).toHaveAttribute("aria-checked", "true");
  });

  it("moves between the enabled options with the arrow keys, skipping a turned off one", () => {
    areaWidth(SPLIT_MIN_REM * 16 - 1);
    render(<View />);
    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));

    fireEvent.keyDown(screen.getByRole("radio", { name: enAi.tabs.view.diff }), { key: "ArrowRight" });

    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveFocus();
  });
});
