import { describe, expect, it } from "vitest";
import { STOPPED_MARKER } from "@/lib/chat-markers";
import type { ChatMessage } from "@/store/chats";
import { turnTiming } from "./turn-timing";

function prompt(createdAt: number | undefined, steered?: boolean): ChatMessage {
  return { role: "user", content: "Fix it", createdAt, ...(steered ? { steered } : {}) };
}

function reply(createdAt: number | undefined, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { role: "assistant", content: "Done.", createdAt, ...extra };
}

describe("turnTiming", () => {
  it("measures a settled turn from its prompt to the reply's finish", () => {
    expect(turnTiming([prompt(1_000), reply(23_000)], 1, false)).toEqual({
      startedAt: 1_000,
      endedAt: 23_000,
      workMs: 22_000,
      status: "done",
    });
  });

  it("starts a live turn at its prompt and leaves the end open", () => {
    expect(turnTiming([prompt(1_000), reply(1_000)], 1, true)).toEqual({ startedAt: 1_000, status: "running" });
  });

  it("ends a steered turn at the steer and starts the next part there", () => {
    const messages = [prompt(1_000), reply(1_000), prompt(8_000, true), reply(20_000)];

    expect(turnTiming(messages, 1, false)).toEqual({
      startedAt: 1_000,
      endedAt: 8_000,
      workMs: 7_000,
      status: "done",
    });
    expect(turnTiming(messages, 3, false)).toEqual({
      startedAt: 8_000,
      endedAt: 20_000,
      workMs: 12_000,
      status: "done",
      continued: true,
    });
  });

  it("ends at the reply when the next prompt was not a steer", () => {
    const messages = [prompt(1_000), reply(4_000), prompt(9_000), reply(12_000)];

    expect(turnTiming(messages, 1, false).workMs).toBe(3_000);
  });

  it("gives no work time when a stamp is missing or the span is not positive", () => {
    expect(turnTiming([prompt(undefined), reply(4_000)], 1, false)).toEqual({
      startedAt: null,
      endedAt: 4_000,
      status: "done",
    });
    expect(turnTiming([prompt(5_000), reply(undefined)], 1, false)).toEqual({ startedAt: 5_000, status: "done" });
    expect(turnTiming([prompt(5_000), reply(5_000)], 1, false)).not.toHaveProperty("workMs");
    expect(turnTiming([reply(5_000)], 0, false)).toEqual({ startedAt: null, endedAt: 5_000, status: "done" });
  });

  it("finds the prompt behind an earlier reply of the same turn", () => {
    const messages = [prompt(1_000), reply(2_000), reply(6_000)];

    expect(turnTiming(messages, 2, false).workMs).toBe(5_000);
  });

  it("marks a stopped reply before a failure, and a failure before a live run", () => {
    expect(turnTiming([prompt(1_000), reply(2_000, { content: `Partial\n\n${STOPPED_MARKER}\n` })], 1, true).status).toBe(
      "stopped",
    );
    expect(turnTiming([prompt(1_000), reply(2_000, { failed: true })], 1, true).status).toBe("failed");
    expect(turnTiming([prompt(1_000), reply(2_000)], 5, false)).toEqual({ startedAt: 1_000, status: "done" });
  });
});
