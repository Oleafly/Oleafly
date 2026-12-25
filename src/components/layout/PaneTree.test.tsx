// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PANE_LAYOUT, movePane, type PaneId, type PaneShown, type PaneSplit } from "@/store/pane-layout";
import { PaneTreeGroup, PaneTreeProvider, type PaneTreeConfig } from "./PaneTree";

vi.mock("react-resizable-panels", () => ({
  useDefaultLayout: () => ({ defaultLayout: undefined, onLayoutChanged: () => undefined }),
  Group: ({
    children,
    orientation,
    elementRef,
  }: {
    children?: ReactNode;
    orientation: string;
    elementRef?: (element: HTMLDivElement | null) => void;
  }) => (
    <div ref={elementRef} data-group="" data-orientation={orientation}>
      {children}
    </div>
  ),
  Panel: ({
    children,
    id,
    minSize,
    maxSize,
    collapsible,
    defaultSize,
    groupResizeBehavior,
    className,
  }: {
    children?: ReactNode;
    id: string;
    minSize?: string;
    maxSize?: string;
    collapsible?: boolean;
    defaultSize?: string;
    groupResizeBehavior?: string;
    className?: string;
  }) => (
    <div
      data-panel=""
      id={id}
      data-min={minSize}
      data-max={maxSize}
      data-collapsible={String(collapsible)}
      data-size={defaultSize ?? ""}
      data-behavior={groupResizeBehavior ?? ""}
      data-class={className}
    >
      {children}
    </div>
  ),
  Separator: ({ id, className, children }: { id: string; className?: string; children?: ReactNode }) => (
    <div data-separator="" id={id} className={className}>
      {children}
    </div>
  ),
}));

const ALL: PaneShown = { sidebar: true, editor: true, pdf: true, terminal: true, assistant: true };

function hosts(): Record<PaneId, HTMLElement> {
  return {
    sidebar: document.createElement("div"),
    editor: document.createElement("div"),
    pdf: document.createElement("div"),
    terminal: document.createElement("div"),
    assistant: document.createElement("div"),
  };
}

function config(overrides: Partial<PaneTreeConfig> = {}): PaneTreeConfig {
  return {
    projectId: "p1",
    shown: ALL,
    workspaceHidden: false,
    appFontSize: 16,
    hosts: hosts(),
    separatorHitArea: { coarse: 36, fine: 16 },
    rootRef: createRef<HTMLDivElement>(),
    onAssistantDismiss: () => undefined,
    onTerminalDismiss: () => undefined,
    ...overrides,
  };
}

function renderTree(layout: PaneSplit, overrides: Partial<PaneTreeConfig> = {}) {
  return render(
    <PaneTreeProvider value={config(overrides)}>
      <PaneTreeGroup node={layout} root />
    </PaneTreeProvider>,
  );
}

function panel(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`${id} is not rendered`);
  return element;
}

function measureAs(width: number, height: number): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, contentRect: { width, height } } as unknown as ResizeObserverEntry], this as never);
      }
      disconnect() {}
    },
  );
}

function separators(): string[] {
  return [...document.querySelectorAll("[data-separator]")].map((element) => element.id);
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("PaneTreeGroup", () => {
  it("needs a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<PaneTreeGroup node={DEFAULT_PANE_LAYOUT} root />)).toThrow();
  });

  it("gives the default panels their sizes and limits and lets the document take the rest", () => {
    renderTree(DEFAULT_PANE_LAYOUT);
    expect(panel("sidebar").dataset).toMatchObject({ min: "0%", max: "40%", size: "15%", behavior: "preserve-pixel-size" });
    expect(panel("assistant").dataset).toMatchObject({ min: "22%", max: "55%", collapsible: "true", size: "28%" });
    expect(panel("editorpdf").dataset).toMatchObject({ size: "", behavior: "" });
    expect(panel("editor").dataset).toMatchObject({ min: "15%", size: "" });
    expect(panel("pdf").dataset).toMatchObject({ min: "15%", size: "50%" });
    expect(panel("content-band").dataset).toMatchObject({ min: "25%", size: "" });
    expect(panel("terminal").dataset).toMatchObject({ min: "10%", collapsible: "true", size: "28%" });
    expect(separators()).toEqual(["h-tree", "h-mid", "h-assistant", "v-terminal"]);
    expect(panel("content-band").parentElement?.dataset.orientation).toBe("vertical");
  });

  it("opens the terminal at the height the project remembers", () => {
    localStorage.setItem("oleafly.panel-expand-sizes.oleafly.workspace.p1.vertical", JSON.stringify({ terminal: 40 }));
    renderTree(DEFAULT_PANE_LAYOUT);
    expect(panel("terminal").dataset.size).toBe("40%");
  });

  it("leaves the closed terminal and its separator out", () => {
    renderTree(DEFAULT_PANE_LAYOUT, { shown: { ...ALL, terminal: false } });
    expect(document.getElementById("terminal")).toBeNull();
    expect(separators()).toEqual(["h-tree", "h-mid", "h-assistant"]);
  });

  it("keeps the sidebar's pixel width in a row and when it is stacked with another pane", () => {
    const stacked = movePane(DEFAULT_PANE_LAYOUT, "terminal", { kind: "pane", pane: "sidebar", side: "bottom" });
    renderTree(stacked);
    expect(panel("s1").dataset.behavior).toBe("preserve-pixel-size");
    expect(panel("sidebar").dataset).toMatchObject({ min: "10%", behavior: "" });
    expect(separators()).toContain("sep-sidebar-terminal");
  });

  it("lets the assistant collapse in a stack and starts it from the tree's share", () => {
    const stacked = movePane(DEFAULT_PANE_LAYOUT, "assistant", { kind: "pane", pane: "pdf", side: "bottom" });
    renderTree(stacked);
    expect(panel("assistant").dataset).toMatchObject({ min: "15%", max: "85%", collapsible: "true", size: "50%" });
    expect(panel("pdf").parentElement?.dataset.orientation).toBe("vertical");
  });

  it("keeps the assistant's header, composer and some messages when the terminal sits under it", () => {
    measureAs(1200, 800);
    const least = (panelId: string) => Number.parseFloat(panel(panelId).dataset.min ?? "");
    const under = movePane(DEFAULT_PANE_LAYOUT, "terminal", { kind: "pane", pane: "assistant", side: "bottom" });
    const view = renderTree(under);
    expect(panel("assistant").parentElement?.dataset.orientation).toBe("vertical");
    expect(least("assistant")).toBeCloseTo((268 / 800) * 100, 3);
    expect(panel("assistant").dataset).toMatchObject({ collapsible: "true" });
    expect(panel("terminal").dataset).toMatchObject({ min: "10%", collapsible: "true" });
    view.unmount();

    renderTree(under, { appFontSize: 20 });
    expect(least("assistant")).toBeCloseTo((335 / 800) * 100, 3);
  });

  it("keeps the assistant's pixel minimum when it is stacked with another pane, shown or hidden", () => {
    measureAs(1200, 800);
    const least = (480 / 1198) * 100;
    const under = movePane(DEFAULT_PANE_LAYOUT, "assistant", { kind: "pane", pane: "pdf", side: "bottom" });
    const view = renderTree(under, { shown: { ...ALL, pdf: false } });
    expect(Number.parseFloat(panel("s1").dataset.min ?? "")).toBeCloseTo(least, 3);
    view.unmount();

    const withTerminal = movePane(DEFAULT_PANE_LAYOUT, "terminal", { kind: "pane", pane: "assistant", side: "bottom" });
    const hidden = renderTree(withTerminal);
    const stack = panel("assistant").parentElement?.closest<HTMLElement>("[data-panel]");
    expect(Number.parseFloat(stack?.dataset.min ?? "")).toBeCloseTo(least, 3);
    hidden.unmount();

    renderTree(withTerminal, { shown: { ...ALL, assistant: false } });
    expect(panel("terminal").parentElement?.closest<HTMLElement>("[data-panel]")?.dataset.min).toBe("10%");
  });

  it("keeps the editor and the PDF as wide as their toolbars in a row with room for every pane, at any app font size", () => {
    const least = (panelId: string) => Number.parseFloat(panel(panelId).dataset.min ?? "");
    measureAs(1400, 800);
    const view = renderTree(DEFAULT_PANE_LAYOUT);
    expect(least("editor")).toBeCloseTo((336 / 1398) * 100, 3);
    expect(least("pdf")).toBeCloseTo((256 / 1398) * 100, 3);
    expect(least("editorpdf")).toBeCloseTo((594 / 1398) * 100, 3);
    view.unmount();

    measureAs(1800, 800);
    const zoomed = renderTree(DEFAULT_PANE_LAYOUT, { appFontSize: 20 });
    expect(least("editor")).toBeCloseTo((420 / 1798) * 100, 3);
    expect(least("pdf")).toBeCloseTo((320 / 1798) * 100, 3);
    expect(least("editorpdf")).toBeCloseTo((742 / 1798) * 100, 3);
    zoomed.unmount();

    measureAs(592, 800);
    renderTree(DEFAULT_PANE_LAYOUT, { shown: { ...ALL, sidebar: false, assistant: false } });
    expect(least("editor")).toBeCloseTo((336 / 590) * 100, 3);
    expect(least("pdf")).toBeCloseTo((256 / 590) * 100, 3);
  });

  it("lets the editor and the PDF give way in a row too small for every pane, never the sidebar or the assistant", () => {
    const least = (panelId: string) => Number.parseFloat(panel(panelId).dataset.min ?? "");
    measureAs(1100, 800);
    const view = renderTree(DEFAULT_PANE_LAYOUT);
    expect(least("sidebar")).toBeCloseTo((266 / 1098) * 100, 3);
    expect(least("assistant")).toBeCloseTo((480 / 1098) * 100, 3);
    expect(least("editorpdf")).toBeCloseTo((352 / 1098) * 100, 3);
    view.unmount();

    measureAs(500, 800);
    const narrow = renderTree(DEFAULT_PANE_LAYOUT, { shown: { ...ALL, sidebar: false, assistant: false } });
    expect(panel("editor").dataset.min).toBe("15%");
    expect(panel("pdf").dataset.min).toBe("15%");
    narrow.unmount();

    const stacked = movePane(DEFAULT_PANE_LAYOUT, "pdf", { kind: "pane", pane: "editor", side: "bottom" });
    measureAs(1400, 800);
    renderTree(stacked);
    expect(panel("editor").dataset.min).toBe("15%");
    expect(panel("pdf").dataset.min).toBe("15%");
  });

  it("keeps the assistant's pixel minimum in a nested row", () => {
    measureAs(1200, 800);
    const nested = movePane(DEFAULT_PANE_LAYOUT, "assistant", { kind: "pane", pane: "pdf", side: "right" });
    renderTree(nested);
    expect(Number.parseFloat(panel("assistant").dataset.min ?? "")).toBeCloseTo((480 / 1198) * 100, 3);
    expect(Number.parseFloat(panel("sidebar").dataset.size ?? "")).toBeCloseTo((266 / 1198) * 100, 3);
  });

  it("draws every column divider as the same 1px rule as a row divider, and gives the assistant no line of its own", () => {
    renderTree(DEFAULT_PANE_LAYOUT);
    const column = panel("h-assistant");
    const row = panel("v-terminal");
    expect(column).toHaveClass("resize-reach-col", "-ml-0.5", "w-[calc(0.625rem+1px)]", "before:[border-left:0.5px_solid_var(--border)]", "bg-background");
    expect(column).not.toHaveClass("w-1.5");
    expect(row).toHaveClass("resize-reach-row", "-mt-0.5", "h-[calc(0.625rem+1px)]", "before:[border-top:0.5px_solid_var(--border)]", "bg-background");
    const tints = [column, row].map((divider) => divider.firstElementChild);
    for (const tint of tints) {
      expect(tint).toHaveClass(
        "opacity-0",
        "bg-primary",
        "group-hover:opacity-100",
        "group-focus-visible:opacity-100",
        "group-data-[separator=active]:opacity-100",
      );
      expect(tint?.children).toHaveLength(0);
    }
    for (const divider of [column, row, ...tints]) {
      expect([...(divider?.classList ?? [])].filter((name) => /(^|:)(outline|ring)(-|$)/.test(name))).toEqual([]);
    }
    expect(panel("assistant").dataset.class).not.toMatch(/border/);
  });

  it("lets a pane that is alone in its group take the whole group", () => {
    const paired = movePane(DEFAULT_PANE_LAYOUT, "assistant", { kind: "pane", pane: "terminal", side: "right" });
    renderTree(paired, { shown: { ...ALL, terminal: false } });
    expect(panel("assistant").dataset).toMatchObject({ max: "100%", size: "" });
    expect(document.getElementById("terminal")).toBeNull();
  });
});
