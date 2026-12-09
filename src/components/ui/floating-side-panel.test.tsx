// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FloatingSidePanel } from "./floating-side-panel";

const TITLE = "Notes";
const CLOSE = "Close notes";
const BODY = "Panel body";

describe("FloatingSidePanel", () => {
  it("shows a titled panel whose close button calls onClose", () => {
    const onClose = vi.fn();
    render(
      <FloatingSidePanel id="notes" open side="right" title={TITLE} closeLabel={CLOSE} onClose={onClose}>
        <p>{BODY}</p>
      </FloatingSidePanel>,
    );

    const panel = screen.getByRole("complementary", { name: TITLE });
    expect(panel).toHaveAttribute("id", "notes");
    expect(panel).not.toHaveAttribute("inert");
    expect(panel).toHaveClass("right-2", "translate-x-0");
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(screen.getByText(BODY)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: CLOSE }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("slides out towards its own edge and goes inert when closed", () => {
    const { container, rerender } = render(
      <FloatingSidePanel open={false} side="left" title={TITLE} closeLabel={CLOSE} onClose={vi.fn()}>
        {BODY}
      </FloatingSidePanel>,
    );
    const panel = container.querySelector("aside") as HTMLElement;
    expect(panel).toHaveClass("left-2", "-translate-x-[calc(100%_+_1rem)]");
    expect(panel).toHaveAttribute("inert");

    rerender(
      <FloatingSidePanel open={false} side="right" title={TITLE} closeLabel={CLOSE} onClose={vi.fn()}>
        {BODY}
      </FloatingSidePanel>,
    );
    expect(panel).toHaveClass("right-2", "translate-x-[calc(100%_+_1rem)]");
  });

  it("takes a width, a separate accessible name, header actions, and a toolbar and a footer outside the scrolling body", () => {
    render(
      <FloatingSidePanel
        open
        side="right"
        title={TITLE}
        ariaLabel="Annotation list"
        closeLabel={CLOSE}
        onClose={vi.fn()}
        width="20rem"
        headerActions={<button type="button">{"Export"}</button>}
        toolbar={<button type="button">{"Next"}</button>}
        footer={<button type="button">{"Send"}</button>}
      >
        {BODY}
      </FloatingSidePanel>,
    );
    const panel = screen.getByRole("complementary", { name: "Annotation list" });
    expect(panel.style.getPropertyValue("--floating-side-panel-width")).toBe("20rem");
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    const body = screen.getByText(BODY).closest("[data-side-panel-body]");
    const send = screen.getByRole("button", { name: "Send" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(body).not.toBeNull();
    expect(body?.contains(send)).toBe(false);
    expect(body?.contains(next)).toBe(false);
    expect(panel.contains(send)).toBe(true);
    expect(next.compareDocumentPosition(body as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("docks as a full-height column on the app surface, and leaves the layout when closed", () => {
    const { container, rerender } = render(
      <FloatingSidePanel open docked side="left" title={TITLE} closeLabel={CLOSE} onClose={vi.fn()} width="22rem">
        {BODY}
      </FloatingSidePanel>,
    );
    const panel = container.querySelector("aside") as HTMLElement;
    expect(panel).toHaveAttribute("data-docked", "true");
    expect(panel).toHaveClass("flex", "h-full", "w-full", "border-r", "bg-background");
    for (const floating of ["absolute", "rounded-lg", "shadow-xl", "translate-x-0", "transition-transform"]) {
      expect(panel).not.toHaveClass(floating);
    }
    expect(panel).not.toHaveClass("hidden");
    rerender(
      <FloatingSidePanel open={false} docked side="right" title={TITLE} closeLabel={CLOSE} onClose={vi.fn()}>
        {BODY}
      </FloatingSidePanel>,
    );
    expect(panel).toHaveClass("hidden", "border-l");
    expect(panel).toHaveAttribute("inert");
  });

  it("has no close button when nothing closes it", () => {
    render(
      <FloatingSidePanel open docked side="left" title={TITLE} headerActions={<button type="button">{"End"}</button>}>
        {BODY}
      </FloatingSidePanel>,
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["End"]);
  });
});
