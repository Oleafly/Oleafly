import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render as renderWithoutProviders, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { installUiDom } = await import("@/components/ai/acp/tests/ui-fixtures");
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(), acpEvents: vi.fn(), acpSessions: vi.fn(), acpSnapshot: vi.fn(), onAcpEvent: vi.fn(), onAcpResync: vi.fn(), onAcpSession: vi.fn(async () => () => {}), onAcpBufferRequest: vi.fn(async () => () => {}), acpDisconnect: vi.fn(), acpSetModel: vi.fn(), acpPrompt: vi.fn(), acpError: (error: unknown) => String(error),
}));
vi.mock("@/components/ai/MessageList", () => ({ MessageList: () => null }));
vi.mock("@/lib/attachments", async (original) => ({
  ...await original<typeof import("@/lib/attachments")>(),
  attachmentRead: vi.fn(),
}));
vi.mock("@/lib/image-normalize", () => ({ normalizeImage: vi.fn() }));
vi.mock("@/components/ai/use-research-chat-actions", () => ({ useResearchChatActions: () => ({}) }));
vi.mock("@/lib/skills", async (original) => ({
  ...await original<typeof import("@/lib/skills")>(),
  useSkills: () => ({ data: [], isPending: false, isFetching: false }),
}));
import {
  acpComposerId,
  acpPickComposerId,
  isDelegatedSession,
  MAX_VISIBLE_EVENTS,
  mergeAcpEvents,
  sameSessionView,
  useAcpSessionView,
  useAcpSessionsStore,
} from "./acp-sessions";
import { useAcpAgentMemory } from "./acp-agent-memory";
import { acpCatalog, acpEvents, acpPrompt, acpSessions, acpSetModel, acpSnapshot, onAcpEvent, onAcpResync, type AcpAgentStatus, type AcpEvent, type AcpPermission, type AcpSession } from "@/lib/acp";
import { AcpWorkspaceAssistant } from "@/components/ai/acp/AcpWorkspaceAssistant";
import { preloadComposerParts } from "@/components/ai/composer/composer-lazy";
import { preloadConversation } from "@/components/ai/conversation-lazy";
import { preloadModelPicker } from "@/components/ai/model-picker/AssistantModelPicker";
import { agent, deferred, pickInModelPicker } from "@/components/ai/acp/tests/ui-fixtures";
import type { DraftAttachment } from "@/components/ai/composer/types";
import { attachmentRead } from "@/lib/attachments";
import { normalizeImage } from "@/lib/image-normalize";
import { useComposerDrafts } from "@/store/composer-drafts";

function storedImage(name: string): DraftAttachment {
  return { id: name, name, mime: "image/png", size: 1024, status: "ready", kind: "image", scope: "p", sha256: `sha-${name}` };
}

function shownComposerId(): string {
  const id = Object.keys(useComposerDrafts.getState().drafts).find((key) => key.startsWith("p:acp:"));
  if (!id) throw new Error("Type in the composer first.");
  return id;
}

function render(ui: Parameters<typeof renderWithoutProviders>[0]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithoutProviders(
    createElement(QueryClientProvider, { client }, ui as never),
  );
}

const event = (sequence: number, kind = "agent_message_chunk", data = {}): AcpEvent => ({ sessionId: "s", projectId: "p", agentId: "a", modelId: null, taskId: null, turnId: "turn", sequence, timestamp: sequence, kind, data });

describe("ACP session event recovery", () => {
  beforeEach(() => useAcpSessionsStore.setState({ sessions: {}, events: {}, permissions: {}, activeByProject: {} }));
  it("deduplicates replay and sorts out-of-order event delivery", () => {
    const first = event(1);
    const merged = mergeAcpEvents([first, event(3)], [event(2), event(1)]);
    expect(merged.map((value) => value.sequence)).toEqual([1, 2, 3]);
    expect(merged[0]).toBe(first);
  });
  it("appends newer events to a long history without sorting it again", () => {
    const length = MAX_VISIBLE_EVENTS - 2;
    const history = Array.from({ length }, (_, index) => event(index + 1));
    const sort = vi.spyOn(Array.prototype, "sort");
    try {
      const merged = mergeAcpEvents(history, [event(length + 1), event(length + 2)]);
      expect(sort).not.toHaveBeenCalled();
      expect(merged.map((value) => value.sequence).slice(-3)).toEqual([length, length + 1, length + 2]);
      expect(merged[0]).toBe(history[0]);
      expect(merged).toHaveLength(length + 2);
    } finally {
      sort.mockRestore();
    }
  });
  it("rejects a stale snapshot after newer native output", () => {
    useAcpSessionsStore.setState({ sessions: { s: { id: "s", lastSequence: 20, status: "running" } as AcpSession } });
    useAcpSessionsStore.getState().setSnapshot({ session: { id: "s", lastSequence: 10, status: "ready" } as AcpSession, permissions: [] });
    expect(useAcpSessionsStore.getState().sessions.s.status).toBe("running");
  });
  it("does not resurrect expired permission UI during catchup", () => {
    useAcpSessionsStore.getState().ingest([event(1, "permission", { id: "expired", expiresAt: Date.now() - 1 })]);
    expect(useAcpSessionsStore.getState().permissions.s ?? []).toEqual([]);
  });
  it("drops the requests of a snapshot whose agent can no longer answer them", () => {
    const pending = { id: "permission", expiresAt: Date.now() + 10000 } as AcpPermission;
    useAcpSessionsStore.getState().setSnapshot({ session: { id: "s", lastSequence: 1, status: "failed" } as AcpSession, permissions: [pending] });
    expect(useAcpSessionsStore.getState().permissions.s).toEqual([]);
    useAcpSessionsStore.getState().setSnapshot({ session: { id: "s", lastSequence: 2, status: "running" } as AcpSession, permissions: [pending] });
    expect(useAcpSessionsStore.getState().permissions.s).toEqual([pending]);
  });
  it("clears pending permissions on disconnection", () => {
    useAcpSessionsStore.getState().ingest([event(1, "permission", { id: "permission", expiresAt: Date.now() + 10000 }), event(2, "status", { status: "disconnected" })]);
    expect(useAcpSessionsStore.getState().permissions.s).toEqual([]);
  });
  it("returns a cancelled turn to ready because the agent stays connected", () => {
    useAcpSessionsStore.setState({ sessions: { s: { id: "s", lastSequence: 0, status: "running" } as AcpSession } });
    useAcpSessionsStore.getState().ingest([event(1, "turn_complete", { stopReason: "cancelled" })]);
    expect(useAcpSessionsStore.getState().sessions.s.status).toBe("ready");
  });
  it("keeps each project's composer separate", () => {
    useAcpSessionsStore.setState({ composers: {} });
    const skill = { id: "oleafly-literature-sweep", name: "Literature sweep" };
    useAcpSessionsStore.getState().setComposer("p", { skill });
    useAcpSessionsStore.getState().setComposer("q", { agentId: "claude" });
    useAcpSessionsStore.getState().setComposer("p", { agentId: "codex" });
    expect(useAcpSessionsStore.getState().composers.p).toEqual({ agentId: "codex", skill });
    expect(useAcpSessionsStore.getState().composers.q).toEqual({ agentId: "claude" });
  });
  it("keeps the permissions map when a batch changes no permission", () => {
    useAcpSessionsStore.setState({ permissions: { other: [] } });
    const before = useAcpSessionsStore.getState().permissions;
    useAcpSessionsStore.getState().ingest([
      event(1),
      event(2, "tool_call_update", { toolCallId: "t", status: "completed" }),
      event(3, "agent_thought_chunk", { content: { type: "text", text: "Checking" } }),
    ]);
    expect(useAcpSessionsStore.getState().permissions).toBe(before);
  });
  it("treats a session whose sequence and timestamps moved as the same view", () => {
    const shown = savedSession("s", "running");
    expect(sameSessionView(shown, { ...shown, lastSequence: 9, updatedAt: 9, turnId: "turn-2" })).toBe(true);
    expect(sameSessionView(shown, { ...shown, status: "ready" })).toBe(false);
    expect(sameSessionView(shown, { ...shown, error: "Disconnected" })).toBe(false);
    expect(sameSessionView(shown, { ...shown, controls: { ...shown.controls } })).toBe(false);
    expect(sameSessionView(shown, undefined)).toBe(false);
    expect(sameSessionView(undefined, undefined)).toBe(true);
  });
  it("renders a session view again only when something it shows changes", () => {
    useAcpSessionsStore.setState({ sessions: { s: savedSession("s", "running") } });
    const seen: AcpSession[] = [];
    function Probe() {
      const view = useAcpSessionView("s");
      if (view) seen.push(view);
      return null;
    }
    const view = render(createElement(Probe));
    act(() => useAcpSessionsStore.getState().ingest([event(1), event(2), event(3, "tool_call", { toolCallId: "t" })]));
    expect(seen).toHaveLength(1);
    expect(useAcpSessionsStore.getState().sessions.s.lastSequence).toBe(3);
    act(() => useAcpSessionsStore.getState().ingest([event(4, "turn_complete", { stopReason: "end_turn" })]));
    expect(seen.map((view) => view.status)).toEqual(["running", "ready"]);
    expect(seen[1].lastSequence).toBe(4);
    view.unmount();
  });
  it("treats task and child conversations as delegated", () => {
    const base = { id: "s", taskId: null, parentSessionId: null } as AcpSession;
    expect(isDelegatedSession(base)).toBe(false);
    expect(isDelegatedSession({ ...base, taskId: "task-1" })).toBe(true);
    expect(isDelegatedSession({ ...base, parentSessionId: "chat-1" })).toBe(true);
  });
});

function typeMessage(input: HTMLTextAreaElement, value: string) {
  fireEvent.focusIn(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyUp(input, { key: "a" });
}

function savedSession(id: string, status: AcpSession["status"] = "ready"): AcpSession {
  return {
    id, projectId: "p", projectPath: "/project", agentId: "fixture", agentVersion: null,
    nativeSessionId: id, parentSessionId: null, taskId: null, title: id, status,
    createdAt: 1, updatedAt: 1, turnId: null, lastSequence: 0, error: null, authMethods: [],
    capabilities: { loadSession: true, resume: false, image: false, audio: false, embeddedContext: false, additionalDirectories: false, mcpHttp: true },
    controls: { modelId: "first-model", modelConfigId: null, models: [{ modelId: "first-model", name: "First model" }, { modelId: "second-model", name: "Second model" }] },
  };
}

describe("the composer a picked agent writes to", () => {
  it("is the open conversation's when the slot already runs that agent, and the agent's own otherwise", () => {
    useAcpSessionsStore.setState({ sessions: { first: savedSession("first") }, activeByProject: { p: "first" } });
    expect(acpPickComposerId("p", "fixture")).toBe(acpComposerId("p", "fixture", "first"));
    expect(acpPickComposerId("p", "other")).toBe(acpComposerId("p", "other"));
    useAcpSessionsStore.setState({ activeByProject: { p: null } });
    expect(acpPickComposerId("p", "fixture")).toBe(acpComposerId("p", "fixture"));
  });
});

describe("ACP catalog and session-list request ordering", () => {
  beforeEach(() => {
    useAcpAgentMemory.setState({ controls: {}, chosen: {} });
    vi.resetAllMocks();
    useAcpSessionsStore.setState({ catalog: [], sessions: {}, events: {}, permissions: {}, activeByProject: {} });
  });

  it("keeps a newly registered agent when an earlier catalog refresh finishes last", async () => {
    const initial = deferred<AcpAgentStatus[]>();
    const registered = [agent("builtin"), agent("newly-registered")];
    vi.mocked(acpCatalog).mockReturnValueOnce(initial.promise).mockResolvedValueOnce(registered);
    const first = useAcpSessionsStore.getState().refreshCatalog();
    await expect(
      useAcpSessionsStore.getState().refreshCatalog(true),
    ).resolves.toBe(true);
    expect(useAcpSessionsStore.getState().catalog).toEqual(registered);
    initial.resolve([agent("builtin")]);
    await expect(first).resolves.toBe(false);
    expect(useAcpSessionsStore.getState().catalog).toEqual(registered);
    expect(vi.mocked(acpCatalog).mock.calls).toEqual([[false], [true]]);
  });

  it("keeps the same catalog when a refresh finds nothing new", async () => {
    const known = [agent("builtin")];
    useAcpSessionsStore.setState({ catalog: known });
    vi.mocked(acpCatalog).mockResolvedValueOnce([agent("builtin")]).mockResolvedValueOnce([agent("builtin"), agent("new")]);

    await expect(useAcpSessionsStore.getState().refreshCatalog()).resolves.toBe(true);
    expect(useAcpSessionsStore.getState().catalog).toBe(known);
    await expect(useAcpSessionsStore.getState().refreshCatalog()).resolves.toBe(true);
    expect(useAcpSessionsStore.getState().catalog).toEqual([agent("builtin"), agent("new")]);
  });

  it("ignores an obsolete catalog error after the newer refresh succeeds", async () => {
    const initial = deferred<AcpAgentStatus[]>();
    const registered = [agent("newly-registered")];
    vi.mocked(acpCatalog).mockReturnValueOnce(initial.promise).mockResolvedValueOnce(registered);
    const first = useAcpSessionsStore.getState().refreshCatalog();
    const settled = expect(first).resolves.toBe(false);
    await expect(
      useAcpSessionsStore.getState().refreshCatalog(),
    ).resolves.toBe(true);
    initial.reject(new Error("The earlier discovery failed."));
    await settled;
    expect(useAcpSessionsStore.getState().catalog).toEqual(registered);
  });

  it("surfaces the current catalog failure while preserving the last accepted catalog", async () => {
    const known = [agent("previously-loaded")];
    useAcpSessionsStore.setState({ catalog: known });
    const initial = deferred<AcpAgentStatus[]>();
    const failure = new Error("Current agent discovery failed.");
    vi.mocked(acpCatalog).mockReturnValueOnce(initial.promise).mockRejectedValueOnce(failure);
    const first = useAcpSessionsStore.getState().refreshCatalog();
    await expect(useAcpSessionsStore.getState().refreshCatalog(true)).rejects.toBe(failure);
    initial.resolve([agent("obsolete")]);
    await expect(first).resolves.toBe(false);
    expect(useAcpSessionsStore.getState().catalog).toEqual(known);
  });

  it("does not replace live session progress with an older pending saved-conversation list", async () => {
    const original = { ...savedSession("s"), lastSequence: 2 };
    useAcpSessionsStore.setState({ sessions: { s: original }, activeByProject: { p: "s" } });
    const pending = deferred<AcpSession[]>();
    vi.mocked(acpSessions).mockReturnValue(pending.promise);
    const loading = useAcpSessionsStore.getState().loadProject("p");
    const newer = { ...savedSession("s", "running"), lastSequence: 5, controls: { ...original.controls, modelId: "second-model" } };
    useAcpSessionsStore.getState().setSnapshot({ session: newer, permissions: [] });
    const progress = event(6, "agent_message_chunk", { content: { type: "text", text: "New answer" } });
    useAcpSessionsStore.getState().ingest([progress]);
    pending.resolve([original, savedSession("another")]);
    await loading;
    expect(useAcpSessionsStore.getState().sessions.s).toMatchObject({ lastSequence: 6, status: "running", controls: { modelId: "second-model" } });
    expect(useAcpSessionsStore.getState().sessions.another).toEqual(savedSession("another"));
    expect(useAcpSessionsStore.getState().events.s).toEqual([progress]);
  });

  it("accepts newer listed state while retaining sessions belonging to other projects", async () => {
    const other = { ...savedSession("other"), projectId: "another-project" };
    useAcpSessionsStore.setState({ sessions: { s: savedSession("s"), other } });
    const refreshed = { ...savedSession("s", "cancelled"), lastSequence: 8, title: "Stopped review" };
    vi.mocked(acpSessions).mockResolvedValue([refreshed]);
    await useAcpSessionsStore.getState().loadProject("p");
    expect(useAcpSessionsStore.getState().sessions).toEqual({ s: refreshed, other });
  });
});

describe("ACP controlled conversation selectors", () => {
  const drainReactScheduler = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  beforeAll(() => Promise.all([
    preloadConversation(), preloadComposerParts(), preloadModelPicker(), import("@/components/ai/acp/acp-attachments"),
    import("@/components/ai/acp/acp-choices"), import("@/components/ui/attached-notice"), import("@/lib/external-file-changes"),
    import("@/store/save-flush-error"),
  ]), 60_000);
  afterEach(async () => {
    cleanup();
    await drainReactScheduler();
  });
  afterAll(async () => {
    cleanup();
    await drainReactScheduler();
    restore();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    useAcpAgentMemory.setState({ controls: {}, chosen: {} });
    const first = savedSession("first");
    const second = savedSession("second", "disconnected");
    useAcpSessionsStore.setState({ catalog: [], sessions: { first, second }, events: {}, permissions: {}, activeByProject: { p: "first" }, composers: {}, errors: {} });
    useComposerDrafts.setState({ drafts: {} });
    vi.mocked(acpCatalog).mockResolvedValue([]);
    vi.mocked(acpSessions).mockResolvedValue([first, second]);
    vi.mocked(acpSnapshot).mockImplementation(async (_project, id) => ({ session: id === "first" ? first : second, permissions: [] }));
    vi.mocked(acpEvents).mockResolvedValue({ events: [], hasMore: false });
    vi.mocked(onAcpEvent).mockResolvedValue(() => {});
    vi.mocked(onAcpResync).mockResolvedValue(() => {});
  });

  it("keeps the chosen model while its update is pending", async () => {
    let finishModel: (() => void) | undefined;
    vi.mocked(acpSetModel).mockImplementation((_project, _id, modelId) => new Promise((resolve) => {
      finishModel = () => { const session = savedSession("first"); session.controls.modelId = modelId; resolve({ session, permissions: [] }); };
    }));
    vi.mocked(acpCatalog).mockResolvedValue([agent()]);
    const ui = render(createElement(AcpWorkspaceAssistant, { projectId: "p" }));
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("p", "first", 0));
    const picker = () => ui.getByTestId("assistant-model-picker");
    await waitFor(() => expect(picker()).toHaveTextContent("First model"));
    await pickInModelPicker("agent-fixture", "acp-model-second-model");
    await waitFor(() => expect(acpSetModel).toHaveBeenCalledWith("p", "first", "second-model"));
    expect(picker()).toHaveTextContent("First model");
    await act(async () => { finishModel?.(); });
    await waitFor(() => expect(picker()).toHaveTextContent("Second model"));
  });

  it("keeps unsent text and images when native validation rejects the prompt", async () => {
    const session = savedSession("first");
    session.capabilities.image = true;
    useComposerDrafts.setState({ drafts: {} });
    vi.mocked(acpSessions).mockResolvedValue([session]);
    vi.mocked(acpSnapshot).mockResolvedValue({ session, permissions: [] });
    vi.mocked(acpPrompt).mockRejectedValue("The image data is invalid.");
    vi.mocked(attachmentRead).mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
    const ui = render(createElement(AcpWorkspaceAssistant, { projectId: "p" }));
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("p", "first", 0));
    const message = ui.getByTestId("ai-composer-input") as HTMLTextAreaElement;
    typeMessage(message, "Keep this unsent question");
    act(() => useComposerDrafts.getState().setAttachments(shownComposerId(), [storedImage("figure.png")]));
    await waitFor(() => expect(ui.getByRole("button", { name: "Remove figure.png" })).toBeInTheDocument());
    fireEvent.keyDown(message, { key: "Enter" });
    expect(await ui.findByTestId("acp-banner-session-error", {}, { timeout: 5000 })).toHaveTextContent("The image data is invalid.");
    await waitFor(() => expect(acpEvents).toHaveBeenCalledTimes(2));
    expect(acpPrompt).toHaveBeenCalledWith("p", "first", expect.objectContaining({
      text: "Keep this unsent question",
      images: [expect.objectContaining({ mimeType: "image/png" })],
    }));
    await waitFor(() => expect(message.value).toBe("Keep this unsent question"));
    expect(ui.getByRole("button", { name: "Remove figure.png" })).toBeInTheDocument();
  }, 20_000);

  it("clears an accepted prompt after a later agent error instead of offering it again", async () => {
    vi.mocked(acpPrompt).mockImplementation(async () => {
      const accepted = { ...event(1, "user_message", { text: "Already sent" }), sessionId: "first" };
      vi.mocked(acpEvents).mockResolvedValue({ events: [accepted], hasMore: false });
      vi.mocked(acpSnapshot).mockResolvedValue({ session: { ...savedSession("first", "failed"), lastSequence: 1 }, permissions: [] });
      throw new Error("The agent disconnected.");
    });
    const ui = render(createElement(AcpWorkspaceAssistant, { projectId: "p" }));
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("p", "first", 0));
    const message = ui.getByTestId("ai-composer-input") as HTMLTextAreaElement;
    typeMessage(message, "Already sent");
    fireEvent.keyDown(message, { key: "Enter" });
    await waitFor(() => expect(acpPrompt).toHaveBeenCalledWith("p", "first", {
      text: "Already sent", images: [], files: [], selections: [], skillId: null,
    }));
    await waitFor(() => expect(message.value).toBe(""));
    expect(useAcpSessionsStore.getState().events.first).toContainEqual(expect.objectContaining({ kind: "user_message" }));
  });

  it("refuses images too large to send even when shrunk, and keeps the composer intact", async () => {
    const session = savedSession("first");
    session.capabilities.image = true;
    useComposerDrafts.setState({ drafts: {} });
    vi.mocked(acpSessions).mockResolvedValue([session]);
    vi.mocked(acpSnapshot).mockResolvedValue({ session, permissions: [] });
    vi.mocked(attachmentRead).mockResolvedValue(new Uint8Array(3 * 1024 * 1024).buffer);
    vi.mocked(normalizeImage).mockResolvedValue({ bytes: new Uint8Array(900 * 1024), mime: "image/jpeg", width: 512, height: 512, thumbnailUrl: "" });
    const ui = render(createElement(AcpWorkspaceAssistant, { projectId: "p" }));
    await waitFor(() => expect(acpEvents).toHaveBeenCalledWith("p", "first", 0));
    const message = ui.getByTestId("ai-composer-input") as HTMLTextAreaElement;
    typeMessage(message, "Compare these figures");
    act(() => useComposerDrafts.getState().setAttachments(shownComposerId(), [storedImage("first.png"), storedImage("second.png")]));
    await waitFor(() => expect(ui.getByRole("button", { name: "Remove second.png" })).toBeInTheDocument());
    fireEvent.keyDown(message, { key: "Enter" });
    await waitFor(() => expect(ui.getByRole("alert")).toHaveTextContent("This message and its images are too large."));
    expect(ui.queryByTestId("acp-banner-session-error")).toBeNull();
    expect(acpPrompt).not.toHaveBeenCalled();
    await waitFor(() => expect(message.value).toBe("Compare these figures"));
    expect(ui.getByRole("button", { name: "Remove first.png" })).toBeInTheDocument();
    expect(ui.getByRole("button", { name: "Remove second.png" })).toBeInTheDocument();
  });

});
