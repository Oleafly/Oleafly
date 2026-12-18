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
  it("shows every view as one radio group and picks another with a click", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<ReviewViewSwitch choice="both" fits compact={false} onChoose={onChoose} />);
    expect(screen.getByTestId("pdf-review-view")).toHaveAttribute("data-value", "both");
    const group = screen.getByRole("radiogroup", { name: "Review view" });
    expect(group).toHaveAttribute("id", "pdf-review-view");
    expect(within(group).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Preview", "Diff", "Both"]);
    expect(screen.getByTestId("pdf-review-view-both")).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByTestId("pdf-review-view-diff"));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith("diff");
  });

  it("is one tab stop on the chosen view and moves with the arrows, past Both when it does not fit", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<ReviewViewSwitch choice="preview" fits compact={false} onChoose={onChoose} />);
    await user.tab();
    expect(screen.getByTestId("pdf-review-view-preview")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(onChoose).toHaveBeenLastCalledWith("diff");
    expect(screen.getByTestId("pdf-review-view-diff")).toHaveFocus();

    rerender(<ReviewViewSwitch choice="diff" fits={false} compact={false} onChoose={onChoose} />);
    await user.keyboard("{ArrowRight}");
    expect(onChoose).toHaveBeenLastCalledWith("preview");
    expect(screen.getByTestId("pdf-review-view-preview")).toHaveFocus();
  });

  it("turns Both off in a narrow preview and says why only on hover and to screen readers", async () => {
    const onChoose = vi.fn();
    const user = userEvent.setup();
    render(<ReviewViewSwitch choice="preview" fits={false} compact={false} onChoose={onChoose} />);
    const both = screen.getByTestId("pdf-review-view-both");
    expect(both).toHaveAttribute("aria-disabled", "true");
    expect(both).toHaveTextContent("Both");
    expect(both).not.toHaveTextContent(NARROW);
    expect(screen.queryByRole("tooltip")).toBeNull();
    await user.hover(both);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(NARROW);
    expect(both).toHaveAccessibleDescription(NARROW);
    await user.click(both);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("shows only the icons in a small preview, each named and labelled by its view", async () => {
    render(<ReviewViewSwitch choice="diff" fits compact onChoose={() => {}} />);
    const diff = screen.getByRole("radio", { name: "Diff" });
    expect(diff).toBe(screen.getByTestId("pdf-review-view-diff"));
    expect(diff).toHaveTextContent("");
    expect(diff).toHaveAttribute("aria-checked", "true");
    await userEvent.hover(diff);
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent("Diff");
  });

  it("focuses the chosen view, or the fallback without a switch", () => {
    const fallback = document.createElement("div");
    fallback.tabIndex = -1;
    document.body.appendChild(fallback);
    const { unmount } = render(<ReviewViewSwitch choice="both" fits compact={false} onChoose={() => {}} />);
    focusReviewView(fallback);
    expect(document.activeElement).toBe(screen.getByTestId("pdf-review-view-both"));
    unmount();
    focusReviewView(fallback);
    expect(document.activeElement).toBe(fallback);
    fallback.remove();
  });
});
