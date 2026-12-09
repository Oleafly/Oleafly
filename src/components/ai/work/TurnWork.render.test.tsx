// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, ToolEntry } from "@/store/chats";

const cardRenders = vi.hoisted(() => new Map<string, number>());
const sweeps = vi.hoisted(() => ({ count: 0 }));

vi.mock("@/components/ai/activity/ResearchToolCard", () => ({
  ResearchToolCard: ({ tc }: { tc: ToolEntry }) => {
    cardRenders.set(tc.id ?? "", (cardRenders.get(tc.id ?? "") ?? 0) + 1);
    return <div data-testid="tool-card">{tc.name}</div>;
  },
}));

vi.mock("./LiveActivityRow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./LiveActivityRow")>();
  return {
    ...actual,
    SweepLabel: (props: Parameters<typeof actual.SweepLabel>[0]) => {
      sweeps.count += 1;
      return actual.SweepLabel(props);
    },
  };
});

import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { TurnWork } from "./TurnWork";

const read: ToolEntry = { id: "a", name: "read_file", status: "done", output: "contents" };
const search: ToolEntry = { id: "b", name: "search_project", status: "done", output: "matches" };
const turn = { startedAt: 1_000, status: "running" as const };

beforeEach(() => {
  cardRenders.clear();
  sweeps.count = 0;
  clearExpansionState();
});

describe("tool rows in a streaming reply", () => {
  it("renders only the row whose entry changed while the reply text streams", () => {
    const first: ChatMessage = { id: "m", role: "assistant", content: "Reading", toolCalls: [read, search] };
    const view = render(<TurnWork msg={first} live turn={turn} activity={null} expansionScope="chat:m" />);
    fireEvent.click(screen.getByRole("button", { name: "Read 1 file and searched 1 time" }));
    expect(cardRenders.get("a")).toBe(1);
    expect(cardRenders.get("b")).toBe(1);

    view.rerender(<TurnWork msg={{ ...first, content: "Reading the files" }} live turn={{ ...turn }} activity={null} expansionScope="chat:m" />);
    expect(cardRenders.get("a")).toBe(1);
    expect(cardRenders.get("b")).toBe(1);

    const rerun = { ...search, output: "more matches" };
    view.rerender(
      <TurnWork
        msg={{ ...first, content: "Reading the files now", toolCalls: [read, rerun] }}
        live
        turn={{ ...turn }}
        activity={null}
        expansionScope="chat:m"
      />,
    );
    expect(cardRenders.get("a")).toBe(1);
    expect(cardRenders.get("b")).toBe(2);
  });

  it("skips the whole turn when nothing it shows has changed", () => {
    const msg: ChatMessage = { id: "n", role: "assistant", content: "Done", toolCalls: [read] };
    const view = render(<TurnWork msg={msg} live turn={turn} activity={null} />);
    expect(cardRenders.get("a")).toBe(1);

    view.rerender(<TurnWork msg={msg} live turn={{ ...turn }} activity={null} />);
    view.rerender(<TurnWork msg={msg} live latest turn={{ ...turn }} activity={null} />);

    expect(cardRenders.get("a")).toBe(1);
  });

  it("re-renders the live row only when its status changes", () => {
    const running: ToolEntry = { id: "r", name: "run_command", status: "running", input: JSON.stringify({ command: "pnpm test" }) };
    const msg: ChatMessage = { id: "l", role: "assistant", content: "", toolCalls: [read, running] };
    const view = render(<TurnWork msg={msg} live turn={turn} activity="Thinking" />);
    expect(screen.getByTestId("live-tool-row")).toHaveTextContent("Running pnpm");
    const before = sweeps.count;

    view.rerender(<TurnWork msg={{ ...msg, createdAt: 5 }} live turn={turn} activity="Thinking" />);
    expect(sweeps.count).toBe(before);

    view.rerender(<TurnWork msg={{ ...msg, toolCalls: [read, { ...running, status: "done" }] }} live turn={turn} activity="Thinking" />);
    expect(sweeps.count).toBeGreaterThan(before);
    expect(screen.getByTestId("live-tool-row")).toHaveTextContent("Ran pnpm");
    expect(cardRenders.size).toBe(0);
  });
});
