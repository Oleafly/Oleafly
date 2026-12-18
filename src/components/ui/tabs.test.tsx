// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";
import { layOutStrip } from "@/lib/test-scroll-geometry";

function renderTabs(size?: "default" | "sm") {
  return render(
    <Tabs defaultValue="one">
      <TabsList size={size} aria-label={"Example views"}>
        <TabsTrigger value="one">{"One"}</TabsTrigger>
        <TabsTrigger value="two">{"Two"}</TabsTrigger>
      </TabsList>
      <TabsContent value="one">{"First panel"}</TabsContent>
      <TabsContent value="two">{"Second panel"}</TabsContent>
    </Tabs>,
  );
}

describe("Tabs", () => {
  it("keeps the default size when none is asked for", () => {
    renderTabs();
    const list = screen.getByRole("tablist", { name: "Example views" });
    expect(list.className).toContain("h-9");
    expect(list).toHaveClass("border-[0.25rem]", "border-transparent", "items-stretch");
    const trigger = screen.getByRole("tab", { name: "One" });
    expect(trigger.className).toContain("text-sm");
    expect(trigger.className).toContain("px-3");
  });

  it("shrinks the list and its triggers under the sm size", () => {
    renderTabs("sm");
    const list = screen.getByRole("tablist", { name: "Example views" });
    expect(list.className).toContain("h-8");
    expect(list).toHaveClass("border-[0.125rem]", "border-transparent", "items-stretch");
    expect(list.className).not.toContain("h-9");
    const trigger = screen.getByRole("tab", { name: "One" });
    expect(trigger.className).toContain("text-xs");
    expect(trigger.className).toContain("px-2");
    expect(trigger.className).toContain("[&_svg]:size-3.5");
    expect(trigger.className).not.toContain("text-sm");
  });

  it("keeps the shared radius, focus tint and active colours at every size", () => {
    renderTabs("sm");
    const list = screen.getByRole("tablist", { name: "Example views" });
    expect(list.className).toContain("rounded-full");
    expect(list.className).toContain("bg-muted");
    const trigger = screen.getByRole("tab", { name: "One" });
    expect(trigger.className).toContain("rounded-full");
    expect(trigger.className).toContain("focus-visible:bg-focus");
    expect(trigger.className).not.toMatch(/(^|\s)\S*ring-/);
    expect(list.querySelector("[data-sliding-highlight]")).toHaveClass("bg-primary", "h-full", "transition-[left,top,width,height]");
    expect(trigger.className).toContain("data-[state=active]:text-primary-foreground");
    expect(trigger).toHaveClass("data-[state=active]:focus-visible:bg-transparent");
    expect(list).toHaveClass("has-[[data-state=active]:focus-visible]:[&>[data-sliding-highlight]]:bg-focus");
  });

  it("lets a trigger override the size it inherits from the list", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList size="sm" aria-label={"Mixed views"}>
          <TabsTrigger value="one" size="default">
            {"One"}
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(screen.getByRole("tab", { name: "One" }).className).toContain("text-sm");
  });

  it("switches panels on click", async () => {
    const user = userEvent.setup();
    renderTabs("sm");
    expect(screen.getByText("First panel")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Two" }));
    expect(screen.getByRole("tab", { name: "Two" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Second panel")).toBeInTheDocument();
  });

  it("keeps a scrollable strip to its own width and shows no bar", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList scrollable aria-label={"Scrolling views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole("tablist", { name: "Scrolling views" });
    expect(list).toHaveClass("flex", "flex-nowrap", "w-fit", "max-w-full", "overflow-x-auto", "no-scrollbar", "[&>*]:shrink-0");
    expect(list).not.toHaveClass("inline-flex");
    expect(list).not.toHaveClass("w-full");
  });

  it("shares the width of a fill strip between its tabs and lets labels shrink", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList fill aria-label={"Panel views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole("tablist", { name: "Panel views" });
    expect(list).toHaveClass("flex", "h-auto", "[&>*]:min-w-0", "[&>*]:flex-1");
    expect(list).not.toHaveClass("inline-flex");
    expect(list).not.toHaveClass("h-9");
  });

  it("turns a vertical wheel into a horizontal scroll of the strip alone", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList scrollable aria-label={"Scrolling views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole("tablist", { name: "Scrolling views" });
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 320 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollWidth: { configurable: true, value: 640 },
    });
    const wheel = new WheelEvent("wheel", { deltaY: 80, bubbles: true, cancelable: true });
    fireEvent(list, wheel);
    expect(list.scrollLeft).toBe(80);
    expect(wheel.defaultPrevented).toBe(true);
  });

  it("leaves the wheel alone when the strip fits or the list is not scrollable", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList aria-label={"Plain views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole("tablist", { name: "Plain views" });
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 320 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollWidth: { configurable: true, value: 640 },
    });
    const wheel = new WheelEvent("wheel", { deltaY: 80, bubbles: true, cancelable: true });
    fireEvent(list, wheel);
    expect(list.scrollLeft).toBe(0);
    expect(wheel.defaultPrevented).toBe(false);
  });

  it("leaves sideways wheels and fitting strips to the browser", () => {
    render(
      <Tabs defaultValue="one">
        <TabsList scrollable aria-label={"Scrolling views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const list = screen.getByRole("tablist", { name: "Scrolling views" });
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 320 },
      scrollLeft: { configurable: true, value: 0, writable: true },
      scrollWidth: { configurable: true, value: 640 },
    });
    const sideways = new WheelEvent("wheel", { deltaX: 60, deltaY: 20, bubbles: true, cancelable: true });
    fireEvent(list, sideways);
    expect(sideways.defaultPrevented).toBe(false);

    Object.defineProperty(list, "scrollWidth", { configurable: true, value: 320 });
    const vertical = new WheelEvent("wheel", { deltaY: 80, bubbles: true, cancelable: true });
    fireEvent(list, vertical);
    expect(vertical.defaultPrevented).toBe(false);
    expect(list.scrollLeft).toBe(0);
  });

  it("hands the list element to an object ref", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <Tabs defaultValue="one">
        <TabsList ref={ref} aria-label={"Referenced views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(ref.current).toBe(screen.getByRole("tablist", { name: "Referenced views" }));
  });

  it("scrolls the selected tab into view", async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="one">
        <TabsList scrollable aria-label={"Scrolling views"}>
          <TabsTrigger value="one">{"One"}</TabsTrigger>
          <TabsTrigger value="two">{"Two"}</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const strip = screen.getByRole("tablist", { name: "Scrolling views" });
    const restore = layOutStrip(strip, () => screen.getAllByRole("tab"), { itemWidth: 150, viewWidth: 200 });
    try {
      await user.click(screen.getByRole("tab", { name: "Two" }));
      await waitFor(() => expect(strip.scrollLeft).toBe(100));
    } finally {
      restore();
    }
  });
});
