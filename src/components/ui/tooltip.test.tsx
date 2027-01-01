// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
import { Tooltip } from "./tooltip";

function renderTooltip(describedBy?: string) {
  const view = render(
    <Tooltip label={"Rebuild the PDF"}>
      <button type="button" aria-describedby={describedBy}>
        {"Compile"}
      </button>
    </Tooltip>,
  );
  const trigger = screen.getByRole("button", { name: "Compile" });
  return { view, trigger, wrapper: trigger.parentElement as HTMLElement };
}

function useKeyboard() {
  fireEvent.keyDown(document, { key: "Tab" });
}

function usePointer(target: HTMLElement) {
  fireEvent.keyDown(document, { key: "Tab" });
  fireEvent.mouseDown(target);
}

describe("Tooltip", () => {
  it("opens after the hover delay and closes when the pointer leaves", async () => {
    const { wrapper } = renderTooltip();
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.mouseEnter(wrapper);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Rebuild the PDF");

    fireEvent.mouseLeave(wrapper);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("moves itself when its own content grows while open", async () => {
    const observed: { callback: () => void; target: Element | null }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly entry: { callback: () => void; target: Element | null };
        constructor(callback: () => void) {
          this.entry = { callback, target: null };
          observed.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        unobserve() {}
        disconnect() {
          this.entry.target = null;
        }
      },
    );
    try {
      render(
        <Tooltip label={"Rebuild the PDF"} side="left">
          <button type="button">{"Compile"}</button>
        </Tooltip>,
      );
      const wrapper = screen.getByRole("button", { name: "Compile" }).parentElement as HTMLElement;
      vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 100, 40, 20));
      fireEvent.mouseEnter(wrapper);
      const tip = await screen.findByRole("tooltip");
      let width = 100;
      vi.spyOn(tip, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 20));
      const resize = () =>
        act(() => {
          for (const entry of observed) if (entry.target === tip) entry.callback();
        });

      resize();
      await waitFor(() => expect(tip.style.left).toBe("394px"));

      width = 140;
      resize();
      await waitFor(() => expect(tip.style.left).toBe("354px"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { side: "bottom", at: [500, 740, 40, 20], expected: { top: "714px", left: "470px" } },
    { side: "top", at: [500, 10, 40, 20], expected: { top: "36px", left: "470px" } },
    { side: "right", at: [980, 100, 40, 20], expected: { top: "100px", left: "874px" } },
    { side: "left", at: [20, 100, 40, 20], expected: { top: "100px", left: "66px" } },
    { side: "bottom", at: [500, 0, 40, 768], expected: { top: "740px", left: "470px" } },
  ] as const)("keeps off its own control at the edge of the window ($side of $at)", async ({ side, at, expected }) => {
    render(
      <Tooltip label={"Rebuild the PDF"} side={side}>
        <button type="button">{"Compile"}</button>
      </Tooltip>,
    );
    const wrapper = screen.getByRole("button", { name: "Compile" }).parentElement as HTMLElement;
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(...at));
    fireEvent.mouseEnter(wrapper);
    const tip = await screen.findByRole("tooltip");
    vi.spyOn(tip, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
    fireEvent(window, new Event("resize"));
    expect({ top: tip.style.top, left: tip.style.left }).toEqual(expected);
  });

  it("opens when the trigger takes keyboard focus", async () => {
    const { trigger } = renderTooltip();
    useKeyboard();

    act(() => trigger.focus());

    expect(await screen.findByRole("tooltip")).toHaveTextContent("Rebuild the PDF");
    expect(document.activeElement).toBe(trigger);
  });

  it("stays closed when a pointer click moves focus to the trigger", async () => {
    const { trigger } = renderTooltip();
    usePointer(trigger);

    act(() => trigger.focus());

    expect(screen.queryByRole("tooltip")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes when the trigger loses focus", async () => {
    const { trigger } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");

    act(() => trigger.blur());

    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("survives a blur that lands while the hover delay is still running", async () => {
    const { trigger, wrapper } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    fireEvent.mouseEnter(wrapper);
    act(() => trigger.blur());

    expect(await screen.findByRole("tooltip")).toHaveTextContent("Rebuild the PDF");
  });

  it("closes when the trigger is pressed", async () => {
    const { trigger, wrapper } = renderTooltip();
    fireEvent.mouseEnter(wrapper);
    await screen.findByRole("tooltip");

    fireEvent.mouseDown(trigger);

    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("stays open while someone presses inside it to select its text", async () => {
    const { wrapper } = renderTooltip();
    fireEvent.mouseEnter(wrapper);
    const tip = await screen.findByRole("tooltip");

    fireEvent.mouseLeave(wrapper);
    fireEvent.mouseEnter(tip);
    fireEvent.mouseDown(tip);
    fireEvent.click(tip);

    expect(screen.getByRole("tooltip")).toBe(tip);
  });

  it("closes on Escape without moving focus", async () => {
    const { trigger } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it("points the trigger at the tooltip while it is open", async () => {
    const { trigger } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());

    const tip = await screen.findByRole("tooltip");
    expect(tip.id).toMatch(/^oleafly-tooltip-/);
    expect(trigger).toHaveAttribute("aria-describedby", tip.id);
    expect(trigger).toHaveAccessibleDescription("Rebuild the PDF");

    act(() => trigger.blur());
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(trigger).not.toHaveAttribute("aria-describedby");
  });

  it("keeps a description the caller already set and restores it on close", async () => {
    render(
      <p id="compile-help" hidden>
        {"Runs the compiler"}
      </p>,
    );
    const { trigger } = renderTooltip("compile-help");
    useKeyboard();
    act(() => trigger.focus());

    const tip = await screen.findByRole("tooltip");
    expect(trigger.getAttribute("aria-describedby")).toBe(`compile-help ${tip.id}`);

    act(() => trigger.blur());
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(trigger.getAttribute("aria-describedby")).toBe("compile-help");
  });

  it("does not describe the trigger twice with words it already has", async () => {
    render(
      <p id="compile-why" hidden>
        {"Rebuild the PDF"}
      </p>,
    );
    const { trigger } = renderTooltip("compile-why");
    useKeyboard();
    act(() => trigger.focus());

    await screen.findByRole("tooltip");
    expect(trigger.getAttribute("aria-describedby")).toBe("compile-why");
    expect(trigger).toHaveAccessibleDescription("Rebuild the PDF");
  });

  it("describes the hovered trigger too, not just the wrapper", async () => {
    const { trigger, wrapper } = renderTooltip();

    fireEvent.mouseEnter(wrapper);
    const tip = await screen.findByRole("tooltip");

    expect(trigger).toHaveAttribute("aria-describedby", tip.id);
    expect(wrapper).not.toHaveAttribute("aria-describedby");
  });

  it("ignores focus that lands in portalled content below the trigger", async () => {
    render(
      <Tooltip label={"Rebuild the PDF"}>
        <button type="button">{"Compile"}</button>
        {createPortal(<input aria-label={"Search"} />, document.body)}
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Compile" });
    const field = screen.getByRole("textbox", { name: "Search" });
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");

    act(() => field.focus());

    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(document.activeElement).toBe(field);
    expect(trigger).not.toHaveAttribute("aria-describedby");
  });

  it("does not reopen after Escape when the pointer only passes over", async () => {
    const { trigger, wrapper } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    fireEvent.mouseEnter(wrapper);
    fireEvent.mouseLeave(wrapper);

    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("merges a caller's bubble class after its own defaults", async () => {
    render(
      <Tooltip label={"~/thesis/main.tex"} bubbleClassName="max-w-[min(30rem,calc(100vw-1rem))] font-mono select-text">
        <button type="button">{"main.tex"}</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "main.tex" }).parentElement as HTMLElement);

    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveClass("max-w-[min(30rem,calc(100vw-1rem))]", "font-mono", "select-text", "pointer-events-auto", "bg-popover");
    expect(tip).not.toHaveClass("max-w-[260px]");
  });

  it("keeps its default bubble without a caller class", async () => {
    const { wrapper } = renderTooltip();
    fireEvent.mouseEnter(wrapper);

    expect(await screen.findByRole("tooltip")).toHaveClass("max-w-[260px]", "font-medium");
  });

  it("closes when the trigger is activated from the keyboard", async () => {
    const { trigger } = renderTooltip();
    useKeyboard();
    act(() => trigger.focus());
    await screen.findByRole("tooltip");

    fireEvent.click(trigger);

    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
});
