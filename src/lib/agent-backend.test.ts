import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEventListeners } from "node:events";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  cliAgentRoute: vi.fn(),
  Channel: class {
    onmessage: ((event: unknown) => void) | null = null;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, Channel: mocks.Channel }));
vi.mock("@/lib/ai-route", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-route")>()),
  currentCliAgentRoute: mocks.cliAgentRoute,
}));

import {
  AgentStreamError,
  CHANNEL_DRAIN_GRACE_MS,
  agentErrorKind,
  agentSteer,
  agentSubagentsStop,
  agentThreadArchive,
  agentThreadClaimPrewarmed,
  agentThreadDelete,
  agentThreadFork,
  agentThreadRead,
  agentThreadRollback,
  providerCredit,
  completeText,
  completeViaBackend,
  reapOrphanAgentRuns,
  runViaBackend,
  streamText,
  streamViaBackend,
  warmAgentConnection,
  type AgentEvent,
  type AgentToolCallContext,
  type AgentToolOutput,
} from "./agent-backend";

function reply(text: string) {
  return { text, usage: { input: 1, output: 2 }, provider_id: "openai", model_id: "gpt-4o" };
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.cliAgentRoute.mockReset();
  mocks.cliAgentRoute.mockResolvedValue(null);
});

describe("plain text requests with only a CLI agent", () => {
  const route = { provider_id: "acp:claude", model_id: "opus", agent: "Claude Code" };

  it("go to the CLI agent picked for Tools", async () => {
    mocks.cliAgentRoute.mockResolvedValue(route);
    mocks.invoke.mockResolvedValue(reply("done"));
    await expect(completeText({ user: "hi" })).resolves.toBe("done");
    expect(mocks.invoke.mock.calls[0][1].providerOverride).toEqual({ provider_id: "acp:claude", model_id: "opus" });
  });

  it("stream from it too", async () => {
    mocks.cliAgentRoute.mockResolvedValue(route);
    mocks.invoke.mockImplementation(async (_command: string, args: { onEvent: { onmessage: (event: unknown) => void } }) => {
      args.onEvent.onmessage({ kind: "textDelta", text: "Re" });
      args.onEvent.onmessage({ kind: "textDelta", text: "view" });
      args.onEvent.onmessage({ kind: "runEnd" });
    });
    const seen: string[] = [];
    await expect(streamText({ user: "paper", onToken: (full) => seen.push(full) })).resolves.toBe("Review");
    expect(seen).toEqual(["Re", "Review"]);
    expect(mocks.invoke.mock.calls[0][0]).toBe("agent_stream");
    expect(mocks.invoke.mock.calls[0][1].providerOverride).toEqual({ provider_id: "acp:claude", model_id: "opus" });
  });

  it("say what went wrong in the app's words", async () => {
    mocks.cliAgentRoute.mockResolvedValue(route);
    mocks.invoke.mockRejectedValue("[auth] Authentication required");
    await expect(completeText({ user: "hi" })).rejects.toThrow("Claude Code isn't signed in. Sign in, then try again.");
  });

  it("keep the assistant's provider when there is no CLI agent route", async () => {
    mocks.invoke.mockResolvedValue(reply(""));
    await completeText({ user: "hi" });
    expect(mocks.invoke.mock.calls[0][1].providerOverride).toBeNull();
  });
});

describe("completion requests", () => {
  it("sends the system prompt and user text the backend expects", async () => {
    mocks.invoke.mockResolvedValue(reply("x^2"));
    const text = await completeText({ system: "sys", user: "hi", temperature: 0.4 });

    expect(text).toBe("x^2");
    const [command, args] = mocks.invoke.mock.calls[0];
    expect(command).toBe("agent_complete");
    expect(args.request).toMatchObject({
      system: "sys",
      temperature: 0.4,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
    });
  });

  it("gives every call its own id so cancelling one cannot stop another", async () => {
    mocks.invoke.mockResolvedValue(reply(""));
    await completeText({ user: "a" });
    await completeText({ user: "b" });
    const [first, second] = mocks.invoke.mock.calls.map((c) => c[1].requestId);
    expect(first).not.toBe(second);
  });

  it("passes a provider override through without any credential", async () => {
    mocks.invoke.mockResolvedValue(reply(""));
    await completeViaBackend({ messages: [] }, undefined, {
      provider_id: "groq",
      model_id: "llama-3.1-8b-instant",
    });
    const args = mocks.invoke.mock.calls[0][1];
    expect(args.providerOverride).toEqual({
      provider_id: "groq",
      model_id: "llama-3.1-8b-instant",
    });
    expect(JSON.stringify(args)).not.toMatch(/key|secret|token/i);
  });
});

describe("cancellation", () => {
  it("refuses to start when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(completeText({ user: "hi", signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("tells the backend to drop an in-flight request and reports an abort", async () => {
    const controller = new AbortController();
    let rejectCall: (reason: unknown) => void = () => {};
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "agent_cancel") return Promise.resolve();
      return new Promise((_, reject) => {
        rejectCall = reject;
      });
    });

    const pending = completeText({ user: "hi", signal: controller.signal });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("agent_complete", expect.anything()));
    controller.abort();
    rejectCall("The request was cancelled.");

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("leaves running figure compiles alone when a one-off request is dropped", async () => {
    const controller = new AbortController();
    mocks.invoke.mockImplementation((command: string) =>
      command === "agent_cancel" ? Promise.resolve() : new Promise(() => {}),
    );

    const pending = completeText({ user: "hi", signal: controller.signal });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("agent_complete", expect.anything()));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith(
      "agent_cancel",
      expect.objectContaining({ stopFigure: false }),
    );
  });

  it("removes abort listeners after normally settled requests", async () => {
    mocks.invoke.mockResolvedValue(reply("done"));
    const controller = new AbortController();

    for (let index = 0; index < 12; index += 1) {
      await completeText({ user: `request ${index}`, signal: controller.signal });
    }

    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("reports a genuine provider failure as an error, not an abort", async () => {
    mocks.invoke.mockRejectedValue("The provider returned 401. Incorrect API key provided");
    await expect(completeText({ user: "hi" })).rejects.toThrow(/401/);
  });

  it("keeps the text of a failure the bridge raises as an error object", async () => {
    mocks.invoke.mockRejectedValue(new Error("IPC channel closed"));
    await expect(completeText({ user: "hi" })).rejects.toThrow("IPC channel closed");
  });

  it("still reports the abort when the backend cannot be told to cancel", async () => {
    const controller = new AbortController();
    mocks.invoke.mockImplementation((command: string) =>
      command === "agent_cancel" ? Promise.reject(new Error("backend gone")) : new Promise(() => {}),
    );

    const pending = completeText({ user: "hi", signal: controller.signal });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("agent_complete", expect.anything()));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("stops every run this window left behind, and shrugs off a backend that cannot", async () => {
    mocks.invoke.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("backend gone"));
    await reapOrphanAgentRuns();
    await expect(reapOrphanAgentRuns()).resolves.toBeUndefined();
    const [first, second] = mocks.invoke.mock.calls;
    expect(first).toEqual(["agent_cancel_all", { sessionId: expect.any(String) }]);
    expect(second).toEqual(first);
  });
});

describe("backend failures", () => {
  it("reads the kind a backend failure is tagged with", () => {
    expect(agentErrorKind(new Error("[auth] Authentication required"))).toBe("auth");
    expect(agentErrorKind("  [rate_limit] Slow down")).toBe("rate_limit");
    expect(agentErrorKind("The provider returned 500")).toBe("");
  });
});

describe("connection warm-up", () => {
  it("warms the assistant's provider, or the one a request overrides", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await warmAgentConnection();
    await warmAgentConnection({ provider_id: "groq", model_id: "llama-3.1-8b-instant" });
    expect(mocks.invoke.mock.calls).toEqual([
      ["agent_warm", { providerOverride: null }],
      ["agent_warm", { providerOverride: { provider_id: "groq", model_id: "llama-3.1-8b-instant" } }],
    ]);
  });
});

describe("steering", () => {
  it("sends the complete user message and waits for backend delivery", async () => {
    let resolveDelivery!: () => void;
    mocks.invoke.mockImplementation(
      () => new Promise<void>((resolve) => {
        resolveDelivery = resolve;
      }),
    );
    const message = {
      role: "user" as const,
      content: [
        { type: "text" as const, text: "Use this image" },
        { type: "image" as const, image: "data:image/png;base64,AA==" },
      ],
    };

    let delivered = false;
    const pending = agentSteer("run-1", message).then(() => {
      delivered = true;
    });
    await Promise.resolve();

    expect(mocks.invoke).toHaveBeenCalledWith("agent_steer", {
      requestId: "run-1",
      message,
    });
    expect(delivered).toBe(false);

    resolveDelivery();
    await pending;
    expect(delivered).toBe(true);
  });
});

describe("thread actions", () => {
  it("archives and forks the requested native thread", async () => {
    mocks.invoke.mockResolvedValueOnce(true).mockResolvedValueOnce("thread-forked");

    await expect(agentThreadArchive("thread-source")).resolves.toBe(true);
    await expect(agentThreadFork("thread-source", "project-1")).resolves.toBe(
      "thread-forked",
    );

    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "agent_thread_archive", {
      threadId: "thread-source",
    });
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "agent_thread_fork", {
      threadId: "thread-source",
      excludeTurns: null,
      projectId: "project-1",
    });
  });
});

describe("0.4.8 thread and account actions", () => {
  it("forks a thread without its last turns", async () => {
    mocks.invoke.mockResolvedValueOnce("thread-new");
    await agentThreadFork("t", "p", 2);
    expect(mocks.invoke).toHaveBeenCalledWith("agent_thread_fork", {
      threadId: "t",
      excludeTurns: 2,
      projectId: "p",
    });
  });

  it("rolls back turns of a thread", async () => {
    mocks.invoke.mockResolvedValueOnce([]);
    await agentThreadRollback("t", 1);
    expect(mocks.invoke).toHaveBeenCalledWith("agent_thread_rollback", { threadId: "t", numTurns: 1 });
  });

  it("reads provider credit and treats a missing command as no credit", async () => {
    const credit = {
      source: "openrouter",
      currency: "USD",
      remaining: 12.5,
      limit: 20,
      used: 7.5,
      label: null,
      available: null,
    };
    mocks.invoke.mockResolvedValueOnce(credit);
    await expect(providerCredit("openrouter")).resolves.toEqual(credit);
    expect(mocks.invoke).toHaveBeenCalledWith("agent_provider_credit", { providerId: "openrouter" });
    mocks.invoke.mockRejectedValueOnce(new Error("command agent_provider_credit not found"));
    await expect(providerCredit("openrouter")).resolves.toBeNull();
    mocks.invoke.mockResolvedValueOnce(undefined);
    await expect(providerCredit("openrouter")).resolves.toBeNull();
  });

  it("stops subagents, reads and deletes threads, and claims a warmed-up thread", async () => {
    const turns = [{ turnId: "turn-1", clientTurnId: null, status: "completed", items: [], usage: { input: 1, output: 2 }, error: null, stoppedAtCap: false }];
    mocks.invoke
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(turns)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("thread-warm");

    await expect(agentSubagentsStop("run-1")).resolves.toBe(2);
    await expect(agentThreadRead("thread-1")).resolves.toEqual(turns);
    await expect(agentThreadDelete("thread-1")).resolves.toBeUndefined();
    await expect(agentThreadClaimPrewarmed("project-1")).resolves.toBe("thread-warm");
    expect(mocks.invoke.mock.calls).toEqual([
      ["agent_subagents_stop", { requestId: "run-1" }],
      ["agent_thread_read", { threadId: "thread-1" }],
      ["agent_thread_delete", { threadId: "thread-1" }],
      ["agent_thread_claim_prewarmed", { projectId: "project-1" }],
    ]);
  });
});

function playStream(events: AgentEvent[], hold = false) {
  mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) => {
    if (command !== "agent_stream") return Promise.resolve();
    const channel = args.onEvent as { onmessage: ((event: AgentEvent) => void) | null };
    for (const event of events) channel.onmessage?.(event);
    channel.onmessage?.({ kind: "runEnd" });
    return hold ? new Promise(() => {}) : Promise.resolve();
  });
}

describe("streaming", () => {
  it("joins text deltas and reports progress as they arrive", async () => {
    playStream([
      { kind: "textDelta", text: "Hel" },
      { kind: "textDelta", text: "lo" },
      { kind: "done", stopReason: "stop" },
    ]);
    const progress: string[] = [];
    const text = await streamText({ user: "hi", onToken: (full) => progress.push(full) });

    expect(text).toBe("Hello");
    expect(progress).toEqual(["Hel", "Hello"]);
  });

  it("streams a completion that has a stall deadline, so the deadline restarts while the model writes or reasons", async () => {
    playStream([
      { kind: "reasoningDelta", text: "reading the paper" },
      { kind: "textDelta", text: "[]" },
      { kind: "done", stopReason: "stop" },
    ]);
    await expect(completeText({ user: "paper", timeoutMs: 900_000, idleTimeoutMs: 120_000 })).resolves.toBe("[]");
    const [command, args] = mocks.invoke.mock.calls[0];
    expect(command).toBe("agent_stream");
    expect(args.request).toMatchObject({ timeout_ms: 900_000, idle_timeout_ms: 120_000 });
  });

  it("keeps reasoning out of the answer", async () => {
    playStream([
      { kind: "reasoningDelta", text: "thinking hard" },
      { kind: "textDelta", text: "answer" },
      { kind: "done", stopReason: null },
    ]);
    expect(await streamText({ user: "hi" })).toBe("answer");
  });

  it("tells the caller why the reply ended", async () => {
    playStream([
      { kind: "textDelta", text: "half" },
      { kind: "done", stopReason: "length" },
    ]);
    const onStop = vi.fn();
    await expect(streamText({ user: "hi", onStop })).resolves.toBe("half");
    expect(onStop).toHaveBeenCalledExactlyOnceWith("length");
  });

  it("surfaces a stream error with its retryable flag", async () => {
    playStream([
      { kind: "textDelta", text: "partial" },
      { kind: "error", message: "provider overloaded", retryable: true },
    ]);
    const error = await streamText({ user: "hi" }).catch((e) => e);
    expect(error).toBeInstanceOf(AgentStreamError);
    expect(error.retryable).toBe(true);
    expect(error.message).toBe("provider overloaded");
  });

  it("does not let an error event reach the consumer as content", async () => {
    playStream([{ kind: "error", message: "boom", retryable: false }]);
    const seen: AgentEvent[] = [];
    await streamViaBackend({ messages: [] }, (event) => seen.push(event)).catch(() => {});
    expect(seen).toEqual([]);
  });

  it("forwards tool call events untouched for the agent loop", async () => {
    const events: AgentEvent[] = [
      { kind: "toolCallStart", id: "c1", name: "read_file" },
      { kind: "toolCallArgsDelta", id: "c1", json: '{"path"' },
      { kind: "toolCallEnd", id: "c1", arguments: '{"path":"main.tex"}' },
      { kind: "usage", usage: { input: 10, output: 4 } },
      { kind: "done", stopReason: "tool_calls" },
    ];
    playStream(events);
    const seen: AgentEvent[] = [];
    await streamViaBackend({ messages: [] }, (event) => seen.push(event));
    expect(seen).toEqual(events);
  });

  it("cancels the backend stream and reports an abort", async () => {
    playStream([{ kind: "textDelta", text: "partial" }], true);
    const controller = new AbortController();
    const pending = streamText({ user: "hi", signal: controller.signal });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("agent_stream", expect.anything()));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("leaves running figure compiles alone when a text stream is dropped", async () => {
    playStream([{ kind: "textDelta", text: "partial" }], true);
    const controller = new AbortController();
    const pending = streamText({ user: "hi", signal: controller.signal });
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("agent_stream", expect.anything()));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith(
      "agent_cancel",
      expect.objectContaining({ stopFigure: false }),
    );
  });

  it("ignores channel events that arrive after cancellation", async () => {
    const captured: {
      channel?: { onmessage: ((event: AgentEvent) => void) | null };
    } = {};
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) => {
      if (command === "agent_cancel") return Promise.resolve();
      if (command === "agent_stream") {
        captured.channel = args.onEvent as typeof captured.channel;
        return new Promise(() => {});
      }
      return Promise.resolve();
    });
    const controller = new AbortController();
    const seen: AgentEvent[] = [];
    const pending = streamViaBackend(
      { messages: [] },
      (event) => seen.push(event),
      controller.signal,
    );
    await vi.waitFor(() => expect(captured.channel).toBeDefined());

    controller.abort();
    captured.channel?.onmessage?.({ kind: "textDelta", text: "in flight" });
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    captured.channel?.onmessage?.({ kind: "textDelta", text: "late" });

    expect(seen).toEqual([]);
  });
});

type FakeChannel = { onmessage: ((event: AgentEvent) => void) | null };

function resultBeforeEvents(command: string, result: unknown) {
  const captured: { channel?: FakeChannel } = {};
  mocks.invoke.mockImplementation((invoked: string, args: Record<string, unknown>) => {
    if (invoked !== command) return Promise.resolve();
    captured.channel = args.onEvent as FakeChannel;
    return Promise.resolve(result);
  });
  return captured;
}

const settledResult = () => new Promise((resolve) => setTimeout(resolve, 0));

const runOutcome = {
  text: "SKILLLOADED75",
  usage: { input: 3, output: 4 },
  steps: 2,
  stopped_at_cap: false,
  error: null,
};

const noTools = { onToolRequest: async () => ({ output: "" }) };

describe("events that land after the command result", () => {
  it("keeps a text delta that arrives after agent_stream resolved", async () => {
    const captured = resultBeforeEvents("agent_stream", undefined);
    const pending = streamText({ user: "hi" });
    await settledResult();

    captured.channel?.onmessage?.({ kind: "textDelta", text: "late" });
    captured.channel?.onmessage?.({ kind: "runEnd" });

    expect(await pending).toBe("late");
  });

  it("holds the run outcome until the channel closes and still delivers the tail", async () => {
    const captured = resultBeforeEvents("agent_run", runOutcome);
    const seen: AgentEvent[] = [];
    let settled = false;
    const pending = runViaBackend(
      { messages: [] },
      { onEvent: (event) => seen.push(event), ...noTools },
    ).then((outcome) => {
      settled = true;
      return outcome;
    });
    await settledResult();
    expect(settled).toBe(false);

    captured.channel?.onmessage?.({ kind: "stepStart", step: 1 });
    captured.channel?.onmessage?.({ kind: "textDelta", text: "SKILLLOADED75" });
    await settledResult();
    expect(settled).toBe(false);

    captured.channel?.onmessage?.({ kind: "runEnd" });
    expect(await pending).toEqual(runOutcome);
    expect(seen).toEqual([
      { kind: "stepStart", step: 1 },
      { kind: "textDelta", text: "SKILLLOADED75" },
    ]);
  });

  it("does not forward the channel close marker to the consumer", async () => {
    playStream([{ kind: "textDelta", text: "a" }]);
    const seen: AgentEvent[] = [];
    await streamViaBackend({ messages: [] }, (event) => seen.push(event));
    expect(seen).toEqual([{ kind: "textDelta", text: "a" }]);
  });

  it("reports an error event that lands after the result", async () => {
    const captured = resultBeforeEvents("agent_stream", undefined);
    const pending = streamViaBackend({ messages: [] }, () => {});
    await settledResult();

    captured.channel?.onmessage?.({ kind: "error", message: "late failure", retryable: false });
    captured.channel?.onmessage?.({ kind: "runEnd" });

    await expect(pending).rejects.toBeInstanceOf(AgentStreamError);
  });

  it("lets an abort end the wait for the channel", async () => {
    const controller = new AbortController();
    resultBeforeEvents("agent_run", runOutcome);
    const pending = runViaBackend(
      { messages: [] },
      { onEvent: () => {}, ...noTools },
      controller.signal,
    );
    await settledResult();

    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("stops a figure compile with the agent run that may have started it", async () => {
    const controller = new AbortController();
    resultBeforeEvents("agent_run", runOutcome);
    const pending = runViaBackend(
      { messages: [] },
      { onEvent: () => {}, ...noTools },
      controller.signal,
    );
    await settledResult();

    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).toHaveBeenCalledWith(
      "agent_cancel",
      expect.objectContaining({ stopFigure: true }),
    );
  });

  it("gives up waiting after the grace period and says so", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const captured = resultBeforeEvents("agent_run", runOutcome);
      let settled = false;
      const pending = runViaBackend({ messages: [] }, { onEvent: () => {}, ...noTools }).then(
        (outcome) => {
          settled = true;
          return outcome;
        },
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(captured.channel).toBeDefined();
      await vi.advanceTimersByTimeAsync(CHANNEL_DRAIN_GRACE_MS - 1);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(await pending).toEqual(runOutcome);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("agent_run"));
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("tool calls the backend hands to the renderer", () => {
  const toolRequest = { kind: "toolRequest", id: "tool-1-0-call_1", name: "write_file", arguments: "{}" } as const;

  function runWithTools(onToolRequest: Parameters<typeof runViaBackend>[1]["onToolRequest"]) {
    const captured = resultBeforeEvents("agent_run", runOutcome);
    const pending = runViaBackend({ messages: [] }, { onEvent: () => {}, onToolRequest });
    return {
      pending,
      emit: (event: unknown) => captured.channel?.onmessage?.(event as AgentEvent),
      requestId: () => mocks.invoke.mock.calls.find(([command]) => command === "agent_run")?.[1].requestId,
    };
  }

  function sent(command: string) {
    return mocks.invoke.mock.calls.filter(([invoked]) => invoked === command).map(([, args]) => args);
  }

  function deadlineReports() {
    return mocks.invoke.mock.calls
      .map(([command]) => command)
      .filter((command) => command === "agent_tool_waiting" || command === "agent_tool_started");
  }

  it("holds the call's deadline while the user is asked, then reports its start", async () => {
    let context: AgentToolCallContext | undefined;
    let finish: (output: AgentToolOutput) => void = () => {};
    const run = runWithTools((_call, ctx) => {
      context = ctx;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    await settledResult();
    run.emit(toolRequest);
    expect(context?.signal.aborted).toBe(false);

    context?.waiting();
    context?.waiting();
    context?.started();
    context?.started();
    await settledResult();

    const call = { requestId: run.requestId(), callId: "tool-1-0-call_1" };
    expect(sent("agent_tool_waiting")).toEqual([call]);
    expect(sent("agent_tool_started")).toEqual([call]);
    expect(deadlineReports()).toEqual(["agent_tool_waiting", "agent_tool_started"]);
    finish({ output: "written" });
    await settledResult();
    expect(sent("agent_tool_result")).toEqual([
      { ...call, output: { output: "written", images: [] } },
    ]);
    run.emit({ kind: "runEnd" });
    await run.pending;
    expect(context?.signal.aborted).toBe(false);
  });

  it("reports a start only after the backend took the wait, and a call can wait again", async () => {
    let context: AgentToolCallContext | undefined;
    const run = runWithTools((_call, ctx) => {
      context = ctx;
      return new Promise<AgentToolOutput>(() => {});
    });
    await settledResult();
    const answered = mocks.invoke.getMockImplementation();
    let takeWait: () => void = () => {};
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === "agent_tool_waiting" && deadlineReports().length === 1
        ? new Promise<void>((resolve) => {
            takeWait = resolve;
          })
        : answered?.(command, args),
    );
    run.emit(toolRequest);

    context?.waiting();
    context?.started();
    await settledResult();
    expect(deadlineReports()).toEqual(["agent_tool_waiting"]);

    takeWait();
    await settledResult();
    context?.waiting();
    context?.started();
    await settledResult();
    expect(deadlineReports()).toEqual([
      "agent_tool_waiting",
      "agent_tool_started",
      "agent_tool_waiting",
      "agent_tool_started",
    ]);
    run.emit({ kind: "runEnd" });
    await run.pending;
  });

  it("sends nothing for a call that never waited for the user", async () => {
    let context: AgentToolCallContext | undefined;
    const run = runWithTools((_call, ctx) => {
      context = ctx;
      return Promise.resolve({ output: "read" });
    });
    await settledResult();
    run.emit(toolRequest);

    context?.started();
    await settledResult();

    expect(deadlineReports()).toEqual([]);
    run.emit({ kind: "runEnd" });
    await run.pending;
  });

  it("ends a withdrawn call with its reason and drops its late result", async () => {
    const contexts: AgentToolCallContext[] = [];
    const finishers: ((output: AgentToolOutput) => void)[] = [];
    const run = runWithTools((_call, ctx) => {
      contexts.push(ctx);
      return new Promise((resolve) => {
        finishers.push(resolve);
      });
    });
    await settledResult();
    run.emit(toolRequest);
    run.emit({ ...toolRequest, id: "tool-1-1-call_2" });

    run.emit({ kind: "toolRequestWithdrawn", id: "tool-1-0-call_1", reason: "timedOut" });

    expect(contexts[0].signal.aborted).toBe(true);
    expect(contexts[0].signal.reason).toBe("timedOut");
    expect(contexts[1].signal.aborted).toBe(false);
    contexts[0].waiting();
    contexts[0].started();
    finishers[0]({ output: "too late" });
    finishers[1]({ output: "in time" });
    await settledResult();
    expect(deadlineReports()).toEqual([]);
    expect(sent("agent_tool_result").map((args) => args.callId)).toEqual(["tool-1-1-call_2"]);
    run.emit({ kind: "runEnd" });
    await run.pending;
  });

  it("answers a failed tool call with its error, and shrugs off a backend that cannot take answers", async () => {
    const run = runWithTools(async (call) => {
      throw new Error(`${call.name} was refused`);
    });
    await settledResult();
    const answered = mocks.invoke.getMockImplementation();
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === "agent_tool_result" ? Promise.reject(new Error("run is gone")) : answered?.(command, args),
    );
    run.emit(toolRequest);
    await settledResult();

    expect(sent("agent_tool_result")).toEqual([{
      requestId: run.requestId(),
      callId: "tool-1-0-call_1",
      output: { output: JSON.stringify({ error: "Error: write_file was refused" }), images: [] },
    }]);
    run.emit({ kind: "runEnd" });
    await expect(run.pending).resolves.toEqual(runOutcome);
  });

  it("keeps reporting a call's wait after the backend missed one report", async () => {
    let context: AgentToolCallContext | undefined;
    const run = runWithTools((_call, ctx) => {
      context = ctx;
      return new Promise<AgentToolOutput>(() => {});
    });
    await settledResult();
    const answered = mocks.invoke.getMockImplementation();
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) =>
      command === "agent_tool_waiting" ? Promise.reject(new Error("call is gone")) : answered?.(command, args),
    );
    run.emit(toolRequest);

    context?.waiting();
    context?.started();
    await settledResult();

    expect(deadlineReports()).toEqual(["agent_tool_waiting", "agent_tool_started"]);
    run.emit({ kind: "runEnd" });
    await run.pending;
  });

  it("hands the renderer nothing after the run is stopped or over", async () => {
    const controller = new AbortController();
    const captured: { channel?: FakeChannel } = {};
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) => {
      if (command !== "agent_run") return Promise.resolve();
      captured.channel = args.onEvent as FakeChannel;
      return new Promise(() => {});
    });
    const onEvent = vi.fn();
    const onToolRequest = vi.fn(async () => ({ output: "" }));
    const pending = runViaBackend({ messages: [] }, { onEvent, onToolRequest }, controller.signal);
    await vi.waitFor(() => expect(captured.channel).toBeDefined());

    controller.abort();
    captured.channel?.onmessage?.({ kind: "textDelta", text: "in flight" });
    captured.channel?.onmessage?.(toolRequest as unknown as AgentEvent);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    captured.channel?.onmessage?.({ kind: "textDelta", text: "late" });

    expect(onEvent).not.toHaveBeenCalled();
    expect(onToolRequest).not.toHaveBeenCalled();
  });

  it("ends every open call when the run ends", async () => {
    let context: AgentToolCallContext | undefined;
    const run = runWithTools((_call, ctx) => {
      context = ctx;
      return new Promise<AgentToolOutput>(() => {});
    });
    await settledResult();
    run.emit(toolRequest);

    run.emit({ kind: "runEnd" });
    await run.pending;

    expect(context?.signal.aborted).toBe(true);
    expect(context?.signal.reason).toBe("runEnded");
    context?.waiting();
    context?.started();
    await settledResult();
    expect(deadlineReports()).toEqual([]);
  });
});

describe("asking before network tools", () => {
  it("sends networkNeedsApproval only for runs that ask for it", async () => {
    const sent: Record<string, unknown>[] = [];
    mocks.invoke.mockImplementation((invoked: string, args: Record<string, unknown>) => {
      if (invoked !== "agent_run") return Promise.resolve();
      sent.push(args);
      (args.onEvent as FakeChannel).onmessage?.({ kind: "runEnd" });
      return Promise.resolve(runOutcome);
    });
    await runViaBackend({ messages: [] }, { onEvent: () => {}, ...noTools }, undefined, undefined, undefined, "note-1", {
      networkNeedsApproval: true,
    });
    await runViaBackend({ messages: [] }, { onEvent: () => {}, ...noTools }, undefined, undefined, undefined, "paper", {
      networkNeedsApproval: false,
    });
    await runViaBackend({ messages: [] }, { onEvent: () => {}, ...noTools });
    expect(sent[0].networkNeedsApproval).toBe(true);
    expect(sent[1]).not.toHaveProperty("networkNeedsApproval");
    expect(sent[2]).not.toHaveProperty("networkNeedsApproval");
  });
});
