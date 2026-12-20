// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import { DiffErrorBar, DiffNoticeBar } from "./DiffActionBar";
import { InlineCompare, InlineReviewStrip } from "./InlineReview";

const inlineAi = en.inlineAi;
const savedUi = en.savedInstructions;

function strip(overrides: Partial<Parameters<typeof InlineReviewStrip>[0]> = {}) {
  const props = {
    original: "the quick fox jumps",
    proposed: "the quick brown fox jumps",
    version: 0,
    versions: 1,
    onAccept: vi.fn(),
    onReject: vi.fn(),
    onRetry: vi.fn(),
    onShowVersion: vi.fn(),
    onContinue: vi.fn(),
    onCopy: vi.fn(),
    ...overrides,
  };
  render(<InlineReviewStrip {...props} />);
  return props;
}

function openMore() {
  fireEvent.click(screen.getByRole("button", { name: inlineAi.more }));
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

function versionLabel(current: number, total: number): string {
  return inlineAi.version.replace("{{current}}", String(current)).replace("{{total}}", String(total));
}

describe("DiffNoticeBar", () => {
  it("says what happened and offers a retry and a dismissal", () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    render(<DiffNoticeBar message={inlineAi.noChange} onRetry={onRetry} onDismiss={onDismiss} />);
    expect(screen.getByText(inlineAi.noChange)).toBeInTheDocument();
    const bar = screen.getByRole("group", { name: inlineAi.resultLabel });
    expect(bar.className).not.toMatch(/\b(ring|outline)-/);
    expect(screen.queryByRole("button", { name: inlineAi.accept })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: inlineAi.retry }));
    fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("offers only a dismissal without a retry", () => {
    render(<DiffNoticeBar message={inlineAi.withdrawn} onDismiss={vi.fn()} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([inlineAi.dismiss]);
  });
});

describe("DiffErrorBar", () => {
  it("explains the failure and offers a retry or a dismissal", () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    render(<DiffErrorBar message="The provider timed out." onRetry={onRetry} onDismiss={onDismiss} />);

    expect(
      screen.getByText(inlineAi.generateFailed.replace("{{message}}", "The provider timed out.")),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText(inlineAi.retry));
    fireEvent.click(screen.getByText(inlineAi.dismiss));

    expect(onRetry).toHaveBeenCalledOnce();
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe("InlineReviewStrip", () => {
  it("names the edit, counts the words it changes and reports each answer", () => {
    const props = strip();
    const review = screen.getByTestId("inline-ai-review");
    expect(review).toHaveAccessibleName(inlineAi.resultLabel);
    expect(review.querySelector('[data-diff-stat="added"]')).toHaveTextContent("+1");
    expect(review.querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-0");
    expect(within(review).queryByText(/Version/)).not.toBeInTheDocument();
    expect(within(review).getAllByRole("button").map((button) => button.textContent)).toEqual([
      inlineAi.retry,
      inlineAi.reject,
      inlineAi.accept,
      "",
    ]);

    fireEvent.click(screen.getByTestId("inline-ai-retry"));
    fireEvent.click(screen.getByTestId("inline-ai-reject"));
    fireEvent.click(screen.getByTestId("inline-ai-accept"));

    expect(props.onRetry).toHaveBeenCalledOnce();
    expect(props.onReject).toHaveBeenCalledOnce();
    expect(props.onAccept).toHaveBeenCalledOnce();
  });

  it("keeps chat, copy and save in the more menu, save only when offered", () => {
    const onSave = vi.fn();
    const props = strip({ onSave });
    expect(openMore()).toEqual([inlineAi.openInChat, inlineAi.copyRevised, savedUi.save]);
    fireEvent.click(screen.getByRole("menuitem", { name: inlineAi.openInChat }));
    expect(props.onContinue).toHaveBeenCalledOnce();
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: inlineAi.copyRevised }));
    expect(props.onCopy).toHaveBeenCalledOnce();
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: savedUi.save }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("leaves save out when the instruction cannot be saved", () => {
    strip();
    expect(openMore()).toEqual([inlineAi.openInChat, inlineAi.copyRevised]);
  });

  it("shows which version is under review and steps to its neighbours", () => {
    const props = strip({ version: 1, versions: 3 });
    expect(screen.getByText(versionLabel(2, 3))).toBeInTheDocument();
    expect(openMore()).toEqual([inlineAi.previousVersion, inlineAi.nextVersion, inlineAi.openInChat, inlineAi.copyRevised]);
    fireEvent.click(screen.getByRole("menuitem", { name: inlineAi.previousVersion }));
    expect(props.onShowVersion).toHaveBeenLastCalledWith(0);
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: inlineAi.nextVersion }));
    expect(props.onShowVersion).toHaveBeenLastCalledWith(2);
  });

  it("offers no step past the first or the last version", () => {
    strip({ version: 1, versions: 2 });
    expect(openMore()).toEqual([inlineAi.previousVersion, inlineAi.openInChat, inlineAi.copyRevised]);
  });
});

describe("InlineCompare", () => {
  it("shows the original with its removals beside the revision with its additions", () => {
    render(<InlineCompare original="the quick fox" proposed="the slow brown fox" />);
    const compare = screen.getByTestId("inline-ai-compare");
    expect(compare.className).not.toMatch(/\b(ring|outline)-/);
    const [original, revised] = compare.querySelectorAll("section");
    expect(within(original).getByRole("heading")).toHaveTextContent(inlineAi.original);
    expect(within(revised).getByRole("heading")).toHaveTextContent(inlineAi.revised);
    expect(original.querySelector("p")).toHaveTextContent("the quick fox");
    expect(revised.querySelector("p")).toHaveTextContent("the slow brown fox");
    expect(original.querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-1");
    expect(original.querySelector('[data-diff-stat="added"]')).toBeNull();
    expect(revised.querySelector('[data-diff-stat="added"]')).toHaveTextContent("+2");
    expect(revised.querySelector('[data-diff-stat="removed"]')).toBeNull();
    expect([...compare.querySelectorAll(".cm-inline-del")].map((part) => part.textContent)).toEqual(["quick "]);
    expect([...compare.querySelectorAll(".cm-inline-add")].map((part) => part.textContent)).toEqual(["slow brown "]);
  });
});
