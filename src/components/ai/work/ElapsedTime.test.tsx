// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installIntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { ElapsedTime } from "./ElapsedTime";

const START = new Date("2026-12-06T10:00:00Z").getTime();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

const LEAD = "Working for ";

function Parent({ since, onRender }: Readonly<{ since: number; onRender: () => void }>) {
  onRender();
  return (
    <p data-testid="label">
      {LEAD}
      <ElapsedTime since={since} />
    </p>
  );
}

describe("ElapsedTime", () => {
  it("counts whole seconds from one shared clock without re-rendering its parent", () => {
    const renders = vi.fn();
    render(
      <>
        <Parent since={START - 5_000} onRender={renders} />
        <ElapsedTime since={START - 62_000} />
      </>,
    );
    expect(screen.getByTestId("label")).toHaveTextContent("Working for 5s");
    expect(document.body).toHaveTextContent("1m 2s");
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(3_000));

    expect(screen.getByTestId("label")).toHaveTextContent("Working for 8s");
    expect(document.body).toHaveTextContent("1m 5s");
    expect(renders).toHaveBeenCalledTimes(1);
  });

  it("stops the clock once the last counter goes away", () => {
    const first = render(<ElapsedTime since={START} />);
    const second = render(<ElapsedTime since={START} />);
    expect(vi.getTimerCount()).toBe(1);

    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restarts from a new start time", () => {
    const view = render(<ElapsedTime since={START - 30_000} />);
    expect(view.container).toHaveTextContent("30s");

    view.rerender(<ElapsedTime since={START - 2_000} />);
    expect(view.container).toHaveTextContent("2s");
    act(() => vi.advanceTimersByTime(1_000));
    expect(view.container).toHaveTextContent("3s");
    expect(view.container.querySelector("span")).toHaveClass("tabular-nums");
    expect(view.container.querySelector("[aria-live], [role='status']")).toBeNull();
  });

  it("only ticks while the counter is on screen", () => {
    const viewport = installIntersectionObserverStub(() => false);
    try {
      const view = render(<ElapsedTime since={START} />);
      expect(vi.getTimerCount()).toBe(0);

      act(() => vi.advanceTimersByTime(4_000));
      act(() => viewport.setVisible(() => true));

      expect(vi.getTimerCount()).toBe(1);
      expect(view.container).toHaveTextContent("4s");

      act(() => viewport.setVisible(() => false));
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      viewport.restore();
    }
  });

  it("rewrites the text even after something replaced its text node", () => {
    const view = render(<ElapsedTime since={START} />);
    const node = view.container.querySelector("span") as HTMLSpanElement;
    node.replaceChildren(document.createElement("b"));

    act(() => vi.advanceTimersByTime(1_000));

    expect(node.textContent).toBe("1s");
  });

  it("leaves split text alone while it already reads the right time", () => {
    const view = render(<ElapsedTime since={START} />);
    const node = view.container.querySelector("span") as HTMLSpanElement;
    const parts = [document.createTextNode("1"), document.createTextNode("s")];
    node.replaceChildren(...parts);

    act(() => vi.advanceTimersByTime(1_000));
    expect(node.firstChild).toBe(parts[0]);
    expect(node.lastChild).toBe(parts[1]);

    act(() => vi.advanceTimersByTime(1_000));
    expect(node.childNodes).toHaveLength(1);
    expect(node.textContent).toBe("2s");
  });
});
