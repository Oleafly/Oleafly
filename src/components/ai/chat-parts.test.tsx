// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { formatDateTime } from "@/lib/intl";
import { MessageItem } from "./chat-parts";

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

afterEach(() => {
  vi.useRealTimers();
});

function footerOf(element: Element): HTMLElement {
  const footer = element.closest<HTMLElement>("[data-message-footer]");
  if (!footer) throw new Error("no footer");
  return footer;
}

function controls(footer: HTMLElement): string[] {
  return [...footer.querySelectorAll("time, button")].map((element) =>
    element.tagName === "TIME" ? "time" : (element.getAttribute("aria-label") ?? ""),
  );
}

describe("MessageItem context chips", () => {
  it("shows the context a user message carried as chips above the bubble, with or without text", () => {
    const context = [
      { id: "note:a", kind: "pdfAnnotation", refId: "a", label: "Note on page 2" },
      { id: "note:b", kind: "pdfAnnotation", refId: "b", label: "Note on page 5" },
    ];
    const { getAllByTestId, queryByTestId, rerender, getByText, container } = render(
      <MessageItem msg={{ id: "u1", role: "user", content: "", context }} />,
    );
    expect(getAllByTestId("user-context-chip").map((chip) => chip.textContent)).toEqual([
      "Note on page 2",
      "Note on page 5",
    ]);
    expect(getAllByTestId("user-context-chip")[0]).toHaveAttribute("data-context-kind", "pdfAnnotation");
    rerender(<MessageItem msg={{ id: "u1", role: "user", content: "Please fix these", context }} />);
    expect(getAllByTestId("user-context-chip")).toHaveLength(2);
    expect(getByText("Please fix these")).toBeInTheDocument();
    const bubble = container.querySelector("[data-message-bubble]");
    expect(
      getAllByTestId("user-context-chips")[0].compareDocumentPosition(bubble as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    rerender(<MessageItem msg={{ id: "u2", role: "user", content: "No context" }} />);
    expect(queryByTestId("user-context-chips")).toBeNull();
  });

  it("shows the skill a message ran as a chip", () => {
    render(<MessageItem msg={{ role: "user", content: "Tidy it", skill: { id: "tidy", name: "Tidy up" } }} />);

    expect(screen.getByTestId("user-skill-chip")).toHaveTextContent("Tidy up");
  });
});

describe("MessageItem streaming render", () => {
  const streamedContent = "# Findings\n\n**bold** and `code`";

  it("renders rich markdown while an assistant message streams", async () => {
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content: streamedContent }} live />,
    );

    await waitFor(() => expect(container.querySelector("strong")).toHaveTextContent("bold"));
    expect(container.querySelector("h1")).toHaveTextContent("Findings");
    expect(container.querySelector("code")).toHaveTextContent("code");
    expect(container.querySelector('[data-streaming-markdown="true"]')).not.toBeNull();
  });

  it("parses the completed assistant message as markdown once streaming ends", async () => {
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content: streamedContent }} />,
    );

    expect(container.querySelector('[data-streaming-markdown="true"]')).toBeNull();
    await waitFor(() => expect(container.querySelector("strong")).toHaveTextContent("bold"));
    expect(container.querySelector("h1")).toHaveTextContent("Findings");
  });

  it("parses a completed user message as markdown", async () => {
    const { container } = render(
      <MessageItem msg={{ role: "user", content: "A **careful** question" }} />,
    );

    await waitFor(() =>
      expect(container.querySelector("strong")).toHaveTextContent("careful")
    );
  });

  it("marks a steered user message above its bubble", () => {
    const { getByTestId, container } = render(
      <MessageItem msg={{ role: "user", content: "Change direction", steered: true }} />,
    );
    const label = getByTestId("steered-message-label");
    expect(label).toHaveTextContent("Steered");
    expect(label.querySelector("svg")).not.toBeNull();
    expect(
      label.compareDocumentPosition(container.querySelector("[data-message-bubble]") as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const plain = render(<MessageItem msg={{ role: "user", content: "Change direction" }} />);
    expect(
      plain.container.querySelector('[data-testid="steered-message-label"]'),
    ).toBeNull();
  });

  it("puts what the user sent in a grey bubble with plain markdown", async () => {
    const { container } = render(
      <MessageItem
        msg={{ role: "user", content: "Open [the guide](https://example.com) and run `pnpm test`." }}
      />,
    );

    await waitFor(() => expect(container.querySelector("a")).toHaveTextContent("the guide"));
    const bubble = container.querySelector("[data-message-bubble]");
    expect(bubble).toHaveClass("bg-message-bubble", "text-message-bubble-foreground", "rounded-2xl", "max-w-[80%]");
    expect(bubble).not.toHaveClass("bg-primary");
    expect(container.querySelector("a")).toHaveClass("text-primary");
  });

  it("writes the assistant reply as prose without a card", async () => {
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content: "Main document is back on `main.tex`." }} />,
    );
    await waitFor(() => expect(container.querySelector("code")).toHaveTextContent("main.tex"));
    const prose = container.querySelector(".chat-markdown")?.parentElement;
    expect(prose).toHaveAttribute("data-select-all-scope");
    expect(prose).toHaveClass("text-sm", "text-foreground/90");
    expect(prose).not.toHaveClass("border");
    expect(prose?.className).not.toMatch(/\bbg-/u);
    expect(container.querySelector("[data-message-bubble]")).toBeNull();
  });

  it("renders closed math while the assistant message streams", async () => {
    const content = "The result is $x^2$.";
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content }} live />,
    );

    await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull());
  });

  it.each([
    ["inline math", "The result is $x^2"],
    ["display math", "The result is\n\n$$\n\\frac{1}{2}"],
    ["code fence", "Before\n\n```typescript\nconst value = 1;"],
    ["Mermaid fence", "Before\n\n```mermaid\nflowchart TD\n  A --> B"],
  ])("keeps an unfinished %s tail as safe raw text", async (_label, content) => {
    const { container } = render(
      <MessageItem msg={{ role: "assistant", content }} live />,
    );

    const separator = content.lastIndexOf("\n\n");
    const rawTail = content.slice(separator < 0 ? 0 : separator + 2);
    await waitFor(() =>
      expect(container.querySelector('[data-streaming-raw="true"]')?.textContent).toBe(rawTail)
    );
    expect(container.querySelector(".katex")).toBeNull();
    expect(container.querySelector("pre code")).toBeNull();
    expect(container.querySelector('[data-mermaid-diagram="true"]')).toBeNull();
  });
});

describe("long user messages", () => {
  function tallBodies() {
    const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return (this as HTMLElement).hasAttribute("data-message-body") ? 900 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        return (this as HTMLElement).hasAttribute("data-message-body") ? 352 : 0;
      },
    });
    return () => {
      for (const [name, own] of [["scrollHeight", scrollHeight], ["clientHeight", clientHeight]] as const) {
        if (own) Object.defineProperty(HTMLElement.prototype, name, own);
        else Reflect.deleteProperty(HTMLElement.prototype, name);
      }
    };
  }

  it("folds a very long prompt behind Show more and opens it on request", () => {
    const restore = tallBodies();
    try {
      const { container } = render(<MessageItem msg={{ role: "user", content: "A long pasted draft" }} />);
      const body = container.querySelector("[data-message-body]");
      const toggle = screen.getByRole("button", { name: enCommon.actions.showMore });

      expect(body).toHaveAttribute("data-folded", "true");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAttribute("aria-controls", body?.id);

      fireEvent.click(toggle);
      expect(body).not.toHaveAttribute("data-folded");
      expect(screen.getByRole("button", { name: enCommon.actions.showLess })).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(screen.getByRole("button", { name: enCommon.actions.showLess }));
      expect(body).toHaveAttribute("data-folded", "true");
    } finally {
      restore();
    }
  });

  it("shows only the first two lines while folded and everything once opened", () => {
    const restore = tallBodies();
    try {
      const { container } = render(<MessageItem msg={{ role: "user", content: "A long pasted draft" }} />);
      const body = container.querySelector("[data-message-body]");

      expect(body).toHaveClass("max-h-[3.1rem]", "overflow-hidden");

      fireEvent.click(screen.getByRole("button", { name: enCommon.actions.showMore }));
      expect(body).not.toHaveClass("max-h-[3.1rem]");
      expect(body).not.toHaveClass("overflow-hidden");
    } finally {
      restore();
    }
  });

  it("leaves a prompt that fits alone", () => {
    const { container } = render(<MessageItem msg={{ role: "user", content: "Short" }} />);

    expect(container.querySelector("[data-message-body]")).not.toHaveAttribute("data-folded");
    expect(screen.queryByRole("button", { name: enCommon.actions.showMore })).toBeNull();
  });

  it("does not offer Show more for a word whose shrink to fit box rounds a pixel wider than it is", () => {
    const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth");
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
      configurable: true,
      get: () => 55,
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 54,
    });
    try {
      const { container } = render(<MessageItem msg={{ role: "user", content: "Continue" }} />);

      expect(container.querySelector("[data-message-body]")).not.toHaveAttribute("data-folded");
      expect(screen.queryByRole("button", { name: enCommon.actions.showMore })).toBeNull();
    } finally {
      for (const [name, own] of [["scrollWidth", scrollWidth], ["clientWidth", clientWidth]] as const) {
        if (own) Object.defineProperty(HTMLElement.prototype, name, own);
        else Reflect.deleteProperty(HTMLElement.prototype, name);
      }
    }
  });
});

describe("message headings", () => {
  it("starts every message with a hidden heading that names who wrote it", () => {
    render(
      <>
        <MessageItem msg={{ role: "user", content: "Question" }} />
        <MessageItem msg={{ role: "assistant", content: "Answer" }} />
        <MessageItem msg={{ role: "assistant", content: "Other answer" }} assistantName="Codex" />
      </>,
    );

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      enAi.conversation.exportYou,
      enAi.runtime.builtIn,
      "Codex",
    ]);
    for (const heading of headings) expect(heading).toHaveClass("sr-only");
  });
});

describe("MessageItem footer", () => {
  const createdAt = new Date(2026, 0, 15, 17, 41).getTime();
  const shortTime = new Date(createdAt).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", hour12: true });

  it("puts the time, Edit and copy under a user bubble in that order", () => {
    const { container } = render(
      <MessageItem
        msg={{ id: "u1", role: "user", content: "Timestamped message", createdAt }}
        editable
        onMessageAction={vi.fn()}
      />,
    );
    const footer = footerOf(container.querySelector("time") as HTMLElement);

    expect(container.querySelector("time")).toHaveTextContent(shortTime);
    expect(controls(footer)).toEqual(["time", enAi.messageActions.edit, enAi.chat.copyMessage]);
    expect(footer.previousElementSibling).toHaveTextContent("Timestamped message");
  });

  it("puts copy, Regenerate and the time under an assistant reply in that order", () => {
    const { container } = render(
      <MessageItem
        msg={{ id: "a1", role: "assistant", content: "Timestamped reply", createdAt }}
        regenerateKind="regenerate"
        onMessageAction={vi.fn()}
      />,
    );
    const footer = footerOf(container.querySelector("time") as HTMLElement);

    expect(controls(footer)).toEqual([enAi.chat.copyMessage, enAi.messageActions.regenerate, "time"]);
    expect(footer.previousElementSibling).toHaveTextContent("Timestamped reply");
  });

  it("shows the full date when the pointer rests on the time", () => {
    vi.useFakeTimers();
    const { container } = render(<MessageItem msg={{ role: "assistant", content: "Reply", createdAt }} />);

    fireEvent.mouseEnter(container.querySelector("time")?.parentElement as HTMLElement);
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole("tooltip")).toHaveTextContent(
      formatDateTime(createdAt, { dateStyle: "full", timeStyle: "short" }),
    );
  });

  it("reveals the footer on hover or focus and keeps its space while hidden", () => {
    const { container } = render(<MessageItem msg={{ role: "assistant", content: "Reply", createdAt }} />);
    const footer = footerOf(container.querySelector("time") as HTMLElement);
    const reveal = footer.lastElementChild;

    expect(footer).toHaveAttribute("data-reveal", "hover");
    expect(footer).toHaveClass("h-6");
    expect(reveal).toHaveClass(
      "opacity-0",
      "group-hover/message:opacity-100",
      "group-focus-within/message:opacity-100",
      "pointer-coarse:opacity-100",
    );
  });

  it("shows no footer while the reply streams", () => {
    const { container } = render(
      <MessageItem msg={{ id: "a1", role: "assistant", content: "Streaming", createdAt }} live regenerateKind="regenerate" onMessageAction={vi.fn()} />,
    );

    expect(container.querySelector("[data-message-footer]")).toBeNull();
    expect(screen.queryByRole("button", { name: enAi.chat.copyMessage })).toBeNull();
  });

  it("renders a stored message without a timestamp when createdAt is missing", () => {
    const { container, getByRole } = render(
      <MessageItem msg={{ role: "assistant", content: "Legacy message" }} />,
    );

    expect(getByRole("button", { name: enAi.chat.copyMessage })).toBeInTheDocument();
    expect(container.querySelector("time")).toBeNull();
    expect(container).not.toHaveTextContent("Invalid Date");
  });

  it("copies everything the assistant wrote in the message, in order, not only its last part", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const parts = ["I'll read the paper first.", "Now the references.", "Both are fine."];
    const content = parts.join("\n\n");
    const tool = { name: "read_file", args: {}, status: "done" as const };
    const { rerender } = render(
      <MessageItem
        msg={{
          role: "assistant",
          content,
          toolCalls: [{ ...tool, id: "a" }, { ...tool, id: "b" }],
          textMarks: [{ end: parts[0].length, beforeTool: 0 }, { end: parts[0].length + 2 + parts[1].length, beforeTool: 1 }],
        }}
      />,
    );
    const copy = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: enAi.chat.copyMessage })));
    await copy();
    expect(writeText).toHaveBeenLastCalledWith(content);

    rerender(
      <MessageItem
        msg={{
          role: "assistant",
          content: parts[2],
          toolCalls: [{ ...tool, id: "a" }],
          interimText: [{ id: "i", text: parts[0], beforeTool: 0 }, { id: "j", text: parts[1], beforeTool: 1 }],
        }}
      />,
    );
    await copy();
    expect(writeText).toHaveBeenLastCalledWith(content);
  });

  it("swaps the copy icon for a check while the copy shows", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<MessageItem msg={{ role: "assistant", content: "Copy me" }} />);
    const copy = screen.getByRole("button", { name: enAi.chat.copyMessage });

    await act(async () => {
      fireEvent.click(copy);
    });

    expect(writeText).toHaveBeenCalledWith("Copy me");
    expect(copy).toHaveAttribute("data-copied");
    expect(copy).not.toBeDisabled();
    expect(copy.querySelector("svg")).toHaveClass("text-primary");
    expect(enCommon.actions.copied).toBeTruthy();
  });
});

describe("trailing work after the answer", () => {
  const tool = (id: string) => ({ id, name: "read_file", status: "done" as const });

  it("moves the footer into its own always-visible row after the trailing work", () => {
    const { container } = render(
      <MessageItem
        msg={{
          id: "trailing-footer",
          role: "assistant",
          content: "Here is the answer.",
          createdAt: Date.UTC(2026, 0, 1),
          toolCalls: [tool("before"), tool("after")],
          answerBeforeTool: 1,
        }}
      />,
    );
    const answer = screen.getByText("Here is the answer.");
    const footer = footerOf(screen.getByRole("button", { name: enAi.chat.copyMessage }));
    const following = (from: Node, to: Node) =>
      Boolean(from.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING);

    expect(container.querySelector("[data-tool-name]")).toBeNull();
    expect(following(answer, footer)).toBe(true);
    expect(footer).toHaveAttribute("data-reveal", "always");
    expect(footer.lastElementChild).not.toHaveClass("opacity-0");

    fireEvent.click(screen.getByTestId("worked-steps-toggle"));

    const lastRow = [...container.querySelectorAll("[data-tool-name]")].at(-1) as Element;
    expect(lastRow).toBeDefined();
    expect(following(answer, lastRow)).toBe(true);
    expect(following(lastRow, footerOf(screen.getByRole("button", { name: enAi.chat.copyMessage })))).toBe(true);
  });

  it("keeps the hover footer when no work follows the answer", () => {
    render(<MessageItem msg={{ role: "assistant", content: "Plain answer", toolCalls: [tool("t1")] }} />);

    expect(footerOf(screen.getByRole("button", { name: enAi.chat.copyMessage }))).toHaveAttribute(
      "data-reveal",
      "hover",
    );
  });
});

describe("stopped replies", () => {
  it("shows a Stopped badge in place of the stop marker once the turn says it stopped", async () => {
    render(
      <MessageItem
        msg={{ id: "a1", role: "assistant", content: "Started.\n\n_Stopped._" }}
        turn={{ startedAt: 1, endedAt: 2, status: "stopped" }}
      />,
    );

    expect(await screen.findByText("Started.")).toBeInTheDocument();
    expect(screen.getByTestId("message-status-badge")).toHaveTextContent(enAi.chat.timeline.stoppedBadge);
    expect(screen.queryByText(enAi.conversation.stopped)).toBeNull();
  });

  it("shows the badge for a reply stopped before it wrote anything", () => {
    render(
      <MessageItem
        msg={{ id: "a2", role: "assistant", content: "_Stopped._" }}
        turn={{ startedAt: 1, status: "stopped" }}
      />,
    );

    expect(screen.getByTestId("message-status-badge")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enAi.chat.copyMessage })).toBeNull();
  });
});

describe("a message that fails to render", () => {
  it("degrades to one line without taking the other rows down", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { role: "assistant" as const } as { role: "assistant"; content: string };
    Object.defineProperty(broken, "content", {
      get() {
        throw new Error("bad row");
      },
    });
    render(
      <>
        <MessageItem msg={broken} />
        <MessageItem msg={{ role: "assistant", content: "Still here" }} />
      </>,
    );

    expect(screen.getByTestId("message-failed")).toHaveTextContent(enAi.conversation.messageFailed);
    expect(screen.getByText("Still here")).toBeInTheDocument();
  });
});

describe("message actions", () => {
  const user = { id: "u1", role: "user" as const, content: "Fix the table" };
  const reply = { id: "a1", role: "assistant" as const, content: "Started.\n\n_Stopped._" };

  it("offers Edit on a user message and Regenerate on the latest reply", () => {
    const onMessageAction = vi.fn();
    const { unmount } = render(<MessageItem msg={user} editable onMessageAction={onMessageAction} />);
    fireEvent.click(screen.getByRole("button", { name: enAi.messageActions.edit }));
    expect(onMessageAction).toHaveBeenCalledWith("edit", "u1");
    expect(screen.getByTestId("message-action-edit")).toBeInTheDocument();
    unmount();
    render(<MessageItem msg={reply} regenerateKind="regenerate" onMessageAction={onMessageAction} />);
    fireEvent.click(screen.getByRole("button", { name: enAi.messageActions.regenerate }));
    expect(onMessageAction).toHaveBeenCalledWith("regenerate", "a1");
    expect(screen.getByTestId("message-action-regenerate")).toBeInTheDocument();
  });

  it("labels a failed reply's action Retry and keeps its footer visible", () => {
    render(<MessageItem msg={{ ...reply, failed: true }} regenerateKind="retry" onMessageAction={vi.fn()} />);
    const retry = screen.getByRole("button", { name: enAi.messageActions.retry });

    expect(footerOf(retry)).toHaveAttribute("data-reveal", "always");
    expect(retry.closest(".opacity-0")).toBeNull();
  });

  it("shows the actions of a reply that has no text", () => {
    render(
      <MessageItem
        msg={{ id: "a2", role: "assistant", content: "" }}
        regenerateKind="retry"
        onMessageAction={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: enAi.messageActions.retry })).toBeInTheDocument();
  });

  it("shows a stopped reply in the reader's language and copies what is shown", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<MessageItem msg={reply} />);
    expect(await screen.findByText(/Started\./)).toBeInTheDocument();
    expect(screen.queryByText("_Stopped._")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: enAi.chat.copyMessage }));
    });

    expect(writeText).toHaveBeenCalledWith(`Started.\n\n_${enAi.conversation.stopped}_`);
  });

  it("keeps the footer buttons out of the reply's selectable text", () => {
    render(<MessageItem msg={reply} regenerateKind="regenerate" onMessageAction={vi.fn()} />);
    const footer = footerOf(screen.getByRole("button", { name: enAi.chat.copyMessage }));

    expect(footer.closest("[data-select-all-scope]")).toBeNull();
    expect(within(footer).getAllByRole("button")).toHaveLength(2);
  });
});
