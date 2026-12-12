import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSession } from "@/lib/acp";

const mocks = vi.hoisted(() => ({
  acpCancel: vi.fn(),
  acpCancelStart: vi.fn(),
  acpSessionDelete: vi.fn(),
  acpDisconnect: vi.fn(),
  acpStart: vi.fn(),
  acpSnapshot: vi.fn(),
  acpEvents: vi.fn(),
  acpSessions: vi.fn(),
  acpSessionPage: vi.fn(),
  acpSteer: vi.fn(),
  acpPrompt: vi.fn(),
}));

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  ...mocks,
}));
vi.mock("@/lib/external-file-changes", () => ({
  refreshOpenFilesFromDisk: vi.fn(),
  flushOpenFilesToDisk: vi.fn(async () => {}),
}));
vi.mock("@/components/ai/acp/acp-attachments", () => ({
  toPromptInput: vi.fn(async (draft: { text: string }) => ({ text: draft.text, images: [], files: [], selections: [], skillId: null })),
  promptErrorMessage: vi.fn(() => null),
}));

import { draftAttachmentRefs, useComposerDrafts } from "./composer-drafts";
import { acpComposerId, acpSlot, acpSlotProject, acpSlotSurface, useAcpSessionsStore } from "./acp-sessions";

const SLOT = acpSlot("paper", "note-note-1");

function session(id: string, status: AcpSession["status"] = "ready"): AcpSession {
  return {
    id,
    projectId: "paper",
    projectPath: "/paper",
    agentId: "agent",
    agentVersion: null,
    nativeSessionId: id,
    parentSessionId: null,
    taskId: null,
    title: id,
    status,
    createdAt: 1,
    updatedAt: 1,
    turnId: null,
    lastSequence: 0,
    error: null,
    authMethods: [],
    capabilities: {
      loadSession: true,
      resume: false,
      image: false,
      audio: false,
      embeddedContext: false,
      additionalDirectories: false,
      mcpHttp: true,
      steering: true,
    },
    controls: { modelId: null, modelConfigId: null, models: [] },
  } as AcpSession;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.acpEvents.mockResolvedValue({ events: [], hasMore: false });
  mocks.acpCancel.mockResolvedValue(undefined);
  mocks.acpCancelStart.mockResolvedValue(true);
  mocks.acpDisconnect.mockResolvedValue(undefined);
  mocks.acpSessionDelete.mockResolvedValue({ agentDeleted: false, agentError: null });
  useAcpSessionsStore.setState({
    sessions: {},
    activeByProject: {},
    events: {},
    queues: {},
    sending: {},
    composers: {},
    errors: {},
    sessionErrors: {},
    starting: {},
  });
  useComposerDrafts.setState({ drafts: {} });
});

describe("ACP slots", () => {
  it("names a slot after its project and an owner, and reads the project back", () => {
    expect(SLOT).toBe("paper#note-note-1");
    expect(acpSlot("paper")).toBe("paper");
    expect(acpSlotProject(SLOT)).toBe("paper");
    expect(acpSlotProject("paper")).toBe("paper");
  });

  it("starts a note session in the project folder, owned by the note, without replacing the workspace's session", async () => {
    useAcpSessionsStore.setState({ sessions: { work: session("work") }, activeByProject: { paper: "work" } });
    mocks.acpStart.mockResolvedValue({ session: session("note-session"), permissions: [] });
    await useAcpSessionsStore.getState().start(SLOT, "agent");
    expect(mocks.acpStart).toHaveBeenCalledExactlyOnceWith("paper", "agent", SLOT, SLOT);
    expect(mocks.acpDisconnect).not.toHaveBeenCalled();
    expect(mocks.acpEvents).toHaveBeenCalledWith("paper", "note-session", 0);
    expect(useAcpSessionsStore.getState().activeByProject).toEqual({ paper: "work", [SLOT]: "note-session" });
    expect(useAcpSessionsStore.getState().starting[SLOT]).toBe(false);
  });

  it("starts the project's own session with no surface", async () => {
    mocks.acpStart.mockResolvedValue({ session: session("work"), permissions: [] });
    await useAcpSessionsStore.getState().start("paper", "agent");
    expect(mocks.acpStart).toHaveBeenCalledExactlyOnceWith("paper", "agent");
  });

  it("keeps a note's slot as its surface and files an agent tab's sessions under the project", async () => {
    const tab = acpSlot("paper", "tab-t1");
    expect(acpSlotSurface(SLOT)).toBe(SLOT);
    expect(acpSlotSurface(tab)).toBe("paper");
    expect(acpSlotSurface("paper")).toBe("paper");
    expect(acpSlotSurface("note-1")).toBe("note-1");

    mocks.acpStart.mockResolvedValue({ session: session("tab-session"), permissions: [] });
    await useAcpSessionsStore.getState().start(tab, "agent");
    expect(mocks.acpStart).toHaveBeenCalledExactlyOnceWith("paper", "agent", undefined, tab);
    expect(useAcpSessionsStore.getState().activeByProject[tab]).toBe("tab-session");

    mocks.acpSessionPage.mockResolvedValue({ sessions: [], hasMore: false });
    await useAcpSessionsStore.getState().loadSaved(tab);
    expect(mocks.acpSessionPage).toHaveBeenLastCalledWith("paper", { surface: "paper", limit: 1 });
  });

  it("loads a slot's newest saved conversation by its surface, keeping a fresher copy it already has", async () => {
    const older = { ...session("older"), surface: SLOT };
    const open = { ...session("open"), surface: SLOT, lastSequence: 9 };
    useAcpSessionsStore.setState({ sessions: { open } });
    mocks.acpSessionPage.mockResolvedValue({ sessions: [older, { ...open, lastSequence: 4 }], hasMore: false });
    await useAcpSessionsStore.getState().loadSaved(SLOT);
    expect(mocks.acpSessionPage).toHaveBeenCalledExactlyOnceWith("paper", { surface: SLOT, limit: 1 });
    expect(useAcpSessionsStore.getState().sessions).toEqual({ open, older });
    await useAcpSessionsStore.getState().loadSaved("paper");
    expect(mocks.acpSessionPage).toHaveBeenLastCalledWith("paper", { surface: "paper", limit: 1 });
  });

  it("opens, loads, pages and resyncs a slot through its project", async () => {
    mocks.acpSnapshot.mockResolvedValue({ session: session("s"), permissions: [] });
    mocks.acpSessions.mockResolvedValue([session("s")]);
    await useAcpSessionsStore.getState().open(SLOT, "s");
    await useAcpSessionsStore.getState().loadProject(SLOT);
    await useAcpSessionsStore.getState().resync(SLOT, "s");
    useAcpSessionsStore.setState({ events: { s: [{ sessionId: "s", projectId: "paper", agentId: "a", modelId: null, taskId: null, turnId: null, sequence: 400, timestamp: 1, kind: "x", data: {} }] } });
    await useAcpSessionsStore.getState().loadEarlier(SLOT, "s");
    expect(mocks.acpSnapshot).toHaveBeenCalledWith("paper", "s");
    expect(mocks.acpSessions).toHaveBeenCalledWith("paper");
    expect(mocks.acpEvents).toHaveBeenLastCalledWith("paper", "s", 99, 300);
    expect(useAcpSessionsStore.getState().activeByProject[SLOT]).toBe("s");
  });

  it("clears the error of every slot showing a session once a prompt lands", async () => {
    useAcpSessionsStore.setState({
      sessions: { s: session("s") },
      activeByProject: { [SLOT]: "s", paper: "other" },
      errors: { [SLOT]: "Failed", paper: "Kept" },
    });
    mocks.acpPrompt.mockResolvedValue({ session: session("s"), permissions: [] });
    const sent = await useAcpSessionsStore
      .getState()
      .sendPrompt(SLOT, "s", { text: "Hi", attachments: [], mentions: [], selections: [], skill: null });
    expect(sent).toBe(true);
    expect(mocks.acpPrompt).toHaveBeenCalledWith("paper", "s", expect.objectContaining({ text: "Hi" }));
    expect(useAcpSessionsStore.getState().errors).toEqual({ [SLOT]: null, paper: "Kept" });
  });

  it("forgets a session in whichever slot shows it", () => {
    useAcpSessionsStore.setState({
      sessions: { s: session("s") },
      activeByProject: { [SLOT]: "s", paper: "other" },
    });
    useAcpSessionsStore.getState().forgetSession("paper", "s");
    expect(useAcpSessionsStore.getState().activeByProject).toEqual({ [SLOT]: null, paper: "other" });
  });

  it("steers through the project", async () => {
    useAcpSessionsStore.setState({
      sessions: { s: session("s", "running") },
      queues: { s: [{ id: "q", text: "Also check run 3", attachments: [], mentions: [], selections: [], skill: null }] },
    });
    mocks.acpSteer.mockResolvedValue("injected");
    await useAcpSessionsStore.getState().steerQueued(SLOT, "s", "q");
    expect(mocks.acpSteer).toHaveBeenCalledWith("paper", "s", "Also check run 3");
  });

  it("releases only the slot's idle session when a note closes", async () => {
    useAcpSessionsStore.setState({
      sessions: { s: session("s"), busy: session("busy", "running"), work: session("work") },
      activeByProject: { [SLOT]: "s", "paper#note-note-2": "busy", paper: "work" },
    });
    mocks.acpDisconnect.mockResolvedValue(undefined);
    await useAcpSessionsStore.getState().releaseSlot(SLOT);
    await useAcpSessionsStore.getState().releaseSlot("paper#note-note-2");
    await useAcpSessionsStore.getState().releaseSlot("nobody");
    expect(mocks.acpDisconnect).toHaveBeenCalledTimes(1);
    expect(mocks.acpDisconnect).toHaveBeenCalledWith("paper", "s");
  });

  it("keeps a slot draft's attachments when its project collects garbage", () => {
    useComposerDrafts.getState().addAttachments(acpComposerId(SLOT, "agent"), [
      { id: "a", name: "plot.png", mime: "image/png", size: 1, status: "ready", kind: "image", scope: "paper", sha256: "sha-slot" },
    ]);
    useComposerDrafts.getState().addAttachments("paperx:acp:agent", [
      { id: "b", name: "x.png", mime: "image/png", size: 1, status: "ready", kind: "image", scope: "paperx", sha256: "sha-other" },
    ]);
    const refs = draftAttachmentRefs("paper");
    expect(refs).toContain("sha-slot");
    expect(refs).not.toContain("sha-other");
  });
});

const DRAFT = { text: "Hello", attachments: [], mentions: [], selections: [], skill: null };
const store = () => useAcpSessionsStore.getState();

function heldStart() {
  const settle: { finish: (id: string) => void; fail: (error: unknown) => void } = { finish: () => {}, fail: () => {} };
  mocks.acpStart.mockImplementationOnce(
    () =>
      new Promise((resolve, reject) => {
        settle.finish = (id) => resolve({ session: session(id), permissions: [] });
        settle.fail = reject;
      }),
  );
  return settle;
}

describe("closing a tab's slot", () => {
  const TAB = acpSlot("paper", "tab-t1");
  it("cancels a start under way, and sends nothing to an agent that starts anyway", async () => {
    const start = heldStart();
    const started = store().startWithPrompt(TAB, "agent", DRAFT);
    await vi.waitFor(() => expect(mocks.acpStart).toHaveBeenCalled());

    await store().closeSlot(TAB);
    expect(mocks.acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper", TAB);
    start.finish("late");
    await started;

    expect(mocks.acpPrompt).not.toHaveBeenCalled();
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "late", false);
    expect(store().activeByProject[TAB] ?? null).toBeNull();
    expect(store().sessions.late).toBeUndefined();
    expect(store().queues.late).toBeUndefined();
  });

  it("disconnects an agent that started too late and could not be removed, and swallows the cancelled start", async () => {
    const start = heldStart();
    const started = store().start(TAB, "agent");
    await vi.waitFor(() => expect(mocks.acpStart).toHaveBeenCalled());
    mocks.acpCancelStart.mockRejectedValueOnce(new Error("The runtime is closing."));
    mocks.acpSessionDelete.mockRejectedValueOnce(new Error("busy"));
    await store().closeSlot(TAB);
    start.finish("late");
    await started;
    expect(mocks.acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "late");

    const next = heldStart();
    const other = store().start(acpSlot("paper", "tab-t2"), "agent");
    await vi.waitFor(() => expect(mocks.acpStart).toHaveBeenCalledTimes(2));
    await store().closeSlot(acpSlot("paper", "tab-t2"));
    next.fail(new Error("The start was cancelled."));
    await expect(other).resolves.toBeUndefined();
  });

  it("starts no agent for a start that was still waiting its turn, and leaves the slot's next start alone", async () => {
    const first = heldStart();
    const starting = store().start(TAB, "agent");
    await vi.waitFor(() => expect(mocks.acpStart).toHaveBeenCalledTimes(1));
    const waiting = store().startWithPrompt(TAB, "other", DRAFT);

    await store().closeSlot(TAB);
    mocks.acpStart.mockResolvedValueOnce({ session: session("next"), permissions: [] });
    const again = store().start(TAB, "agent");
    await again;
    expect(store().activeByProject[TAB]).toBe("next");

    first.finish("late");
    await Promise.all([starting, waiting]);
    expect(mocks.acpStart).toHaveBeenCalledTimes(2);
    expect(store().activeByProject[TAB]).toBe("next");
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
  });

  it("stops and disconnects whatever the slot shows, and never sends what was still queued", async () => {
    for (const status of ["running", "connecting", "ready"] as const) {
      mocks.acpCancel.mockClear();
      mocks.acpDisconnect.mockClear();
      useAcpSessionsStore.setState({ sessions: { s: session("s", status) }, activeByProject: { [TAB]: "s" }, queues: {}, sending: {} });
      store().enqueue("s", DRAFT);

      await store().closeSlot(TAB);

      expect(mocks.acpCancel).toHaveBeenCalledTimes(status === "running" ? 1 : 0);
      expect(mocks.acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "s");
      expect(store().activeByProject[TAB]).toBeNull();
      store().setSnapshot({ session: { ...session("s"), lastSequence: 5 }, permissions: [] });
      await store().dispatchQueued("paper", "s");
      expect(store().queues.s).toEqual([expect.objectContaining({ text: "Hello", failed: true })]);
    }
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
  });

  it("leaves a conversation that another tab took over in the meantime connected", async () => {
    const other = acpSlot("paper", "tab-t2");
    useAcpSessionsStore.setState({ sessions: { s: session("s", "running") }, activeByProject: { [TAB]: "s" } });
    mocks.acpCancel.mockImplementationOnce(async () => {
      store().setActive(other, "s");
    });

    await store().closeSlot(TAB);

    expect(mocks.acpDisconnect).not.toHaveBeenCalled();
    expect(store().activeByProject).toEqual({ [TAB]: null, [other]: "s" });
  });
});

describe("leaving while an agent starts", () => {
  const TAB = acpSlot("paper", "tab-t1");

  async function starting(slot: string, start: () => Promise<void>) {
    const held = heldStart();
    const started = start();
    await vi.waitFor(() => expect(store().starting[slot]).toBe(true));
    return { held, started };
  }

  it("disconnects the agent once it has started, for a closed note and for a project that was left", async () => {
    const note = await starting(SLOT, () => store().start(SLOT, "agent"));
    const noteReleased = store().releaseSlot(SLOT, () => true);
    note.held.finish("n");
    await Promise.all([note.started, noteReleased]);
    expect(mocks.acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "n");

    const tab = await starting(TAB, () => store().start(TAB, "agent"));
    const projectReleased = store().releaseProject("paper", () => true);
    await store().releaseProject("other", () => true);
    tab.held.finish("t");
    await Promise.all([tab.started, projectReleased]);
    expect(mocks.acpDisconnect).toHaveBeenLastCalledWith("paper", "t");
  });

  it("keeps the agent when the note or project is open again, and when a message goes to it", async () => {
    const back = await starting(SLOT, () => store().start(SLOT, "agent"));
    const released = store().releaseSlot(SLOT, () => false);
    back.held.finish("n");
    await Promise.all([back.started, released]);

    mocks.acpPrompt.mockReturnValue(new Promise(() => {}));
    const asked = await starting(TAB, () => store().startWithPrompt(TAB, "agent", DRAFT));
    const left = store().releaseProject("paper", () => true);
    asked.held.finish("t");
    await left;
    expect(mocks.acpDisconnect.mock.calls.map(([, id]) => id)).not.toContain("t");
  });
});
