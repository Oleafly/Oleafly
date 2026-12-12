// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { onHoldChatAnchor } from "@/components/ai/chat-scroll";
import { i18n } from "@/i18n";
import type { ToolEntry } from "@/store/chats";
import { toolRowModel, type WorklogT } from "./tool-labels";
import type { StretchItem } from "./work-groups";
import { WorkGroupRow } from "./WorkGroupRow";

afterEach(clearExpansionState);

function item(name: string, index: number): StretchItem {
  const entry: ToolEntry = { name, status: "done" };
  return { type: "tool", key: `tool:legacy-${index}`, entry, index, model: toolRowModel(entry, { live: false, t: i18n.getFixedT("en", "worklog") as WorklogT }) };
}

const items = [item("read_file", 0), item("search_project", 1)];

function renderItem(stretch: StretchItem) {
  return <div key={stretch.key} data-testid="group-item">{stretch.key}</div>;
}

describe("WorkGroupRow", () => {
  it("opens into its rows, even when the calls carry no ids, and holds its place", () => {
    const held = vi.fn();
    const stop = onHoldChatAnchor(held);
    render(
      <WorkGroupRow summary="Read 1 file and searched 1 time" glyph="mixed" items={items} expansionKey="m:group" renderItem={renderItem} />,
    );

    const button = screen.getByRole("button", { name: "Read 1 file and searched 1 time" });
    expect(screen.getByTestId("exploration-group").querySelector("button")).toBe(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button.querySelector(".lucide-hammer")).not.toBeNull();
    expect(button.querySelector(".lucide-chevron-right")).toBeNull();
    fireEvent.click(button);
    stop();

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(held).toHaveBeenCalledWith(button);
    expect(screen.getAllByTestId("group-item").map((node) => node.textContent)).toEqual(["tool:legacy-0", "tool:legacy-1"]);
  });

  it("uses the one kind's glyph", () => {
    render(<WorkGroupRow summary="Read 2 files" glyph="read" items={items} renderItem={renderItem} />);
    const button = screen.getByRole("button", { name: "Read 2 files" });
    expect(button.querySelector(".lucide-eye")).not.toBeNull();
  });
});
