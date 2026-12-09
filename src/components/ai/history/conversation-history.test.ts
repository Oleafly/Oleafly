import { describe, expect, it } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import type { AcpEvent, AcpSession } from "@/lib/acp";
import { formatDate } from "@/lib/intl";
import type { StoredChat } from "@/store/chats";
import {
  chatMatches, groupHistory, historyDetail, historyGroupOf, historyTime, historyTitle, mergeHistory, sessionMatches,
  sessionText,
} from "./conversation-history";

const NOW = new Date(2026, 11, 7, 15, 30).getTime();
const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const history = enAi.history;

function chat(id: string, updatedAt: number, over: Partial<StoredChat> = {}): StoredChat {
  return { id, projectId: "paper", title: `Chat ${id}`, createdAt: 0, updatedAt, messages: [], headOid: null, ...over };
}

function session(id: string, updatedAt: number, over: Partial<AcpSession> = {}): AcpSession {
  return {
    id, projectId: "paper", projectPath: "/paper", agentId: "codex", agentVersion: null, nativeSessionId: null,
    parentSessionId: null, taskId: null, title: `Session ${id}`, status: "ready", createdAt: 0, updatedAt, turnId: null,
    lastSequence: 0, error: null, authMethods: [],
    capabilities: { loadSession: true, resume: false, image: false, audio: false, embeddedContext: false, additionalDirectories: false, mcpHttp: false },
    controls: { modelId: null, modelConfigId: null, models: [] },
    ...over,
  };
}

function event(kind: string, data: Record<string, unknown>): AcpEvent {
  return { sessionId: "s", projectId: "paper", agentId: "codex", modelId: null, taskId: null, turnId: "t", sequence: 1, timestamp: 1, kind, data };
}

const agentName = (id: string) => (id === "codex" ? "Codex CLI" : id);

describe("mergeHistory", () => {
  it("lists built-in chats and CLI sessions together, newest first, ties in a fixed order", () => {
    const merged = mergeHistory([chat("c1", 100), chat("c2", 300)], [session("s1", 200), session("s2", 300)]);
    expect(merged.map((entry) => entry.key)).toEqual(["acp:s2", "chat:c2", "acp:s1", "chat:c1"]);
    expect(merged[0].ref).toEqual({ kind: "acp", sessionId: "s2", agentId: "codex" });
    expect(merged[1].ref).toEqual({ kind: "builtin", chatId: "c2" });
  });

  it("leaves out what is older than the oldest CLI session loaded so far", () => {
    const merged = mergeHistory([chat("c1", 100), chat("c2", 300)], [session("s1", 200)], 200);
    expect(merged.map((entry) => entry.key)).toEqual(["chat:c2", "acp:s1"]);
  });
});

describe("grouping by day", () => {
  it("puts each time under Today, Yesterday, Previous 7 days or Older by calendar day", () => {
    expect(historyGroupOf(at(7, 0), NOW)).toBe("today");
    expect(historyGroupOf(at(8, 9), NOW)).toBe("today");
    expect(historyGroupOf(at(6, 23, 59), NOW)).toBe("yesterday");
    expect(historyGroupOf(at(6, 0), NOW)).toBe("yesterday");
    expect(historyGroupOf(at(5, 23, 59), NOW)).toBe("week");
    expect(historyGroupOf(at(0, 0), NOW)).toBe("week");
    expect(historyGroupOf(at(0, 0) - 1, NOW)).toBe("older");
  });

  it("keeps the groups in order and skips the empty ones", () => {
    const entries = mergeHistory([chat("old", at(1)), chat("today", at(7, 9))], [session("yesterday", at(6))]);
    const groups = groupHistory(entries, NOW);
    expect(groups.map((group) => [group.id, group.entries.map((entry) => entry.key)])).toEqual([
      ["today", ["chat:today"]],
      ["yesterday", ["acp:yesterday"]],
      ["week", ["chat:old"]],
    ]);
    expect(groupHistory([], NOW)).toEqual([]);
  });
});

describe("what a row says", () => {
  it("names the runtime and counts a chat's messages, a stub included", () => {
    const [two] = mergeHistory([chat("c", 1, { messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] })], []);
    expect(historyDetail(two, agentName)).toBe(`${history.builtInRuntime} · ${history.messages_other.replace("{{count}}", "2")}`);
    const [one] = mergeHistory([chat("c", 1, { messages: [{ role: "user", content: "a" }] })], []);
    expect(historyDetail(one, agentName)).toBe(`${history.builtInRuntime} · ${history.messages_one.replace("{{count}}", "1")}`);
    const [stub] = mergeHistory([chat("c", 1, { stub: true, messageCount: 10 })], []);
    expect(historyDetail(stub, agentName)).toBe("Oleafly · 10 messages");
  });

  it("names the model a built-in chat was sent with, and keeps the old line for a chat that never stored one", () => {
    const model = { providerId: "zai", modelId: "glm-5.3", name: "GLM-5.3" };
    const [two] = mergeHistory([chat("c", 1, { model, messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] })], []);
    expect(historyDetail(two, agentName)).toBe("Oleafly · GLM-5.3 · 2 messages");
    const [stub] = mergeHistory([chat("c", 1, { model, stub: true, messageCount: 10 })], []);
    expect(historyDetail(stub, agentName)).toBe("Oleafly · GLM-5.3 · 10 messages");
    const [blank] = mergeHistory([chat("c", 1, { model: { ...model, name: " " }, stub: true, messageCount: 1 })], []);
    expect(historyDetail(blank, agentName)).toBe("Oleafly · 1 message");
  });

  it("names the CLI agent and its model when the session knows it", () => {
    const withModel = session("s", 1, {
      controls: { modelId: "gpt", modelConfigId: null, models: [{ modelId: "gpt", name: "GPT-5.1 Codex" }] },
    });
    expect(historyDetail(mergeHistory([], [withModel])[0], agentName)).toBe("Codex CLI · GPT-5.1 Codex");
    expect(historyDetail(mergeHistory([], [session("s", 1)])[0], agentName)).toBe("Codex CLI");
  });

  it("counts a CLI session's messages when the backend knows them", () => {
    const counted = session("s", 1, {
      messageCount: 10,
      controls: { modelId: "gpt", modelConfigId: null, models: [{ modelId: "gpt", name: "GPT-5.1 Codex" }] },
    });
    expect(historyDetail(mergeHistory([], [counted])[0], agentName)).toBe("Codex CLI · GPT-5.1 Codex · 10 messages");
    expect(historyDetail(mergeHistory([], [session("s", 1, { messageCount: 1 })])[0], agentName)).toBe("Codex CLI · 1 message");
  });

  it("falls back to the untitled label for an empty title", () => {
    const [blankChat, blankSession] = mergeHistory([chat("c", 2, { title: "" })], [session("s", 1, { title: "  " })]);
    expect(historyTitle(blankChat)).toBe(history.untitled);
    expect(historyTitle(blankSession)).toBe(history.untitled);
  });

  it("says how long ago, and the date after a week", () => {
    expect(historyTime(NOW - 20_000, NOW)).toBe(history.relative.justNow);
    expect(historyTime(NOW - 5 * 60_000, NOW)).toBe(history.relative.minutes.replace("{{count}}", "5"));
    expect(historyTime(NOW - 3 * 3_600_000, NOW)).toBe(history.relative.hours.replace("{{count}}", "3"));
    expect(historyTime(NOW - 3 * 86_400_000, NOW)).toBe(history.relative.days.replace("{{count}}", "3"));
    const old = NOW - 40 * 86_400_000;
    expect(historyTime(old, NOW)).toBe(formatDate(old, { dateStyle: "short" }));
  });
});

describe("search matching", () => {
  it("matches a chat by title or by a message search hit", () => {
    expect(chatMatches(chat("c", 1, { title: "Bibliography fixes" }), "biblio", new Set())).toBe(true);
    expect(chatMatches(chat("c", 1), "tikz", new Set(["c"]))).toBe(true);
    expect(chatMatches(chat("c", 1), "tikz", new Set(["other"]))).toBe(false);
  });

  it("reads a session's messages from its loaded events, ignoring thoughts and images", () => {
    const text = sessionText([
      event("user_message", { text: "Draw the TikZ figure" }),
      event("agent_message_chunk", { content: { type: "text", text: "Here is the dia" } }),
      event("agent_message_chunk", { content: { type: "text", text: "gram" } }),
      event("agent_thought_chunk", { content: { type: "text", text: "secret plan" } }),
      event("agent_message_chunk", { content: { type: "image", data: "x" } }),
    ]);
    expect(text).toContain("draw the tikz figure");
    expect(text).toContain("here is the diagram");
    expect(text).not.toContain("secret");
    expect(sessionText(undefined)).toBe("");
  });

  it("matches a session by title, agent or loaded text", () => {
    const value = session("s", 1, { title: "Chapter two" });
    expect(sessionMatches(value, "chapter", "Codex CLI", "")).toBe(true);
    expect(sessionMatches(value, "codex", "Codex CLI", "")).toBe(true);
    expect(sessionMatches(value, "diagram", "Codex CLI", "here is the diagram")).toBe(true);
    expect(sessionMatches(value, "diagram", "Codex CLI", "")).toBe(false);
  });
});
