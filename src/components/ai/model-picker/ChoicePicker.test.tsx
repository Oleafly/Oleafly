// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { slideTo } from "@/components/ai/acp/tests/slide-to";
import { Gauge, Globe, Settings2 } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { type ChoiceInput, ChoicePicker, choicePickerControl, type ToggleInput, toggleControl } from "./ChoicePicker";
import { COMPOSER_ICON_WIDTH } from "./composer-control";

const ITEMS: ChoiceItem[] = [
  { value: "low", label: "Low", testId: "choice-low" },
  { value: "high", label: "High", description: "Thinks longer", testId: "choice-high" },
];

function input(overrides: Partial<ChoiceInput> = {}): ChoiceInput {
  return {
    id: "effort",
    items: ITEMS,
    value: "low",
    onChange: vi.fn(),
    name: "Effort level",
    icon: Gauge,
    heading: "Effort",
    tooltip: ["Effort level", "How hard it thinks"],
    testId: "choice-trigger",
    ...overrides,
  };
}

function toggle(overrides: Partial<ToggleInput> = {}): ToggleInput {
  return {
    id: "web",
    label: "Web",
    name: "Web access",
    icon: Globe,
    pressed: false,
    onChange: vi.fn(),
    tooltip: ["Web access", "Turn on web search"],
    testId: "toggle-trigger",
    ...overrides,
  };
}

function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ChoicePicker", () => {
  it("shows only the chosen label and a chevron on the bar, named by the input", () => {
    render(<ChoicePicker {...input()} form="bar" />);
    const trigger = screen.getByTestId("choice-trigger");
    expect(trigger).toHaveAccessibleName("Effort level");
    expect(trigger).toHaveTextContent("Low");
    expect(trigger).toHaveAttribute("data-form", "bar");
    expect(trigger.querySelectorAll("svg")).toHaveLength(1);
  });

  it("draws only the icon in the collapsed form and keeps the name", () => {
    render(<ChoicePicker {...input()} form="collapsed" />);
    const trigger = screen.getByTestId("choice-trigger");
    expect(trigger).toHaveAccessibleName("Effort level");
    expect(trigger).not.toHaveTextContent("Low");
    expect(trigger).toHaveClass("w-7");
    expect(trigger.querySelectorAll("svg")).toHaveLength(1);
  });

  it("lists the choices as radio rows with the chosen one ticked, and picks one", async () => {
    const onChange = vi.fn();
    render(<ChoicePicker {...input({ onChange })} form="bar" />);
    openMenu(screen.getByTestId("choice-trigger"));
    const menu = await screen.findByRole("menu");
    const rows = await within(menu).findAllByRole("menuitemradio");
    expect(rows.map((row) => row.textContent)).toEqual(["Low", "HighThinks longer"]);
    expect(screen.getByTestId("choice-low")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("choice-low").querySelector('[data-slot="check-badge"]')).not.toBeNull();
    expect(screen.getByTestId("choice-high")).toHaveAttribute("aria-checked", "false");
    expect(within(menu).getByRole("group", { name: "Effort" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("choice-high"));
    expect(onChange).toHaveBeenCalledWith("high");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("opens from a keyboard or script click too", async () => {
    render(<ChoicePicker {...input()} form="bar" />);
    fireEvent.click(screen.getByTestId("choice-trigger"));
    expect(await screen.findByRole("menu")).toBeInTheDocument();
  });

  it("tints only a destructive choice's icon and shows the chosen item's icon", () => {
    const LockOpenIcon = (props: { className?: string }) => <svg data-testid="danger-icon" {...props} />;
    render(
      <ChoicePicker
        {...input({
          items: [{ value: "full", label: "Full access", icon: LockOpenIcon, destructive: true }],
          value: "full",
          showIcon: true,
        })}
        form="bar"
      />,
    );
    const trigger = screen.getByTestId("choice-trigger");
    expect(screen.getByTestId("danger-icon")).toHaveClass("text-destructive");
    expect(trigger).not.toHaveClass("text-destructive");
    expect(trigger).toHaveTextContent("Full access");
  });

  it("stays reachable but does not open while locked, and says why in its tooltip", async () => {
    vi.useFakeTimers();
    render(<ChoicePicker {...input({ disabled: true, reason: "Wait for the turn to end" })} form="bar" />);
    const trigger = screen.getByTestId("choice-trigger");
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    expect(trigger).not.toBeDisabled();
    openMenu(trigger);
    fireEvent.click(trigger);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.mouseEnter(trigger.parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Effort level");
    expect(tooltip).toHaveTextContent("How hard it thinks");
    expect(tooltip).toHaveTextContent("Wait for the turn to end");
  });

  it("keeps the lock reason out of the tooltip while it can be changed", () => {
    vi.useFakeTimers();
    render(<ChoicePicker {...input({ reason: "Wait for the turn to end" })} form="bar" />);
    fireEvent.mouseEnter(screen.getByTestId("choice-trigger").parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("Wait for the turn to end");
  });

  it("ends the choices with the footer note", async () => {
    render(<ChoicePicker {...input({ footer: "One mode is turned off here" })} form="bar" />);
    openMenu(screen.getByTestId("choice-trigger"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("One mode is turned off here")).toBeVisible();
  });

  it("closes when it locks while open and stays closed once it unlocks", async () => {
    const props = input();
    const { rerender } = render(<ChoicePicker {...props} form="bar" />);
    openMenu(screen.getByTestId("choice-trigger"));
    await screen.findByRole("menu");
    rerender(<ChoicePicker {...props} disabled form="bar" />);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    rerender(<ChoicePicker {...props} form="bar" />);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("skips rendering again while its props stay the same", () => {
    const items = [...ITEMS];
    const find = vi.spyOn(items, "find");
    const props = input({ items });
    const { rerender } = render(<ChoicePicker {...props} form="bar" />);
    const renders = find.mock.calls.length;
    expect(renders).toBeGreaterThan(0);
    rerender(<ChoicePicker {...props} form="bar" />);
    expect(find.mock.calls.length).toBe(renders);
    rerender(<ChoicePicker {...props} value="high" form="bar" />);
    expect(find.mock.calls.length).toBeGreaterThan(renders);
  });

  it("ends the menu with its action row", async () => {
    const onSelect = vi.fn();
    render(
      <ChoicePicker
        {...input({ action: { label: "Edit rules", icon: Settings2, onSelect, testId: "choice-action" } })}
        form="bar"
      />,
    );
    openMenu(screen.getByTestId("choice-trigger"));
    fireEvent.click(await screen.findByTestId("choice-action"));
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("puts focus back at the end of the prompt when the menu closes inside a composer", async () => {
    render(
      <div data-composer-shell="">
        <textarea aria-label={"Prompt"} defaultValue={"Draft text"} />
        <ChoicePicker {...input()} form="bar" />
      </div>,
    );
    openMenu(screen.getByTestId("choice-trigger"));
    fireEvent.click(await screen.findByTestId("choice-high"));
    const prompt = screen.getByRole("textbox", { name: "Prompt" }) as HTMLTextAreaElement;
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(prompt.selectionStart).toBe("Draft text".length);
  });
});

describe("choicePickerControl", () => {
  it("is absent without choices", () => {
    expect(choicePickerControl(input({ items: [] }))).toBeNull();
  });

  it("measures its bar and collapsed forms and renders each", () => {
    const control = choicePickerControl(input());
    if (!control?.collapsed) throw new Error("expected a collapsible control");
    expect(control.id).toBe("effort");
    expect(control.width).toBeGreaterThan(COMPOSER_ICON_WIDTH);
    expect(control.collapsed.width).toBe(COMPOSER_ICON_WIDTH);
    const { unmount } = render(control.render());
    expect(screen.getByTestId("choice-trigger")).toHaveAttribute("data-form", "bar");
    unmount();
    render(control.collapsed.render());
    expect(screen.getByTestId("choice-trigger")).toHaveAttribute("data-form", "collapsed");
  });

  it("folds into More as a submenu of the same radio rows", async () => {
    const onChange = vi.fn();
    const control = choicePickerControl(input({ onChange }));
    if (!control) throw new Error("expected a control");
    render(<ToolbarOverflow label={"More controls"} controls={[control]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Effort level" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /High/ }));
    expect(onChange).toHaveBeenCalledWith("high");
  });
});

describe("a choice shown as a card", () => {
  const card = { shortcut: "assistantEffort" as const, toggle: { label: "Fast", pressed: false, onChange: vi.fn(), testId: "card-fast" } };

  it("puts the choices on a slider, steps through them with the shortcut and keeps open while locked", async () => {
    const onChange = vi.fn();
    const props = input({ onChange, card, footer: "Applies to new turns." });
    const { rerender } = render(<ChoicePicker {...props} form="bar" />);
    fireEvent.click(screen.getByTestId("choice-trigger"));
    const slider = await screen.findByRole("slider");
    await slideTo("high");
    expect(onChange).toHaveBeenCalledWith("high");
    fireEvent.keyDown(slider, { key: "t", ctrlKey: true });
    expect(onChange).toHaveBeenCalledTimes(2);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Applies to new turns.");
    fireEvent.click(within(dialog).getByRole("switch", { name: "Fast" }));
    expect(card.toggle.onChange).toHaveBeenCalledWith(true);

    rerender(<ChoicePicker {...props} disabled reason="Wait for the turn" form="bar" />);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("dialog")).toHaveTextContent("Wait for the turn");
    fireEvent.keyDown(slider, { key: "t", ctrlKey: true });
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("turns the card off inside More while the control is locked, with the reason", async () => {
    const control = choicePickerControl(input({ card: { ...card, note: "Applies after this turn." }, disabled: true, reason: "Wait for the turn" }));
    if (!control) throw new Error("expected a control");
    expect(control.run).toBeUndefined();
    render(<ToolbarOverflow label={"More controls"} controls={[control]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Effort level" }));
    const slider = await screen.findByRole("slider");
    expect(slider).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(screen.getByText("Wait for the turn")).toBeInTheDocument();
    expect(screen.getByText("Applies after this turn.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Fast" })).toBeDisabled();
  });
});

describe("choice markers, bar labels and badges", () => {
  it("draws the chosen item's marker in place of the icon and its bar label on the bar", () => {
    const items: ChoiceItem[] = [
      { value: "", label: "None", barLabel: "Persona", marker: <span data-testid="empty-swatch" /> },
      { value: "p1", label: "Copyeditor", marker: <span data-testid="p1-swatch" /> },
    ];
    const { rerender } = render(<ChoicePicker {...input({ items, value: "", showIcon: true })} form="bar" />);
    const trigger = screen.getByTestId("choice-trigger");
    expect(trigger).toHaveTextContent("Persona");
    expect(within(trigger).getByTestId("empty-swatch")).toBeInTheDocument();
    expect(trigger.querySelector("svg.lucide-gauge")).toBeNull();
    rerender(<ChoicePicker {...input({ items, value: "p1", showIcon: true })} form="collapsed" />);
    expect(within(screen.getByTestId("choice-trigger")).getByTestId("p1-swatch")).toBeInTheDocument();
    expect(screen.getByTestId("choice-trigger")).not.toHaveTextContent("Copyeditor");
  });

  it("lists each row's marker and keeps the menu label, with a badge at the end of a row", async () => {
    const items: ChoiceItem[] = [
      { value: "", label: "None", barLabel: "Persona", marker: <span data-testid="row-swatch" />, testId: "row-none" },
      { value: "max", label: "Max", badge: "Default", testId: "row-max" },
    ];
    render(<ChoicePicker {...input({ items, value: "" })} form="bar" />);
    openMenu(screen.getByTestId("choice-trigger"));
    await screen.findByRole("menu");
    expect(screen.getByTestId("row-none")).toHaveTextContent("None");
    expect(within(screen.getByTestId("row-none")).getByTestId("row-swatch")).toBeInTheDocument();
    expect(screen.getByTestId("row-max")).toHaveTextContent("MaxDefault");
    expect(within(screen.getByTestId("row-max")).getByText("Default")).toHaveClass("ml-auto");
  });
});

describe("a control with nothing to choose", () => {
  it("reads the fallback in a control that cannot open", () => {
    const control = choicePickerControl(input({ items: [], value: null, fallback: "Agent default", showIcon: true }));
    if (!control) throw new Error("expected a control for the fallback");
    render(control.render());
    const trigger = screen.getByTestId("choice-trigger");
    expect(trigger).toHaveTextContent("Agent default");
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    openMenu(trigger);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(control.renderMenu()).toBeNull();
  });

  it("keeps its fold order", () => {
    expect(choicePickerControl({ ...input(), foldOrder: 3 })?.foldOrder).toBe(3);
    expect(choicePickerControl(input())?.foldOrder).toBeUndefined();
  });
});

describe("toggleControl", () => {
  it("is a pressed button with its icon and short label, named in full", () => {
    const onChange = vi.fn();
    const control = toggleControl(toggle({ onChange }));
    render(control.render());
    const button = screen.getByTestId("toggle-trigger");
    expect(button).toHaveAccessibleName("Web access");
    expect(button).toHaveTextContent("Web");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveClass("h-7", "rounded-lg");
    expect(button).not.toHaveClass("bg-primary/10");
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("tints while pressed, turns off on the next press and marks the More button", () => {
    const onChange = vi.fn();
    const control = toggleControl(toggle({ pressed: true, onChange }));
    expect(control.active).toBe(true);
    render(control.render());
    const button = screen.getByTestId("toggle-trigger");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveAttribute("data-state", "on");
    expect(button).toHaveClass("bg-primary/10");
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("keeps its label and folds into More instead of shrinking to an icon", () => {
    const control = toggleControl(toggle());
    expect(control.collapsed).toBeUndefined();
    expect(control.width).toBeGreaterThan(COMPOSER_ICON_WIDTH);
    render(control.render());
    const button = screen.getByTestId("toggle-trigger");
    expect(button).toHaveTextContent("Web");
    expect(button).not.toHaveClass("w-7");
  });

  it("stays reachable but does nothing while locked, and says why", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(toggleControl(toggle({ onChange, disabled: true, reason: "Wait for the turn to end" })).render());
    const button = screen.getByTestId("toggle-trigger");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Wait for the turn to end");
  });

  it("puts an attention dot on the button", () => {
    render(toggleControl(toggle({ pressed: true, attention: true })).render());
    expect(screen.getByTestId("toggle-trigger").querySelector("[data-attention]")).not.toBeNull();
  });

  it("folds into More as a check item that flips it", () => {
    const onChange = vi.fn();
    const control = toggleControl({ ...toggle({ pressed: true, onChange }), foldOrder: 2 });
    expect(control.foldOrder).toBe(2);
    render(<ToolbarOverflow label={"More controls"} controls={[control]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    const item = screen.getByRole("menuitemcheckbox", { name: "Web access" });
    expect(item).toHaveAttribute("aria-checked", "true");
    fireEvent.click(item);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
