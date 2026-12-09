// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { onHoldChatAnchor } from "@/components/ai/chat-scroll";
import { STOPPED_MARKER } from "@/lib/chat-markers";
import type { AgentTodo } from "@/store/agent-todos";
import type { ChatMessage, ToolEntry, TurnTiming } from "@/store/chats";
import { TurnWork } from "./TurnWork";

const timeline = enAi.chat.timeline;
const png = "data:image/png;base64,iVBORw0KGgo=";

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

afterEach(() => {
  clearExpansionState();
});

function done(name: string, id: string, extra: Partial<ToolEntry> = {}): ToolEntry {
  return { id, name, status: "done", ...extra };
}

function settled(workMs: number, extra: Partial<TurnTiming> = {}): TurnTiming {
  return { startedAt: 1_000, endedAt: 1_000 + workMs, workMs, status: "done", ...extra };
}

function toggle() {
  return screen.getByTestId("worked-steps-toggle");
}

function openGroups(container: HTMLElement) {
  for (const button of container.querySelectorAll<HTMLButtonElement>(
    '[data-testid="exploration-group"] > button[aria-expanded="false"]',
  )) {
    fireEvent.click(button);
  }
}

function rowOrder(container: HTMLElement): string[] {
  return Array.from(
    container.querySelectorAll(
      '[data-reasoning-block], [data-interim-text], [data-tool-name], [data-testid="subagent-card"], [data-testid="tool-picture"]',
    ),
  ).map((element) => {
    if (element.hasAttribute("data-reasoning-block")) return "reasoning";
    if (element.hasAttribute("data-interim-text")) return `text:${element.textContent}`;
    if (element.hasAttribute("data-tool-name")) return element.getAttribute("data-tool-name") ?? "";
    if (element.getAttribute("data-testid") === "tool-picture") return "picture";
    return "subagent";
  });
}

const worked: ChatMessage = {
  id: "worked",
  role: "assistant",
  content: "All done.",
  reasoningBlocks: [
    { id: "r1", text: "scan files", ms: 1400, beforeTool: 0 },
    { id: "r2", text: "verify", ms: 800, beforeTool: 1 },
  ],
  toolCalls: [done("read_file", "t1")],
};

describe("TurnWork settled fold", () => {
  it("folds finished work behind its wall time, not the time spent reasoning", () => {
    const { container } = render(<TurnWork msg={worked} live={false} turn={settled(22_000)} expansionScope="chat:worked" />);

    expect(toggle()).toHaveTextContent(timeline.workedFor.replace("{{duration}}", "22s"));
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelector('[data-tool-name="read_file"]')).toBeNull();

    fireEvent.click(toggle());

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(toggle()).toHaveAttribute("aria-controls", container.querySelector("[id]")?.id);
    expect(screen.getByTestId("exploration-group")).toHaveTextContent("Read 1 file");
    openGroups(container);
    expect(rowOrder(container)).toEqual(["reasoning", "read_file", "reasoning"]);
  });

  it("says Worked when the turn has no timing", () => {
    const { rerender } = render(<TurnWork msg={worked} live={false} turn={settled(3_000)} />);
    expect(toggle()).toHaveTextContent(timeline.workedFor.replace("{{duration}}", "3.0s"));

    rerender(<TurnWork msg={worked} live={false} />);

    expect(toggle()).toHaveTextContent(new RegExp(`^${timeline.worked}$`));
  });

  it("keeps a fold open across remounts of the same message", () => {
    const first = render(<TurnWork msg={worked} live={false} expansionScope="chat:keep" />);
    fireEvent.click(toggle());
    first.unmount();

    const again = render(<TurnWork msg={worked} live={false} expansionScope="chat:keep" />);
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(again.container).getByTestId("exploration-group")).toBeInTheDocument();
  });

  it("holds the fold header in place before it opens or closes", () => {
    const held: HTMLElement[] = [];
    const stop = onHoldChatAnchor((anchor) => held.push(anchor));
    render(<TurnWork msg={worked} live={false} />);

    fireEvent.click(toggle());
    fireEvent.click(toggle());
    stop();

    expect(held).toEqual([toggle(), toggle()]);
  });

  it("keeps a realistic research run in recorded order, with its outcomes outside the fold", () => {
    const { container } = render(
      <TurnWork
        live={false}
        turn={settled(9_600)}
        msg={{
          id: "research-turn",
          role: "assistant",
          content: "The sources and compile result are ready.",
          reasoningBlocks: [
            { id: "r1", text: "Find primary sources", ms: 900, beforeTool: 0 },
            { id: "r2", text: "Check the selected record", ms: 500, beforeTool: 1 },
          ],
          toolCalls: [
            done("literature_search", "search", {
              output: JSON.stringify({ results: [{ title: "Primary study", id: "https://openalex.org/W1" }] }),
            }),
            done("verify_citation", "verify", {
              output: JSON.stringify({ verified: true, source: "crossref-doi", doi: "10.1000/study" }),
            }),
            done("compile", "compile", { output: JSON.stringify({ success: true, errors: [], has_pdf: true }) }),
          ],
        }}
      />,
    );

    expect(toggle()).toHaveTextContent(timeline.workedFor.replace("{{duration}}", "9.6s"));
    expect(rowOrder(container)).toEqual(["literature_search", "verify_citation", "compile"]);
    expect(container).toHaveTextContent("Verified by the citation service");
    expect(container).toHaveTextContent("Compiled successfully");

    fireEvent.click(toggle());

    expect(rowOrder(container)).toEqual(["reasoning", "literature_search", "reasoning", "verify_citation", "compile"]);
  });

  it("keeps failed, declined and stopped calls visible while the rest folds", () => {
    const { container } = render(
      <TurnWork
        live={false}
        turn={settled(3_000)}
        msg={{
          id: "rough",
          role: "assistant",
          content: "Some steps did not work.",
          toolCalls: [
            done("read_file", "read"),
            done("edit_file", "edit", { status: "error", output: JSON.stringify({ error: "Locked" }) }),
            done("run_command", "rm", { approval: "rejected" }),
            done("run_command", "dev", { output: JSON.stringify({ exec: true, command: "pnpm dev", status: "Stopped", exit_code: null, interrupted: true }) }),
          ],
        }}
      />,
    );

    expect(rowOrder(container)).toEqual(["edit_file", "run_command", "run_command"]);
    fireEvent.click(toggle());
    expect(rowOrder(container)).toEqual(["read_file", "edit_file", "run_command", "run_command"]);
  });

  it("shows subagents and only the last finished picture below the fold", () => {
    const { container } = render(
      <TurnWork
        live={false}
        turn={settled(4_000)}
        msg={{
          id: "pictures",
          role: "assistant",
          content: "Second try rendered clean.",
          toolCalls: [
            done("preview_figure", "fig-1", { output: '{"success": true}', image: png, code: "first" }),
            done("edit_file", "edit"),
            done("preview_figure", "fig-2", { output: '{"success": true}', image: png, code: "second" }),
          ],
          subagents: [{ id: "s1", label: "Survey diffusion", state: "done", detail: "Found four papers." }],
        }}
      />,
    );

    expect(screen.getAllByTestId("tool-picture")).toHaveLength(1);
    expect(screen.getByTestId("subagent-card")).toHaveTextContent("Survey diffusion");
    expect(container.querySelector('[data-tool-name="edit_file"]')).toBeNull();
    fireEvent.click(within(screen.getByTestId("tool-picture")).getByTestId("tool-picture-view-code"));
    expect(screen.getByTestId("tool-picture-code").textContent).toBe("second");
  });

  it("keeps a turn that did no work free of a fold", () => {
    const { container } = render(<TurnWork msg={{ role: "assistant", content: "A direct answer." }} live={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for a user message", () => {
    const { container } = render(
      <TurnWork msg={{ role: "user", content: "Hi", toolCalls: [done("read_file", "t1")] }} live={false} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("never folds a failed turn", () => {
    const { container } = render(
      <TurnWork msg={{ ...worked, failed: true }} live={false} turn={settled(2_000, { status: "failed" })} />,
    );

    expect(screen.queryByTestId("worked-steps-toggle")).toBeNull();
    openGroups(container);
    expect(rowOrder(container)).toEqual(["reasoning", "read_file", "reasoning"]);
  });

  it("labels a continued turn after a steer", () => {
    const { rerender } = render(<TurnWork msg={worked} live={false} turn={settled(12_000, { continued: true })} />);
    expect(toggle()).toHaveTextContent(timeline.continuedFor.replace("{{duration}}", "12s"));

    rerender(<TurnWork msg={worked} live={false} turn={{ startedAt: null, status: "done", continued: true }} />);
    expect(toggle()).toHaveTextContent(new RegExp(`^${timeline.continued}$`));
  });
});

describe("TurnWork stopped turn", () => {
  const stopped: ChatMessage = { ...worked, id: "stopped", content: `Partial.\n\n${STOPPED_MARKER}` };

  it("stays open while it is the latest turn and folds once a newer one starts", () => {
    const { rerender, container } = render(
      <TurnWork msg={stopped} live={false} latest turn={settled(4_200, { status: "stopped" })} expansionScope="chat:s" />,
    );

    expect(toggle()).toHaveTextContent(timeline.stoppedAfter.replace("{{duration}}", "4.2s"));
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(container).getByTestId("exploration-group")).toBeInTheDocument();

    rerender(<TurnWork msg={stopped} live={false} turn={settled(4_200, { status: "stopped" })} expansionScope="chat:s" />);
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the reader's own choice when a newer turn starts", () => {
    const { rerender } = render(
      <TurnWork msg={stopped} live={false} latest turn={{ startedAt: null, status: "stopped" }} expansionScope="chat:t" />,
    );
    expect(toggle()).toHaveTextContent(new RegExp(`^${timeline.stoppedResponse}$`));

    fireEvent.click(toggle());
    fireEvent.click(toggle());
    rerender(<TurnWork msg={stopped} live={false} turn={{ startedAt: null, status: "stopped" }} expansionScope="chat:t" />);

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the rows it showed while working when Stop leaves the fold open, without fading them in again", () => {
    const { rerender, container } = render(
      <TurnWork msg={worked} live latest turn={{ startedAt: 1_000, status: "running" }} activity={null} expansionScope="chat:halt" />,
    );
    const group = screen.getByTestId("exploration-group");

    rerender(<TurnWork msg={stopped} live={false} latest turn={settled(4_200, { status: "stopped" })} expansionScope="chat:halt" />);

    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("exploration-group")).toBe(group);
    expect(container.querySelector(".animate-in")).toBeNull();
  });

  it("fades the rows in when the reader opens the fold", () => {
    render(<TurnWork msg={worked} live={false} turn={settled(2_000)} expansionScope="chat:fade" />);

    fireEvent.click(toggle());

    expect(screen.getByTestId("exploration-group").closest(".animate-in")).not.toBeNull();
  });

  it("reads the stop from the reply itself when no timing was passed", () => {
    render(<TurnWork msg={stopped} live={false} />);

    expect(toggle()).toHaveTextContent(timeline.stoppedResponse);
  });
});

describe("TurnWork live turn", () => {
  it("counts how long the turn has worked and draws its trailing work as one live row", () => {
    const { container } = render(
      <TurnWork
        live
        turn={{ startedAt: Date.now() - 5_000, status: "running" }}
        msg={{
          id: "live-1",
          role: "assistant",
          content: "",
          toolCalls: [done("read_file", "a"), done("list_files", "b"), { id: "c", name: "search_project", status: "running" }],
        }}
      />,
    );

    expect(screen.getByTestId("working-header")).toHaveTextContent(timeline.workingFor.replace("{{duration}}", "5s"));
    expect(screen.queryByTestId("worked-steps-toggle")).toBeNull();
    expect(screen.queryByTestId("exploration-group")).toBeNull();
    const live = screen.getByRole("button", { name: "Searching the project" });
    expect(screen.queryByTestId("thinking-row")).toBeNull();
    expect(rowOrder(container)).toEqual([]);

    fireEvent.click(live);

    expect(rowOrder(container)).toEqual(["read_file", "list_files", "search_project"]);
    expect(container.querySelector('[data-tool-name="search_project"]')).toHaveTextContent("Searching the project");
  });

  it("shows the newest thought above the live label", () => {
    render(
      <TurnWork
        live
        msg={{ role: "assistant", content: "", reasoning: "**Plan the edit** then do it.", toolCalls: [{ name: "edit_file", status: "running" }] }}
      />,
    );

    expect(screen.getByTestId("working-header")).toHaveTextContent(new RegExp(`^${timeline.working}$`));
    const live = screen.getByTestId("live-tool-row");
    expect(live).toHaveTextContent("Plan the edit");
    expect(live).toHaveTextContent("Using edit file");
  });

  it("shows the thinking row when nothing else is live and hides it while reply text streams", () => {
    const { rerender } = render(<TurnWork live msg={{ id: "t", role: "assistant", content: "" }} />);

    expect(screen.getByTestId("working-header")).toBeInTheDocument();
    expect(screen.getByTestId("thinking-row")).toHaveTextContent(timeline.thinking);

    rerender(<TurnWork live activity="Retrying (2/3)" msg={{ id: "t", role: "assistant", content: "" }} />);
    expect(screen.getByTestId("thinking-row")).toHaveTextContent("Retrying (2/3)");

    rerender(<TurnWork live activity={null} msg={{ id: "t", role: "assistant", content: "Hello" }} />);
    expect(screen.queryByTestId("thinking-row")).toBeNull();
  });

  it("keeps a failed newest call visible with the thinking row after it", () => {
    render(
      <TurnWork
        live
        msg={{ id: "f", role: "assistant", content: "", toolCalls: [done("read_file", "a"), done("read_file", "b", { status: "error" })] }}
      />,
    );

    expect(screen.getByRole("button", { name: /Failed to read a file, tool call failed/ })).toBeInTheDocument();
    expect(screen.getByTestId("thinking-row")).toBeInTheDocument();
  });

  it("stops the shine, hides the thinking row and marks the gated call while an approval waits", () => {
    const { container } = render(
      <TurnWork
        live
        approvalWaiting
        msg={{
          id: "w",
          role: "assistant",
          content: "",
          toolCalls: [done("read_file", "a"), { id: "rm", name: "run_command", status: "running", input: JSON.stringify({ command: "rm -rf build" }) }],
        }}
      />,
    );

    expect(screen.queryByTestId("thinking-row")).toBeNull();
    expect(container.querySelector(".ai-shimmer-overlay")).toBeNull();
    const gated = container.querySelector('[data-tool-waiting="true"]');
    expect(gated).toHaveTextContent("rm -rf build");
    expect(gated).toHaveTextContent(enAi.approvalRow.waiting);
  });

  it("does not render reasoning when none was recorded", () => {
    const { container } = render(<TurnWork live msg={{ role: "assistant", content: "A direct answer." }} />);

    expect(container.querySelector("[data-reasoning-block]")).toBeNull();
  });

  it("marks the call whose approval waits by its id and follows the id when it changes", () => {
    const msg: ChatMessage = {
      id: "two-waits",
      role: "assistant",
      content: "",
      toolCalls: [
        { id: "rm", name: "run_command", status: "running", input: JSON.stringify({ command: "rm -rf build" }) },
        { id: "push", name: "run_command", status: "running", input: JSON.stringify({ command: "git push" }) },
      ],
    };
    const { container, rerender } = render(<TurnWork live approvalWaiting approvalWaitingId="push" msg={msg} />);
    const waiting = () => Array.from(container.querySelectorAll('[data-tool-waiting="true"]'), (row) => row.textContent);

    expect(waiting()).toEqual([expect.stringContaining("git push")]);

    rerender(<TurnWork live approvalWaiting approvalWaitingId="rm" msg={msg} />);

    expect(waiting()).toEqual([expect.stringContaining("rm -rf build")]);
  });

  it("turns the same row from Thinking into the live row and back", () => {
    const base: ChatMessage = { id: "one-row", role: "assistant", content: "" };
    const running: ToolEntry = { id: "c", name: "run_command", status: "running", input: JSON.stringify({ command: "pnpm test" }) };
    const { rerender } = render(<TurnWork live activity={timeline.thinking} msg={base} />);
    const row = screen.getByTestId("thinking-row");

    rerender(<TurnWork live activity={timeline.thinking} msg={{ ...base, toolCalls: [running] }} />);

    expect(screen.getByTestId("live-tool-row")).toBe(row);
    expect(row).toHaveTextContent("Running pnpm");

    rerender(
      <TurnWork
        live
        activity={timeline.thinking}
        msg={{ ...base, toolCalls: [{ ...running, status: "done" }], interimText: [{ id: "i1", text: "Tests pass.", beforeTool: 1 }] }}
      />,
    );

    expect(screen.getByTestId("thinking-row")).toBe(row);
    expect(row).toHaveTextContent(timeline.thinking);
  });

  it("keeps an earlier stretch that still runs live after the agent's commentary", () => {
    render(
      <TurnWork
        live
        msg={{
          id: "background",
          role: "assistant",
          content: "",
          interimText: [{ id: "i1", text: "The server is starting.", beforeTool: 1 }],
          toolCalls: [{ id: "dev", name: "run_command", status: "running", input: JSON.stringify({ command: "pnpm dev" }) }],
        }}
      />,
    );

    expect(screen.getByRole("button", { name: "Running pnpm" })).toBeInTheDocument();
    expect(screen.getByTestId("thinking-row")).toHaveTextContent(timeline.thinking);
  });
});

describe("TurnWork strings", () => {
  afterEach(async () => {
    i18n.removeResourceBundle("de", "worklog");
    await i18n.changeLanguage("en");
  });

  it("shows English rows until the reader's language arrives, then redraws them in it", async () => {
    await i18n.changeLanguage("de");
    const view = render(
      <TurnWork
        live={false}
        msg={{
          id: "late-strings",
          role: "assistant",
          content: "Done.",
          toolCalls: [done("read_file", "a", { input: JSON.stringify({ path: "main.tex" }) })],
        }}
      />,
    );
    fireEvent.click(toggle());
    const row = () => document.querySelector('[data-tool-name="read_file"]');

    expect(row()).toHaveTextContent("Read main.tex");

    act(() => {
      i18n.addResourceBundle("de", "worklog", { tool: { readFile: { done: "{{path}} gelesen" } } }, true, true);
    });

    expect(row()).toHaveTextContent("main.tex gelesen");
    view.unmount();
  });
});

describe("TurnWork approvals and subagents", () => {
  it("draws Approval resolved right before the call it gated, inside the fold", () => {
    const { container } = render(
      <TurnWork
        live={false}
        turn={settled(2_000)}
        msg={{
          id: "approved",
          role: "assistant",
          content: "Done.",
          toolCalls: [
            done("read_file", "a"),
            done("run_command", "rm", { approval: "rejected", approvalOutcome: "declined", input: JSON.stringify({ command: "rm -rf build" }) }),
          ],
        }}
      />,
    );

    expect(screen.queryByTestId("approval-resolved")).toBeNull();
    expect(container.querySelector('[data-tool-name="run_command"]')).not.toBeNull();
    fireEvent.click(toggle());
    const resolved = screen.getByTestId("approval-resolved");
    expect(resolved).toHaveTextContent("Approval resolved");
    expect(resolved).toHaveTextContent("Declined");
    expect(resolved.compareDocumentPosition(container.querySelector('[data-tool-name="run_command"]') as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("puts a subagent's card where it was started and the rest at the end", () => {
    const { container } = render(
      <TurnWork
        live={false}
        msg={{
          id: "agents",
          role: "assistant",
          content: "Both are done.",
          toolCalls: [
            done("spawn_agent", "spawn", { output: JSON.stringify({ id: "s1", taskPath: "/review", status: "running" }) }),
            done("compile", "c"),
          ],
          subagents: [
            { id: "s1", label: "Review", state: "done", detail: "Looks good." },
            { id: "s2", label: "Other", state: "done", detail: "Also done." },
          ],
        }}
      />,
    );

    expect(rowOrder(container)).toEqual(["subagent", "compile", "subagent"]);
    expect(container.querySelector('[data-tool-name="spawn_agent"]')).toBeNull();
  });
});

describe("TurnWork todo rows", () => {
  const todos: AgentTodo[] = [
    { id: "1", content: "Read the draft", status: "completed" },
    { id: "2", content: "Fix the label", status: "in_progress" },
    { id: "3", content: "Compile", status: "pending" },
  ];

  it("lists the plan at the top of a live turn", () => {
    render(<TurnWork live todos={todos} msg={{ role: "assistant", content: "", toolCalls: [done("edit_file", "e")] }} />);

    const list = screen.getByTestId("todo-rows");
    expect(within(list).getAllByRole("listitem").map((item) => item.getAttribute("data-todo-status"))).toEqual([
      "completed",
      "in_progress",
      "pending",
    ]);
    expect(list.compareDocumentPosition(screen.getByTestId("live-tool-row"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("folds the plan with the rest of a settled turn", () => {
    render(<TurnWork live={false} todos={todos} turn={settled(6_000)} msg={{ role: "assistant", content: "Done." }} />);

    expect(screen.queryByTestId("todo-rows")).toBeNull();
    fireEvent.click(toggle());
    expect(screen.getByTestId("todo-rows")).toBeInTheDocument();
  });
});

describe("TurnWork groups", () => {
  it("groups consecutive calls of every kind into one row named by what they did", () => {
    const tools = [done("read_file", "a"), done("list_files", "b"), done("search_project", "c"), done("edit_file", "d")];
    const { container } = render(<TurnWork live={false} msg={{ role: "assistant", content: "Found it.", toolCalls: tools }} />);

    fireEvent.click(toggle());

    const group = screen.getByTestId("exploration-group");
    expect(group).toHaveTextContent("Read 1 file, searched 1 time, and performed 2 other actions");
    expect(container.querySelector("[data-tool-name]")).toBeNull();
    const held: HTMLElement[] = [];
    const stop = onHoldChatAnchor((anchor) => held.push(anchor));
    fireEvent.click(within(group).getAllByRole("button")[0]);
    stop();
    expect(held).toHaveLength(1);
    expect(rowOrder(container)).toEqual(["read_file", "list_files", "search_project", "edit_file"]);
  });

  it("lets a thought join a group and breaks groups at commentary", () => {
    const { container } = render(
      <TurnWork
        live={false}
        msg={{
          role: "assistant",
          content: "Done.",
          reasoningBlocks: [{ id: "r1", text: "Now search.", ms: 900, beforeTool: 1 }],
          interimText: [{ id: "i1", text: "And list.", beforeTool: 2 }],
          toolCalls: [done("read_file", "a"), done("search_project", "b"), done("list_files", "c")],
        }}
      />,
    );

    fireEvent.click(toggle());

    expect(screen.getByTestId("exploration-group")).toHaveTextContent("Read 1 file and searched 1 time");
    openGroups(container);
    expect(rowOrder(container)).toEqual(["read_file", "reasoning", "search_project", "text:And list.", "list_files"]);
  });

  it("never folds a failed read into a group", () => {
    const { container } = render(
      <TurnWork
        live={false}
        msg={{
          role: "assistant",
          content: "Done.",
          toolCalls: [done("read_file", "a"), done("read_file", "b", { status: "error" }), done("list_files", "c")],
        }}
      />,
    );

    expect(rowOrder(container)).toEqual(["read_file"]);
    fireEvent.click(toggle());
    expect(screen.queryByTestId("exploration-group")).toBeNull();
    expect(rowOrder(container)).toEqual(["read_file", "read_file", "list_files"]);
  });
});

describe("TurnWork interim text", () => {
  const msg: ChatMessage = {
    id: "interim-turn",
    role: "assistant",
    content: "The edit is in.",
    reasoningBlocks: [{ id: "r1", text: "Plan the edit", ms: 400, beforeTool: 0 }],
    interimText: [
      { id: "i1", text: "I will read the file first.", beforeTool: 0 },
      { id: "i2", text: "Now I will edit it.", beforeTool: 1 },
      { id: "i3", text: "Both changes are saved.", beforeTool: 9 },
      { id: "i4", text: "   ", beforeTool: 1 },
    ],
    toolCalls: [done("read_file", "t1"), done("edit_file", "t2")],
  };

  it("shows the agent's commentary before the tool it preceded, in recorded order", () => {
    const { container } = render(<TurnWork msg={msg} live={false} />);

    fireEvent.click(toggle());

    expect(rowOrder(container)).toEqual([
      "reasoning",
      "text:I will read the file first.",
      "read_file",
      "text:Now I will edit it.",
      "edit_file",
      "text:Both changes are saved.",
    ]);
    expect(container.querySelector('[data-streaming-markdown="true"]')).toBeNull();
  });
});

describe("TurnWork segments", () => {
  const msg: ChatMessage = {
    id: "trailing-turn",
    role: "assistant",
    content: "The fix is in.",
    answerBeforeTool: 1,
    reasoningBlocks: [
      { id: "r1", text: "Fix the label", ms: 300, beforeTool: 0 },
      { id: "r2", text: "Compile to check", ms: 200, beforeTool: 1 },
      { id: "r3", text: "Read the log", ms: 200, beforeTool: 2 },
    ],
    interimText: [{ id: "i1", text: "The build is clean.", beforeTool: 2 }],
    toolCalls: [done("edit_file", "t1"), done("compile", "t2")],
    subagents: [{ id: "s1", label: "Check citations", state: "done", detail: "All found." }],
  };

  it("keeps the thought before the answer with the answer and puts later work after it", () => {
    const before = render(<TurnWork msg={msg} live activity={null} segment="beforeAnswer" />);
    openGroups(before.container);
    expect(rowOrder(before.container)).toEqual(["reasoning", "edit_file", "reasoning"]);
    before.unmount();

    const after = render(<TurnWork msg={msg} live activity={null} segment="afterAnswer" />);
    expect(rowOrder(after.container)).toEqual(["compile", "reasoning", "text:The build is clean.", "subagent"]);
    expect(screen.queryByTestId("working-header")).toBeNull();
    after.unmount();

    const all = render(<TurnWork msg={msg} live activity={null} />);
    openGroups(all.container);
    expect(rowOrder(all.container)).toEqual([
      "reasoning",
      "edit_file",
      "reasoning",
      "compile",
      "reasoning",
      "text:The build is clean.",
      "subagent",
    ]);
  });

  it("renders every row before the answer and nothing after it when no tool ran after the answer", () => {
    const untimed: ChatMessage = { ...msg, answerBeforeTool: undefined };

    const before = render(<TurnWork msg={untimed} live activity={null} segment="beforeAnswer" />);
    openGroups(before.container);
    expect(rowOrder(before.container)).toEqual([
      "reasoning",
      "edit_file",
      "reasoning",
      "compile",
      "reasoning",
      "text:The build is clean.",
      "subagent",
    ]);
    before.unmount();

    const after = render(<TurnWork msg={untimed} live activity={null} segment="afterAnswer" />);
    expect(after.container).toBeEmptyDOMElement();
  });

  it("opens and closes the trailing work with the one fold above the answer", () => {
    const { container } = render(
      <>
        <TurnWork msg={msg} live={false} segment="beforeAnswer" expansionScope="chat:m" />
        <p>{msg.content}</p>
        <TurnWork msg={msg} live={false} segment="afterAnswer" expansionScope="chat:m" />
      </>,
    );

    expect(screen.getAllByTestId("worked-steps-toggle")).toHaveLength(1);
    expect(rowOrder(container)).toEqual(["compile", "subagent"]);

    fireEvent.click(toggle());
    openGroups(container);

    expect(rowOrder(container)).toEqual([
      "reasoning",
      "edit_file",
      "reasoning",
      "compile",
      "reasoning",
      "text:The build is clean.",
      "subagent",
    ]);
  });

  it("tells assistive technology the fold above the answer controls the trailing rows too", () => {
    render(
      <>
        <TurnWork msg={msg} live={false} segment="beforeAnswer" expansionScope="chat:aria" />
        <p>{msg.content}</p>
        <TurnWork msg={msg} live={false} segment="afterAnswer" expansionScope="chat:aria" />
      </>,
    );

    fireEvent.click(toggle());
    openGroups(document.body);

    const lists = (toggle().getAttribute("aria-controls") ?? "").split(" ").map((id) => document.getElementById(id));
    expect(lists).toHaveLength(2);
    expect(lists[0]?.querySelector('[data-tool-name="edit_file"]')).not.toBeNull();
    expect(lists[1]?.querySelector('[data-tool-name="compile"]')).not.toBeNull();
  });

  it("never folds explored calls from both sides of the answer into one row", () => {
    const explored: ChatMessage = {
      id: "explored",
      role: "assistant",
      content: "Here is what I found.",
      answerBeforeTool: 2,
      toolCalls: [done("read_file", "t1"), done("list_files", "t2"), done("search_project", "t3")],
    };
    const { container } = render(
      <>
        <TurnWork msg={explored} live={false} segment="beforeAnswer" expansionScope="chat:x" />
        <TurnWork msg={explored} live={false} segment="afterAnswer" expansionScope="chat:x" />
      </>,
    );

    fireEvent.click(toggle());

    expect(screen.getByTestId("exploration-group")).toHaveTextContent("Read 1 file and listed files");
    expect(container.querySelector('[data-tool-name="search_project"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-name="read_file"]')).toBeNull();
  });

  it("shows trailing work it cannot tie to a fold", () => {
    const { container } = render(<TurnWork msg={{ ...msg, id: undefined }} live={false} segment="afterAnswer" />);

    expect(rowOrder(container)).toEqual(["compile", "reasoning", "text:The build is clean.", "subagent"]);
  });

  it("puts every row before the answer when the cut falls past the last tool", () => {
    const late: ChatMessage = { ...msg, answerBeforeTool: 5 };

    const after = render(<TurnWork msg={late} live activity={null} segment="afterAnswer" />);
    expect(rowOrder(after.container)).toEqual(["subagent"]);
  });
});
