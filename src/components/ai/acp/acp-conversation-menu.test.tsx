import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});

const mocks = vi.hoisted(() => ({ usage: null as null | { current?: { onRefreshPlan?: () => void; refreshing?: boolean } } }));

vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpDisconnect: vi.fn(), acpEvents: vi.fn(), acpFork: vi.fn(), acpLogout: vi.fn(), acpRefreshPlanUsage: vi.fn(),
  acpSessionDelete: vi.fn(), acpSessionPage: vi.fn(), acpSnapshot: vi.fn(), acpCatalog: vi.fn(),
}));
vi.mock("./AgentLogo", () => ({ AgentLogo: () => null }));
vi.mock("@/components/usage/UsageReport", () => ({
  UsageReportDialog: (props: typeof mocks.usage) => {
    mocks.usage = props;
    return null;
  },
}));

import { QueryClientProvider } from "@tanstack/react-query";
import type { AssistantHeaderModel } from "@/components/ai/assistant-contracts";
import { selectActiveAgentTab, useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import {
  acpCatalog, acpDisconnect, acpEvents, acpFork, acpLogout, acpRefreshPlanUsage, acpSessionDelete, acpSessionPage,
  acpSnapshot, type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import { createAppQueryClient } from "@/lib/query";
import { acpComposerId, useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import { deferred, session } from "./tests/ui-fixtures";
import { useAcpHeader, type AcpHeader, type AcpHeaderInput } from "./acp-conversation-menu";

let shown: AcpHeader | null = null;
const onError = vi.fn();
const NOTE = "paper#note-n1";

function Harness(input: Readonly<Partial<AcpHeaderInput>>) {
  const header = useAcpHeader({
    projectId: "paper",
    slot: "paper",
    workspace: true,
    session: undefined,
    agentName: "Codex",
    importAgent: undefined,
    project: { id: "paper", name: "Thesis" },
    busy: false,
    running: false,
    canStart: true,
    perform: (action) => void action().catch((error: unknown) => onError(String(error))),
    onNewConversation: () => {},
    onError,
    ...input,
  });
  shown = header;
  return (
    <>
      {header.dialogs}
      {header.header.host}
    </>
  );
}

async function mount(input: Readonly<Partial<AcpHeaderInput>> = {}) {
  render(
    <QueryClientProvider client={createAppQueryClient()}>
      <Harness {...input} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mocks.usage).not.toBeNull());
}

function header(): AssistantHeaderModel {
  if (!shown) throw new Error("The header has not rendered.");
  return shown.header;
}

function choose(id: string) {
  const item = header().menu.find((entry) => entry.id === id);
  if (!item) throw new Error(`No ${id} in the conversation menu.`);
  act(() => item.onSelect());
}

function opened(value: AcpSession) {
  useAcpSessionsStore.setState({ sessions: { [value.id]: value }, activeByProject: { paper: value.id } });
  return value;
}

beforeEach(() => {
  vi.resetAllMocks();
  shown = null;
  mocks.usage = null;
  useAcpSessionsStore.setState({
    catalog: [], sessions: {}, events: {}, permissions: {}, elicitations: {}, activeByProject: {}, composers: {},
    queues: {}, sending: {}, errors: {}, sessionErrors: {}, starting: {},
  });
  useComposerDrafts.setState({ drafts: {} });
  vi.mocked(acpEvents).mockResolvedValue({ events: [], hasMore: false });
  vi.mocked(acpDisconnect).mockResolvedValue();
  vi.mocked(acpCatalog).mockResolvedValue([]);
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("the CLI conversation menu", () => {
  it("forks the conversation and opens the fork", async () => {
    const own = opened(session("s", { capabilities: { ...session().capabilities, fork: true } }));
    const forked = session("fork", { title: "Fork of s", forkedFrom: "s" });
    vi.mocked(acpFork).mockResolvedValue({ session: forked, permissions: [] });
    vi.mocked(acpSnapshot).mockResolvedValue({ session: forked, permissions: [] });
    await mount({ session: own });

    choose("fork");

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("fork"));
    expect(acpFork).toHaveBeenCalledExactlyOnceWith("paper", "s");
    expect(useAcpSessionsStore.getState().sessions.fork).toMatchObject({ forkedFrom: "s" });
  });

  it("asks before signing out, names the account, and leaves the agent signed in when cancelled", async () => {
    const own = opened(session("s", {
      capabilities: { ...session().capabilities, logout: true },
      usage: { auth: { kind: "account", label: "Claude Max" } },
    }));
    vi.mocked(acpLogout).mockResolvedValue({ session: session("s", { status: "auth_required", lastSequence: 1 }), permissions: [] });
    await mount({ session: own });

    choose("sign-out");
    let dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Sign out of Codex?")).toBeInTheDocument();
    expect(within(dialog).getByText("Signed in with Claude Max")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel/ }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(acpLogout).not.toHaveBeenCalled();

    choose("sign-out");
    dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.s.status).toBe("auth_required"));
    expect(acpLogout).toHaveBeenCalledExactlyOnceWith("paper", "s");
  });

  it("deletes the conversation only after the user confirms", async () => {
    const own = opened(session("s", { capabilities: { ...session().capabilities, delete: true } }));
    vi.mocked(acpSessionDelete).mockResolvedValue({ agentDeleted: false, agentError: null });
    await mount({ session: own });

    choose("delete");
    let dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel/ }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(acpSessionDelete).not.toHaveBeenCalled();

    choose("delete");
    dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("checkbox", { name: "Also delete it from Codex" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.s).toBeUndefined());
    expect(acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "s", false);
  });

  it("refreshes plan usage from the usage report and reports a failed refresh", async () => {
    const own = opened(session("s", { availableCommands: [{ name: "usage", description: "Show usage", hint: null }] }));
    const refreshed = session("s", { lastSequence: 2, usage: { planMarkdown: "Weekly: 40%" } });
    const pending = deferred<AcpSnapshot>();
    vi.mocked(acpRefreshPlanUsage).mockReturnValueOnce(pending.promise).mockRejectedValueOnce("The agent has no usage command.");
    await mount({ session: own });
    expect(mocks.usage?.current?.onRefreshPlan).toBeTypeOf("function");

    act(() => mocks.usage?.current?.onRefreshPlan?.());
    expect(acpRefreshPlanUsage).toHaveBeenCalledExactlyOnceWith("paper", "s");
    expect(mocks.usage?.current?.refreshing).toBe(true);
    await act(async () => pending.resolve({ session: refreshed, permissions: [] }));
    await waitFor(() => expect(mocks.usage?.current?.refreshing).toBe(false));
    expect(useAcpSessionsStore.getState().sessions.s.usage?.planMarkdown).toBe("Weekly: 40%");

    act(() => mocks.usage?.current?.onRefreshPlan?.());
    await waitFor(() => expect(onError).toHaveBeenLastCalledWith("The agent has no usage command."));
  });

  it("offers no plan refresh to an agent without a usage or status command", async () => {
    await mount({ session: opened(session("s")) });
    expect(mocks.usage?.current?.onRefreshPlan).toBeUndefined();
  });
});

describe("saved conversations", () => {
  it("brings back the open conversation and its draft after another agent was picked", async () => {
    opened(session("s"));
    useAcpSessionsStore.setState({ composers: { paper: { agentId: "other" } } });
    useComposerDrafts.getState().setText(acpComposerId("paper", "other"), "Keep this");
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("s")], hasMore: false });
    await mount();

    act(() => shown?.openHistory());
    fireEvent.click(await screen.findByRole("button", { name: "Conversation s" }));

    expect(useAcpSessionsStore.getState().composers.paper?.agentId).toBe("fixture");
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "fixture", "s")]?.text).toBe("Keep this");
    expect(useComposerDrafts.getState().drafts[acpComposerId("paper", "other")]).toBeUndefined();
    expect(acpDisconnect).not.toHaveBeenCalled();
  });

  it("counts and lists only a linked note's own conversations in its History", async () => {
    useAcpSessionsStore.setState({
      sessions: {
        workspace: session("workspace"),
        mine: session("mine", { surface: NOTE }),
        older: session("older", { surface: NOTE }),
        sibling: session("sibling", { surface: "paper#note-n2" }),
        task: session("task", { taskId: "t1" }),
      },
      activeByProject: { paper: "workspace", [NOTE]: "mine" },
    });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("mine", { surface: NOTE }), session("older", { surface: NOTE })], hasMore: false });
    await mount({ slot: NOTE, workspace: false, session: useAcpSessionsStore.getState().sessions.mine });

    expect(shown?.chatCount).toBe(2);
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
    act(() => shown?.openHistory());
    const dialog = await screen.findByTestId("history-dialog");
    await waitFor(() => expect(within(dialog).getAllByTestId("history-row")).toHaveLength(2));
    expect(acpSessionPage).toHaveBeenCalledWith("paper", { surface: NOTE, limit: 1 });
    expect(acpSessionPage).toHaveBeenLastCalledWith("paper", expect.objectContaining({ surface: NOTE, limit: 50 }));
  });

  it("finds a linked note's saved conversation that the project's list left out", async () => {
    useAcpSessionsStore.setState({ sessions: { workspace: session("workspace") }, activeByProject: { paper: "workspace" } });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("older", { surface: NOTE })], hasMore: false });
    await mount({ slot: NOTE, workspace: false });
    await waitFor(() => expect(shown?.chatCount).toBe(1));
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
    expect(acpSessionPage).toHaveBeenCalledExactlyOnceWith("paper", { surface: NOTE, limit: 1 });
  });

  it("finds the project's own saved conversation behind newer note-owned ones", async () => {
    useAcpSessionsStore.setState({ sessions: { noted: session("noted", { surface: NOTE }) } });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("own")], hasMore: false });
    await mount();
    await waitFor(() => expect(shown?.chatCount).toBe(1));
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
    expect(acpSessionPage).toHaveBeenCalledExactlyOnceWith("paper", { surface: "paper", limit: 1 });
  });

  it("keeps History after deleting the newest conversation while older ones remain", async () => {
    const own = opened(session("s", { capabilities: { ...session().capabilities, delete: true } }));
    vi.mocked(acpSessionDelete).mockResolvedValue({ agentDeleted: false, agentError: null });
    await mount({ session: own });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("older")], hasMore: false });

    choose("delete");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(useAcpSessionsStore.getState().sessions.s).toBeUndefined());
    expect(useAcpSessionsStore.getState().sessions.older).toBeDefined();
    expect(shown?.chatCount).toBe(1);
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
  });

  it("opens a conversation from a linked note's History in that note", async () => {
    const mine = session("mine", { surface: NOTE });
    const older = session("older", { surface: NOTE });
    useAcpSessionsStore.setState({
      sessions: { workspace: session("workspace"), mine, older },
      activeByProject: { paper: "workspace", [NOTE]: "mine" },
    });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [mine, older], hasMore: false });
    vi.mocked(acpSnapshot).mockResolvedValue({ session: older, permissions: [] });
    await mount({ slot: NOTE, workspace: false, session: mine });

    act(() => shown?.openHistory());
    fireEvent.click(await screen.findByRole("button", { name: "Conversation older" }));

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[NOTE]).toBe("older"));
    expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("workspace");
    expect(acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "mine");
  });

  it("keeps a fork made in a linked note in that note", async () => {
    const own = session("s", { surface: NOTE, capabilities: { ...session().capabilities, fork: true } });
    useAcpSessionsStore.setState({ sessions: { s: own, workspace: session("workspace") }, activeByProject: { paper: "workspace", [NOTE]: "s" } });
    const forked = session("fork", { surface: NOTE, forkedFrom: "s" });
    vi.mocked(acpFork).mockResolvedValue({ session: forked, permissions: [] });
    vi.mocked(acpSnapshot).mockResolvedValue({ session: forked, permissions: [] });
    await mount({ slot: NOTE, workspace: false, session: own });
    expect(shown?.chatCount).toBe(1);

    choose("fork");

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[NOTE]).toBe("fork"));
    expect(useAcpSessionsStore.getState().activeByProject.paper).toBe("workspace");
    expect(acpFork).toHaveBeenCalledExactlyOnceWith("paper", "s");
    expect(shown?.chatCount).toBe(2);
  });

  it("counts and lists only the project's own conversations in the workspace, leaving note-owned ones out", async () => {
    useAcpSessionsStore.setState({
      sessions: {
        one: session("one"),
        two: session("two"),
        task: session("task", { taskId: "t1" }),
        noted: session("noted", { surface: NOTE }),
      },
    });
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("one"), session("two")], hasMore: false });
    await mount();
    expect(shown?.chatCount).toBe(2);
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
    act(() => shown?.openHistory());
    await screen.findByTestId("history-dialog");
    await waitFor(() =>
      expect(acpSessionPage).toHaveBeenLastCalledWith("paper", expect.objectContaining({ surface: "paper", limit: 50 })),
    );
  });

  it("disables History for a linked note with no conversations of its own", async () => {
    useAcpSessionsStore.setState({ sessions: { workspace: session("workspace") }, activeByProject: { paper: "workspace" } });
    await mount({ slot: NOTE, workspace: false });
    expect(shown?.chatCount).toBe(0);
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(true);
  });

  it("keeps the project's History open to its built-in chats before any CLI conversation", async () => {
    await mount();
    expect(shown?.chatCount).toBe(0);
    expect(header().actions.find((action) => action.id === "history")?.disabled).toBe(false);
  });

  it("opens a conversation from an agent tab's History through the tabs", async () => {
    const slot = "paper#tab-t1";
    vi.mocked(acpSessionPage).mockResolvedValue({ sessions: [session("older")], hasMore: false });
    await mount({ slot });

    act(() => shown?.openHistory());
    fireEvent.click(await screen.findByRole("button", { name: "Conversation older" }));

    expect(selectActiveAgentTab("paper")(useAgentTabs.getState()).conversation).toEqual({
      kind: "acp", sessionId: "older", agentId: "fixture",
    });
    expect(acpSessionPage).toHaveBeenLastCalledWith("paper", expect.objectContaining({ surface: "paper", limit: 50 }));
    expect(acpDisconnect).not.toHaveBeenCalled();
    expect(useAcpSessionsStore.getState().activeByProject[slot]).toBeUndefined();
  });
});
