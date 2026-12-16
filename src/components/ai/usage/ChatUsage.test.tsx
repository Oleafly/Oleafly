// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json";
import enUsage from "@/i18n/locales/en/usage.json";
import { ChatUsage } from "./ChatUsage";

const USED = {
  context: { used: 160_000, size: 200_000 },
  lastTurn: { inputTokens: 1200, outputTokens: 340 },
  session: { inputTokens: 5000, outputTokens: 1000, turns: 2 },
};

describe("ChatUsage", () => {
  it("puts the chat's totals in cards first, then the context and the last run", () => {
    render(<ChatUsage snapshot={USED} />);
    const totals = screen.getByTestId("ai-chat-usage");
    expect(within(totals).getAllByRole("term").map((term) => term.textContent)).toEqual([enAi.usage.runs, enAi.usage.tokens]);
    expect(totals).toHaveTextContent("6,000");
    const order = [...document.querySelectorAll("[data-testid]")].map((node) => node.getAttribute("data-testid"));
    expect(order).toEqual(["ai-chat-usage", "usage-context", "ai-run-usage"]);
    expect(screen.getByRole("heading", { name: enAi.usage.context })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enAi.usage.refreshPlan })).toBeNull();
  });

  it("stretches the last card over both columns when the cards do not pair up", () => {
    const { rerender } = render(<ChatUsage snapshot={USED} />);
    const grid = () => screen.getByTestId("ai-run-usage").parentElement;
    expect(grid()).toHaveClass("md:[&>:last-child]:col-span-2");
    rerender(<ChatUsage snapshot={{ ...USED, models: [{ model: "haiku", tokens: 6000 }] }} />);
    expect(grid()).not.toHaveClass("md:[&>:last-child]:col-span-2");
  });

  it("shows one message for a chat that has used nothing, with its refresh and notes", () => {
    const onRefreshPlan = vi.fn();
    const trimmed = "Only the last 24 turns of this chat were sent to the model.";
    render(<ChatUsage snapshot={{ context: { used: 0, size: 200_000 }, notes: [trimmed] }} onRefreshPlan={onRefreshPlan} />);
    expect(screen.getByText(enAi.usage.empty)).toBeInTheDocument();
    expect(screen.getByText(enUsage.dialog.noneDescription)).toBeInTheDocument();
    expect(screen.queryByTestId("usage-context")).toBeNull();
    expect(screen.getByTestId("usage-notes")).toHaveTextContent(trimmed);
    fireEvent.click(screen.getByRole("button", { name: enAi.usage.refreshPlan }));
    expect(onRefreshPlan).toHaveBeenCalledOnce();
  });

  it("shows an agent's plan limits before the chat has used anything", () => {
    render(<ChatUsage snapshot={{ plan: { windows: [{ id: "5h", label: "5 hours", utilization: 0.4 }] } }} />);
    expect(screen.getByTestId("usage-plan")).toHaveTextContent("5 hours");
    expect(screen.queryByText(enAi.usage.empty)).toBeNull();
  });
});
