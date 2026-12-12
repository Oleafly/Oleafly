// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";
import { OPENING_DELAY_MS, OpeningIndicator } from "./opening-indicator";

afterEach(() => {
  vi.useRealTimers();
  useSettingsStore.setState({ appIcon: "classic" });
});

function layer(element: Element): number {
  const match = /(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/.exec(element.className);
  return Number(match?.[1] ?? match?.[2] ?? 0);
}

describe("OpeningIndicator", () => {
  it("shows the quill and the surface's name only after a short delay, outside its parent and above full-window pages and dialogs", () => {
    vi.useFakeTimers();
    const view = render(
      <>
        <div data-testid="owner" className="contents">
          <OpeningIndicator surface="notes" />
        </div>
        <div data-testid="notes" className="fixed inset-0 z-50" />
      </>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    act(() => void vi.advanceTimersByTime(OPENING_DELAY_MS));
    const status = screen.getByRole("status", { name: enCommon.opening.notes });
    expect(status).toHaveTextContent(enCommon.opening.notes);
    expect(status.querySelector(".oleafly-splash-fill path")).toHaveAttribute("fill", "#34B44A");
    expect(status.querySelector(".oleafly-splash-track")).not.toBeNull();
    const overlay = status.parentElement as HTMLElement;
    expect(overlay.parentElement).toBe(document.body);
    expect(screen.getByTestId("owner")).not.toContainElement(status);
    expect(layer(overlay)).toBeGreaterThan(layer(screen.getByTestId("notes")));
    expect(layer(overlay)).toBeGreaterThan(120);
    expect(overlay).toHaveClass("pointer-events-none");
    view.unmount();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a spinner in its pane without a surface, and over the window for other surfaces", () => {
    vi.useFakeTimers();
    render(
      <div data-testid="pane">
        <OpeningIndicator />
        <OpeningIndicator surface="settings" />
      </div>,
    );
    act(() => void vi.advanceTimersByTime(OPENING_DELAY_MS));
    const pane = screen.getByRole("status", { name: enCommon.state.loading });
    expect(screen.getByTestId("pane")).toContainElement(pane);
    expect(pane.querySelector(".animate-spin")).not.toBeNull();
    expect(pane.querySelector(".oleafly-splash-fill")).toBeNull();
    const settings = screen.getByRole("status", { name: enCommon.opening.settings });
    expect(settings.querySelector(".animate-spin")).not.toBeNull();
    expect(settings.querySelector(".oleafly-splash-fill")).toBeNull();
  });
});
