// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Users } from "lucide-react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { NavItem } from "./nav-item";

const LABEL = "People";
const LONG_LABEL = "Almacenamiento de datos";

describe("NavItem", () => {
  it("marks the current section, with no outline", () => {
    render(<NavItem icon={Users} label={LABEL} active />);
    const item = screen.getByRole("button", { name: "People" });
    expect(item).toHaveAttribute("aria-current", "page");
    expect(item).toHaveAttribute("type", "button");
    expect(item).toHaveClass("font-medium", "text-primary-foreground");
    expect(item.className).not.toMatch(/\b(outline|ring)-/);
  });

  it("wraps a label too long for the column instead of cutting it off", () => {
    render(<NavItem icon={Users} label={LONG_LABEL} active={false} />);
    const item = screen.getByRole("button", { name: LONG_LABEL });
    expect(item.className).not.toMatch(/\bwhitespace-nowrap\b/);
    expect(screen.getByText(LONG_LABEL)).toHaveClass("min-w-0", "break-words");
  });

  it("tints an inactive item on hover and keyboard focus and passes clicks and refs through", async () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(
      <NavItem
        ref={ref}
        icon={Users}
        label={LABEL}
        active={false}
        labelClassName="max-md:sr-only"
        data-testid="nav-people"
        onClick={onClick}
      />,
    );
    const item = screen.getByTestId("nav-people");
    expect(item).not.toHaveAttribute("aria-current");
    expect(item).toHaveClass("border-transparent", "hover:bg-background/60", "focus-visible:bg-focus");
    expect(screen.getByText("People")).toHaveClass("max-md:sr-only");
    expect(ref.current).toBe(item);
    await userEvent.setup().click(item);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
