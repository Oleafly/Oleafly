// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { focusReviewView, ReviewViewSwitch } from "./pdf-review-view";

const NARROW = "Widen the pane to see the PDF and its changes side by side";

beforeAll(async () => {
  await loadNamespace("annotations");
});

describe("ReviewViewSwitch", () => {
  it("shows only the current view and picks another from its menu", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<ReviewViewSwitch choice="both" fits compact={false} onChoose={onChoose} />);
    const trigger = screen.getByTestId("pdf-review-view-trigger");
    expect(trigger).toHaveTextContent("Both");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(screen.queryByRole("menuitemradio")).toBeNull();
    await user.click(trigger);
    const menu = screen.getByRole("menu");
    expect(within(menu).getByText("Review view")).toBeInTheDocument();
    expect(within(menu).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Preview", "Diff", "Both"]);
    expect(screen.getByTestId("pdf-review-view-both")).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByTestId("pdf-review-view-diff"));
    expect(onChoose).toHaveBeenCalledWith("diff");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens from the keyboard, moves with the arrows and gives focus back on Escape", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<ReviewViewSwitch choice="preview" fits compact={false} onChoose={onChoose} />);
    const trigger = screen.getByTestId("pdf-review-view-trigger");
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    await user.keyboard("{Enter}");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChoose).toHaveBeenCalledOnce();
  });

  it("turns Both off in a narrow preview and says why only on hover and to screen readers", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<ReviewViewSwitch choice="preview" fits={false} compact={false} onChoose={onChoose} />);
    await user.click(screen.getByTestId("pdf-review-view-trigger"));
    const both = screen.getByTestId("pdf-review-view-both");
    expect(both).toHaveAttribute("aria-disabled", "true");
    expect(both).toHaveTextContent("Both");
    expect(both).not.toHaveTextContent(NARROW);
    expect(both).toHaveAccessibleDescription(NARROW);
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.hover(both);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(NARROW);
    await user.click(both);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("shows only the icon and chevron in a small preview, named and labelled by the view", async () => {
    render(<ReviewViewSwitch choice="diff" fits compact onChoose={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Diff" });
    expect(trigger).toBe(screen.getByTestId("pdf-review-view-trigger"));
    expect(trigger).toHaveTextContent("");
    await userEvent.hover(trigger);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent("Diff");
  });

  it("focuses the trigger, or the fallback without a switch", () => {
    const fallback = document.createElement("div");
    fallback.tabIndex = -1;
    document.body.appendChild(fallback);
    const { unmount } = render(<ReviewViewSwitch choice="both" fits compact={false} onChoose={() => {}} />);
    focusReviewView(fallback);
    expect(document.activeElement).toBe(screen.getByTestId("pdf-review-view-trigger"));
    unmount();
    focusReviewView(fallback);
    expect(document.activeElement).toBe(fallback);
    fallback.remove();
  });
});
