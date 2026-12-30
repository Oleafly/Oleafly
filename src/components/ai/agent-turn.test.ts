import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelMessage, ToolSet } from "@/lib/chat-types";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: ((event: unknown) => void) | null = null;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke, Channel: mocks.Channel }));

const log = vi.hoisted(() => ({ logError: vi.fn(async () => {}) }));
vi.mock("@/lib/log", () => log);

import type { AgentEvent, AgentToolCallContext } from "@/lib/agent-backend";
import {
  appendStepText,
  fileAttachmentText,
  packToolOutputText,
  providerCallIdFromToolReplyId,
  runAgentHarness,
  toAgentMessages,
  toolSchemasFor,
  type HarnessToolCall,
} from "./agent-turn";

beforeEach(() => {
  mocks.invoke.mockReset();
});

describe("message conversion", () => {
  it("carries a plain string turn through as one text part", () => {
    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    expect(toAgentMessages(messages)).toEqual([
      { role: "user", content: [{ type: "text", text: "hello" }] },
    ]);
  });

  it("converts an assistant tool call into a toolUse part with serialized arguments", () => {
    const messages = [
      {
        role: "assistant",
        content: [
          { type: "text", text: "reading" },
          {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "read_file",
            input: { path: "main.tex" },
          },
        ],
      },
    ] as unknown as ModelMessage[];

    expect(toAgentMessages(messages)[0].content).toEqual([
      { type: "text", text: "reading" },
      { type: "toolUse", id: "c1", name: "read_file", arguments: '{"path":"main.tex"}' },
    ]);
  });

  it("unwraps a tool result value and sends it as a user turn", () => {
    const messages = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "read_file",
            output: { type: "text", value: "\\documentclass{article}" },
          },
        ],
      },
    ] as unknown as ModelMessage[];

    const converted = toAgentMessages(messages);
    expect(converted[0].role).toBe("user");
    expect(converted[0].content).toEqual([
      { type: "toolResult", id: "c1", name: "read_file", output: "\\documentclass{article}" },
    ]);
  });

  it("keeps an assistant turn's reasoning so a thinking model can see it again", () => {
    const messages = [
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "The preamble is in main.tex." },
          { type: "text", text: "Done." },
        ],
      },
    ] as unknown as ModelMessage[];
    expect(toAgentMessages(messages)).toEqual([
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "The preamble is in main.tex." },
          { type: "text", text: "Done." },
        ],
      },
    ]);
  });

  it("drops turns that carry nothing the provider can use", () => {
    const messages = [
      { role: "user", content: "" },
      { role: "assistant", content: [{ type: "reasoning", text: "private" }] },
    ] as unknown as ModelMessage[];
    expect(toAgentMessages(messages)).toEqual([]);
  });

  it("joins the questions around a reply without words, because some chat templates refuse two user turns in a row", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Plan the fix" },
      { role: "assistant", content: "" },
      { role: "user", content: "Carry it out" },
    ];
    expect(toAgentMessages(messages)).toEqual([
      { role: "user", content: [{ type: "text", text: "Plan the fix\n\nCarry it out" }] },
    ]);
  });

  it("keeps the pictures of a question it joins to the one before", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "Look at this" },
      { role: "assistant", content: "" },
      { role: "user", content: [{ type: "image", image: "data:image/png;base64,AA" }, { type: "text", text: "and this" }] },
    ];
    expect(toAgentMessages(messages)).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Look at this" },
          { type: "image", image: "data:image/png;base64,AA" },
          { type: "text", text: "and this" },
        ],
      },
    ]);
  });

  it("turns attachment parts into backend attachment references", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: "see" },
          { type: "attachment", sha256: "abc", name: "plot.png", mime: "image/png" },
        ],
      },
    ];
    expect(toAgentMessages(messages)).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "see" },
          { type: "attachment", sha256: "abc", name: "plot.png", mime: "image/png" },
        ],
      },
    ]);
  });

  it("keeps image parts so a vision turn survives the round trip", () => {
    const messages = [
      {
        role: "user",
        content: [
          { type: "text", text: "look" },
          { type: "image", image: "data:image/png;base64,AA" },
        ],
      },
    ] as unknown as ModelMessage[];
    expect(toAgentMessages(messages)[0].content).toHaveLength(2);
  });
});

describe("text across agent steps", () => {
  it("starts a new paragraph when a later step starts writing after the earlier text", () => {
    const first = "I'll take a look at the file first.";
    expect(appendStepText(first, "Got it, 60 rows total.", first)).toBe(
      "I'll take a look at the file first.\n\nGot it, 60 rows total.",
    );
  });

  it("joins chunks of one step as they come", () => {
    expect(appendStepText("Got it", ", 60 rows", "")).toBe("Got it, 60 rows");
    expect(appendStepText("Done.\n\nGot", " it", "Done.")).toBe("Done.\n\nGot it");
  });

  it("adds nothing at the very start, or when either side already has the break", () => {
    expect(appendStepText("", "Hello", "")).toBe("Hello");
    expect(appendStepText("First.\n", "Second.", "First.\n")).toBe("First.\nSecond.");
    expect(appendStepText("First.", "\n\nSecond.", "First.")).toBe("First.\n\nSecond.");
  });
});

describe("tool schemas", () => {
  it("unwraps the raw json schema the AI SDK helper wraps", () => {
    const tools = {
      read_file: {
        description: "Read a file",
        inputSchema: { jsonSchema: { type: "object", properties: { path: {} } } },
      },
    } as unknown as ToolSet;

    expect(toolSchemasFor(tools)).toEqual([
      {
        name: "read_file",
        description: "Read a file",
        input_schema: { type: "object", properties: { path: {} } },
      },
    ]);
  });

  it("falls back to an object schema when a tool declares none", () => {
    const tools = { bare: {} } as unknown as ToolSet;
    expect(toolSchemasFor(tools)[0].input_schema).toEqual({ type: "object", properties: {} });
  });
});

describe("tool reply ids", () => {
  it("extracts the provider call id from the Rust transport format", () => {
    expect(providerCallIdFromToolReplyId("tool-7-11-call_read_file_1")).toBe(
      "call_read_file_1",
    );
  });
});

function harness(
  events: AgentEvent[],
  tools: ToolSet = {},
  extra: Partial<Parameters<typeof runAgentHarness>[0]> = {},
) {
  const posted: { callId: string; output: unknown }[] = [];
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === "agent_tool_result") {
      posted.push({ callId: args.callId as string, output: args.output });
      return;
    }
    if (command !== "agent_run") return;
    const channel = args.onEvent as { onmessage: ((event: AgentEvent) => void) | null };
    for (const event of events) channel.onmessage?.(event);
    channel.onmessage?.({ kind: "runEnd" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { text: "", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null };
  });

  const calls: string[] = [];
  const handlers = {
    onThinking: vi.fn(),
    onText: vi.fn(),
    onReasoningStart: vi.fn(),
    onReasoningDelta: vi.fn(),
    onReasoningEnd: vi.fn(),
    onToolCall: vi.fn((c: { name: string }): void | Promise<void> => {
      calls.push(c.name);
    }),
    onToolResult: vi.fn(),
    onUsage: vi.fn(),
    onStep: vi.fn(),
    onRetry: vi.fn(),
    onSubagentUpdate: vi.fn(),
    onSteered: vi.fn(),
  };

  return {
    posted,
    handlers,
    run: () =>
      runAgentHarness({
        system: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools,
        signal: new AbortController().signal,
        handlers,
        ...extra,
      }),
  };
}

describe("harness", () => {
  it("reports text as deltas rather than a growing snapshot", async () => {
    const h = harness([
      { kind: "textDelta", text: "Hel" },
      { kind: "textDelta", text: "lo" },
      { kind: "done", stopReason: "stop" },
    ]);
    await h.run();
    expect(h.handlers.onText.mock.calls.map((c) => c[0])).toEqual(["Hel", "lo"]);
  });

  it("hands the steered text to the caller so it can join the transcript", async () => {
    const h = harness([
      { kind: "textDelta", text: "working" },
      { kind: "steered", text: "change direction" },
      { kind: "done", stopReason: "stop" },
    ]);
    await h.run();
    expect(h.handlers.onSteered).toHaveBeenCalledWith("change direction");
  });

  it("opens a reasoning block once and closes it when text starts", async () => {
    const h = harness([
      { kind: "reasoningDelta", text: "a" },
      { kind: "reasoningDelta", text: "b" },
      { kind: "textDelta", text: "answer" },
      { kind: "done", stopReason: null },
    ]);
    await h.run();
    expect(h.handlers.onReasoningStart).toHaveBeenCalledTimes(1);
    expect(h.handlers.onReasoningDelta).toHaveBeenCalledTimes(2);
    expect(h.handlers.onReasoningEnd).toHaveBeenCalledTimes(1);
  });

  it("executes a requested tool and posts its output back to the harness", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "read_file", arguments: '{"path":"main.tex"}' }],
      { read_file: { execute } } as unknown as ToolSet,
    );
    await h.run();

    expect(execute).toHaveBeenCalledWith(
      { path: "main.tex" },
      { toolCallId: "c1", abortSignal: expect.any(AbortSignal) },
    );
    expect(h.posted).toEqual([
      { callId: "c1", output: { output: '{"ok":true}', images: [] } },
    ]);
    expect(h.handlers.onToolCall).toHaveBeenCalledWith({
      id: "c1",
      name: "read_file",
      args: { path: "main.tex" },
    });
  });

  it("waits for async pre-tool work before executing the requested tool", async () => {
    let release!: () => void;
    const beforeTool = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "write_file", arguments: '{"path":"main.tex"}' }],
      { write_file: { execute } } as unknown as ToolSet,
    );
    h.handlers.onToolCall.mockImplementationOnce(() => beforeTool);

    const pending = h.run();
    await vi.waitFor(() => expect(h.handlers.onToolCall).toHaveBeenCalledOnce());
    expect(execute).not.toHaveBeenCalled();

    release();
    await pending;
    expect(execute).toHaveBeenCalledOnce();
  });

  it("turns a throwing tool into an error result instead of failing the run", async () => {
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "write_file", arguments: "{}" }],
      {
        write_file: {
          execute: async () => {
            throw new Error("disk full");
          },
        },
      } as unknown as ToolSet,
    );
    await h.run();
    expect(h.posted[0].output).toEqual({ output: '{"error":"disk full"}', images: [] });
  });

  it("refuses to execute a tool when the run guard reports a context change", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "write_file", arguments: '{"path":"a.tex"}' }],
      { write_file: { execute } } as unknown as ToolSet,
      {
        guardToolCall: () =>
          "The project changed while this run was active. The tool was not executed.",
      },
    );
    await h.run();

    expect(execute).not.toHaveBeenCalled();
    expect(String((h.posted[0].output as { output: string }).output)).toContain(
      "project changed",
    );
    expect(h.handlers.onToolResult).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "c1",
        output: expect.objectContaining({ error: expect.stringContaining("project changed") }),
      }),
    );
  });

  it("refuses a hallucinated write with the plan mode error before reporting an unknown tool", async () => {
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "write_file", arguments: '{"path":"main.tex"}' }],
      {},
      {
        guardToolCall: (call) =>
          call.name === "write_file"
            ? "Plan mode: this tool is unavailable until the plan is approved."
            : null,
      },
    );
    await h.run();

    const output = String((h.posted[0].output as { output: string }).output);
    expect(output).toContain("Plan mode: this tool is unavailable until the plan is approved.");
    expect(output).not.toContain("Unknown tool");
    expect(h.handlers.onToolResult).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "c1",
        output: { error: "Plan mode: this tool is unavailable until the plan is approved." },
      }),
    );
  });

  it("executes normally when the run guard passes", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "read_file", arguments: "{}" }],
      { read_file: { execute } } as unknown as ToolSet,
      { guardToolCall: () => null },
    );
    await h.run();

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("renders a natively executed tool from loop events without executing locally", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [
        { kind: "toolCallStart", id: "n1", name: "read_file" },
        { kind: "toolCallEnd", id: "n1", arguments: '{"path":"main.tex"}' },
        { kind: "toolOutcome", id: "n1", output: '{"content":"hello"}' },
      ],
      { read_file: { execute } } as unknown as ToolSet,
    );
    await h.run();

    expect(execute).not.toHaveBeenCalled();
    expect(h.posted).toEqual([]);
    expect(h.handlers.onToolCall).toHaveBeenCalledWith({
      id: "n1",
      name: "read_file",
      args: { path: "main.tex" },
    });
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({
      id: "n1",
      name: "read_file",
      output: { content: "hello" },
    });
  });

  it("does not double-render a tool the webview executed itself", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [
        { kind: "toolRequest", id: "tool-1-0-c1", name: "write_file", arguments: "{}" },
        { kind: "toolCallStart", id: "c1", name: "write_file" },
        { kind: "toolOutcome", id: "c1", output: '{"ok":true}' },
      ],
      { write_file: { execute } } as unknown as ToolSet,
    );
    await h.run();

    expect(h.handlers.onToolCall).toHaveBeenCalledTimes(1);
    expect(h.handlers.onToolResult).toHaveBeenCalledTimes(1);
  });

  it("reports an unknown tool rather than hanging the harness", async () => {
    const h = harness([{ kind: "toolRequest", id: "c1", name: "nope", arguments: "{}" }]);
    await h.run();
    expect(String((h.posted[0].output as { output: string }).output)).toContain("Unknown tool");
  });

  it("survives tool arguments the provider truncated", async () => {
    const execute = vi.fn(async () => "ok");
    const h = harness([{ kind: "toolRequest", id: "c1", name: "t", arguments: '{"pa' }], {
      t: { execute },
    } as unknown as ToolSet);
    await h.run();
    expect(execute).toHaveBeenCalledWith({}, expect.objectContaining({ toolCallId: "c1" }));
  });

  it("passes queued vision images along with the tool output", async () => {
    const posted: unknown[] = [];
    mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === "agent_tool_result") {
        posted.push(args.output);
        return;
      }
      const channel = args.onEvent as { onmessage: ((event: AgentEvent) => void) | null };
      channel.onmessage?.({ kind: "toolRequest", id: "c1", name: "verify", arguments: "{}" });
      channel.onmessage?.({ kind: "runEnd" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { text: "", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null };
    });

    await runAgentHarness({
      system: "sys",
      messages: [{ role: "user", content: "hi" }],
      tools: { verify: { execute: async () => "checked" } } as unknown as ToolSet,
      signal: new AbortController().signal,
      takePendingImages: () => ["data:image/png;base64,AA"],
      handlers: {
        onThinking: vi.fn(),
        onText: vi.fn(),
        onReasoningStart: vi.fn(),
        onReasoningDelta: vi.fn(),
        onReasoningEnd: vi.fn(),
        onToolCall: vi.fn(),
        onToolResult: vi.fn(),
        onUsage: vi.fn(),
        onStep: vi.fn(),
        onRetry: vi.fn(),
        onSubagentUpdate: vi.fn(),
      },
    });

    expect(posted).toEqual([{ output: "checked", images: ["data:image/png;base64,AA"] }]);
  });

  it("forwards step and retry progress for the thinking label", async () => {
    const h = harness([
      { kind: "stepStart", step: 0 },
      { kind: "retry", attempt: 1, max: 2 },
      { kind: "stepStart", step: 1 },
      { kind: "done", stopReason: null },
    ]);
    await h.run();
    expect(h.handlers.onStep.mock.calls.map((c) => c[0])).toEqual([0, 1]);
    expect(h.handlers.onRetry).toHaveBeenCalledWith(1, 2);
    expect(h.handlers.onThinking.mock.calls).toEqual([["Thinking"], ["Thinking"]]);
  });

  it("starts a natively executed call's row when its arguments arrive, before its result", async () => {
    const order: string[] = [];
    const h = harness([
      { kind: "toolCallStart", id: "n1", name: "web_search" },
      { kind: "toolCallEnd", id: "n1", arguments: '{"query":"lensing"}' },
      { kind: "textDelta", text: "Searching." },
      { kind: "toolOutcome", id: "n1", output: '{"results":[]}' },
    ]);
    h.handlers.onToolCall.mockImplementation((call: { name: string }) => {
      order.push(`call:${"id" in call ? String(call.id) : ""}`);
    });
    h.handlers.onText.mockImplementation(() => order.push("text"));
    h.handlers.onToolResult.mockImplementation((result: { id: string }) => order.push(`result:${result.id}`));
    await h.run();
    expect(order).toEqual(["call:n1", "text", "result:n1"]);
    expect(h.handlers.onToolCall).toHaveBeenCalledWith({ id: "n1", name: "web_search", args: { query: "lensing" } });
  });

  it("adds a webview call once and settles it by the provider's call id", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [
        { kind: "toolCallStart", id: "c1", name: "write_file" },
        { kind: "toolCallEnd", id: "c1", arguments: '{"path":"a.tex"}' },
        { kind: "toolRequest", id: "tool-1-0-c1", name: "write_file", arguments: '{"path":"a.tex"}' },
        { kind: "toolOutcome", id: "c1", output: '{"ok":true}' },
      ],
      { write_file: { execute } } as unknown as ToolSet,
    );
    await h.run();
    expect(h.handlers.onToolCall).toHaveBeenCalledTimes(1);
    expect(h.handlers.onToolCall).toHaveBeenCalledWith({ id: "c1", name: "write_file", args: { path: "a.tex" } });
    expect(h.handlers.onToolResult).toHaveBeenCalledTimes(1);
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({ id: "c1", name: "write_file", output: { ok: true } });
    expect(h.posted).toEqual([{ callId: "tool-1-0-c1", output: { output: '{"ok":true}', images: [] } }]);
  });

  it("waits for the row the arguments started before running a webview call", async () => {
    let release!: () => void;
    const beforeTool = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = vi.fn(async () => ({ ok: true }));
    const h = harness(
      [
        { kind: "toolCallStart", id: "c1", name: "write_file" },
        { kind: "toolCallEnd", id: "c1", arguments: "{}" },
        { kind: "toolRequest", id: "tool-1-0-c1", name: "write_file", arguments: "{}" },
      ],
      { write_file: { execute } } as unknown as ToolSet,
    );
    h.handlers.onToolCall.mockImplementationOnce(() => beforeTool);
    const pending = h.run();
    await vi.waitFor(() => expect(h.handlers.onToolCall).toHaveBeenCalledOnce());
    expect(execute).not.toHaveBeenCalled();
    release();
    await pending;
    expect(execute).toHaveBeenCalledOnce();
    expect(h.handlers.onToolCall).toHaveBeenCalledOnce();
  });

  it("says Thinking at a tool's start and while reasoning, clears it for text, and never names a tool", async () => {
    const h = harness([
      { kind: "reasoningDelta", text: "plan" },
      { kind: "toolCallStart", id: "n1", name: "secret_tool_name" },
      { kind: "toolCallEnd", id: "n1", arguments: "{}" },
      { kind: "toolOutcome", id: "n1", output: "{}" },
      { kind: "textDelta", text: "Done." },
      { kind: "done", stopReason: null },
    ]);
    await h.run();
    const labels = h.handlers.onThinking.mock.calls.map((call) => call[0]);
    expect(labels).toEqual(["Thinking", "Thinking", null]);
    expect(labels.some((label) => typeof label === "string" && label.includes("secret_tool_name"))).toBe(false);
  });

  it("sends effort and web only when they are set", async () => {
    const plain = harness([{ kind: "done", stopReason: null }]);
    await plain.run();
    const first = mocks.invoke.mock.calls.find((c) => c[0] === "agent_run")?.[1].request;
    expect(first).not.toHaveProperty("effort");
    expect(first).not.toHaveProperty("web");
    mocks.invoke.mockReset();
    const set = harness([{ kind: "done", stopReason: null }], {}, {
      effort: "high",
      web: { search: true, fetch: false },
    });
    await set.run();
    const second = mocks.invoke.mock.calls.find((c) => c[0] === "agent_run")?.[1].request;
    expect(second.effort).toBe("high");
    expect(second.web).toEqual({ search: true, fetch: false });
  });

  it("passes the last step and the context window along with usage", async () => {
    const h = harness([
      {
        kind: "usage",
        usage: { input: 10, output: 2 },
        lastStep: { input: 160_000, output: 0 },
        contextWindow: 200_000,
      },
      { kind: "notice", code: "attachment_sent_as_text", detail: "paper.pdf" },
      { kind: "done", stopReason: null },
    ]);
    const onNotice = vi.fn();
    Object.assign(h.handlers, { onNotice });
    await h.run();
    expect(h.handlers.onUsage).toHaveBeenCalledWith(
      { input: 10, output: 2 },
      { lastStep: { input: 160_000, output: 0 }, contextWindow: 200_000 },
    );
    expect(onNotice).toHaveBeenCalledWith("attachment_sent_as_text", "paper.pdf");
  });

  it("sends the system prompt and tool schemas to the backend", async () => {
    const h = harness([{ kind: "done", stopReason: null }], {
      read_file: { description: "d", inputSchema: { jsonSchema: { type: "object" } } },
    } as unknown as ToolSet);
    await h.run();
    const request = mocks.invoke.mock.calls.find((c) => c[0] === "agent_run")?.[1].request;
    expect(request.system).toBe("sys");
    expect(request.tools).toEqual([
      { name: "read_file", description: "d", input_schema: { type: "object" } },
    ]);
  });

  it("suppresses a tool result that finishes after the run is cancelled", async () => {
    const captured: {
      channel?: { onmessage: ((event: AgentEvent) => void) | null };
      finishTool?: (value: unknown) => void;
    } = {};
    mocks.invoke.mockImplementation((command: string, args: Record<string, unknown>) => {
      if (command === "agent_run") {
        captured.channel = args.onEvent as typeof captured.channel;
        return new Promise(() => {});
      }
      return Promise.resolve();
    });
    const execute = vi.fn(
      () => new Promise((resolve) => {
        captured.finishTool = resolve;
      }),
    );
    const takePendingImages = vi.fn(() => ["data:image/png;base64,AA"]);
    const handlers = {
      onThinking: vi.fn(),
      onText: vi.fn(),
      onReasoningStart: vi.fn(),
      onReasoningDelta: vi.fn(),
      onReasoningEnd: vi.fn(),
      onToolCall: vi.fn(),
      onToolResult: vi.fn(),
      onUsage: vi.fn(),
      onStep: vi.fn(),
      onRetry: vi.fn(),
      onSubagentUpdate: vi.fn(),
    };
    const controller = new AbortController();
    const pending = runAgentHarness({
      system: "sys",
      messages: [{ role: "user", content: "hi" }],
      tools: { slow_write: { execute } } as unknown as ToolSet,
      signal: controller.signal,
      takePendingImages,
      handlers,
    });
    await vi.waitFor(() => expect(captured.channel).toBeDefined());
    captured.channel?.onmessage?.({
      kind: "toolRequest",
      id: "late-tool",
      name: "slow_write",
      arguments: "{}",
    });
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());

    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    captured.finishTool?.({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(handlers.onToolResult).not.toHaveBeenCalled();
    expect(handlers.onThinking).not.toHaveBeenCalledWith("Processing result…");
    expect(takePendingImages).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("agent_tool_result", expect.anything());
  });

  it("gives a provider id that a later step repeats its own row", async () => {
    const h = harness([
      { kind: "toolCallStart", id: "call_read_file_1", name: "read_file" },
      { kind: "toolCallEnd", id: "call_read_file_1", arguments: '{"path":"a.tex"}' },
      { kind: "toolOutcome", id: "call_read_file_1", output: '{"content":"a"}' },
      { kind: "stepStart", step: 1 },
      { kind: "toolCallStart", id: "call_read_file_1", name: "read_file" },
      { kind: "toolCallEnd", id: "call_read_file_1", arguments: '{"path":"b.tex"}' },
      { kind: "toolOutcome", id: "call_read_file_1", output: '{"content":"b"}' },
    ]);
    await h.run();
    expect(h.handlers.onToolCall.mock.calls.map(([call]) => call)).toEqual([
      { id: "call_read_file_1", name: "read_file", args: { path: "a.tex" } },
      { id: "call_read_file_1#2", name: "read_file", args: { path: "b.tex" } },
    ]);
    expect(h.handlers.onToolResult.mock.calls.map(([result]) => result)).toEqual([
      { id: "call_read_file_1", name: "read_file", output: { content: "a" } },
      { id: "call_read_file_1#2", name: "read_file", output: { content: "b" } },
    ]);
  });

  it("settles calls that share an id within one step in the order they were made", async () => {
    const h = harness([
      { kind: "toolCallStart", id: "x", name: "grep" },
      { kind: "toolCallEnd", id: "x", arguments: '{"q":1}' },
      { kind: "toolCallStart", id: "x", name: "grep" },
      { kind: "toolCallEnd", id: "x", arguments: '{"q":2}' },
      { kind: "toolOutcome", id: "x", output: "one" },
      { kind: "toolOutcome", id: "x", output: "two" },
    ]);
    await h.run();
    expect(h.handlers.onToolResult.mock.calls.map(([result]) => result)).toEqual([
      { id: "x", name: "grep", output: "one" },
      { id: "x#2", name: "grep", output: "two" },
    ]);
  });
});

function staged(tools: ToolSet, extra: Partial<Parameters<typeof runAgentHarness>[0]> = {}) {
  const posted: { callId: string; output: unknown }[] = [];
  const link: { channel?: { onmessage: ((event: unknown) => void) | null }; end?: () => void } = {};
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
    if (command === "agent_tool_result") {
      posted.push({ callId: args.callId as string, output: args.output });
      return;
    }
    if (command !== "agent_run") return;
    link.channel = args.onEvent as typeof link.channel;
    await new Promise<void>((resolve) => {
      link.end = resolve;
    });
    link.channel?.onmessage?.({ kind: "runEnd" });
    return { text: "", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null };
  });
  const handlers = {
    onThinking: vi.fn(),
    onText: vi.fn(),
    onReasoningStart: vi.fn(),
    onReasoningDelta: vi.fn(),
    onReasoningEnd: vi.fn(),
    onToolCall: vi.fn((_call: HarnessToolCall): void | Promise<void> => undefined),
    onToolRequest: vi.fn((_call: HarnessToolCall, _context: AgentToolCallContext) => undefined),
    onToolResult: vi.fn(),
    onUsage: vi.fn(),
    onStep: vi.fn(),
    onRetry: vi.fn(),
    onSubagentUpdate: vi.fn(),
  };
  const pending = runAgentHarness({
    system: "sys",
    messages: [{ role: "user", content: "hi" }],
    tools,
    signal: new AbortController().signal,
    handlers,
    ...extra,
  });
  return {
    posted,
    handlers,
    pending,
    ready: () => vi.waitFor(() => expect(link.channel).toBeDefined()),
    send: (...events: unknown[]) => {
      for (const event of events) link.channel?.onmessage?.(event);
    },
    end: async () => {
      link.end?.();
      await pending;
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe("a turn the app ends", () => {
  it("cancels the run before the next request and settles it like a finished one", async () => {
    let reason: string | null = null;
    const onRawEvent = vi.fn();
    const h = staged({}, { endRun: () => reason, onRawEvent });
    await h.ready();
    h.send({ kind: "stepStart", step: 0 }, { kind: "stepStart", step: 1 });
    reason = "errors_left";
    h.send({ kind: "stepStart", step: 2 }, { kind: "textDelta", text: "too late" });

    await expect(h.pending).resolves.toEqual({
      text: "",
      usage: { input: 0, output: 0 },
      steps: 2,
      stopped_at_cap: false,
      error: null,
      stop_reason: "errors_left",
    });
    expect(h.handlers.onStep.mock.calls).toEqual([[0], [1]]);
    expect(onRawEvent).toHaveBeenCalledTimes(2);
    expect(h.handlers.onText).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("asks once for each request and lets the run finish while there is no reason to end it", async () => {
    const endRun = vi.fn(() => null);
    const h = staged({}, { endRun });
    await h.ready();
    h.send({ kind: "stepStart", step: 0 }, { kind: "textDelta", text: "Fixed." }, { kind: "stepStart", step: 1 });
    await h.end();

    expect(endRun.mock.calls).toEqual([[[]], [[]]]);
    await expect(h.pending).resolves.toMatchObject({ steps: 1, error: null });
    expect(mocks.invoke).not.toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("asks with the calls of the step before, those the backend answered itself included", async () => {
    const endRun = vi.fn(() => null);
    const h = staged({ write_file: { execute: async () => ({ success: true }) } } as unknown as ToolSet, { endRun });
    await h.ready();
    h.send({ kind: "stepStart", step: 0 }, ...writeCall);
    await vi.waitFor(() => expect(h.handlers.onToolResult).toHaveBeenCalled());
    h.send(
      { kind: "toolCallStart", id: "c2", name: "read_file" },
      { kind: "toolCallEnd", id: "c2", arguments: '{"path":"main.tex"}' },
      { kind: "toolOutcome", id: "c1", output: '{"success":true}' },
      { kind: "toolOutcome", id: "c2", output: '{"content":"Text"}' },
      { kind: "stepStart", step: 1 },
      { kind: "stepStart", step: 2 },
    );
    await h.end();

    expect(endRun.mock.calls).toEqual([
      [[]],
      [
        [
          { id: "c1", name: "write_file", args: { path: "a.tex" }, output: { success: true } },
          { id: "c2", name: "read_file", args: { path: "main.tex" }, output: { content: "Text" } },
        ],
      ],
      [[]],
    ]);
  });

  it("ends a turn inside a reply that grows past the limit, counting words and tool input of each reply", async () => {
    const h = staged({}, { replyLimit: 10 });
    await h.ready();
    h.send(
      { kind: "stepStart", step: 0 },
      { kind: "reasoningDelta", text: "Thinking is not part of the reply." },
      { kind: "textDelta", text: "Ten chars." },
      { kind: "stepStart", step: 1 },
      { kind: "textDelta", text: "Cut off." },
      { kind: "retry", attempt: 1, max: 3 },
      { kind: "textDelta", text: "Six ch" },
      { kind: "toolCallStart", id: "c1", name: "replace_in_file" },
      { kind: "toolCallArgsDelta", id: "c1", json: '{"fi' },
    );
    expect(mocks.invoke).not.toHaveBeenCalledWith("agent_cancel", expect.anything());
    h.send({ kind: "toolCallArgsDelta", id: "c1", json: "n" }, { kind: "reasoningDelta", text: "too late" });

    await expect(h.pending).resolves.toMatchObject({ steps: 2, error: null, stop_reason: "repeated" });
    expect(h.handlers.onText.mock.calls).toEqual([["Ten chars."], ["Cut off."], ["Six ch"]]);
    expect(h.handlers.onReasoningDelta).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("agent_cancel", expect.anything());
  });

  it("still reports a turn the user stopped as stopped", async () => {
    const controller = new AbortController();
    const h = staged({}, { signal: controller.signal, endRun: () => null });
    await h.ready();
    h.send({ kind: "stepStart", step: 0 });
    controller.abort();
    await expect(h.pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not start a turn the user stopped before it began", async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.invoke.mockResolvedValue(undefined);
    await expect(
      runAgentHarness({
        system: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: {},
        signal: controller.signal,
        handlers: harness([]).handlers,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.invoke).not.toHaveBeenCalledWith("agent_run", expect.anything());
  });
});

const writeCall = [
  { kind: "toolCallStart", id: "c1", name: "write_file" },
  { kind: "toolCallEnd", id: "c1", arguments: '{"path":"a.tex"}' },
  { kind: "toolRequest", id: "tool-1-0-c1", name: "write_file", arguments: '{"path":"a.tex"}' },
] as const;
const timedOut = { kind: "toolOutcome", id: "c1", output: '{"error":"the tool execution timed out"}' } as const;

describe("harness tool requests", () => {
  it("hands each request and its context to the caller under the row's id before the tool runs", async () => {
    const order: string[] = [];
    const execute = vi.fn(async () => {
      order.push("execute");
      return { ok: true };
    });
    const h = staged({ write_file: { execute } } as unknown as ToolSet);
    h.handlers.onToolRequest.mockImplementation(() => {
      order.push("request");
    });
    await h.ready();
    h.send(...writeCall);
    await vi.waitFor(() => expect(h.posted).toHaveLength(1));
    await h.end();

    expect(order).toEqual(["request", "execute"]);
    const [call, context] = h.handlers.onToolRequest.mock.calls[0];
    expect(call).toEqual({ id: "c1", name: "write_file", args: { path: "a.tex" } });
    expect(context.signal.aborted).toBe(false);
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({ id: "c1", name: "write_file", output: { ok: true } });
  });

  it("keeps a refused or unknown call's context from the caller", async () => {
    const h = staged({} as ToolSet, { guardToolCall: (call: HarnessToolCall) => (call.name === "write_file" ? "Plan mode" : null) });
    await h.ready();
    h.send(...writeCall, { kind: "toolRequest", id: "tool-1-1-c2", name: "nope", arguments: "{}" });
    await vi.waitFor(() => expect(h.posted).toHaveLength(2));
    await h.end();

    expect(h.handlers.onToolRequest).not.toHaveBeenCalled();
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({ id: "c1", name: "write_file", output: { error: "Plan mode" } });
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({ id: "c2", name: "nope", output: { error: "Unknown tool: nope" } });
  });

  it("never runs a request the backend withdrew while its row was starting, and shows the backend's outcome", async () => {
    let release!: () => void;
    const execute = vi.fn(async () => ({ ok: true }));
    const h = staged({ write_file: { execute } } as unknown as ToolSet);
    h.handlers.onToolCall.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await h.ready();
    h.send(...writeCall, { kind: "toolRequestWithdrawn", id: "tool-1-0-c1", reason: "timedOut" }, timedOut);
    release();
    await h.end();

    expect(execute).not.toHaveBeenCalled();
    expect(h.handlers.onToolResult.mock.calls).toEqual([
      [{ id: "c1", name: "write_file", output: { error: "the tool execution timed out" } }],
    ]);
    expect(h.posted).toEqual([]);
  });

  it("drops the late result of a withdrawn request that was waiting for approval", async () => {
    let finish!: (value: unknown) => void;
    const execute = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const takePendingImages = vi.fn(() => []);
    const h = staged({ write_file: { execute } } as unknown as ToolSet, { takePendingImages });
    await h.ready();
    h.send(...writeCall);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    h.send({ kind: "toolRequestWithdrawn", id: "tool-1-0-c1", reason: "timedOut" });
    expect(h.handlers.onToolRequest.mock.calls[0][1].signal.aborted).toBe(true);
    h.send(timedOut);
    finish({ ok: true });
    await h.end();

    expect(h.handlers.onToolResult.mock.calls).toEqual([
      [{ id: "c1", name: "write_file", output: { error: "the tool execution timed out" } }],
    ]);
    expect(takePendingImages).not.toHaveBeenCalled();
    expect(h.posted).toEqual([]);
  });

  it("runs a webview call again under a new row when a later step repeats its provider id", async () => {
    const execute = vi.fn(async (input: { path: string }) => ({ content: input.path }));
    const h = staged({ read_file: { execute } } as unknown as ToolSet);
    await h.ready();
    h.send(
      { kind: "toolCallStart", id: "call_read_file_1", name: "read_file" },
      { kind: "toolCallEnd", id: "call_read_file_1", arguments: '{"path":"a.tex"}' },
      { kind: "toolRequest", id: "tool-1-0-call_read_file_1", name: "read_file", arguments: '{"path":"a.tex"}' },
    );
    await vi.waitFor(() => expect(h.posted).toHaveLength(1));
    h.send(
      { kind: "toolOutcome", id: "call_read_file_1", output: '{"content":"a.tex"}' },
      { kind: "stepStart", step: 1 },
      { kind: "toolCallStart", id: "call_read_file_1", name: "read_file" },
      { kind: "toolCallEnd", id: "call_read_file_1", arguments: '{"path":"b.tex"}' },
      { kind: "toolRequest", id: "tool-1-1-call_read_file_1", name: "read_file", arguments: '{"path":"b.tex"}' },
    );
    await vi.waitFor(() => expect(h.posted).toHaveLength(2));
    h.send({ kind: "toolOutcome", id: "call_read_file_1", output: '{"content":"b.tex"}' });
    await h.end();

    expect(h.handlers.onToolCall.mock.calls.map(([call]) => call.id)).toEqual(["call_read_file_1", "call_read_file_1#2"]);
    expect(h.handlers.onToolRequest.mock.calls.map(([call]) => call.id)).toEqual([
      "call_read_file_1",
      "call_read_file_1#2",
    ]);
    expect(h.handlers.onToolResult.mock.calls.map(([result]) => result)).toEqual([
      { id: "call_read_file_1", name: "read_file", output: { content: "a.tex" } },
      { id: "call_read_file_1#2", name: "read_file", output: { content: "b.tex" } },
    ]);
    expect(h.posted.map((post) => post.callId)).toEqual(["tool-1-0-call_read_file_1", "tool-1-1-call_read_file_1"]);
  });
});

describe("file attachments", () => {
  const dataUrl = (text: string) =>
    `data:text/plain;base64,${Buffer.from(text, "utf8").toString("base64")}`;

  it("inlines a text attachment as a labeled text part", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: "summarize this" },
          { type: "file", data: dataUrl("@article{k, title={T}}"), mediaType: "text/plain", name: "refs.bib" },
        ],
      },
    ];
    const out = toAgentMessages(messages);
    expect(out).toHaveLength(1);
    expect(out[0].content).toHaveLength(2);
    const attached = out[0].content[1];
    expect(attached.type).toBe("text");
    expect((attached as { text: string }).text).toContain('Attached file "refs.bib"');
    expect((attached as { text: string }).text).toContain("@article{k, title={T}}");
  });

  it("recognizes tex-like extensions even with a generic media type", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          {
            type: "file",
            data: dataUrl("\\section{Intro}"),
            mediaType: "application/octet-stream",
            name: "main.tex",
          },
        ],
      },
    ];
    const out = toAgentMessages(messages);
    expect((out[0].content[0] as { text: string }).text).toContain("\\section{Intro}");
  });

  it("keeps an attachment-only message instead of dropping it", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "file", data: dataUrl("hello"), mediaType: "text/plain", name: "note.txt" },
        ],
      },
    ];
    expect(toAgentMessages(messages)).toHaveLength(1);
  });

  it("names an unsupported binary attachment instead of silently omitting it", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "file", data: "data:application/pdf;base64,AAAA", mediaType: "application/pdf", name: "paper.pdf" },
        ],
      },
    ];
    const out = toAgentMessages(messages);
    const text = (out[0].content[0] as { text: string }).text;
    expect(text).toContain('"paper.pdf"');
    expect(text).toContain("could not be included");
  });

  it("caps an oversized text attachment", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "file", data: dataUrl("x".repeat(60_000)), mediaType: "text/plain", name: "big.txt" },
        ],
      },
    ];
    const text = (toAgentMessages(messages)[0].content[0] as { text: string }).text;
    expect(text.length).toBeLessThan(50_000);
    expect(text).toContain("truncated");
  });
});

describe("tool output packing", () => {
  it("truncates an oversized string field the way the removed TS loop did", () => {
    const packed = packToolOutputText({ content: "y".repeat(40_000), path: "main.tex" });
    expect(packed.length).toBeLessThan(20_000);
    expect(packed).toContain("truncated");
    expect(packed).toContain("main.tex");
  });

  it("leaves a small output untouched", () => {
    expect(packToolOutputText({ ok: true })).toBe('{"ok":true}');
    expect(packToolOutputText("done")).toBe("done");
  });
});

describe("run scoping pass-through", () => {
  it("forwards threadId and clientTurnId and taps raw events", async () => {
    const raw: AgentEvent[] = [];
    const requestIds: string[] = [];
    mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command !== "agent_run") return;
      expect(args.threadId).toBe("thread-9");
      expect(args.clientTurnId).toBe("client-9");
      expect(args.networkNeedsApproval).toBe(true);
      const channel = args.onEvent as { onmessage: ((event: AgentEvent) => void) | null };
      channel.onmessage?.({ kind: "textDelta", text: "hi" });
      channel.onmessage?.({ kind: "runEnd" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { text: "", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null };
    });

    await runAgentHarness({
      system: "s",
      messages: [{ role: "user", content: "hello" }],
      tools: {},
      signal: new AbortController().signal,
      threadId: "thread-9",
      clientTurnId: "client-9",
      networkNeedsApproval: true,
      onRequestId: (id) => requestIds.push(id),
      onRawEvent: (event) => raw.push(event),
      handlers: {
        onThinking: () => {},
        onText: () => {},
        onReasoningStart: () => {},
        onReasoningDelta: () => {},
        onReasoningEnd: () => {},
        onToolCall: () => {},
        onToolResult: () => {},
        onUsage: () => {},
        onStep: () => {},
        onRetry: () => {},
        onSubagentUpdate: () => {},
      },
    });

    expect(raw).toEqual([{ kind: "textDelta", text: "hi" }]);
    expect(requestIds).toHaveLength(1);
  });
});

describe("harness progress events", () => {
  it("passes usage, sub-agent progress and summarising on to the caller", async () => {
    const update = { kind: "subagentUpdate", id: "s1", status: "running" } as unknown as AgentEvent;
    const h = harness([
      { kind: "usage", usage: { input: 10, output: 2 } } as unknown as AgentEvent,
      update,
      { kind: "compacted" } as unknown as AgentEvent,
      { kind: "done", stopReason: null },
    ]);
    await h.run();

    expect(h.handlers.onUsage).toHaveBeenCalledWith(
      { input: 10, output: 2 },
      { lastStep: undefined, contextWindow: undefined },
    );
    expect(h.handlers.onSubagentUpdate).toHaveBeenCalledWith(update);
    expect(h.handlers.onThinking).toHaveBeenCalledWith("Summarizing earlier conversation…");
  });

  it("keeps raw tool arguments it cannot parse and logs a failed render", async () => {
    const h = harness([
      { kind: "toolCallStart", id: "n1", name: "grep" },
      { kind: "toolCallEnd", id: "n1", arguments: "not json" },
      { kind: "toolOutcome", id: "n1", output: "plain output" },
      { kind: "toolOutcome", id: "n2", output: "" },
    ]);
    h.handlers.onToolCall.mockImplementationOnce(() => Promise.reject(new Error("render failed")));
    await h.run();

    expect(h.handlers.onToolCall).toHaveBeenCalledWith({ id: "n1", name: "grep", args: "not json" });
    expect(h.handlers.onToolResult).toHaveBeenCalledWith({ id: "n1", name: "grep", output: "plain output" });
    expect(h.handlers.onToolCall).toHaveBeenCalledWith({ id: "n2", name: "tool", args: {} });
    await vi.waitFor(() => expect(log.logError).toHaveBeenCalledWith("agent tool call", expect.any(Error)));
  });

  it("tells the model how to read attached images after a tool returns them", async () => {
    const h = harness(
      [{ kind: "toolRequest", id: "c1", name: "verify", arguments: "" }],
      { verify: { execute: async () => "checked" } } as unknown as ToolSet,
      {
        takePendingImages: () => ["data:image/png;base64,AA"],
        imageInstruction: "Look at the attached render.",
      },
    );
    await h.run();

    expect(h.posted[0].output).toEqual({
      output: "checked\n\nLook at the attached render.",
      images: ["data:image/png;base64,AA"],
    });
  });

  it("reports a thrown non-error value as the tool's error", async () => {
    const h = harness([{ kind: "toolRequest", id: "c1", name: "t", arguments: "{}" }], {
      t: { execute: async () => Promise.reject("quota exceeded") },
    } as unknown as ToolSet);
    await h.run();

    expect(String((h.posted[0].output as { output: string }).output)).toContain("quota exceeded");
  });
});

describe("message conversion edge cases", () => {
  it("drops empty text parts, unknown parts and non-array content", () => {
    const messages = [
      { role: "user", content: [{ type: "text", text: "" }, { type: "audio", data: "x" }, { type: "text", text: "kept" }] },
      { role: "user", content: 42 },
    ] as unknown as ModelMessage[];

    expect(toAgentMessages(messages)).toEqual([{ role: "user", content: [{ type: "text", text: "kept" }] }]);
  });

  it("serialises tool results without a value wrapper", () => {
    const messages = [
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "a", toolName: "list", output: { files: ["main.tex"] } },
          { type: "tool-result", toolCallId: "b", toolName: "noop" },
          { type: "tool-call", toolCallId: "c", toolName: "ping" },
        ],
      },
    ] as unknown as ModelMessage[];

    expect(toAgentMessages(messages)[0].content).toEqual([
      { type: "toolResult", id: "a", name: "list", output: '{"files":["main.tex"]}' },
      { type: "toolResult", id: "b", name: "noop", output: "null" },
      { type: "toolUse", id: "c", name: "ping", arguments: "{}" },
    ]);
  });

  it("names attachments that cannot be decoded or described", () => {
    expect(fileAttachmentText({ data: "data:text/plain;base64,%%%", mediaType: "text/plain", name: "notes.txt" })).toContain(
      'could not be included',
    );
    expect(fileAttachmentText({ mediaType: "text/plain" })).toBe(
      '[The attachment "attachment" (text/plain) could not be included. Only text based files are supported here. Ask the user to paste the relevant content instead.]',
    );
    expect(fileAttachmentText({ name: "photo.heic" })).toContain("(unknown type)");
    expect(
      fileAttachmentText({ data: `data:application/json;base64,${Buffer.from("{}").toString("base64")}`, mediaType: "application/json", name: "x" }),
    ).toBe('Attached file "x":\n\n{}');
  });
});
