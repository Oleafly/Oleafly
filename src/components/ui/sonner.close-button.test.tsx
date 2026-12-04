// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { Toaster } from "./sonner";
import { toast } from "@/lib/toast";
import { useToastStore } from "@/store/toast";

const MOVED = 'Moved "Gfhgj" to the Recycle Bin.';
const ADDED_ENTRY = "Added the entry to refs.bib";
const UNDO = "Undo";

// jsdom does not run Tailwind, so these check that the toaster hands sonner
// the classes that pull the close button inside the toast at the inline end.
const PLACEMENT = [
  "group-[.toast]:!static",
  "group-[.toast]:!order-last",
  "group-[.toast]:!shrink-0",
  "group-[.toast]:!transform-none",
];

beforeEach(() => {
  useToastStore.getState().reset();
});

function closeButtons() {
  return screen.getAllByRole("button", { name: enCommon.actions.close });
}

describe("Toaster close button", () => {
  it.each([
    ["success", () => toast.success(MOVED)],
    ["error", () => toast.error(MOVED)],
    ["info", () => toast.info(MOVED)],
  ])("sits at the end of a %s toast", async (_kind, show) => {
    render(<Toaster />);
    act(() => {
      show();
    });

    const [button] = await screen.findAllByRole("button", { name: enCommon.actions.close });
    for (const name of PLACEMENT) expect(button).toHaveClass(name);
  });

  it("widens the toast to make room for the close button", async () => {
    render(<Toaster />);
    act(() => {
      toast.success(MOVED);
    });

    await screen.findAllByRole("button", { name: enCommon.actions.close });
    const toaster = document.querySelector<HTMLElement>("[data-sonner-toaster]");
    expect(toaster?.style.getPropertyValue("--width")).toBe("400px");
  });

  it("is styled without an outline, ring or focus shadow", async () => {
    render(<Toaster />);
    act(() => {
      toast.success(MOVED);
    });

    const [button] = await screen.findAllByRole("button", { name: enCommon.actions.close });
    expect(button).toHaveClass("group-[.toast]:hover:!bg-accent");
    expect(button).toHaveClass("group-[.toast]:focus-visible:!bg-focus");
    expect(button).toHaveClass("group-[.toast]:focus-visible:!shadow-none");
    expect(button.className).not.toMatch(/\b(?:outline|ring)-/);
  });

  it("keeps the action button and still closes the toast", async () => {
    const undo = vi.fn();
    render(<Toaster />);
    act(() => {
      toast.success(ADDED_ENTRY, { label: UNDO, onClick: undo });
    });

    expect(await screen.findByRole("button", { name: UNDO })).toBeInTheDocument();
    const [button] = closeButtons();
    for (const name of PLACEMENT) expect(button).toHaveClass(name);

    fireEvent.click(button);

    expect(undo).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toEqual([]);
    // sonner keeps a closed toast for 200 ms before it removes it. Closing
    // starts that removal twice, once from the button and once when the
    // store's dismissal reaches the toast, and the toast is gone after the
    // first. Wait out the second too, so no timer fires after the test
    // environment is gone (React then fails with "window is not defined").
    await waitFor(() => expect(screen.queryByRole("button", { name: UNDO })).toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
  });
});
