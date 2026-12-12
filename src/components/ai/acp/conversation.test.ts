import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { AcpEvent, AcpSession } from "@/lib/acp";
import { createAcpConversation } from "./conversation";
import { projectAcpEvents } from "./projection";

type Source = { events: Record<string, AcpEvent[]>; sessions: Record<string, AcpSession> };

function event(sequence: number, kind: string, data: Record<string, unknown>, sessionId = "s1"): AcpEvent {
  return { sequence, kind, data, sessionId, projectId: "paper", agentId: "fixture", modelId: null, taskId: null, turnId: "turn", timestamp: sequence };
}
const chunk = (sequence: number, text: string) => event(sequence, "agent_message_chunk", { content: { type: "text", text } });
const toolUpdate = (sequence: number, output: string, status = "in_progress") =>
  event(sequence, "tool_call_update", {
    toolCallId: "build",
    status,
    content: [{ type: "content", content: { type: "text", text: output } }],
  });

function session(status: AcpSession["status"], id = "s1"): AcpSession {
  return {
    id, projectId: "paper", projectPath: "/paper", agentId: "fixture", agentVersion: null, nativeSessionId: null,
    parentSessionId: null, taskId: null, title: "", status, createdAt: 1, updatedAt: 1, turnId: null,
    capabilities: { loadSession: false, resume: false, image: false, audio: false, embeddedContext: false, additionalDirectories: false, mcpHttp: false },
    controls: { models: [], modelId: null, modelConfigId: null }, authMethods: [], error: null, lastSequence: 0,
  };
}

function source(events: AcpEvent[], status: AcpSession["status"] = "running") {
  return createStore<Source>(() => ({ events: { s1: events }, sessions: { s1: session(status) } }));
}

function append(store: ReturnType<typeof source>, ...incoming: AcpEvent[]) {
  store.setState((state) => ({ events: { ...state.events, s1: [...(state.events.s1 ?? []), ...incoming] } }));
}

const opening = [
  event(1, "user_message", { text: "Rebuild the paper" }),
  chunk(2, "Starting"),
];

describe("ACP conversation", () => {
  it("shows the conversation it was opened on before it starts following the store", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);

    expect(conversation.getMessages()).toEqual(projectAcpEvents(opening, true));
    expect(conversation.live.get()).toBeNull();
  });

  it("streams agent text into the live turn message without touching the committed rows", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    conversation.connect();
    const committed = conversation.getMessages();

    append(store, chunk(3, " the build"));
    append(store, chunk(4, " now."));

    expect(conversation.getMessages()).toBe(committed);
    expect(listener).not.toHaveBeenCalled();
    expect(conversation.live.get()).toMatchObject({
      base: committed[1].msg,
      message: { content: "Starting the build now." },
    });
  });

  it("streams tool output into the live turn message while its tool keeps its place", () => {
    const store = source([...opening, event(3, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "pending" })]);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    conversation.connect();
    const committed = conversation.getMessages();

    append(store, toolUpdate(4, "pass 1"));
    append(store, toolUpdate(5, "pass 1\npass 2"));

    expect(conversation.getMessages()).toBe(committed);
    expect(listener).not.toHaveBeenCalled();
    expect(committed).toHaveLength(2);
    expect(conversation.live.get()?.base).toBe(committed[1].msg);
    expect(conversation.live.get()?.message.toolCalls?.[0]).toMatchObject({ status: "running", output: "pass 1\npass 2" });
    expect(conversation.live.get()?.message.content).toBe("Starting");
  });

  it("commits a new tool on the turn and clears the live message", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    conversation.connect();
    append(store, chunk(3, " the build"));

    append(store, event(4, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "pending" }));

    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.live.get()).toBeNull();
    expect(conversation.getMessages().map((entry) => entry.msg.content)).toEqual(["Rebuild the paper", "Starting the build"]);
    expect(conversation.getMessages().at(-1)?.msg.toolCalls?.map((tool) => tool.name)).toEqual(["Run latexmk"]);
    expect(conversation.getMessages().at(-1)?.live).toBe(true);
  });

  it("commits when the turn stops running so the newest row stops showing as live", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    conversation.connect();
    append(store, chunk(3, " done"));

    store.setState((state) => ({
      events: { s1: [...state.events.s1, event(4, "turn_complete", { stopReason: "end_turn" })] },
      sessions: { s1: { ...state.sessions.s1, status: "ready" } },
    }));

    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.live.get()).toBeNull();
    expect(conversation.getMessages().at(-1)).toMatchObject({
      live: false,
      turn: { status: "done", endedAt: 4 },
      msg: { content: "Starting done" },
    });
  });

  it("marks the newest row live while a prompt is being sent", () => {
    const store = source(opening, "ready");
    const conversation = createAcpConversation("s1", store);
    conversation.connect();
    const listener = vi.fn();
    conversation.subscribe(listener);
    expect(conversation.getMessages().at(-1)?.live).toBe(false);

    conversation.setSending(true);
    conversation.setSending(true);

    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.getMessages().at(-1)?.live).toBe(true);
  });

  it("ignores other conversations and catches up on events from before it connected", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    append(store, event(3, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "pending" }));

    const disconnect = conversation.connect();
    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.getMessages()).toHaveLength(2);
    expect(conversation.getMessages()[1].msg.toolCalls).toHaveLength(1);

    store.setState((state) => ({ events: { ...state.events, s2: [chunk(1, "Elsewhere")] }, sessions: { ...state.sessions, s2: session("running", "s2") } }));
    expect(listener).toHaveBeenCalledOnce();

    disconnect();
    append(store, event(4, "tool_call", { toolCallId: "read", title: "Read", status: "pending" }));
    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.getMessages()[1].msg.toolCalls).toHaveLength(1);
  });

  it("commits a plan change even when text streams in the same update", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    const listener = vi.fn();
    conversation.subscribe(listener);
    conversation.connect();

    append(
      store,
      event(3, "plan", { entries: [{ content: "Rebuild", status: "in_progress" }] }),
      chunk(4, " the build"),
    );

    expect(listener).toHaveBeenCalledOnce();
    expect(conversation.live.get()).toBeNull();
    expect(conversation.getMessages()[1]).toMatchObject({
      todos: [{ content: "Rebuild", status: "in_progress" }],
      msg: { content: "Starting the build" },
    });
  });

  it("shows the turn's reply from the moment the prompt arrives", () => {
    const store = source([event(1, "user_message", { text: "Rebuild the paper" })]);
    const conversation = createAcpConversation("s1", store);

    expect(conversation.getMessages().map((entry) => [entry.msg.role, entry.live])).toEqual([
      ["user", false],
      ["assistant", true],
    ]);
    expect(conversation.getMessages()[1].turn).toEqual({ startedAt: 1, status: "running" });
  });

  it("keeps the live message as it is when an event changes nothing on screen", () => {
    const store = source(opening);
    const conversation = createAcpConversation("s1", store);
    conversation.connect();
    append(store, chunk(3, " the build"));
    const live = conversation.live.get();
    const redrawn = vi.fn();
    conversation.live.subscribe(redrawn);

    append(store, event(4, "available_commands_update", { availableCommands: [] }));

    expect(conversation.live.get()).toBe(live);
    expect(redrawn).not.toHaveBeenCalled();
  });

  it("shapes only the agent's written replies, once per reply", () => {
    const store = source([
      event(1, "user_message", { text: "Rebuild the paper [draft]" }),
      chunk(2, "Rebuilt it [draft]"),
      event(3, "turn_complete", { stopReason: "end_turn" }),
      event(4, "user_message", { text: "Thanks" }),
      chunk(5, "Any time"),
      event(6, "turn_complete", { stopReason: "end_turn" }),
      event(7, "user_message", { text: "Run the build" }),
      event(8, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "pending" }),
    ], "ready");
    const reply = vi.fn((text: string) => text.replaceAll(" [draft]", ""));
    const conversation = createAcpConversation("s1", store, reply);
    conversation.connect();
    const shaped = conversation.getMessages();

    expect(shaped.map((entry) => entry.msg.content)).toEqual([
      "Rebuild the paper [draft]", "Rebuilt it", "Thanks", "Any time", "Run the build", "",
    ]);
    expect(reply.mock.calls).toEqual([["Rebuilt it [draft]"], ["Any time"]]);

    append(store, event(9, "available_commands_update", { availableCommands: [] }));
    expect(conversation.getMessages()).toBe(shaped);
    expect(reply).toHaveBeenCalledTimes(2);
  });

  it("shows nothing without a conversation", () => {
    const conversation = createAcpConversation(null, source(opening));
    conversation.connect();

    expect(conversation.getMessages()).toEqual([]);
  });
});
