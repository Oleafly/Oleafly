// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SegmentedControl } from "./segmented-control";

const OPTIONS = [
  { value: "unified", label: "Unified view", icon: <svg aria-hidden /> },
  { value: "split", label: "Split view", icon: <svg aria-hidden /> },
  { value: "word", label: "Word view", icon: <svg aria-hidden /> },
] as const;

type Value = (typeof OPTIONS)[number]["value"];

function Control({ iconOnly = false, onChange }: Readonly<{ iconOnly?: boolean; onChange?: (value: Value) => void }>) {
  const [value, setValue] = useState<Value>("unified");
  return (
    <SegmentedControl
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      options={OPTIONS}
      ariaLabel="Diff layout"
      iconOnly={iconOnly}
    />
  );
}

describe("SegmentedControl", () => {
  it("is one radio group whose chosen option is checked and the only tab stop", () => {
    render(<Control />);
    const group = screen.getByRole("radiogroup", { name: "Diff layout" });
    const radios = screen.getAllByRole("radio");
    expect(group).toContainElement(radios[0]);
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    expect(radios[0]).toHaveTextContent("Unified view");
  });

  it("chooses by click and by arrow, Home and End keys, wrapping around and moving focus", () => {
    const onChange = vi.fn();
    render(<Control onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Split view" }));
    expect(onChange).toHaveBeenLastCalledWith("split");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Split view" }), { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Word view" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Word view" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("radio", { name: "Word view" }), { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith("unified");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Unified view" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("word");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Word view" }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("unified");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Unified view" }), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("word");
  });

  it("keeps each icon-only option's label as its name", () => {
    render(<Control iconOnly />);
    expect(screen.getByRole("radio", { name: "Split view" })).not.toHaveTextContent("Split view");
  });

  it("steps back one option with the up arrow and leaves other keys to the page", () => {
    const onChange = vi.fn();
    render(<Control onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Word view" }));

    fireEvent.keyDown(screen.getByRole("radio", { name: "Word view" }), { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith("split");
    expect(screen.getByRole("radio", { name: "Split view" })).toHaveFocus();

    expect(fireEvent.keyDown(screen.getByRole("radio", { name: "Split view" }), { key: "Tab" })).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("keeps the first option the tab stop while the value matches none of them", () => {
    render(<SegmentedControl value="other" onValueChange={vi.fn()} options={OPTIONS} ariaLabel="Diff layout" />);

    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false", "false"]);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
  });

  it("comes in a small size, with square icon-only segments", () => {
    const { rerender } = render(
      <SegmentedControl value="split" onValueChange={vi.fn()} options={OPTIONS} ariaLabel="Diff layout" size="sm" iconOnly />,
    );
    expect(screen.getByRole("radio", { name: "Split view" })).toHaveClass("min-h-6", "w-6");

    rerender(<SegmentedControl value="split" onValueChange={vi.fn()} options={OPTIONS} ariaLabel="Diff layout" size="sm" />);
    expect(screen.getByRole("radio", { name: "Split view" })).toHaveClass("min-h-6", "px-2.5");
    expect(screen.getByRole("radio", { name: "Split view" })).not.toHaveClass("w-6");
  });

  it("draws a badge after the label, also icon-only, and names an option by its own accessible name when it has one", () => {
    const time = "2.4s";
    const badged = [
      { value: "logs", label: "Logs", ariaLabel: "Logs, compiled with warnings", icon: <svg aria-hidden />, badge: <span data-testid="badge">{time}</span> },
      { value: "pdf", label: "PDF", icon: <svg aria-hidden /> },
    ] as const;
    const { rerender } = render(<SegmentedControl value="pdf" onValueChange={vi.fn()} options={badged} ariaLabel="Preview mode" size="sm" />);
    const logs = screen.getByRole("radio", { name: "Logs, compiled with warnings" });
    expect(logs.textContent).toBe("Logs2.4s");
    expect(logs.lastElementChild).toBe(screen.getByTestId("badge"));

    rerender(<SegmentedControl value="pdf" onValueChange={vi.fn()} options={badged} ariaLabel="Preview mode" size="sm" iconOnly />);
    const icon = screen.getByRole("radio", { name: "Logs, compiled with warnings" });
    expect(icon.textContent).toBe("2.4s");
    expect(icon.lastElementChild).toBe(screen.getByTestId("badge"));
    expect(icon).not.toHaveClass("w-6");
    expect(screen.getByRole("radio", { name: "PDF" })).toHaveClass("w-6");
  });

  it("lets one option drop its label while the others keep theirs", () => {
    const mixed = [
      { value: "logs", label: "Logs", icon: <svg aria-hidden />, iconOnly: true },
      { value: "pdf", label: "PDF", icon: <svg aria-hidden /> },
    ] as const;
    const { rerender } = render(<SegmentedControl value="pdf" onValueChange={vi.fn()} options={mixed} ariaLabel="Preview mode" size="sm" />);
    const logs = screen.getByRole("radio", { name: "Logs" });
    expect(logs.textContent).toBe("");
    expect(logs).toHaveAttribute("aria-label", "Logs");
    expect(logs).toHaveClass("w-6");
    const pdf = screen.getByRole("radio", { name: "PDF" });
    expect(pdf.textContent).toBe("PDF");
    expect(pdf).not.toHaveAttribute("aria-label");

    const worded = [{ ...mixed[0], iconOnly: false }, mixed[1]] as const;
    rerender(<SegmentedControl value="pdf" onValueChange={vi.fn()} options={worded} ariaLabel="Preview mode" size="sm" iconOnly />);
    expect(screen.getByRole("radio", { name: "Logs" }).textContent).toBe("Logs");
    expect(screen.getByRole("radio", { name: "PDF" }).textContent).toBe("");
  });

  describe("with disabled options", () => {
    const WITH_DISABLED = [
      { value: "unified", label: "Unified view" },
      { value: "split", label: "Split view", disabled: true, disabledReason: "Widen the pane first" },
      { value: "word", label: "Word view" },
    ] as const;

    function Gated({ onChange, initial = "unified" }: Readonly<{ onChange?: (value: string) => void; initial?: string }>) {
      const [value, setValue] = useState<string>(initial);
      return (
        <SegmentedControl
          value={value}
          onValueChange={(next) => {
            setValue(next);
            onChange?.(next);
          }}
          options={WITH_DISABLED}
          ariaLabel="Diff layout"
        />
      );
    }

    it("marks the option disabled, ignores a click on it and keeps it out of the tab order", () => {
      const onChange = vi.fn();
      render(<Gated onChange={onChange} />);
      const split = screen.getByRole("radio", { name: "Split view" });

      expect(split).toHaveAttribute("aria-disabled", "true");
      expect(split.tabIndex).toBe(-1);
      fireEvent.click(split);
      expect(onChange).not.toHaveBeenCalled();
      expect(split).toHaveAttribute("aria-checked", "false");
    });

    it("steps over disabled options with the arrow keys, Home and End", () => {
      const onChange = vi.fn();
      render(<Gated onChange={onChange} />);

      fireEvent.keyDown(screen.getByRole("radio", { name: "Unified view" }), { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith("word");
      expect(screen.getByRole("radio", { name: "Word view" })).toHaveFocus();
      fireEvent.keyDown(screen.getByRole("radio", { name: "Word view" }), { key: "ArrowRight" });
      expect(onChange).toHaveBeenLastCalledWith("unified");
      fireEvent.keyDown(screen.getByRole("radio", { name: "Unified view" }), { key: "ArrowLeft" });
      expect(onChange).toHaveBeenLastCalledWith("word");
      fireEvent.keyDown(screen.getByRole("radio", { name: "Word view" }), { key: "Home" });
      expect(onChange).toHaveBeenLastCalledWith("unified");
      fireEvent.keyDown(screen.getByRole("radio", { name: "Unified view" }), { key: "End" });
      expect(onChange).toHaveBeenLastCalledWith("word");
      expect(onChange).not.toHaveBeenCalledWith("split");
    });

    it("keeps the tab stop on an enabled option when the chosen one is disabled", () => {
      render(
        <SegmentedControl
          value="split"
          onValueChange={vi.fn()}
          options={WITH_DISABLED}
          ariaLabel="Diff layout"
        />,
      );

      expect(screen.getAllByRole("radio").map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    });

    it("explains why an option is disabled in a tooltip that still opens on hover", async () => {
      render(<Gated />);

      fireEvent.mouseEnter(screen.getByRole("radio", { name: "Split view" }).parentElement as HTMLElement);

      expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent("Widen the pane first");
    });
  });
});
