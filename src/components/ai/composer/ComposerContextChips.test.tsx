// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forgetTerminalExcerptsForTest, terminalExcerptItem } from "@/components/dock/terminal-excerpts";
import type { ComposerContextItem } from "@/lib/composer-context";
import { ComposerContextChips } from "./ComposerContextChips";

const QUOTE: ComposerContextItem = { id: "pdf:1", kind: "pdf-annotation", refId: "1", label: "Page 3, highlight" };

function excerpt(selection: string): ComposerContextItem {
  const item = terminalExcerptItem({ terminalId: "terminal-2", title: "Terminal 2", programTitle: null, selection });
  if (!item) throw new Error("expected an excerpt");
  return item;
}

function chips() {
  return screen.getAllByTestId("composer-context-chip");
}

async function previewsLoaded() {
  await act(async () => {
    await import("@/components/dock/terminal-excerpts");
  });
}

describe("ComposerContextChips", () => {
  beforeEach(() => {
    forgetTerminalExcerptsForTest();
  });

  it("shows the terminal icon and the excerpt's label for terminal output, and the quote icon otherwise", () => {
    render(<ComposerContextChips items={[excerpt("a\nb\nc"), QUOTE]} />);

    const [terminal, quote] = chips();
    expect(terminal).toHaveTextContent("Terminal 2, 3 lines");
    expect(terminal).toHaveAttribute("data-context-kind", "terminal");
    expect(terminal.querySelector("svg.lucide-square-terminal")).not.toBeNull();
    expect(terminal.querySelector("svg.lucide-quote")).toBeNull();
    expect(quote.querySelector("svg.lucide-quote")).not.toBeNull();
    expect(quote.querySelector("svg.lucide-square-terminal")).toBeNull();
  });

  it("folds a long list to a few chips, opens it, and clears it at once", async () => {
    const onRemove = vi.fn();
    const items = Array.from({ length: 24 }, (_, index): ComposerContextItem => ({ ...QUOTE, id: `pdf:${index}`, label: `${index} note` }));
    const { rerender } = render(<ComposerContextChips items={items} onRemove={onRemove} />);
    expect(chips()).toHaveLength(5);
    const more = screen.getByRole("button", { name: "Show more (19)" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(chips()).toHaveLength(24);
    await userEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(chips()).toHaveLength(5);
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onRemove.mock.calls.map(([id]) => id)).toEqual(items.map((item) => item.id));
    rerender(<ComposerContextChips items={items.slice(0, 6)} />);
    expect(chips()).toHaveLength(6);
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("previews the first 8 lines of terminal output in the code font", async () => {
    const output = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n");
    render(<ComposerContextChips items={[excerpt(output)]} />);
    await previewsLoaded();

    await userEvent.setup().hover(chips()[0]);

    const tooltip = await screen.findByRole("tooltip");
    const preview = tooltip.querySelector(".font-mono");
    expect(preview?.textContent).toBe(output.split("\n").slice(0, 8).join("\n"));
    expect(tooltip).not.toHaveTextContent("line 9");
  });

  it("shows no preview for an excerpt that is gone or for other context", async () => {
    const gone: ComposerContextItem = { id: "terminal:x", kind: "terminal", refId: "x", label: "Terminal 1, 2 lines" };
    render(<ComposerContextChips items={[gone, QUOTE]} />);
    await previewsLoaded();
    const user = userEvent.setup();

    await user.hover(chips()[0]);
    await user.hover(chips()[1]);
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("removes a chip through its button", () => {
    const onRemove = vi.fn();
    const item = excerpt("error: x");
    render(<ComposerContextChips items={[item]} onRemove={onRemove} />);

    fireEvent.click(screen.getByRole("button", { name: `Remove ${item.label}` }));

    expect(onRemove).toHaveBeenCalledWith(item.id);
  });
});
