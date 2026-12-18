// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { UsageMeter } from "./UsageMeter";

beforeAll(async () => {
  const { initTestI18n } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
});

describe("UsageMeter", () => {
  it("opens the popover from the usage button", async () => {
    render(<UsageMeter snapshot={{ lastTurn: { inputTokens: 1200, outputTokens: 340 } }} />);

    fireEvent.click(screen.getByRole("button", { name: en.usage.ariaLabel }));

    expect(await screen.findByTestId("ai-usage-popover")).toBeInTheDocument();
    expect(screen.getByTestId("ai-run-usage")).toHaveTextContent("1,200");
  });

  it("draws the context ring on a round button the size of the other message box controls", () => {
    render(<UsageMeter snapshot={{ context: { used: 25, size: 100 } }} />);

    const button = screen.getByRole("button", { name: en.usage.ariaLabel });
    expect(button).toHaveClass("size-7", "rounded-full");
    expect(button.querySelector("[data-testid='ai-context-ring']")).toHaveAttribute("data-state", "known");
  });

  it("shows nothing until the chat has usage", () => {
    const view = render(<UsageMeter snapshot={{ notes: ["Cache usage is in the report."] }} />);
    expect(view.container).toBeEmptyDOMElement();

    view.rerender(<UsageMeter snapshot={{ session: { inputTokens: 40, outputTokens: 2 } }} />);
    expect(screen.getByTestId("ai-usage-meter")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.usage.ariaLabel })).toBeInTheDocument();
  });

  it("passes the plan refresh and the extra usage loader on to the popover", async () => {
    const onRefreshPlan = vi.fn();
    const loadExtras = vi.fn(async () => ({ budget: { spentUsd: 1.5, limitUsd: 5 } }));
    render(
      <UsageMeter
        snapshot={{ session: { inputTokens: 120, outputTokens: 30 } }}
        loadExtras={loadExtras}
        onRefreshPlan={onRefreshPlan}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: en.usage.ariaLabel }));
    fireEvent.click(await screen.findByRole("button", { name: en.usage.refreshPlan }));

    expect(onRefreshPlan).toHaveBeenCalledOnce();
    await waitFor(() => expect(loadExtras).toHaveBeenCalledOnce());
  });
});
