// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantLayoutParts } from "@/components/ai/assistant-scope";
import type { AttachedNoticeItem } from "@/components/ui/attached-notice";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { COMPOSER_GROWTH_EVENT } from "./composer/contract";
import { AssistantPanel, assistantPanelLayout } from "./AssistantPanel";
import { AgentTabFrameContext, agentTabChrome, stopAgentTab, useAgentTabChrome } from "./tabs/agent-tab-frame";

const MESSAGE = "Message";
const resizes: Array<() => void> = [];

class TestResizeObserver {
  private readonly notify: () => void;
  constructor(callback: ResizeObserverCallback) {
    this.notify = () => callback([], this as unknown as ResizeObserver);
    resizes.push(this.notify);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    const index = resizes.indexOf(this.notify);
    if (index >= 0) resizes.splice(index, 1);
  }
}

function resize() {
  act(() => {
    for (const notify of [...resizes]) notify();
  });
}

function sized(element: Element, rect: Partial<DOMRect>) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ top: 0, height: 0, ...rect } as DOMRect);
}

let scrollRef: RefObject<HTMLDivElement | null>;
let observers: IntersectionObserverStub;

beforeEach(() => {
  resizes.length = 0;
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  observers = installIntersectionObserverStub();
  scrollRef = createRef<HTMLDivElement>();
});

afterEach(() => {
  observers.restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NOTICE: AttachedNoticeItem = {
  id: "model",
  group: "attention",
  tone: "warning",
  title: "This model is not available",
  testId: "model-notice",
};

function parts(over: Partial<AssistantLayoutParts> = {}): AssistantLayoutParts {
  return {
    working: false,
    hasMessages: true,
    scrollRef,
    onScroll: () => {},
    composer: <textarea data-testid="composer" aria-label={MESSAGE} />,
    dialogs: null,
    newChat: vi.fn(),
    openHistory: vi.fn(),
    stop: vi.fn(),
    chatCount: 1,
    setup: null,
    runtime: "built-in",
    phase: "idle",
    label: "AI assistant",
    header: { title: "Draft review", untitledLabel: enAi.history.untitled, menu: [], actions: [] },
    ...over,
  };
}

function panel() {
  return {
    area: document.querySelector<HTMLElement>("[data-assistant-area]") as HTMLElement,
    body: document.querySelector<HTMLElement>("[data-assistant-body]") as HTMLElement,
    dock: document.querySelector<HTMLElement>("[data-composer-dock]") as HTMLElement,
    overlay: document.querySelector<HTMLElement>("[data-composer-overlay]") as HTMLElement,
    spacer: document.querySelector<HTMLElement>("[data-assistant-end]"),
  };
}

function order(ids: readonly string[]) {
  return [...document.querySelectorAll<HTMLElement>("[data-testid]")]
    .map((node) => node.dataset.testid ?? "")
    .filter((id) => ids.includes(id));
}

describe("AssistantPanel", () => {
  it("names its section and keeps the tour, runtime and composer markers", () => {
    render(
      <AssistantPanel
        parts={parts({ runtime: "built-in" })}
        rootProps={{ "data-tour-ready": "true", className: "extra" }}
        headerProps={{ "data-tour": "ai-assistant-header" }}
      />,
    );

    const section = screen.getByRole("region", { name: "AI assistant" });
    expect(section).toHaveAttribute("data-composer-panel");
    expect(section).toHaveAttribute("data-tour", "ai-assistant");
    expect(section).toHaveAttribute("data-tour-ready", "true");
    expect(section).toHaveAttribute("data-runtime", "built-in");
    expect(section).toHaveClass("bg-background", "extra");
    expect(section.querySelector('[data-tour="ai-assistant-header"]')).toHaveClass("h-9");
  });

  it("puts banners at the top, then the timeline, queue and end spacer, and floats the composer under them", async () => {
    render(
      <AssistantPanel
        parts={parts({
          banners: [{ id: "save", tone: "warning", message: "New messages could not be saved.", testId: "banner" }],
          timeline: <div data-testid="timeline" />,
          queue: <div data-testid="queue" />,
          status: <div data-testid="status" />,
          overlays: <div data-testid="minimap" />,
          scrollToEnd: <div data-testid="pill" />,
          stack: <div data-testid="goal" />,
          notices: [NOTICE],
          dialogs: <div data-testid="dialogs" />,
          header: { title: "Draft review", untitledLabel: "New chat", menu: [], actions: [], host: <div data-testid="host" /> },
        })}
      />,
    );

    await screen.findByTestId("banner");
    await screen.findByTestId("model-notice");
    expect(
      order([
        "banner",
        "timeline",
        "queue",
        "status",
        "minimap",
        "pill",
        "goal",
        "model-notice",
        "composer",
        "dialogs",
        "host",
      ]),
    ).toEqual([
      "banner",
      "timeline",
      "queue",
      "status",
      "minimap",
      "pill",
      "goal",
      "model-notice",
      "composer",
      "dialogs",
      "host",
    ]);
    const { area, body, overlay, dock } = panel();
    expect(area).toContainElement(screen.getByTestId("banner"));
    expect(body).not.toContainElement(screen.getByTestId("banner"));
    expect(overlay).toHaveAttribute("data-composer-overlay", "floating");
    expect(overlay).toHaveClass("absolute", "bottom-0", "inset-x-0");
    expect(dock.querySelector('[data-notice-placement="attached"]')).toContainElement(screen.getByTestId("model-notice"));
    expect(scrollRef.current).toContainElement(screen.getByTestId("timeline"));
    expect(scrollRef.current).toHaveAttribute("data-keep-scroll");
    expect(scrollRef.current).toHaveClass("overflow-y-auto", "overscroll-contain", "vertical-fade");
  });

  it("writes the composer overlay's height into a variable that sizes the end spacer", () => {
    render(<AssistantPanel parts={parts({ timeline: <div /> })} />);
    const { area, body, dock, spacer } = panel();
    sized(dock, { height: 132 });
    sized(body, { height: 700 });

    resize();

    expect(area.style.getPropertyValue("--composer-overlay-height")).toBe("132px");
    expect(spacer?.style.height).toBe(
      "calc(var(--composer-overlay-height, 0px) + 0.75rem + var(--assistant-status-height, 0px) + var(--timeline-anchor-space, 0px))",
    );
    expect(spacer).toHaveClass("min-h-4");
  });

  it.each([
    ["lays a notice over the start screen without adding room to scroll", false, "120px"],
    ["keeps room for a notice under a conversation, so its last message stays reachable", true, "400px"],
  ])("%s", (_behaviour, hasMessages, reserved) => {
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const top = this.hasAttribute("data-composer-dock") ? 200 : 480;
      return { top, bottom: 600, height: 600 - top } as DOMRect;
    });
    const composer = (
      <div data-composer-shell="">
        <textarea aria-label={MESSAGE} />
      </div>
    );
    render(<AssistantPanel parts={parts({ hasMessages, composer, notices: [NOTICE] })} />);
    expect(panel().area.style.getPropertyValue("--composer-overlay-height")).toBe(reserved);
    spy.mockRestore();
  });

  it.each([
    ["tells the conversation how much the composer grew before it makes room for it", true, "200px"],
    ["keeps the start screen's room the same while the composer grows over it", false, "140px"],
  ])("%s", (_behaviour, hasMessages, reserved) => {
    let chips = 60;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-composer-extra")) return { height: chips } as DOMRect;
      if (this.tagName === "TEXTAREA") return { height: 40 } as DOMRect;
      const height = 140 + chips;
      return { top: 600 - height, bottom: 600, height } as DOMRect;
    });
    const composer = (
      <div data-composer-shell="">
        <div data-composer-extra="" />
        <textarea aria-label={MESSAGE} style={{ minHeight: 40 }} />
      </div>
    );
    const grew: number[] = [];
    const listen = (event: Event) => grew.push((event as CustomEvent<number>).detail);
    document.addEventListener(COMPOSER_GROWTH_EVENT, listen, true);
    render(<AssistantPanel parts={parts({ hasMessages, composer })} />);
    const reserve = () => panel().area.style.getPropertyValue("--composer-overlay-height");
    expect(reserve()).toBe(reserved);

    chips = 0;
    resize();
    expect(reserve()).toBe("140px");
    expect(grew).toEqual([60, -60]);
    document.removeEventListener(COMPOSER_GROWTH_EVENT, listen, true);
    spy.mockRestore();
  });

  it("grows the end spacer by the status line's height, so the status clears the composer at the end", () => {
    const { rerender } = render(<AssistantPanel parts={parts({ timeline: <div />, status: <div data-testid="status" /> })} />);
    const { area, body, dock } = panel();
    sized(dock, { height: 132 });
    sized(body, { height: 700 });
    sized(screen.getByTestId("status").parentElement as HTMLElement, { height: 48 });

    resize();

    expect(area.style.getPropertyValue("--assistant-status-height")).toBe("48px");
    expect(panel().spacer?.style.height).toContain("var(--assistant-status-height, 0px)");

    rerender(<AssistantPanel parts={parts({ timeline: <div /> })} />);
    expect(area.style.getPropertyValue("--assistant-status-height")).toBe("");
  });

  it("draws the status line at the top of the end spacer so it never pushes rows", () => {
    render(<AssistantPanel parts={parts({ timeline: <div />, status: <div data-testid="status" /> })} />);

    const holder = screen.getByTestId("status").parentElement;
    expect(holder).toHaveClass("absolute", "inset-x-0", "top-0");
    expect(holder?.parentElement).toBe(panel().spacer);
  });

  it("lets pointer events pass through the overlay except on what it holds", () => {
    render(<AssistantPanel parts={parts({ timeline: <div /> })} />);
    const { overlay, dock } = panel();

    expect(overlay).toHaveClass("pointer-events-none");
    expect(dock).toHaveClass("pointer-events-none", "[&>*]:pointer-events-auto");
    expect(dock).toContainElement(screen.getByTestId("composer"));
  });

  it("replaces the conversation area with the setup card", () => {
    render(<AssistantPanel parts={parts({ setup: <div data-testid="provider-setup" />, timeline: <div data-testid="timeline" /> })} />);

    expect(screen.getByTestId("provider-setup")).toBeInTheDocument();
    expect(screen.queryByTestId("timeline")).toBeNull();
    expect(screen.queryByTestId("composer")).toBeNull();
    expect(panel().overlay).toBeNull();
  });

  describe("before the first message", () => {
    it("docks the composer at the bottom and draws the home above it, centred in the space left", async () => {
      render(
        <AssistantPanel
          parts={parts({
            hasMessages: false,
            homeLead: <div data-testid="home-lead" />,
            home: <div data-testid="home-shelf" />,
            notices: [NOTICE],
            timeline: <div data-testid="timeline" />,
          })}
        />,
      );

      await screen.findByTestId("model-notice");
      expect(order(["home-lead", "home-shelf", "model-notice", "composer"])).toEqual([
        "home-lead",
        "home-shelf",
        "model-notice",
        "composer",
      ]);
      expect(screen.queryByTestId("timeline")).toBeNull();
      const { overlay, dock, spacer } = panel();
      expect(overlay).toHaveAttribute("data-composer-overlay", "floating");
      expect(overlay).toHaveClass("absolute", "bottom-0", "inset-x-0");
      const home = document.querySelector<HTMLElement>("[data-assistant-home]");
      expect(home).toHaveClass("my-auto");
      expect(home).toContainElement(screen.getByTestId("home-lead"));
      expect(home).toContainElement(screen.getByTestId("home-shelf"));
      expect(scrollRef.current).toContainElement(home);
      expect(home?.parentElement).toHaveClass("min-h-full", "flex-col");
      expect(dock.querySelector('[data-notice-placement="attached"]')).toContainElement(screen.getByTestId("model-notice"));
      expect(spacer?.parentElement).toBe(home?.parentElement);
    });

    it("leaves the run status to the home, so it never shows twice", () => {
      render(
        <AssistantPanel
          parts={parts({ hasMessages: false, homeLead: <div data-testid="home-lead" />, status: <div data-testid="status" /> })}
        />,
      );

      expect(screen.queryByTestId("status")).toBeNull();
      expect(panel().spacer).toBeInTheDocument();
    });

    it("shows queued messages under the home, right above the composer", () => {
      render(
        <AssistantPanel
          parts={parts({
            hasMessages: false,
            homeLead: <div data-testid="home-lead" />,
            queue: <div data-testid="queue" />,
          })}
        />,
      );

      expect(scrollRef.current).toContainElement(screen.getByTestId("queue"));
      expect(order(["home-lead", "queue", "composer"])).toEqual(["home-lead", "queue", "composer"]);
      expect(screen.getByTestId("queue").nextElementSibling).toBe(panel().spacer);
    });

    it("keeps the same composer element, its draft, caret and focus when the first message lands", () => {
      const composer = <textarea data-testid="composer" aria-label={MESSAGE} />;
      const { rerender } = render(
        <AssistantPanel parts={parts({ hasMessages: false, composer, homeLead: <div />, home: <div /> })} />,
      );
      const field = screen.getByTestId("composer") as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "Tighten the abstract" } });
      field.focus();
      field.setSelectionRange(9, 12);

      rerender(<AssistantPanel parts={parts({ hasMessages: true, composer, timeline: <div data-testid="timeline" /> })} />);

      expect(screen.getByTestId("composer")).toBe(field);
      expect(field).toHaveFocus();
      expect(field.value).toBe("Tighten the abstract");
      expect([field.selectionStart, field.selectionEnd]).toEqual([9, 12]);
      expect(panel().overlay).toHaveAttribute("data-composer-overlay", "floating");
      expect(screen.getByTestId("timeline")).toBeInTheDocument();
    });
  });

  describe("inside an agent tab", () => {
    function inTab(shown: boolean, over: Partial<AssistantLayoutParts> = {}, given?: AssistantLayoutParts) {
      return (
        <AgentTabFrameContext.Provider value={{ tabId: "t1", shown }}>
          <AssistantPanel
            parts={given ?? parts({ working: true, agentLogo: <span data-testid="logo" />, ...over })}
            headerProps={{ "data-tour": "ai-assistant-header", "data-tour-ready": "true", className: "ignored" }}
          />
        </AgentTabFrameContext.Provider>
      );
    }

    beforeEach(() => {
      useAgentTabChrome.setState({ byTab: {} });
    });

    it("draws no header row and hands its header, logo, run state and tour marks to the tab bar", () => {
      const given = parts({ working: true, agentLogo: <span data-testid="logo" /> });
      const view = render(inTab(true, {}, given));

      expect(document.querySelector('[data-tour="ai-assistant-header"]')).toBeNull();
      expect(screen.getByRole("region", { name: "AI assistant" })).toHaveAttribute("data-tour", "ai-assistant");
      const chrome = agentTabChrome(useAgentTabChrome.getState(), "t1");
      expect(chrome?.header.title).toBe("Draft review");
      expect(chrome?.working).toBe(true);
      expect(chrome?.barData).toEqual({ "data-tour": "ai-assistant-header", "data-tour-ready": "true" });
      render(<div>{chrome?.logo}</div>);
      expect(screen.getByTestId("logo")).toBeInTheDocument();

      const published = useAgentTabChrome.getState().byTab;
      view.rerender(inTab(true, {}, given));
      expect(useAgentTabChrome.getState().byTab).toBe(published);

      view.unmount();
      expect(agentTabChrome(useAgentTabChrome.getState(), "t1")).toBeNull();
    });

    it("leaves the tour marker to the tab on screen", () => {
      render(inTab(false));

      expect(screen.getByRole("region", { name: "AI assistant", hidden: true })).not.toHaveAttribute("data-tour");
    });

    it("lets the tab bar stop the conversation's run", () => {
      const stop = vi.fn();
      render(inTab(true, { stop }));

      stopAgentTab("t1");
      expect(stop).toHaveBeenCalledOnce();
    });
  });
});

describe("panel layouts", () => {
  it("render the panel from parts with the layout's own name", () => {
    render(<div>{assistantPanelLayout("CLI agent assistant").render(parts({ label: "AI assistant" }))}</div>);
    expect(screen.getByRole("region", { name: "CLI agent assistant" })).toBeInTheDocument();
  });
});
