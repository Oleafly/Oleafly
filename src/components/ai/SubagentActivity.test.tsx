// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Profiler } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SubagentActivity } from "./SubagentActivity";
import { useAgentTurnsStore } from "@/store/agent-turns";
import type { AgentEvent } from "@oleafly/ai-core";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { avatarHue } from "@/components/ui/avatar";

const subagents = enAi.subagents;

const TRANSCRIPT = [
  {
    turnId: "agent-1",
    clientTurnId: null,
    status: "completed",
    usage: { input: 1, output: 1 },
    error: null,
    stoppedAtCap: false,
    items: [
      { id: "i1", item: { type: "agentMessage", text: "Found 3 papers." }, completed: true },
    ],
  },
];

const mocks = vi.hoisted(() => ({
  stop: vi.fn(),
  read: vi.fn(),
  acpEvents: vi.fn(),
}));

vi.mock("@/lib/agent-backend", () => ({
  agentSubagentsStop: (id: string) => mocks.stop(id),
  agentThreadRead: (id: string) => mocks.read(id),
}));

vi.mock("@/lib/acp", () => ({
  acpEvents: (...args: unknown[]) => mocks.acpEvents(...args),
}));

function seedChat(chatId: string, events: AgentEvent[]) {
  const store = useAgentTurnsStore.getState();
  store.beginTurn(chatId, "thread-1", "c1", "delegate please");
  for (const event of events) store.applyEvent(chatId, event);
}

describe("SubagentActivity", () => {
  beforeEach(() => {
    cleanup();
    useAgentTurnsStore.getState().reset();
    mocks.stop.mockReset().mockResolvedValue(1);
    mocks.read.mockReset().mockResolvedValue(TRANSCRIPT);
    mocks.acpEvents.mockReset();
  });

  it("renders again only when the subagents change, not on every update to the turn", () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "sources", state: "thinking", detail: "Reading" },
    ]);
    let commits = 0;
    render(
      <Profiler id="activity" onRender={() => { commits += 1; }}>
        <SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => "run-1"} />
      </Profiler>,
    );
    const mounted = commits;

    act(() => {
      for (let index = 0; index < 5; index++) {
        useAgentTurnsStore.getState().applyEvent("chat-1", { kind: "toolCallStart", id: `tool-${index}`, name: "read_file" });
      }
    });
    expect(commits).toBe(mounted);

    act(() => {
      useAgentTurnsStore.getState().applyEvent("chat-1", {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "sources",
        state: "interacted",
        detail: "Searching",
      });
    });
    expect(commits).toBeGreaterThan(mounted);
    expect(screen.getByTestId("subagent-chip-agent-1")).toHaveAttribute("data-subagent-status", "updated");
  });

  it("renders nothing until a turn records subagent activity", () => {
    const { container } = render(
      <SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("flags a child waiting for permission and keeps a resolved one as a plain tool line", () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "sources", state: "started", detail: null },
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "sources",
        state: "permission",
        detail: "Waiting for permission: Read the linked evidence?",
      },
    ]);
    const view = render(
      <SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => null} />,
    );

    const chip = screen.getByTestId("subagent-chip-agent-1");
    expect(chip).toHaveAttribute("data-subagent-status", "awaiting");
    expect(screen.getByText("needs permission")).toBeTruthy();
    expect(screen.getByText("A delegated agent is waiting for permission.")).toBeTruthy();
    expect(screen.getByTestId("subagent-stop-all")).toBeTruthy();

    fireEvent.click(chip);
    expect(
      screen.getByText(
        "This subagent is still working. Its full transcript opens when it finishes.",
      ),
    ).toBeTruthy();
    expect(mocks.read).not.toHaveBeenCalled();

    view.unmount();
    useAgentTurnsStore.getState().reset();
    seedChat("chat-2", [
      { kind: "subagentUpdate", id: "agent-1", label: "sources", state: "started", detail: null },
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "sources",
        state: "tool",
        detail: "Permission granted",
      },
    ]);
    render(<SubagentActivity chatId="chat-2" streaming={true} activeRunId={() => null} />);
    expect(screen.getByTestId("subagent-chip-agent-1")).toHaveAttribute(
      "data-subagent-status",
      "active",
    );
    expect(screen.queryByText("needs permission")).toBeNull();
    expect(screen.queryByText("A delegated agent is waiting for permission.")).toBeNull();
  });

  it("moves the Codex skills budget warning into a notice row", async () => {
    mocks.acpEvents.mockResolvedValue({
      events: [
        {
          sequence: 1,
          kind: "agent_message_chunk",
          data: {
            content: {
              type: "text",
              text: "Warning: Exceeded skills context budget of 4000 tokens.\nThe sources are ready.",
            },
          },
          turnId: "turn-1",
          sessionId: "session-1",
          projectId: "project-1",
          agentId: "codex",
          modelId: null,
          taskId: null,
          timestamp: 1,
        },
      ],
      hasMore: false,
    });
    seedChat("chat-1", [
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "sources",
        state: "done",
        detail: "finished",
        runtime: "acp",
        sessionId: "session-1",
      },
    ]);
    render(
      <SubagentActivity
        chatId="chat-1"
        streaming={false}
        activeRunId={() => null}
        projectId="project-1"
      />,
    );
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));

    await waitFor(() =>
      expect(screen.getByTestId("agent-notice")).toHaveTextContent(
        "Codex could not list all of its skills.",
      ),
    );
    expect(screen.getByText("The sources are ready.")).toBeTruthy();
    expect(screen.queryByText(/Exceeded skills context budget/)).toBeNull();
  });

  it("shows a chip per agent with its latest status and avatar", () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "started", detail: null },
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "tool", detail: "read_file" },
      { kind: "subagentUpdate", id: "agent-2", label: "verify", state: "done", detail: "checked" },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => null} />);

    const chip1 = screen.getByTestId("subagent-chip-agent-1");
    const avatar = chip1.querySelector('[data-slot="avatar"]');
    expect(avatar).toHaveTextContent(/^S$/);
    expect(avatar).toHaveClass("size-4", "text-[0.5625rem]", "font-bold", "text-white");
    expect(avatar).toHaveStyle({ backgroundColor: `hsl(${avatarHue("agent-1")} 55% 45%)` });
    expect(chip1).toHaveAttribute("data-subagent-status", "active");
    const chip2 = screen.getByTestId("subagent-chip-agent-2");
    expect(chip2).toHaveAttribute("data-subagent-status", "completed");
    expect(screen.getByText("working")).toBeTruthy();
    expect(screen.getByText("done")).toBeTruthy();
    expect(screen.getByText("Subagents working")).toBeTruthy();
  });

  it("stop-all targets the active run and hides when nothing runs", async () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "started", detail: null },
    ]);
    render(
      <SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => "run-9"} />,
    );
    fireEvent.click(screen.getByTestId("subagent-stop-all"));
    await waitFor(() => expect(mocks.stop).toHaveBeenCalledWith("run-9"));
  });

  it("expands a chip into the agent's transcript from its rollout thread", async () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: "3 papers" },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith("thread-agent-1"));
    await waitFor(() => expect(screen.getByText(/Found 3 papers/)).toBeTruthy());
  });

  it("aggregates activity across multiple turns of the chat", () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null },
    ]);
    const store = useAgentTurnsStore.getState();
    store.beginTurn("chat-1", "thread-1", "c2", "one more");
    store.applyEvent("chat-1", {
      kind: "subagentUpdate",
      id: "agent-2",
      label: "verify",
      state: "started",
      detail: null,
    });
    render(<SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => null} />);
    expect(screen.getByTestId("subagent-chip-agent-1")).toBeTruthy();
    expect(screen.getByTestId("subagent-chip-agent-2")).toBeTruthy();
  });

  it("loads an ACP child transcript from its recorded project and session", async () => {
    const openSession = vi.fn();
    mocks.acpEvents.mockResolvedValue({
      hasMore: false,
      events: [
        {
          sessionId: "acp-session",
          projectId: "project-1",
          agentId: "codex",
          modelId: "research-model",
          taskId: null,
          turnId: "turn-1",
          sequence: 1,
          timestamp: 1,
          kind: "agent_message_chunk",
          data: { content: { type: "text", text: "I found the reported result." } },
        },
        {
          sessionId: "acp-session",
          projectId: "project-1",
          agentId: "codex",
          modelId: "research-model",
          taskId: null,
          turnId: "turn-1",
          sequence: 2,
          timestamp: 2,
          kind: "tool_call",
          data: { toolCallId: "read-1", title: "Read source", status: "in_progress" },
        },
        {
          sessionId: "acp-session",
          projectId: "project-1",
          agentId: "codex",
          modelId: "research-model",
          taskId: null,
          turnId: "turn-1",
          sequence: 3,
          timestamp: 3,
          kind: "tool_call_update",
          data: {
            toolCallId: "read-1",
            title: "Read source",
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "Page 4 excerpt" } }],
          },
        },
      ],
    });
    seedChat("chat-1", [{
      kind: "subagentUpdate",
      id: "agent-1",
      label: "survey",
      state: "done",
      detail: "finished",
      runtime: "acp",
      sessionId: "acp-session",
      providerId: "acp",
      modelId: "research-model",
      agentId: "codex",
    }]);

    render(
      <SubagentActivity
        chatId="chat-1"
        projectId="project-1"
        streaming={false}
        activeRunId={() => null}
        onOpenSession={openSession}
      />,
    );
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));

    await waitFor(() => expect(mocks.acpEvents).toHaveBeenCalledWith(
      "project-1",
      "acp-session",
      0,
      300,
    ));
    await waitFor(() => expect(screen.getByText("I found the reported result.")).toBeTruthy());
    fireEvent.click(screen.getByTestId("worked-steps-toggle"));
    expect(document.querySelector('[data-tool-name="Read source"]')).not.toBeNull();
    expect(screen.getByText("codex · acp · research-model")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open task" }));
    expect(openSession).toHaveBeenCalledWith("acp-session", "acp");
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("uses a recorded built-in session instead of constructing one", async () => {
    const openSession = vi.fn();
    seedChat("chat-1", [{
      kind: "subagentUpdate",
      id: "agent-1",
      label: "survey",
      state: "done",
      detail: "finished",
      runtime: "built-in",
      sessionId: "thread-recorded",
      providerId: null,
      modelId: null,
      agentId: null,
    }]);
    render(
      <SubagentActivity
        chatId="chat-1"
        streaming={false}
        activeRunId={() => null}
        onOpenSession={openSession}
      />,
    );
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith("thread-recorded"));
    fireEvent.click(screen.getByRole("button", { name: "Open task" }));
    expect(openSession).toHaveBeenCalledWith("thread-recorded", "built-in");
  });

  it("hides the open affordance when no session route is wired", async () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: "3 papers" },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(mocks.read).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Open task" })).toBeNull();
  });

  it("names a stopped, an updated, and a failed child", () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "a", label: "one", state: "interrupted", detail: null },
      { kind: "subagentUpdate", id: "b", label: "two", state: "interacted", detail: null },
      { kind: "subagentUpdate", id: "c", label: "three", state: "error", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    expect(screen.getByText(subagents.status.interrupted)).toBeTruthy();
    expect(screen.getByText(subagents.status.updated)).toBeTruthy();
    expect(screen.getByText(subagents.status.failed)).toBeTruthy();
    expect(screen.getByText(subagents.taskFailed)).toBeTruthy();
    expect(
      screen.getByText(subagents.count.replace("{{count}}", "3")),
    ).toBeTruthy();
  });

  it("says when an ACP child recorded no session to open", () => {
    seedChat("chat-1", [
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "survey",
        state: "done",
        detail: null,
        runtime: "acp",
        sessionId: null,
      },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    expect(screen.getByText(subagents.noSessionInfo)).toBeTruthy();
  });

  it("reports an ACP transcript that cannot be read", async () => {
    mocks.acpEvents.mockRejectedValue(new Error("no rollout"));
    seedChat("chat-1", [
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "survey",
        state: "done",
        detail: null,
        runtime: "acp",
        sessionId: "acp-session",
      },
    ]);
    render(
      <SubagentActivity
        chatId="chat-1"
        projectId="project-1"
        streaming={false}
        activeRunId={() => null}
      />,
    );

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(screen.getByText(subagents.transcriptFailed)).toBeTruthy());
  });

  it("says an ACP child has reported nothing yet, and flags a truncated transcript", async () => {
    mocks.acpEvents.mockResolvedValue({ hasMore: true, events: [] });
    seedChat("chat-1", [
      {
        kind: "subagentUpdate",
        id: "agent-1",
        label: "survey",
        state: "done",
        detail: null,
        runtime: "acp",
        sessionId: "acp-session",
      },
    ]);
    render(
      <SubagentActivity
        chatId="chat-1"
        projectId="project-1"
        streaming={false}
        activeRunId={() => null}
      />,
    );

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(screen.getByText(subagents.noTranscriptYet)).toBeTruthy());
    expect(screen.getByText(subagents.transcriptTruncated)).toBeTruthy();
  });

  it("says a built-in child recorded no final answer", async () => {
    mocks.read.mockResolvedValue([
      {
        turnId: "agent-1",
        clientTurnId: null,
        status: "completed",
        usage: { input: 1, output: 1 },
        error: null,
        stoppedAtCap: false,
        items: [],
      },
    ]);
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(screen.getByText(subagents.noFinalAnswer)).toBeTruthy());
  });

  it("reports a built-in transcript that cannot be read", async () => {
    mocks.read.mockRejectedValue(new Error("thread missing"));
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    await waitFor(() => expect(screen.getByText(subagents.transcriptFailed)).toBeTruthy());
  });

  it("says inline, not in a toast, that the backend refused a stop-all", async () => {
    const onError = vi.fn();
    mocks.stop.mockRejectedValue(new Error("run gone"));
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "started", detail: null },
    ]);
    render(
      <SubagentActivity
        chatId="chat-1"
        streaming={true}
        activeRunId={() => "run-1"}
        onError={onError}
      />,
    );

    fireEvent.click(screen.getByTestId("subagent-stop-all"));

    expect(await screen.findByRole("alert")).toHaveTextContent(subagents.stopFailed);
    expect(onError).not.toHaveBeenCalled();
    mocks.stop.mockResolvedValue(1);
    fireEvent.click(screen.getByTestId("subagent-stop-all"));
    await waitFor(() => expect(screen.queryByTestId("subagent-stop-failed")).toBeNull());
  });

  it("names a delegated transcript's replies after the agent that wrote them", async () => {
    mocks.acpEvents.mockResolvedValue({
      hasMore: false,
      events: [
        {
          sessionId: "acp-session",
          projectId: "project-1",
          agentId: "codex",
          modelId: null,
          taskId: null,
          turnId: "turn-1",
          sequence: 1,
          timestamp: 1,
          kind: "agent_message_chunk",
          data: { content: { type: "text", text: "Checked the sources." } },
        },
      ],
    });
    seedChat("chat-1", [{
      kind: "subagentUpdate",
      id: "agent-1",
      label: "survey",
      state: "done",
      detail: "finished",
      runtime: "acp",
      sessionId: "acp-session",
    }]);
    render(<SubagentActivity chatId="chat-1" projectId="project-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));

    expect(await screen.findByText("Checked the sources.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "survey" })).toBeInTheDocument();
  });

  it("shows a delegated agent's plan as todo rows in its transcript", async () => {
    const event = (sequence: number, kind: string, data: unknown) => ({
      sessionId: "acp-session",
      projectId: "project-1",
      agentId: "claude",
      modelId: null,
      taskId: null,
      turnId: "turn-1",
      sequence,
      timestamp: sequence,
      kind,
      data,
    });
    mocks.acpEvents.mockResolvedValue({
      hasMore: false,
      events: [
        event(1, "plan", {
          entries: [
            { status: "completed", content: "Read the draft" },
            { status: "pending", content: "Fix the proof" },
          ],
        }),
        event(2, "agent_message_chunk", { content: { type: "text", text: "Planned the fix." } }),
        event(3, "turn_complete", { stopReason: "end_turn" }),
      ],
    });
    seedChat("chat-plan", [{
      kind: "subagentUpdate",
      id: "agent-1",
      label: "prover",
      state: "done",
      detail: "finished",
      runtime: "acp",
      sessionId: "acp-session",
    }]);
    render(<SubagentActivity chatId="chat-plan" projectId="project-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    expect(await screen.findByText("Planned the fix.")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("worked-steps-toggle"));

    const rows = within(await screen.findByTestId("todo-rows")).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-todo-status"))).toEqual(["completed", "pending"]);
    expect(rows[0]).toHaveTextContent("Read the draft");
    expect(rows[1]).toHaveTextContent("Fix the proof");
  });

  it("reads the last finished turn's answer and collapses the chip on a second click", async () => {
    mocks.read.mockResolvedValue([
      { ...TRANSCRIPT[0], items: [{ id: "a", item: { type: "agentMessage", text: "Early draft." }, completed: true }] },
      {
        ...TRANSCRIPT[0],
        status: "interrupted",
        items: [{ id: "b", item: { type: "agentMessage", text: "Cut off." }, completed: false }],
      },
    ]);
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: "finished" },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);
    const chip = screen.getByTestId("subagent-chip-agent-1");

    fireEvent.click(chip);
    expect(await screen.findByText("Early draft.")).toBeTruthy();
    expect(screen.queryByText("Cut off.")).toBeNull();

    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Early draft.")).toBeNull();
  });

  it("falls back to the only turn when every turn was interrupted", async () => {
    mocks.read.mockResolvedValue([
      { ...TRANSCRIPT[0], status: "interrupted", items: [{ id: "a", item: { type: "agentMessage" }, completed: false }] },
    ]);
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "interrupted", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));

    expect(await screen.findByText(subagents.noFinalAnswer)).toBeTruthy();
  });

  it("ignores a transcript that arrives after the user moved to another chip", async () => {
    let finishFirst: (value: unknown) => void = () => {};
    mocks.read.mockImplementation((id: string) =>
      id === "thread-agent-1"
        ? new Promise((resolve) => { finishFirst = resolve; })
        : Promise.resolve([{ ...TRANSCRIPT[0], items: [{ id: "x", item: { type: "agentMessage", text: "Second answer." }, completed: true }] }]),
    );
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null },
      { kind: "subagentUpdate", id: "agent-2", label: "verify", state: "done", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    fireEvent.click(screen.getByTestId("subagent-chip-agent-2"));
    expect(await screen.findByText("Second answer.")).toBeTruthy();
    finishFirst(TRANSCRIPT);

    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Found 3 papers.")).toBeNull();
    expect(screen.getByText("Second answer.")).toBeTruthy();
  });

  it("ignores a failed transcript read that is no longer current", async () => {
    let failFirst: (reason: unknown) => void = () => {};
    mocks.read.mockImplementation((id: string) =>
      id === "thread-agent-1"
        ? new Promise((_resolve, reject) => { failFirst = reject; })
        : Promise.resolve(TRANSCRIPT),
    );
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null },
      { kind: "subagentUpdate", id: "agent-2", label: "verify", state: "done", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    fireEvent.click(screen.getByTestId("subagent-chip-agent-2"));
    await screen.findByText("Found 3 papers.");
    failFirst(new Error("late"));

    await Promise.resolve();
    expect(screen.queryByText(subagents.transcriptFailed)).toBeNull();
  });

  it("ignores ACP transcripts that finish after the chat changed", async () => {
    const pending: Array<{ resolve: (value: unknown) => void; reject: (reason: unknown) => void }> = [];
    mocks.acpEvents.mockImplementation(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }); }));
    for (const chat of ["chat-1", "chat-2"]) {
      seedChat(chat, [{
        kind: "subagentUpdate", id: "agent-1", label: "survey", state: "done", detail: null,
        runtime: "acp", sessionId: "acp-session", providerId: null, modelId: null, agentId: "codex",
      }]);
    }
    const view = render(
      <SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} projectId="project-1" />,
    );

    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    view.rerender(<SubagentActivity chatId="chat-2" streaming={false} activeRunId={() => null} projectId="project-1" />);
    fireEvent.click(screen.getByTestId("subagent-chip-agent-1"));
    view.rerender(<SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} projectId="project-1" />);
    pending[0].resolve({ hasMore: false, events: [] });
    pending[1].reject(new Error("late"));

    await waitFor(() => expect(mocks.acpEvents).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("subagent-chip-agent-1")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(subagents.transcriptFailed)).toBeNull();
    expect(screen.queryByText(subagents.noTranscriptYet)).toBeNull();
  });

  it("does nothing on stop-all when no run is active", async () => {
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-1", label: "survey", state: "started", detail: null },
    ]);
    render(<SubagentActivity chatId="chat-1" streaming={true} activeRunId={() => null} />);

    fireEvent.click(screen.getByTestId("subagent-stop-all"));

    await Promise.resolve();
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it("opens a child without a recorded session through its thread id", async () => {
    const openSession = vi.fn();
    seedChat("chat-1", [
      { kind: "subagentUpdate", id: "agent-7", label: "survey", state: "done", detail: "finished" },
    ]);
    render(
      <SubagentActivity chatId="chat-1" streaming={false} activeRunId={() => null} onOpenSession={openSession} />,
    );

    fireEvent.click(screen.getByTestId("subagent-chip-agent-7"));
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith("thread-agent-7"));
    fireEvent.click(screen.getByRole("button", { name: "Open task" }));

    expect(openSession).toHaveBeenCalledWith("thread-agent-7", null);
  });
});

