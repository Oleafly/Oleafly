// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { i18n } from "@/i18n";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import type { ToolEntry } from "@/store/chats";
import { LiveToolRow } from "./LiveToolRow";
import { toolRowModel, type WorklogT } from "./tool-labels";
import type { StretchItem } from "./work-groups";

let viewport: IntersectionObserverStub | null = null;

afterEach(() => {
  viewport?.restore();
  viewport = null;
  clearExpansionState();
  resetDisplayHomes();
});

const entry: ToolEntry = { id: "r", name: "run_command", status: "running", input: JSON.stringify({ command: "pnpm test" }) };
const items: StretchItem[] = [{ type: "tool", key: "tool:r", entry, index: 0, model: toolRowModel(entry, { live: true, t: i18n.getFixedT("en", "worklog") as WorklogT }) }];

const RUNNING = "Running pnpm";
const RAN = "Ran pnpm";
const THINKING = "Thinking";

function renderItem(item: StretchItem) {
  return <div key={item.key} data-testid="stretch-item">{item.key}</div>;
}

describe("LiveToolRow", () => {
  it("shows the live label with the shine only while it is on screen", () => {
    viewport = installIntersectionObserverStub(() => false);
    const { container } = render(
      <LiveToolRow label={RUNNING} kind="command" thinking={false} thought={null} shining items={items} renderItem={renderItem} />,
    );
    expect(screen.getByRole("button", { name: "Running pnpm" })).toBeInTheDocument();
    expect(container.querySelector(".ai-shimmer-overlay")).toBeNull();

    act(() => viewport?.setVisible(() => true));

    expect(container.querySelector(".ai-shimmer-overlay")).toHaveTextContent("Running pnpm");
    expect(container.querySelector(".lucide-terminal")).toHaveClass("ai-shimmer-icon");
  });

  it("holds still while an approval waits", () => {
    const { container } = render(
      <LiveToolRow label={RUNNING} kind="command" thinking={false} thought={null} shining={false} items={items} renderItem={renderItem} />,
    );
    expect(container.querySelector(".ai-shimmer-overlay")).toBeNull();
    expect(container.querySelector(".lucide-terminal")).toHaveClass("opacity-70");
  });

  it("opens to the rows of its stretch and shows the thought above the label until then", () => {
    render(
      <LiveToolRow
        label={RAN}
        kind="command"
        thinking={false}
        thought="Check the failing test"
        shining
        items={items}
        expansionKey="chat:live"
        renderItem={renderItem}
      />,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Check the failing test");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("stretch-item")).toBeNull();

    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("stretch-item")).toHaveTextContent("tool:r");
    expect(button).not.toHaveTextContent("Check the failing test");
  });

  it("masks the home folder in the thought line", () => {
    setDisplayHomes(["/Users/ada"]);
    render(
      <LiveToolRow
        label={RAN}
        kind="command"
        thinking={false}
        thought="Open /Users/ada/paper/main.tex"
        shining
        items={items}
        renderItem={renderItem}
      />,
    );
    expect(screen.getByRole("button")).toHaveTextContent("Open ~/paper/main.tex");
    expect(screen.getByRole("button")).not.toHaveTextContent("/Users/ada");
  });

  it("is the plain thinking row while it has no stretch, and the same row turns into the live row and back", () => {
    const { rerender } = render(
      <LiveToolRow label={THINKING} kind="thought" thinking thought={null} shining items={[]} renderItem={renderItem} />,
    );
    const row = screen.getByTestId("thinking-row");
    expect(row).toHaveTextContent(THINKING);
    expect(row.querySelector(".lucide-brain")).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<LiveToolRow label={RUNNING} kind="command" thinking={false} thought={null} shining items={items} renderItem={renderItem} />);

    expect(screen.getByTestId("live-tool-row")).toBe(row);
    expect(screen.getByRole("button", { name: RUNNING })).toBeInTheDocument();

    rerender(<LiveToolRow label={THINKING} kind="thought" thinking thought={null} shining items={[]} renderItem={renderItem} />);

    expect(screen.getByTestId("thinking-row")).toBe(row);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("draws the brain while the stretch's newest step is a thought", () => {
    const { container } = render(
      <LiveToolRow label={THINKING} kind="command" thinking thought={null} shining items={items} renderItem={renderItem} />,
    );
    expect(container.querySelector(".lucide-brain")).not.toBeNull();
    expect(container.querySelector(".lucide-terminal")).toBeNull();
  });
});

describe("LiveToolRow redraws", () => {
  const t = i18n.getFixedT("en", "worklog") as WorklogT;
  const otherEntry: ToolEntry = { ...entry };
  const otherModel = toolRowModel(otherEntry, { live: false, t });
  const block = { id: "b1", text: "Check the log", beforeTool: 0 };
  const thought: StretchItem = { type: "thought", key: "tool:r", block, index: 0, active: true };

  function openRow(props: ComponentProps<typeof LiveToolRow>) {
    const view = render(<LiveToolRow {...props} />);
    fireEvent.click(screen.getByRole("button"));
    return view;
  }

  it("draws its open stretch again only when something it shows changed", () => {
    const draw = vi.fn(renderItem);
    const base = { label: RAN, kind: "command" as const, thinking: false, thought: null, shining: true, items, renderItem: draw };
    const view = openRow(base);
    const redrawn = (props: Partial<ComponentProps<typeof LiveToolRow>>) => {
      view.rerender(<LiveToolRow {...base} />);
      draw.mockClear();
      view.rerender(<LiveToolRow {...base} {...props} />);
      return draw.mock.calls.length > 0;
    };

    expect(redrawn({})).toBe(false);
    expect(redrawn({ items: [{ ...items[0] }] })).toBe(false);
    expect(redrawn({ label: RUNNING })).toBe(true);
    expect(redrawn({ kind: "read" })).toBe(true);
    expect(redrawn({ thinking: true })).toBe(true);
    expect(redrawn({ thought: "Look again" })).toBe(true);
    expect(redrawn({ shining: false })).toBe(true);
    expect(redrawn({ items: [...items, { ...items[0], key: "tool:s" }] })).toBe(true);

    const other = vi.fn(renderItem);
    expect(redrawn({ renderItem: other })).toBe(false);
    expect(other).toHaveBeenCalledTimes(1);
  });

  it("draws its open stretch again when one of its steps changed", () => {
    const draw = vi.fn(renderItem);
    const base = { label: RAN, kind: "command" as const, thinking: false, thought: null, shining: true, items, renderItem: draw };
    const view = openRow(base);
    const redrawn = (next: StretchItem) => {
      draw.mockClear();
      view.rerender(<LiveToolRow {...base} items={[next]} />);
      return draw.mock.calls.length > 0;
    };
    const tool = items[0];
    if (tool.type !== "tool") throw new Error("expected a tool step");

    expect(redrawn({ ...tool, key: "tool:other" })).toBe(true);
    expect(redrawn(tool)).toBe(true);
    expect(redrawn({ ...tool, entry: otherEntry })).toBe(true);
    expect(redrawn({ ...tool, entry: otherEntry, model: otherModel })).toBe(true);
    expect(redrawn(thought)).toBe(true);
    expect(redrawn({ ...thought })).toBe(false);
    expect(redrawn({ ...thought, active: false })).toBe(true);
    expect(redrawn({ ...thought, active: false, block: { ...block } })).toBe(true);
    expect(redrawn(tool)).toBe(true);
  });

  it("reads its open state again for a new expansion key", () => {
    const base = { label: RAN, kind: "command" as const, thinking: false, thought: null, shining: true, items, renderItem };
    const view = openRow({ ...base, expansionKey: "chat:first" });
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "true");

    view.rerender(<LiveToolRow {...base} expansionKey="chat:second" />);

    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
  });
});
