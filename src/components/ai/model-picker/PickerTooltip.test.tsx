// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ModelPickerModel } from "@/components/ai/assistant-contracts";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import PickerTooltip from "./PickerTooltip";

function model(overrides: Partial<ModelPickerModel> = {}): ModelPickerModel {
  return {
    runtime: "built-in",
    sources: [],
    selectedEntryId: "openai",
    selectedModelId: "gpt-sol",
    selectedLabel: "GPT Sol",
    onPick: vi.fn(),
    ...overrides,
  };
}

describe("PickerTooltip", () => {
  it("names the model with its effort under the context line, then says when the model is gone", () => {
    const { container } = render(
      <PickerTooltip
        unavailable
        model={model({
          effortLabel: "High",
          usage: { snapshot: { context: { used: 80, size: 100 } }, line: "80% of the context window used" },
        })}
      />,
    );
    const [ring, ...lines] = [...(container.firstElementChild as HTMLElement).children];
    expect(ring).toBe(screen.getByTestId("ai-context-ring"));
    expect(ring).toHaveAttribute("data-state", "known");
    expect(lines.map((line) => line.textContent)).toEqual([
      "80% of the context window used",
      en.models.withEffort.replace("{{model}}", "GPT Sol").replace("{{effort}}", "High"),
      en.models.unavailableNote,
    ]);
    expect(lines[1]).toHaveClass("col-start-2");
    expect(lines[2]).toHaveClass("col-start-2");
  });

  it("says the context window is unknown when the usage has a context but no line", () => {
    const { container } = render(
      <PickerTooltip model={model({ usage: { snapshot: { context: { used: 5, size: 0 } }, line: null } })} />,
    );
    expect(screen.getByTestId("ai-context-ring")).toHaveAttribute("data-state", "unknown");
    expect(container).toHaveTextContent(en.usage.contextUnknown);
  });

  it("leaves the context ring out when the usage knows nothing about the context", () => {
    const { container } = render(
      <PickerTooltip unavailable model={model({ usage: { snapshot: {}, line: null } })} />,
    );
    expect(screen.queryByTestId("ai-context-ring")).toBeNull();
    expect(container).not.toHaveTextContent(en.usage.contextUnknown);
    expect([...container.querySelectorAll("span")].map((line) => line.textContent)).toEqual([
      "GPT Sol",
      en.models.unavailableNote,
    ]);
  });

  it("names just the model when there is no usage, effort or missing model to report", () => {
    const { container } = render(<PickerTooltip model={model()} />);
    expect(container).toHaveTextContent(/^GPT Sol$/);
    expect(screen.queryByTestId("ai-context-ring")).toBeNull();
  });
});
