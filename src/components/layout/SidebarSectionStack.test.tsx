// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { panelLayoutKey } from "@/lib/panel-layout";
import { keepCollapsedLayout, SidebarSectionStack, type StackSection } from "./SidebarSectionStack";

const GROUP = "section-stack-order";
const STORED = { a: 60, b: 40, filler: 0 };

function section(id: string): StackSection {
  return {
    id,
    title: id,
    handleId: `${id}-resize`,
    collapsed: false,
    onCollapsedChange: () => undefined,
    render: () => <p>{id}</p>,
  };
}

function Stack({ order }: Readonly<{ order: readonly string[] }>) {
  return (
    <SidebarSectionStack
      groupId={GROUP}
      fillerId="filler"
      fillerHandleId="filler-resize"
      sections={order.map(section)}
      storageOrder={["a", "b"]}
      resizeLabel={(first, second) => `${first} ${second}`}
      testId="stack"
      onReorder={() => undefined}
    />
  );
}

function ClosedB({ ids }: Readonly<{ ids: readonly string[] }>) {
  return (
    <SidebarSectionStack
      groupId={GROUP}
      fillerId="filler"
      fillerHandleId="filler-resize"
      sections={ids.map((id) => ({ ...section(id), collapsed: id === "b" }))}
      storageOrder={["a", "b", "c"]}
      resizeLabel={(first, second) => `${first} ${second}`}
      testId="stack"
      onReorder={() => undefined}
    />
  );
}

function size(id: string): number {
  return Number(document.getElementById(id)?.style.flexGrow ?? Number.NaN);
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-panel") || this.hasAttribute("data-separator") ? 100 : 0;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SidebarSectionStack", () => {
  it("keeps section sizes when the sections change order", async () => {
    localStorage.setItem(panelLayoutKey(GROUP, ["a", "b", "filler"]), JSON.stringify(STORED));
    const view = render(<Stack order={["a", "b"]} />);
    await waitFor(() => expect([size("a"), size("b")]).toEqual([60, 40]));
    view.rerender(<Stack order={["b", "a"]} />);
    await waitFor(() => expect([size("a"), size("b")]).toEqual([60, 40]));
    expect(Object.keys(localStorage).filter((key) => key.includes(GROUP))).toEqual([
      panelLayoutKey(GROUP, ["a", "b", "filler"]),
    ]);
  });

  it("keeps a closed section closed when another section joins the stack", async () => {
    const view = render(<ClosedB ids={["a", "b"]} />);
    await waitFor(() => expect(size("b")).toBeLessThan(size("a")));
    const closed = size("b");
    view.rerender(<ClosedB ids={["a", "b", "c"]} />);
    await waitFor(() => expect(document.getElementById("c")).not.toBeNull());
    await waitFor(() => expect(size("b")).toBe(closed));
    expect(size("a") + size("c")).toBeGreaterThan(size("b"));
  });

  it("leaves the closed sections below closed when the open one above is closed", async () => {
    const opened = vi.fn();
    function Toggling() {
      const [shut, setShut] = useState<Record<string, boolean>>({ a: false, b: true, c: true });
      const sections = ["a", "b", "c"].map((id) => ({
        ...section(id),
        collapsed: shut[id] ?? false,
        onCollapsedChange: (next: boolean) => {
          if (!next) opened(id);
          setShut((current) => ({ ...current, [id]: next }));
        },
        render: (collapsed: boolean, toggle: (next: boolean) => void) => (
          <button type="button" onClick={() => toggle(!collapsed)}>
            {`${id} ${collapsed ? "closed" : "open"}`}
          </button>
        ),
      }));
      return (
        <SidebarSectionStack
          groupId="section-stack-independent"
          fillerId="filler"
          fillerHandleId="filler-resize"
          sections={sections}
          storageOrder={["a", "b", "c"]}
          resizeLabel={(first, second) => `${first} ${second}`}
          testId="stack"
          onReorder={() => undefined}
        />
      );
    }
    render(<Toggling />);
    await screen.findByRole("button", { name: "a open" });
    await waitFor(() => expect(size("a")).toBeGreaterThan(size("b")));
    opened.mockClear();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "a open" }));
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "a closed" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "b closed" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "c closed" })).toBeInTheDocument();
    expect(opened).not.toHaveBeenCalled();
    await waitFor(() => expect(size("filler")).toBeGreaterThan(size("b")));
  });

  it("hands a closed section's extra room to an open one, or to the filler, and keeps open sections open", () => {
    expect(keepCollapsedLayout([50, 12, 32, 6], [false, true, false], 6, 20)).toEqual([56, 6, 32, 6]);
    expect(keepCollapsedLayout([6, 12, 6, 76], [true, true, true], 6, 20)).toEqual([6, 6, 6, 82]);
    expect(keepCollapsedLayout([88, 6, 6, 0], [false, true, false], 6, 20)).toEqual([74, 6, 20, 0]);
    expect(keepCollapsedLayout([50, 6, 44, 0], [false, true, false], 6, 20)).toBeNull();
  });
});
