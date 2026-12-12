// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { QueuedPromptView } from "@/components/ai/assistant-contracts";
import { Announcer } from "@/components/ui/announcer";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { LazyQueuedPrompts } from "./LazyQueuedPrompts";
import { QueuedPrompts } from "./QueuedPrompts";

const queue = enAi.chat.queue;

function view(id: string, over: Partial<QueuedPromptView> = {}): QueuedPromptView {
  return {
    id,
    text: `Message ${id}`,
    attachments: 0,
    state: "queued",
    status: "Queued: sends when the agent finishes",
    remove: { label: "Remove queued message", run: vi.fn(), testId: `remove-${id}` },
    testId: "queued-item",
    ...over,
  };
}

function itemName(position: number, count: number) {
  return queue.item.replace("{{position}}", String(position)).replace("{{count}}", String(count));
}

afterEach(() => {
  vi.useRealTimers();
});

describe("QueuedPrompts", () => {
  it("lists queued messages in order as right-aligned dashed bubbles named by their place in the queue", () => {
    render(<QueuedPrompts items={[view("a"), view("b"), view("c")]} />);

    const list = screen.getByRole("list", { name: queue.label_other.replace("{{count}}", "3") });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([itemName(1, 3), itemName(2, 3), itemName(3, 3)]);
    expect(items.map((item) => item.getAttribute("aria-posinset"))).toEqual(["1", "2", "3"]);
    expect(items[0]).toHaveAttribute("aria-setsize", "3");
    expect(items[0]).toHaveClass("max-w-[80%]");
    expect(list).toHaveClass("items-end", "gap-3");
    expect(within(items[1]).getByText("Message b").parentElement).toHaveClass(
      "rounded-2xl",
      "border",
      "border-dashed",
      "border-muted-foreground/40",
      "px-3",
      "py-2",
      "text-sm",
      "text-muted-foreground",
    );
  });

  it("shows the producer's status line and only the actions it gives, always visible", () => {
    const sendNow = { label: queue.sendNow, run: vi.fn(), testId: "send-now" };
    const edit = { label: "Edit", run: vi.fn() };
    render(
      <QueuedPrompts
        items={[
          view("a", { sendNow, edit, attachments: 2 }),
          view("b", { status: "Queued: sends after you sign in" }),
        ]}
      />,
    );

    const [first, second] = screen.getAllByTestId("queued-item");
    expect(within(first).getByText("Queued: sends when the agent finishes")).toBeInTheDocument();
    expect(within(first).getByText(queue.attachments_other.replace("{{count}}", "2"))).toBeInTheDocument();
    fireEvent.click(within(first).getByRole("button", { name: queue.sendNow }));
    expect(sendNow.run).toHaveBeenCalledOnce();
    fireEvent.click(within(first).getByRole("button", { name: "Edit" }));
    expect(edit.run).toHaveBeenCalledOnce();

    expect(within(second).queryByRole("button", { name: queue.sendNow })).toBeNull();
    expect(within(second).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
      "Remove queued message",
    ]);
    fireEvent.click(screen.getByTestId("remove-b"));
    expect(second).toBeInTheDocument();
  });

  it("marks a failed message with a destructive dashed border and offers to send it again", () => {
    const retry = { label: "Send again", run: vi.fn() };
    render(
      <QueuedPrompts
        items={[view("a", { state: "failed", status: "This message was not sent. Send it again or remove it.", retry })]}
      />,
    );

    const item = screen.getByTestId("queued-item");
    expect(item).toHaveAttribute("data-state", "failed");
    expect(within(item).getByText("Message a").parentElement).toHaveClass("border-destructive/60");
    expect(within(item).getByText(/was not sent/)).toHaveClass("text-destructive");
    fireEvent.click(within(item).getByRole("button", { name: "Send again" }));
    expect(retry.run).toHaveBeenCalledOnce();
  });

  it("explains why Send now is waiting", () => {
    vi.useFakeTimers();
    render(
      <QueuedPrompts
        items={[view("a", { sendNow: { label: queue.sendNow, run: vi.fn(), disabled: true, reason: "Starting the run" } })]}
      />,
    );

    const button = screen.getByRole("button", { name: queue.sendNow });
    expect(button).toBeDisabled();
    fireEvent.mouseEnter(button.parentElement as HTMLElement);
    act(() => vi.advanceTimersByTime(400));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Starting the run");
  });

  it("shows two of four messages with Show all, and Show fewer folds them again without taking focus", () => {
    render(<QueuedPrompts items={[view("a"), view("b"), view("c"), view("d")]} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getAllByRole("listitem")[1]).toHaveAttribute("aria-label", itemName(2, 4));
    const toggle = screen.getByRole("button", { name: queue.showAll_other.replace("{{count}}", "4") });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(fireEvent.mouseDown(toggle)).toBe(false);

    fireEvent.click(toggle);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("button", { name: queue.showFewer })).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: queue.showFewer }));
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps three messages unfolded", () => {
    render(<QueuedPrompts items={[view("a"), view("b"), view("c")]} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("announces the count whenever it changes", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <>
        <Announcer />
        <QueuedPrompts items={[view("a")]} />
      </>,
    );
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByTestId("announcer")).toHaveTextContent(queue.label_one.replace("{{count}}", "1"));

    rerender(
      <>
        <Announcer />
        <QueuedPrompts items={[view("a"), view("b")]} />
      </>,
    );
    act(() => vi.advanceTimersByTime(150));
    expect(screen.getByTestId("announcer")).toHaveTextContent(queue.label_other.replace("{{count}}", "2"));
  });

  it("does not render its bubbles again while the conversation around it streams", () => {
    let reads = 0;
    const counted = view("a");
    Object.defineProperty(counted, "status", {
      get() {
        reads += 1;
        return "Queued: sends when the agent finishes";
      },
    });
    const items = [counted];
    let stream: (text: string) => void = () => {};
    function Conversation() {
      const [text, setText] = useState("");
      stream = setText;
      return (
        <>
          <p>{text}</p>
          <QueuedPrompts items={items} />
        </>
      );
    }
    render(<Conversation />);
    const before = reads;

    act(() => stream("The answer"));
    act(() => stream("The answer keeps"));
    act(() => stream("The answer keeps coming"));

    expect(screen.getByText("The answer keeps coming")).toBeInTheDocument();
    expect(reads).toBe(before);
  });

  it("renders nothing for an empty queue", () => {
    const { container } = render(<QueuedPrompts items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("LazyQueuedPrompts", () => {
  it("loads the queue only when there is something in it", async () => {
    const { container, rerender } = render(<LazyQueuedPrompts items={[]} />);
    expect(container).toBeEmptyDOMElement();

    rerender(<LazyQueuedPrompts items={[view("a")]} />);
    expect(await screen.findByTestId("queued-item")).toHaveTextContent("Message a");
  });
});
