// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Stepper, type StepperStep } from "./stepper";

const LABEL = "Steps";
const STEPS: readonly StepperStep[] = [
  { id: "kind", label: "Kind" },
  { id: "details", label: "Details" },
  { id: "generate", label: "Generate" },
  { id: "review", label: "Review" },
];

function item(id: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`li[data-step="${id}"]`);
  if (!found) throw new Error(`no step ${id}`);
  return found;
}

describe("Stepper", () => {
  it("is one list named by its label, with an item per step", () => {
    render(<Stepper ariaLabel={LABEL} current={1} steps={STEPS} />);
    const lists = screen.getAllByRole("list");
    expect(lists).toHaveLength(1);
    expect(screen.getByRole("list", { name: LABEL })).toBe(lists[0]);
    expect(within(lists[0]).getAllByRole("listitem").map((entry) => entry.textContent)).toEqual([
      "Kind",
      "2Details",
      "3Generate",
      "4Review",
    ]);
  });

  it("marks only the current step with aria-current", () => {
    render(<Stepper ariaLabel={LABEL} current={2} steps={STEPS} />);
    expect(item("generate")).toHaveAttribute("aria-current", "step");
    for (const id of ["kind", "details", "review"]) expect(item(id)).not.toHaveAttribute("aria-current");
  });

  it("gives each item its state", () => {
    render(<Stepper ariaLabel={LABEL} current={2} steps={STEPS} />);
    expect(STEPS.map((step) => item(step.id).dataset.state)).toEqual(["done", "done", "current", "ahead"]);
  });

  it("shows a check on finished steps and the number on the others", () => {
    render(<Stepper ariaLabel={LABEL} current={2} steps={STEPS} />);
    expect(item("kind").querySelector("svg.lucide-check")).not.toBeNull();
    expect(item("details").querySelector("svg.lucide-check")).not.toBeNull();
    expect(item("generate").querySelector("svg.lucide-check")).toBeNull();
    expect(item("generate")).toHaveTextContent("3Generate");
    expect(item("review").querySelector("svg.lucide-check")).toBeNull();
    expect(item("review")).toHaveTextContent("4Review");
  });

  it("lets a finished step be chosen again, with its index", () => {
    const onStepChange = vi.fn();
    render(<Stepper ariaLabel={LABEL} current={2} steps={STEPS} onStepChange={onStepChange} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Kind", "Details"]);
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "Kind" }));
    expect(onStepChange.mock.calls).toEqual([[1], [0]]);
  });

  it("keeps the current step and the steps ahead as plain text", () => {
    const onStepChange = vi.fn();
    render(<Stepper ariaLabel={LABEL} current={2} steps={STEPS} onStepChange={onStepChange} />);
    expect(within(item("generate")).queryByRole("button")).toBeNull();
    expect(within(item("review")).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByText("Generate"));
    fireEvent.click(screen.getByText("Review"));
    expect(onStepChange).not.toHaveBeenCalled();
  });

  it("draws no buttons without a handler", () => {
    render(<Stepper ariaLabel={LABEL} current={3} steps={STEPS} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(item("kind")).toHaveTextContent("Kind");
    expect(item("kind").dataset.state).toBe("done");
  });
});
