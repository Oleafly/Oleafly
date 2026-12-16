// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { useAgentTabFrame } from "./agent-tab-frame";
import { type AgentTab, agentTabStatus, selectAgentTabs, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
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
const WIDE = SPLIT_MIN_REM * 16;
const observers: (() => void)[] = [];

class TestResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe() {
    observers.push(this.callback);
  }
  disconnect() {}
}

let width = WIDE - 1;

function resize(pixels: number) {
  width = pixels;
  act(() => {
    for (const callback of observers) callback();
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

function area(): HTMLElement {
  return document.querySelector("[data-agent-tab-area]") as HTMLElement;
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  changes.value = true;
  width = WIDE - 1;
  observers.length = 0;
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  const original = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-agent-tab-area")) return { width, height: 600, top: 0, left: 0 } as DOMRect;
    return original.call(this);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AgentTabView", () => {
  it("shows no switch and reserves no room while the chat has no changes", () => {
    changes.value = false;
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { view: "diff" });
    render(<View />);

    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(panel("chat").parentElement?.firstElementChild).toBe(panel("chat"));
    expect(panel("chat")).not.toHaveClass("pt-11");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "true");
    expect(screen.queryByTestId("diff")).toBeNull();
  });

  it("floats a centred Agent and Diff switch over a narrow pane, reserves no row for it, and keeps both views mounted once shown", async () => {
    render(<View />);

    const switcher = screen.getByRole("radiogroup", { name: enAi.tabs.view.label });
    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-label"))).toEqual([enAi.tabs.view.chat, enAi.tabs.view.diff]);
    expect(radios.map((radio) => radio.textContent)).toEqual(["", ""]);
    expect(radios[0].querySelector("svg.lucide-bot-message-square")).not.toBeNull();
    expect(radios[1].querySelector("svg.lucide-file-diff")).not.toBeNull();
    expect(switcher).not.toHaveClass("w-full");
    const glass = switcher.parentElement as HTMLElement;
    expect(glass.parentElement).toHaveClass("absolute", "inset-x-0", "top-2", "justify-center", "pointer-events-none");
    expect(glass).toHaveClass("pointer-events-auto", "border", "bg-background/75", "backdrop-blur-2xl", "rounded-full");
    expect(panel("chat")).not.toHaveClass("pt-11");
    expect(panel("chat")).toHaveClass("[--assistant-top-inset:2.75rem]");
    expect(switcher).toHaveClass("bg-transparent", "rounded-full", "h-9", "border-[0.25rem]");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("data-state", "active");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByTestId("diff")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));
    expect(tab().view).toBe("diff");
    await screen.findByTestId("diff");
    expect(panel("diff")).not.toHaveAttribute("aria-hidden");
    expect(panel("diff")).toHaveClass("pt-11");
    expect(panel("chat")).toHaveAttribute("aria-hidden", "true");
    expect(panel("chat")).toHaveAttribute("inert");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "false");
    expect(agentTabStatus(useAgentTabStatus.getState(), tab().id).chatHidden).toBe(true);

    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.chat }));
    expect(tab().view).toBe("chat");
    expect(screen.getByTestId("diff")).toBeInTheDocument();
    expect(panel("diff")).toHaveAttribute("aria-hidden", "true");
    expect(agentTabStatus(useAgentTabStatus.getState(), tab().id).chatHidden).toBe(false);
  });

  it("shows only the chat in a wide pane, opens the diff beside it on demand and closes it with Close", async () => {
    width = WIDE;
    render(<View />);

    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(panel("chat")).not.toHaveClass("pt-11");
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");
    expect(screen.queryByTestId("diff")).toBeNull();

    act(() => useAgentTabs.getState().showDiff(PROJECT, tab().id));
    await screen.findByTestId("diff");
    expect(area()).toHaveAttribute("data-split");
    expect(area()).toHaveClass("grid", "grid-cols-2");
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");
    expect(panel("diff")).not.toHaveAttribute("aria-hidden");
    expect(panel("diff")).toHaveClass("border-l");
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("radiogroup")).toBeNull();

    const close = screen.getByRole("button", { name: enCommon.actions.close });
    expect(close).toHaveTextContent(enCommon.actions.close);
    fireEvent.click(close);
    expect(tab().view).toBe("chat");
    expect(area()).not.toHaveAttribute("data-split");
    expect(panel("diff")).toHaveAttribute("aria-hidden", "true");
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");
  });

  it("turns the side by side diff into the Diff tab when the pane narrows, and back when it widens", async () => {
    width = WIDE;
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { view: "diff" });
    render(<View />);
    await screen.findByTestId("diff");
    expect(area()).toHaveAttribute("data-split");

    resize(WIDE - 1);
    expect(area()).not.toHaveAttribute("data-split");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.diff })).toHaveAttribute("aria-checked", "true");
    expect(panel("chat")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("button", { name: enCommon.actions.close })).toBeNull();

    resize(WIDE);
    expect(area()).toHaveAttribute("data-split");
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(panel("chat")).not.toHaveAttribute("aria-hidden");

    fireEvent.click(screen.getByRole("button", { name: enCommon.actions.close }));
    resize(WIDE - 1);
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
  });

  it("tells the chat whether its tab is on screen", () => {
    const { rerender } = render(<View shown={false} />);
    const id = tab().id;
    expect(screen.getByTestId("chat")).toHaveAttribute("data-frame", `${id}:false`);
    expect(screen.getByTestId("chat")).toHaveAttribute("data-visible", "false");

    rerender(<View shown />);
    expect(screen.getByTestId("chat")).toHaveAttribute("data-frame", `${id}:true`);
  });

  it("comes back to the saved Diff view once the changes arrive", () => {
    changes.value = false;
    useAgentTabs.getState().updateTab(PROJECT, tab().id, { view: "diff" });
    const view = render(<View />);
    expect(screen.queryByRole("radiogroup")).toBeNull();

    changes.value = true;
    view.rerender(<View />);

    expect(screen.getByRole("radio", { name: enAi.tabs.view.diff })).toHaveAttribute("aria-checked", "true");
  });

  it("moves between Chat and Diff with the arrow keys", () => {
    render(<View />);
    fireEvent.click(screen.getByRole("radio", { name: enAi.tabs.view.diff }));

    fireEvent.keyDown(screen.getByRole("radio", { name: enAi.tabs.view.diff }), { key: "ArrowRight" });

    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: enAi.tabs.view.chat })).toHaveFocus();
  });
});
