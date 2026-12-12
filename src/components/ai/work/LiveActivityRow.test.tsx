// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { LiveActivityRow } from "./LiveActivityRow";

const THINKING = enAi.chat.timeline.thinking;

let viewport: IntersectionObserverStub | null = null;

afterEach(() => {
  viewport?.restore();
  viewport = null;
});

describe("LiveActivityRow", () => {
  it("sweeps a highlight over the muted label through the assistant-only overlay", () => {
    const { container } = render(<LiveActivityRow label={THINKING} testId="thinking-row" />);

    const row = screen.getByTestId("thinking-row");
    expect(row).toHaveTextContent(new RegExp(`^${THINKING}`));
    const overlay = row.querySelector(".ai-shimmer-overlay");
    expect(overlay).toHaveTextContent(THINKING);
    expect(overlay).toHaveAttribute("aria-hidden", "true");
    expect(overlay?.parentElement).toHaveClass("relative", "truncate", "text-muted-foreground");
    expect(row.querySelector(".lucide-brain")).toHaveClass("ai-shimmer-icon", "ai-shimmer-timeline");
    expect(container.querySelector(".ai-shimmer")).toBeNull();
  });

  it("holds still while it is off screen and moves again once it scrolls back", () => {
    viewport = installIntersectionObserverStub(() => false);
    const { container } = render(<LiveActivityRow label={THINKING} />);

    expect(container.querySelector(".ai-shimmer-overlay")).toBeNull();
    expect(container.querySelector(".ai-shimmer-icon")).toBeNull();
    expect(container).toHaveTextContent(THINKING);

    act(() => viewport?.setVisible(() => true));

    expect(container.querySelector(".ai-shimmer-overlay")).not.toBeNull();
    expect(container.querySelector(".ai-shimmer-icon")).not.toBeNull();
  });

  it("stops watching once it is gone", () => {
    viewport = installIntersectionObserverStub();
    const view = render(<LiveActivityRow label={THINKING} />);
    expect(viewport.observed()).toHaveLength(1);

    view.unmount();

    expect(viewport.observed()).toHaveLength(0);
  });
});
