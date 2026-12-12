// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { ComposerPrimaryButton } from "./ComposerPrimaryButton";

type Props = ComponentProps<typeof ComposerPrimaryButton>;

function props(patch: Partial<Props> = {}): Props {
  return { canSubmit: true, sendable: true, onSubmit: vi.fn(), ...patch };
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ComposerPrimaryButton", () => {
  it("sends with a round primary button named Send, dimmed while it cannot send and busy while files prepare", () => {
    const onSubmit = vi.fn();
    const view = render(<ComposerPrimaryButton {...props({ onSubmit })} />);
    const send = button(en.composer.send);
    expect(send).toHaveClass("size-8", "rounded-full", "bg-primary");
    expect(send).toHaveAttribute("aria-keyshortcuts", "Enter");
    fireEvent.click(send);
    expect(onSubmit).toHaveBeenCalledOnce();

    view.rerender(<ComposerPrimaryButton {...props({ onSubmit, canSubmit: false, preparing: true })} />);
    expect(button(en.composer.send)).toBeDisabled();
    expect(button(en.composer.send)).toHaveAttribute("aria-busy", "true");
  });

  it("offers Queue left of Stop while a run is busy and the draft can be sent", () => {
    const onQueue = vi.fn();
    const onStop = vi.fn();
    const view = render(<ComposerPrimaryButton {...props({ busy: true, onQueue, onStop })} />);
    const queue = button(en.composer.queue);
    const stop = button(en.composer.stop);
    expect(queue.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop).toHaveClass("bg-destructive/90", "hover:bg-destructive", "rounded-full");
    expect(screen.queryByRole("button", { name: en.composer.send })).toBeNull();
    fireEvent.click(queue);
    expect(onQueue).toHaveBeenCalledOnce();

    view.rerender(<ComposerPrimaryButton {...props({ busy: true, onQueue, onStop, sendable: false })} />);
    expect(screen.queryByRole("button", { name: en.composer.queue })).toBeNull();
    expect(button(en.composer.stop)).toBeEnabled();
  });

  it("queues on a plain click and steers on a Mod-click, and says so in the tooltip", async () => {
    const onQueue = vi.fn();
    const onSteer = vi.fn();
    render(<ComposerPrimaryButton {...props({ busy: true, onQueue, onSteer, onStop: vi.fn() })} />);
    const queue = button(en.composer.queue);

    fireEvent.click(queue, { ctrlKey: true });
    fireEvent.click(queue, { metaKey: true });
    fireEvent.click(queue);
    expect(onSteer).toHaveBeenCalledTimes(2);
    expect(onQueue).toHaveBeenCalledOnce();

    await userEvent.setup().hover(queue);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(en.composer.queue);
    expect(tooltip).toHaveTextContent(en.composer.steerHint.replace("{{key}}", "Ctrl"));
  });

  it("queues without Stop when the run cannot be stopped", () => {
    const onQueue = vi.fn();
    render(<ComposerPrimaryButton {...props({ busy: true, onQueue })} />);
    expect(screen.queryByRole("button", { name: en.composer.stop })).toBeNull();
    fireEvent.click(button(en.composer.queue));
    expect(onQueue).toHaveBeenCalledOnce();
  });

  it("interrupts once per click, stays Stopping for 10 seconds, then offers Stop again", () => {
    vi.useFakeTimers();
    const onStop = vi.fn();
    render(<ComposerPrimaryButton {...props({ busy: true, onStop, sendable: false })} />);

    fireEvent.click(button(en.composer.stop));
    expect(onStop).toHaveBeenCalledOnce();
    const stopping = button(en.composer.stopping);
    expect(stopping).toBeDisabled();
    expect(stopping).toHaveAttribute("aria-busy", "true");
    fireEvent.click(stopping);
    expect(onStop).toHaveBeenCalledOnce();

    act(() => vi.advanceTimersByTime(9_999));
    expect(button(en.composer.stopping)).toBeDisabled();
    act(() => vi.advanceTimersByTime(1));
    const again = button(en.composer.stopAgain);
    expect(again).toBeEnabled();
    fireEvent.click(again);
    expect(onStop).toHaveBeenCalledTimes(2);
    expect(button(en.composer.stopping)).toBeDisabled();
  });

  it("ignores clicks on Send for 500 ms after the stop lands", () => {
    vi.useFakeTimers();
    const onSubmit = vi.fn();
    const onStop = vi.fn();
    const view = render(<ComposerPrimaryButton {...props({ busy: true, onStop, onSubmit })} />);
    fireEvent.click(button(en.composer.stop));

    view.rerender(<ComposerPrimaryButton {...props({ busy: false, onStop, onSubmit })} />);
    const send = button(en.composer.send);
    for (let click = 0; click < 20; click += 1) {
      fireEvent.click(send);
      act(() => vi.advanceTimersByTime(click < 19 ? 26 : 5));
    }
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    fireEvent.click(send);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("ignores clicks on Queue for 500 ms when Queue takes Stop's place", () => {
    vi.useFakeTimers();
    const onQueue = vi.fn();
    const view = render(<ComposerPrimaryButton {...props({ busy: true, onStop: vi.fn(), onQueue, sendable: false })} />);
    fireEvent.click(button(en.composer.stop));

    view.rerender(<ComposerPrimaryButton {...props({ busy: true, onQueue })} />);
    const queue = button(en.composer.queue);
    act(() => vi.advanceTimersByTime(499));
    fireEvent.click(queue);
    expect(onQueue).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    fireEvent.click(queue);
    expect(onQueue).toHaveBeenCalledOnce();
  });

  it("offers Stop again at once when the stop request fails", async () => {
    let fail: (error: Error) => void = () => {};
    const onStop = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    render(<ComposerPrimaryButton {...props({ busy: true, onStop, sendable: false })} />);
    fireEvent.click(button(en.composer.stop));
    expect(button(en.composer.stopping)).toBeDisabled();
    await act(async () => fail(new Error("refused")));
    fireEvent.click(button(en.composer.stop));
    expect(onStop).toHaveBeenCalledTimes(2);
  });

  it("starts over when a new run begins, keeps stopping when the run id is only cleared, and shows Stopping while the caller blocks it", () => {
    const onStop = vi.fn();
    const view = render(<ComposerPrimaryButton {...props({ busy: true, onStop, runKey: "one", sendable: false })} />);
    fireEvent.click(button(en.composer.stop));
    view.rerender(<ComposerPrimaryButton {...props({ busy: true, onStop, runKey: null, sendable: false })} />);
    expect(button(en.composer.stopping)).toBeDisabled();
    view.rerender(<ComposerPrimaryButton {...props({ busy: true, onStop, runKey: "two", sendable: false })} />);
    expect(button(en.composer.stop)).toBeEnabled();

    view.rerender(<ComposerPrimaryButton {...props({ busy: true, onStop, runKey: "two", stopDisabled: true, sendable: false })} />);
    expect(button(en.composer.stopping)).toBeDisabled();
  });
});
