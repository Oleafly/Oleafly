// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsToggleRow } from "./SettingsToggleRow";

const LABEL = "Feature";
const DESCRIPTION = "A useful setting.";
const SHORTCUT = "F11";

describe("SettingsToggleRow", () => {
  it("supports pointer and keyboard toggles in both states", () => {
    const onChange = vi.fn();
    const view = render(
      <SettingsToggleRow label={LABEL} checked={false} onChange={onChange} />,
    );
    const toggle = screen.getByRole("switch", { name: LABEL });

    fireEvent.click(toggle);
    fireEvent.keyDown(toggle, { key: "Enter" });
    fireEvent.keyDown(toggle, { key: " " });
    fireEvent.keyDown(toggle, { key: "ArrowRight" });
    fireEvent.keyDown(toggle, { key: " ", repeat: true });
    fireEvent.keyDown(toggle, { key: "Enter", repeat: true });
    expect(onChange.mock.calls).toEqual([[true], [true], [true]]);

    view.rerender(
      <SettingsToggleRow
        label={LABEL}
        description={DESCRIPTION}
        checked
        onChange={onChange}
      />,
    );
    expect(screen.getByText(DESCRIPTION)).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("draws its switch with the design-system switch's theme tokens", () => {
    const view = render(<SettingsToggleRow label={LABEL} checked={false} onChange={vi.fn()} />);
    const track = screen.getByRole("switch", { name: LABEL }).querySelector("[data-state]");
    expect(track).toHaveAttribute("data-state", "unchecked");
    expect(track).toHaveClass("dark:data-[state=unchecked]:bg-card", "data-[state=checked]:bg-primary");
    view.rerender(<SettingsToggleRow label={LABEL} checked onChange={vi.fn()} />);
    expect(track).toHaveAttribute("data-state", "checked");
    expect(track?.firstElementChild).toHaveAttribute("data-state", "checked");
  });

  it("shows an adornment beside the label", () => {
    render(
      <SettingsToggleRow
        label={LABEL}
        checked={false}
        onChange={vi.fn()}
        adornment={<kbd data-testid="hint">{SHORTCUT}</kbd>}
      />,
    );
    expect(screen.getByRole("switch", { name: LABEL })).toContainElement(screen.getByTestId("hint"));
  });

  it("shows an icon to the left of the label", () => {
    render(
      <SettingsToggleRow
        label={LABEL}
        description={DESCRIPTION}
        checked={false}
        onChange={vi.fn()}
        icon={<svg data-testid="row-icon" />}
      />,
    );
    const toggle = screen.getByRole("switch", { name: LABEL });
    const icon = screen.getByTestId("row-icon");
    expect(toggle).toContainElement(icon);
    expect(icon.compareDocumentPosition(screen.getByText(LABEL)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(icon.compareDocumentPosition(screen.getByText(DESCRIPTION)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("ignores clicks and keys while disabled", () => {
    const onChange = vi.fn();
    render(<SettingsToggleRow label={LABEL} checked={false} onChange={onChange} disabled />);
    const toggle = screen.getByRole("switch", { name: LABEL });
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveAttribute("tabindex", "-1");
    fireEvent.click(toggle);
    fireEvent.keyDown(toggle, { key: "Enter" });
    fireEvent.keyDown(toggle, { key: " " });
    expect(onChange).not.toHaveBeenCalled();
  });
});
