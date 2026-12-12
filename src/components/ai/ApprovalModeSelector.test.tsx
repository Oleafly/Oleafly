// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ApprovalMode } from "@oleafly/ai-tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { type ToolbarControl, ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { type AccessControlInput, accessControl, builtInAccessChoices } from "./ApprovalModeSelector";

const t = i18n.getFixedT<["common", "ai"]>(null, ["common", "ai"]);

function access(overrides: Partial<AccessControlInput> = {}): ToolbarControl {
  const control = accessControl({
    t,
    items: builtInAccessChoices(t),
    mode: "ask-for-approval",
    onChange: vi.fn(),
    onOpenProjectRules: vi.fn(),
    ...overrides,
  });
  if (!control) throw new Error("expected the access control");
  return control;
}

function collapsed(control: ToolbarControl) {
  if (!control.collapsed) throw new Error("expected a collapsed form");
  return control.collapsed;
}

function openAccess(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("accessControl", () => {
  it("gives the composer's access control the shared control look, with no tinted pill", () => {
    render(access({ mode: "approve-for-me" }).render());

    const trigger = screen.getByRole("button", { name: "Approval mode. Approve for me" });
    expect(trigger).toHaveClass("h-7", "rounded-lg", "px-2", "gap-1.5", "text-sm", "font-medium");
    expect(trigger.className).not.toMatch(/\b(?:bg|border)-(?:emerald|amber|red|sky)-/u);
  });

  it("offers the four modes with padlock icons, and marks only Full access as risky", () => {
    const choices = builtInAccessChoices(t);
    expect(choices.map((choice) => [choice.value, choice.label, Boolean(choice.destructive)])).toEqual([
      ["ask-for-approval", "Ask for approval", false],
      ["approve-for-me", "Approve for me", false],
      ["full-access", "Full access", true],
      ["custom", "Custom (approvals.toml)", false],
    ]);
    expect(choices.every((choice) => choice.description && choice.icon)).toBe(true);
  });

  it("shows the mode's icon, name and chevron, and only the icon when collapsed", () => {
    const control = access({ mode: "approve-for-me" });
    const { unmount } = render(control.render());
    const bar = screen.getByTestId("ai-access-picker");
    expect(bar).toHaveAccessibleName("Approval mode. Approve for me");
    expect(bar).toHaveTextContent("Approve for me");
    expect(bar.querySelectorAll("svg")).toHaveLength(2);
    unmount();
    render(collapsed(control).render());
    const icon = screen.getByTestId("ai-access-picker");
    expect(icon).toHaveAccessibleName("Approval mode. Approve for me");
    expect(icon).not.toHaveTextContent("Approve for me");
    expect(icon.querySelectorAll("svg")).toHaveLength(1);
    expect(collapsed(control).width).toBeLessThan(control.width);
  });

  it("tints only the Full access icon", () => {
    render(access({ mode: "full-access" }).render());
    const trigger = screen.getByRole("button", { name: "Approval mode. Full access" });
    expect(trigger.querySelector("svg")).toHaveClass("text-destructive");
    expect(trigger).not.toHaveClass("text-destructive");
    expect(screen.getByText("Full access")).not.toHaveClass("text-destructive");
  });

  it("names the mode and says what it does in its tooltip", () => {
    vi.useFakeTimers();
    render(access({ mode: "custom" }).render());
    fireEvent.mouseEnter(screen.getByTestId("ai-access-picker").parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Custom (approvals.toml)");
    expect(tooltip).toHaveTextContent("Use the rules in approvals.toml.");
  });

  it("switches modes from radio rows with descriptions, and opens the project rules", async () => {
    const onChange = vi.fn<(mode: ApprovalMode) => void>();
    const onOpenProjectRules = vi.fn();
    const { rerender } = render(access({ onChange }).render());
    openAccess(screen.getByTestId("ai-access-picker"));
    const menu = await screen.findByRole("menu");
    const rows = await within(menu).findAllByRole("menuitemradio");
    expect(rows).toHaveLength(4);
    expect(screen.getByTestId("ai-access-ask-for-approval")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("ai-access-ask-for-approval").querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(screen.getByTestId("ai-access-full-access")).toHaveTextContent("Run tool actions without asking");
    fireEvent.click(screen.getByTestId("ai-access-full-access"));
    expect(onChange).toHaveBeenCalledWith("full-access");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    rerender(access({ onOpenProjectRules }).render());
    openAccess(screen.getByTestId("ai-access-picker"));
    fireEvent.click(await screen.findByTestId("ai-access-project-rules"));
    expect(onOpenProjectRules).toHaveBeenCalledOnce();
  });

  it("folds into More last, after every control with a fold order, as a submenu of the modes", async () => {
    const onChange = vi.fn<(mode: ApprovalMode) => void>();
    const control = access({ onChange });
    expect(control.foldOrder).toBeUndefined();
    render(<ToolbarOverflow label={"More controls"} controls={[control]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Approval mode. Ask for approval" }));
    fireEvent.click(await screen.findByTestId("ai-access-full-access"));
    expect(onChange).toHaveBeenCalledWith("full-access");
  });

  it("stays visible but locked while a turn runs, with the reason in its tooltip", () => {
    vi.useFakeTimers();
    render(access({ disabled: true }).render());
    const trigger = screen.getByTestId("ai-access-picker");
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    openAccess(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole("tooltip")).toHaveTextContent("You can change this when the assistant finishes.");
  });

  it("shows the first mode for a saved mode it does not know, and passes on only real modes", async () => {
    const onChange = vi.fn<(mode: ApprovalMode) => void>();
    const items = [...builtInAccessChoices(t), { value: "review-later", label: "Review later", testId: "ai-access-review-later" }];
    render(access({ items, mode: "auto-review", onChange }).render());

    const trigger = screen.getByRole("button", { name: "Approval mode. Ask for approval" });
    openAccess(trigger);
    expect(await screen.findByTestId("ai-access-ask-for-approval")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByTestId("ai-access-review-later"));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("is absent when no modes are offered", () => {
    expect(
      accessControl({ t, items: [], mode: "ask-for-approval", onChange: vi.fn(), onOpenProjectRules: vi.fn() }),
    ).toBeNull();
  });
});
