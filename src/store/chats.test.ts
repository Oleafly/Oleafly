import { describe, it, expect, vi, beforeEach } from "vitest";

const loadCalls: Array<{ pid: string; resolve: (raw: string) => void }> = [];
const chatSave = vi.hoisted(() =>
  vi.fn(async (_projectId: string, _chatId: string, _json: string, _index?: boolean) => {}),
);
const agentThreadDelete = vi.hoisted(() =>
  vi.fn(async (_threadId: string) => {}),
);

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock("@/lib/tauri", () => ({
  chatsLoad: vi.fn(
    (pid: string) =>
      new Promise<{ json: string; skipped: number }>((resolve) => {
        loadCalls.push({ pid, resolve: (json) => resolve({ json, skipped: 0 }) });
      })
  ),
  chatSave,
  chatRead: vi.fn(),
  chatDelete: vi.fn(async () => {}),
}));
vi.mock("@/lib/attachments", () => ({ attachmentGc: vi.fn(async () => 0) }));
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/agent-backend", () => ({ agentThreadDelete }));

import { chatRead } from "@/lib/tauri";
import { useChatsStore, type ChatUsage, type StoredChat } from "./chats";

const chatJson = (pid: string, id: string) =>
  JSON.stringify([
    { id, projectId: pid, title: "t", createdAt: 1, updatedAt: 1, messages: [] },
  ]);

beforeEach(() => {
  loadCalls.length = 0;
  chatSave.mockClear();
  agentThreadDelete.mockClear();
  useChatsStore.setState({ projectId: null, chats: [], activeId: null, live: {} });
});

describe("chats store thread mapping", () => {
  it("deletes the mapped rollout thread when a chat is removed", () => {
    useChatsStore.setState({
      projectId: "thread-map-del",
      chats: [
        {
          id: "c1",
          projectId: "thread-map-del",
          title: "t",
          createdAt: 1,
          updatedAt: 1,
          messages: [],
          headOid: null,
          threadId: "thread-abc",
        },
      ],
      activeId: "c1",
    });

    useChatsStore.getState().remove("c1");

    expect(agentThreadDelete).toHaveBeenCalledWith("thread-abc");
    expect(useChatsStore.getState().chats).toHaveLength(0);
  });

  it("persists a thread id onto the chat so it survives a reload", () => {
    useChatsStore.setState({
      projectId: "thread-map-persist",
      chats: [
        {
          id: "c1",
          projectId: "thread-map-persist",
          title: "t",
          createdAt: 1,
          updatedAt: 1,
          messages: [],
          headOid: null,
        },
      ],
      activeId: "c1",
    });

    useChatsStore.getState().setThreadId("c1", "thread-xyz");

    expect(useChatsStore.getState().byId("c1")?.threadId).toBe("thread-xyz");
  });
});

describe("chats store load", () => {
  it("applies each project's chats on a normal A to B switch", async () => {
    const pa = useChatsStore.getState().load("A");
    loadCalls[0].resolve(chatJson("A", "a1"));
    await pa;
    expect(useChatsStore.getState().projectId).toBe("A");

    const pb = useChatsStore.getState().load("B");
    loadCalls[1].resolve(chatJson("B", "b1"));
    await pb;
    const s = useChatsStore.getState();
    expect(s.projectId).toBe("B");
    expect(s.chats.map((c) => c.id)).toEqual(["b1"]);
  });

  it("a stale load resolving late cannot clobber the newer project", async () => {
    const pa = useChatsStore.getState().load("A");
    const pb = useChatsStore.getState().load("B");
    loadCalls[1].resolve(chatJson("B", "b1"));
    await pb;
    loadCalls[0].resolve(chatJson("A", "a1"));
    await pa;
    const s = useChatsStore.getState();
    expect(s.projectId).toBe("B");
    expect(s.chats.map((c) => c.id)).toEqual(["b1"]);
  });

  it("malformed disk payloads degrade to an empty list", async () => {
    const p = useChatsStore.getState().load("malformed-project");
    loadCalls[0].resolve("not json");
    await p;
    const s = useChatsStore.getState();
    expect(s.projectId).toBe("malformed-project");
    expect(s.chats).toEqual([]);
  });
});

describe("chats store addUsage", () => {
  it("accumulates token totals per chat across runs", async () => {
    const p = useChatsStore.getState().load("P");
    loadCalls[0].resolve(
      JSON.stringify([
        {
          id: "c1",
          projectId: "P",
          title: "t",
          createdAt: 1,
          updatedAt: 1,
          messages: [],
          headOid: null,
        },
      ]),
    );
    await p;
    useChatsStore.getState().setActive("c1");
    useChatsStore.getState().addUsage("c1", {
      inputTokens: 100,
      outputTokens: 20,
      steps: 2,
      estimatedUsd: 0.01,
    });
    useChatsStore.getState().addUsage("c1", {
      inputTokens: 50,
      outputTokens: 10,
      steps: 1,
      estimatedUsd: 0.005,
    });
    const u = useChatsStore.getState().byId("c1")?.usage;
    expect(u?.inputTokens).toBe(150);
    expect(u?.outputTokens).toBe(30);
    expect(u?.steps).toBe(3);
    expect(u?.runs).toBe(2);
    expect(u?.estimatedUsd).toBeCloseTo(0.015, 6);
  });

  it("persists a completed A run after switching to B without replacing B state", async () => {
    const loadA = useChatsStore.getState().load("A");
    loadCalls[0].resolve(chatJson("A", "a1"));
    await loadA;
    const loadB = useChatsStore.getState().load("B");
    loadCalls[1].resolve(chatJson("B", "b1"));
    await loadB;
    await useChatsStore.getState().addUsageForProject("A", "a1", {
      inputTokens: 80,
      outputTokens: 20,
      steps: 2,
      estimatedUsd: 0.01,
    });
    expect(useChatsStore.getState().projectId).toBe("B");
    expect(useChatsStore.getState().chats.map((chat) => chat.id)).toEqual(["b1"]);
    await vi.waitFor(() =>
      expect(chatSave.mock.calls.some((call) => call[0] === "A" && call[1] === "a1")).toBe(true),
    );
    const persisted = [...chatSave.mock.calls].reverse().find((call) => call[0] === "A" && call[1] === "a1");
    const saved = JSON.parse(persisted?.[2] ?? "{}") as { id: string; usage?: ChatUsage };
    expect(saved.usage?.inputTokens).toBe(80);
  });

  it("serializes message and usage saves so the newest combined state is last", async () => {
    const project = "ordered-project";
    const load = useChatsStore.getState().load(project);
    loadCalls[0].resolve(chatJson(project, "ordered-chat"));
    await load;
    let releaseFirst: (() => void) | undefined;
    chatSave.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseFirst = resolve; }));
    useChatsStore.getState().saveMessages("ordered-chat", [{ role: "user", content: "new text" }]);
    const usage = useChatsStore.getState().addUsageForProject(project, "ordered-chat", {
      inputTokens: 12,
      outputTokens: 3,
      steps: 1,
    });
    await vi.waitFor(() => expect(chatSave).toHaveBeenCalledTimes(1));
    releaseFirst?.();
    await usage;
    await vi.waitFor(() => expect(chatSave).toHaveBeenCalledTimes(2));
    const final = JSON.parse(chatSave.mock.calls[1][2]) as StoredChat;
    expect(final.messages[0]?.content).toBe("new text");
    expect(final.usage?.inputTokens).toBe(12);
  });

  it("keeps usage when messages save immediately before the usage promise resolves", async () => {
    const project = "production-order-project";
    const load = useChatsStore.getState().load(project);
    loadCalls[0].resolve(chatJson(project, "production-order-chat"));
    await load;
    const usage = useChatsStore.getState().addUsageForProject(project, "production-order-chat", {
      inputTokens: 21,
      outputTokens: 5,
      steps: 1,
    });
    useChatsStore.getState().saveMessages("production-order-chat", [{ role: "user", content: "saved immediately" }]);
    await usage;
    await vi.waitFor(() => expect(chatSave).toHaveBeenCalledTimes(2));
    const final = JSON.parse(chatSave.mock.calls[1][2]) as StoredChat;
    expect(final.messages[0]?.content).toBe("saved immediately");
    expect(final.usage?.inputTokens).toBe(21);
    expect(useChatsStore.getState().chats[0].messages[0]?.content).toBe("saved immediately");
    expect(useChatsStore.getState().chats[0].usage?.inputTokens).toBe(21);
  });

  it("merges a cache-miss usage delta into memory loaded by a newer request", async () => {
    const project = "cache-race-project";
    const usage = useChatsStore.getState().addUsageForProject(project, "race-chat", {
      inputTokens: 7,
      outputTokens: 2,
      steps: 1,
    });
    const load = useChatsStore.getState().load(project);
    loadCalls[1].resolve(JSON.stringify([{
      id: "race-chat", projectId: project, title: "new", createdAt: 1, updatedAt: 2,
      messages: [{ role: "user", content: "newer memory" }], headOid: null,
    }]));
    await load;
    loadCalls[0].resolve(chatJson(project, "race-chat"));
    await usage;
    const state = useChatsStore.getState();
    expect(state.chats[0].messages[0]?.content).toBe("newer memory");
    expect(state.chats[0].usage?.inputTokens).toBe(7);
  });

  it("keeps the newest A memory when navigation returns from B", async () => {
    const project = "return-a-project";
    const loadA = useChatsStore.getState().load(project);
    loadCalls[0].resolve(chatJson(project, "return-chat"));
    await loadA;
    await useChatsStore.getState().addUsageForProject(project, "return-chat", {
      inputTokens: 9,
      outputTokens: 1,
      steps: 1,
    });
    const loadB = useChatsStore.getState().load("return-b-project");
    loadCalls[1].resolve(chatJson("return-b-project", "return-b-chat"));
    await loadB;
    const returnA = useChatsStore.getState().load(project);
    loadCalls[2].resolve(chatJson(project, "return-chat"));
    await returnA;
    expect(useChatsStore.getState().projectId).toBe(project);
    expect(useChatsStore.getState().chats[0].usage?.inputTokens).toBe(9);
  });
});

describe("live transcripts", () => {
  const msg = (content: string) => ({ role: "assistant" as const, content });

  beforeEach(() => {
    useChatsStore.setState({ live: {} });
  });

  it("prefers the live transcript over the saved one while a run streams", () => {
    useChatsStore.setState({
      projectId: "P",
      chats: [
        {
          id: "c1",
          projectId: "P",
          title: "t",
          createdAt: 1,
          updatedAt: 1,
          messages: [msg("saved")],
          headOid: null,
        } as StoredChat,
      ],
    });
    useChatsStore.getState().setLive("c1", [msg("saved"), msg("stream")]);
    expect(useChatsStore.getState().liveOrSaved("c1")?.map((m) => m.content)).toEqual([
      "saved",
      "stream",
    ]);
    useChatsStore.getState().clearLive("c1");
    expect(useChatsStore.getState().liveOrSaved("c1")?.map((m) => m.content)).toEqual(["saved"]);
  });

  it("notifies subscribers on every live update so a remounted view streams", () => {
    const seen: number[] = [];
    const unsub = useChatsStore.subscribe((s) => {
      if (s.live.c2) seen.push(s.live.c2.length);
    });
    useChatsStore.getState().setLive("c2", [msg("a")]);
    useChatsStore.getState().setLive("c2", [msg("a"), msg("b")]);
    unsub();
    expect(seen).toEqual([1, 2]);
  });

  it("drops the live transcript when the chat is removed", () => {
    useChatsStore.setState({
      projectId: "P",
      chats: [
        {
          id: "c3",
          projectId: "P",
          title: "t",
          createdAt: 1,
          updatedAt: 1,
          messages: [],
          headOid: null,
        } as StoredChat,
      ],
      activeId: "c3",
    });
    useChatsStore.getState().setLive("c3", [msg("x")]);
    useChatsStore.getState().remove("c3");
    expect(useChatsStore.getState().live.c3).toBeUndefined();
    expect(useChatsStore.getState().liveOrSaved("c3")).toBeUndefined();
  });

  it("drops a partial transcript on project switch instead of reviving it on return", async () => {
    const savedA = JSON.stringify([
      {
        id: "live-a",
        projectId: "live-project-a",
        title: "t",
        createdAt: 1,
        updatedAt: 1,
        messages: [msg("saved-a")],
        headOid: null,
      },
    ]);
    const loadA = useChatsStore.getState().load("live-project-a");
    loadCalls[0].resolve(savedA);
    await loadA;
    useChatsStore.getState().setLive("live-a", [msg("partial-a")]);

    const loadB = useChatsStore.getState().load("live-project-b");
    loadCalls[1].resolve(chatJson("live-project-b", "live-b"));
    await loadB;
    expect(useChatsStore.getState().live).toEqual({});

    const returnA = useChatsStore.getState().load("live-project-a");
    loadCalls[2].resolve(savedA);
    await returnA;
    expect(useChatsStore.getState().liveOrSaved("live-a")?.map((m) => m.content)).toEqual([
      "saved-a",
    ]);
  });

  it("keeps a live transcript when the same project reloads", async () => {
    const first = useChatsStore.getState().load("same-live-project");
    loadCalls[0].resolve(chatJson("same-live-project", "same-live-chat"));
    await first;
    useChatsStore.getState().setLive("same-live-chat", [msg("streaming")]);

    const again = useChatsStore.getState().load("same-live-project");
    loadCalls[1].resolve(chatJson("same-live-project", "same-live-chat"));
    await again;

    expect(useChatsStore.getState().live["same-live-chat"]?.[0].content).toBe("streaming");
  });
});

describe("chats store create", () => {
  it("mints a unique, prefixed id for every new chat", () => {
    const first = useChatsStore.getState().create("P", "head1");
    const second = useChatsStore.getState().create("P", "head1");

    for (const chat of [first, second]) {
      expect(chat.id).toMatch(/^chat_\d+_[0-9a-f-]{6}$/);
      expect(chat.projectId).toBe("P");
    }
    expect(first.id).not.toBe(second.id);
  });
});

describe("chats store renameChat", () => {
  const stored = (projectId: string, over: Partial<StoredChat> = {}): StoredChat => ({
    id: "r1",
    projectId,
    title: "Bibliography fixes",
    createdAt: 1,
    updatedAt: 5,
    messages: [{ role: "user", content: "fix the bibliography" }],
    headOid: null,
    ...over,
  });

  const savedTitle = () => {
    const json = chatSave.mock.calls.at(-1)?.[2];
    return json ? (JSON.parse(json) as StoredChat).title : null;
  };

  it("saves a trimmed title with its spaces collapsed and keeps the chat's place", async () => {
    useChatsStore.setState({ projectId: "rename-trim", chats: [stored("rename-trim")], activeId: "r1" });

    useChatsStore.getState().renameChat("r1", "  Methods   section ");

    const chat = useChatsStore.getState().byId("r1");
    expect(chat?.title).toBe("Methods section");
    expect(chat?.updatedAt).toBe(5);
    await vi.waitFor(() => expect(savedTitle()).toBe("Methods section"));
  });

  it("ignores an empty title and one that did not change", async () => {
    useChatsStore.setState({ projectId: "rename-noop", chats: [stored("rename-noop")], activeId: "r1" });

    useChatsStore.getState().renameChat("r1", "   ");
    useChatsStore.getState().renameChat("r1", " Bibliography  fixes ");
    useChatsStore.getState().renameChat("missing", "Elsewhere");
    await Promise.resolve();

    expect(useChatsStore.getState().byId("r1")?.title).toBe("Bibliography fixes");
    expect(chatSave).not.toHaveBeenCalled();
  });

  it("leaves a chat that another assistant owns alone", async () => {
    useChatsStore.setState({
      projectId: "rename-owner",
      chats: [stored("rename-owner", { scope: "note:n1" })],
      activeId: "r1",
    });

    useChatsStore.getState().renameChat("r1", "Taken over");
    await Promise.resolve();

    expect(useChatsStore.getState().byId("r1")?.title).toBe("Bibliography fixes");
    expect(chatSave).not.toHaveBeenCalled();
  });

  it("reads an unopened chat from disk first so the new title is saved with its messages", async () => {
    const body = stored("rename-stub");
    vi.mocked(chatRead).mockResolvedValueOnce(JSON.stringify(body));
    useChatsStore.setState({
      projectId: "rename-stub",
      chats: [stored("rename-stub", { messages: [], stub: true, messageCount: 1 })],
      activeId: null,
    });

    useChatsStore.getState().renameChat("r1", "Reviewer replies");

    await vi.waitFor(() => expect(useChatsStore.getState().byId("r1")?.title).toBe("Reviewer replies"));
    expect(useChatsStore.getState().byId("r1")?.stub).toBeUndefined();
    await vi.waitFor(() => expect(savedTitle()).toBe("Reviewer replies"));
    const saved = JSON.parse(chatSave.mock.calls.at(-1)?.[2] ?? "{}") as StoredChat;
    expect(saved.messages).toHaveLength(1);
  });
});
