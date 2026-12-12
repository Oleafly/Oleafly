// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  acpCatalog: vi.fn(),
  acpDelegatedPermission: vi.fn(),
  onAcpEvent: vi.fn(),
  onAcpResync: vi.fn(),
  onAcpSession: vi.fn(async () => () => {}),
  onAcpBufferRequest: vi.fn(async () => () => {}),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn(), errorUnique: vi.fn(), success: vi.fn() } }));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { acpCatalog, acpDelegatedPermission, onAcpEvent, onAcpResync, type AcpPermission } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import type { SubagentEntry } from "@/store/chats";
import { agent, initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { delegatedAcpSessions, useDelegatedApprovals } from "./use-delegated-approvals";

const CHILD_SESSION = "acp-child-1";
const PARENT_SESSION = "thread-agent-7";
const row = enAi.approvalRow;

function permission(overrides: Partial<AcpPermission> = {}): AcpPermission {
  return {
    id: "request-1",
    sessionId: CHILD_SESSION,
    turnId: "turn-1",
    title: "Read the linked evidence?",
    toolCallId: "tool-1",
    kind: "read",
    options: [
      { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
      { optionId: "reject-once", name: "Decline", kind: "reject_once" },
    ],
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

const subagents: SubagentEntry[] = [
  { id: "agent-1", label: "Evidence", state: "permission", runtime: "built-in" },
  {
    id: "agent-2",
    label: "Sources",
    state: "permission",
    detail: "Waiting for permission: Read the linked evidence?",
    runtime: "acp",
    sessionId: CHILD_SESSION,
    agentId: "claude",
  },
];

beforeAll(async () => {
  await initTestI18n();
});

beforeEach(() => {
  vi.mocked(acpCatalog).mockReset().mockResolvedValue([
    agent("claude", { definition: { ...agent().definition, id: "claude", name: "Claude Code" } }),
  ]);
  vi.mocked(toast.error).mockReset();
  vi.mocked(acpDelegatedPermission).mockReset().mockResolvedValue(undefined);
  vi.mocked(onAcpEvent).mockReset().mockResolvedValue(() => {});
  vi.mocked(onAcpResync).mockReset().mockResolvedValue(() => {});
  useAcpSessionsStore.setState({
    catalog: [],
    sessions: {},
    events: {},
    permissions: {},
    activeByProject: {},
    composers: {},
  });
});

afterEach(cleanup);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("delegatedAcpSessions", () => {
  it("keeps only the ACP children that reported a session", () => {
    expect(delegatedAcpSessions(subagents)).toEqual([{ sessionId: CHILD_SESSION, agentId: "claude" }]);
    expect(delegatedAcpSessions(undefined)).toEqual([]);
  });
});

describe("useDelegatedApprovals", () => {
  const parented = (parentSessionId: string | null, projectId: string | null = "paper") =>
    renderHook(
      (props: { parentSessionId: string | null; projectId: string | null }) => useDelegatedApprovals({ ...props, subagents }),
      { wrapper, initialProps: { parentSessionId, projectId } },
    );

  it("gives one request per pending child request, titled by its kind and the child's agent", async () => {
    const hook = parented(PARENT_SESSION);
    await waitFor(() => expect(onAcpEvent).toHaveBeenCalled());
    expect(hook.result.current).toEqual([]);

    act(() => {
      useAcpSessionsStore.setState({
        permissions: {
          [CHILD_SESSION]: [permission(), permission({ id: "request-2", title: "Run the analysis?", kind: "execute" })],
          "acp-unrelated": [permission({ id: "elsewhere" })],
        },
      });
    });

    await waitFor(() => expect(hook.result.current[0]?.agentName).toBe("Claude Code"));
    expect(hook.result.current.map((view) => [view.id, view.title, view.summary])).toEqual([
      [`${CHILD_SESSION}:request-1`, `${row.kind.read} · Claude Code`, "Read the linked evidence?"],
      [`${CHILD_SESSION}:request-2`, `${row.kind.command} · Claude Code`, "Run the analysis?"],
    ]);
  });

  it("answers through the parent session and shows a failed answer on its strip instead of a toast", async () => {
    vi.mocked(acpDelegatedPermission).mockRejectedValueOnce(new Error("This permission request belongs to another conversation."));
    useAcpSessionsStore.setState({ permissions: { [CHILD_SESSION]: [permission()] } });
    const hook = parented(PARENT_SESSION);
    await waitFor(() => expect(hook.result.current).toHaveLength(1));

    await act(async () => {
      await hook.result.current[0].onChoose("option:reject-once");
    });
    expect(acpDelegatedPermission).toHaveBeenCalledExactlyOnceWith("paper", CHILD_SESSION, PARENT_SESSION, "request-1", "reject-once");
    expect(hook.result.current[0].error).toBe("This permission request belongs to another conversation.");
    expect(toast.error).not.toHaveBeenCalled();

    await act(async () => {
      await hook.result.current[0].onChoose("cancel");
    });
    expect(acpDelegatedPermission).toHaveBeenLastCalledWith("paper", CHILD_SESSION, PARENT_SESSION, "request-1", null);
    expect(hook.result.current[0]).not.toHaveProperty("error");
  });

  it("gives nothing without a parent session or a project, and names an unknown agent by its id", async () => {
    useAcpSessionsStore.setState({ permissions: { [CHILD_SESSION]: [permission()] } });
    vi.mocked(acpCatalog).mockResolvedValue([]);
    const hook = parented(null);
    await waitFor(() => expect(onAcpEvent).toHaveBeenCalled());
    expect(hook.result.current).toEqual([]);

    hook.rerender({ parentSessionId: PARENT_SESSION, projectId: null });
    expect(hook.result.current).toEqual([]);

    hook.rerender({ parentSessionId: PARENT_SESSION, projectId: "paper" });
    await waitFor(() => expect(vi.mocked(acpCatalog)).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current[0]?.title).toBe(`${row.kind.read} · claude`));
  });

  it("lets go of the agent events when it goes away before they finish attaching", async () => {
    const stopEvents = vi.fn();
    vi.mocked(onAcpEvent).mockResolvedValue(stopEvents);

    parented(PARENT_SESSION).unmount();

    await waitFor(() => expect(stopEvents).toHaveBeenCalledOnce());
  });

  it("still lists pending requests when the agent events cannot be attached", async () => {
    vi.mocked(onAcpEvent).mockRejectedValue(new Error("The event bridge is closed."));
    useAcpSessionsStore.setState({ permissions: { [CHILD_SESSION]: [permission()] } });

    const hook = parented(PARENT_SESSION);

    await waitFor(() => expect(onAcpEvent).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current.map((view) => view.summary)).toEqual(["Read the linked evidence?"]));
  });

  it("does not listen for agent events while no delegated agent ran", () => {
    const hook = renderHook(
      () => useDelegatedApprovals({ projectId: "paper", parentSessionId: PARENT_SESSION, subagents: [subagents[0]] }),
      { wrapper },
    );
    expect(hook.result.current).toEqual([]);
    expect(onAcpEvent).not.toHaveBeenCalled();
    expect(acpCatalog).not.toHaveBeenCalled();
  });
});
