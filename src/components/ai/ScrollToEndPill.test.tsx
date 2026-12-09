// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { ScrollToEndPill } from "./ScrollToEndPill";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ScrollToEndPill", () => {
  it("waits 150 ms before it shows, so a thread switch never flashes it", () => {
    render(<ScrollToEndPill visible onClick={() => {}} />);

    act(() => {
      vi.advanceTimersByTime(140);
    });
    expect(screen.queryByRole("button", { name: enAi.conversation.scrollToEnd })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(screen.getByRole("button", { name: enAi.conversation.scrollToEnd })).toBeInTheDocument();
  });

  it("hides at once", () => {
    const view = render(<ScrollToEndPill visible onClick={() => {}} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    view.rerender(<ScrollToEndPill visible={false} onClick={() => {}} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("scrolls on click without taking focus and has no native title", () => {
    const onClick = vi.fn();
    render(<ScrollToEndPill visible onClick={onClick} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    const pill = screen.getByRole("button", { name: enAi.conversation.scrollToEnd });

    expect(fireEvent.mouseDown(pill)).toBe(false);
    fireEvent.click(pill);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(pill).not.toHaveAttribute("title");
    expect(document.querySelector("[title]")).toBeNull();
  });

  it("sits above the composer overlay", () => {
    render(<ScrollToEndPill visible onClick={() => {}} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    const strip = screen.getByRole("button").parentElement as HTMLElement;
    expect(strip.style.bottom).toBe("calc(var(--composer-overlay-height, 0px) + 0.25rem)");
  });

  it("is a primary pill in both themes, with a primary hover and a softer summary", () => {
    render(<ScrollToEndPill visible onClick={() => {}} summary="2 queued" />);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    const pill = screen.getByRole("button");
    expect(pill).toHaveClass("bg-primary", "text-primary-foreground", "hover:bg-primary/90", "h-6", "rounded-full");
    expect(pill).not.toHaveClass("bg-background/80", "backdrop-blur-md");
    expect(screen.getByText(/2 queued/)).toHaveClass("text-primary-foreground/70");
  });

  it("adds a short summary after the label", () => {
    render(<ScrollToEndPill visible onClick={() => {}} summary="2 queued" />);
    act(() => {
      vi.advanceTimersByTime(200);
    });

    const name = enAi.conversation.scrollToEndSummary.replace(/<\/?muted>/gu, "").replace("{{summary}}", "2 queued");
    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });
});
