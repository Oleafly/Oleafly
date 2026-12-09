import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});

vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCancelStart: vi.fn(),
}));
vi.mock("./AgentLogo", () => ({ AgentLogo: ({ agentId }: { agentId: string }) => <span data-testid={`logo-${agentId}`} /> }));

import { acpCancelStart, type AcpSession } from "@/lib/acp";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { acpComposerId, useAcpSessionsStore, type AcpQueuedPrompt } from "@/store/acp-sessions";
import { draftText, useComposerDrafts } from "@/store/composer-drafts";
import { AcpSessionStatus, AcpStartingRow, acpStatusShown, useAcpQueueViews } from "./acp-panel-sections";
import { deferred, session } from "./tests/ui-fixtures";

function queued(id: string, overrides: Partial<AcpQueuedPrompt> = {}): AcpQueuedPrompt {
  return { id, text: `Prompt ${id}`, attachments: [], mentions: [], selections: [], skill: null, ...overrides };
}

const store = {
  steerQueued: vi.fn(async () => {}),
  retryQueued: vi.fn(async () => {}),
  removeQueued: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  useAcpSessionsStore.setState({ composers: {}, ...store });
  useComposerDrafts.setState({ drafts: {} });
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
afterAll(restore);

describe("the starting row", () => {
  it("names the agent that is starting and offers Cancel only while the start can be cancelled", () => {
    const ui = render(<AcpStartingRow projectId="paper" slot="paper" agentId="codex" agentName="Codex" cancellable={false} onError={vi.fn()} />);
    expect(screen.getByTestId("acp-connecting")).toHaveTextContent("Starting Codex");
    expect(screen.getByTestId("logo-codex")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();

    ui.rerender(<AcpStartingRow projectId="paper" slot="paper" agentId={null} agentName="the agent" cancellable onError={vi.fn()} />);
    expect(screen.queryByTestId("logo-codex")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  });

  it("cancels the start once, and says why when it cannot", async () => {
    const cancelled = deferred<boolean>();
    vi.mocked(acpCancelStart).mockReturnValueOnce(cancelled.promise).mockRejectedValueOnce(new Error("The agent already started."));
    const onError = vi.fn();
    render(<AcpStartingRow projectId="paper" slot="paper" agentId="codex" agentName="Codex" cancellable onError={onError} />);
    const cancel = screen.getByRole("button", { name: "Cancel" });

    fireEvent.click(cancel);
    expect(cancel).toBeDisabled();
    expect(acpCancelStart).toHaveBeenCalledWith("paper");
    await act(async () => cancelled.resolve(true));
    expect(cancel).toBeEnabled();
    expect(onError).not.toHaveBeenCalled();

    fireEvent.click(cancel);
    await waitFor(() => expect(onError).toHaveBeenCalledWith("The agent already started."));
    expect(cancel).toBeEnabled();
  });

  it("cancels only the start of its own slot", () => {
    vi.mocked(acpCancelStart).mockResolvedValueOnce(true);
    render(<AcpStartingRow projectId="paper" slot="paper#tab-a" agentId="codex" agentName="Codex" cancellable onError={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper", "paper#tab-a");
  });
});

describe("the session status line", () => {
  const ended = (overrides: Partial<AcpSession> = {}) => session("saved", { status: "disconnected", ...overrides });

  it("shows only for a conversation that ended or will not stop", () => {
    expect(acpStatusShown(undefined, true)).toBe(false);
    expect(acpStatusShown(session("saved", { status: "ready" }), false)).toBe(false);
    expect(acpStatusShown(session("saved", { status: "cancelling" }), true)).toBe(true);
    for (const status of ["disconnected", "cancelled", "failed"] as const) {
      expect(acpStatusShown(session("saved", { status }), false)).toBe(true);
    }
  });

  it("offers Disconnect for a stop that hangs, and reconnecting for a conversation the agent can resume", () => {
    const onReconnect = vi.fn();
    const onDisconnect = vi.fn();
    const ui = render(
      <AcpSessionStatus session={ended({ status: "cancelling" })} stuck agentName="Codex" busy={false} onReconnect={onReconnect} onDisconnect={onDisconnect} />,
    );
    expect(screen.getByTestId("acp-stop-stuck")).toHaveTextContent("Codex hasn't stopped yet");
    fireEvent.click(screen.getByTestId("acp-stop-disconnect"));
    expect(onDisconnect).toHaveBeenCalledOnce();

    ui.rerender(<AcpSessionStatus session={ended()} stuck={false} agentName="Codex" busy onReconnect={onReconnect} onDisconnect={onDisconnect} />);
    expect(screen.getByTestId("acp-reconnect-action")).toHaveTextContent(enAi.acp.reconnect);
    expect(screen.getByTestId("acp-reconnect-action")).toBeDisabled();

    ui.rerender(
      <AcpSessionStatus
        session={ended({ nativeSessionId: null, capabilities: { ...session().capabilities, loadSession: false } })}
        stuck={false}
        agentName="Codex"
        busy={false}
        onReconnect={onReconnect}
        onDisconnect={onDisconnect}
      />,
    );
    fireEvent.click(screen.getByTestId("acp-reconnect-action"));
    expect(onReconnect).toHaveBeenCalledOnce();
  });

  it("says why a conversation cannot be reconnected", () => {
    const cannotResume = { ...session().capabilities, loadSession: false, resume: false };
    const status = (value: AcpSession) => (
      <AcpSessionStatus session={value} stuck={false} agentName="Codex" busy={false} onReconnect={vi.fn()} onDisconnect={vi.fn()} />
    );
    const ui = render(status(ended({ capabilities: cannotResume })));
    expect(screen.getByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.noResume);
    expect(screen.queryByRole("button")).toBeNull();

    ui.rerender(status(ended({ capabilities: { ...cannotResume, resume: true }, taskId: "task-1" })));
    expect(screen.getByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.resumeTask);

    ui.rerender(status(ended({ parentSessionId: "parent" })));
    expect(screen.getByTestId("acp-no-resume")).toHaveTextContent(enAi.acp.delegatedConversation);
  });
});

describe("the queued prompt views", () => {
  const running = session("saved", { status: "running", capabilities: { ...session().capabilities, steering: true } });

  function views(queue: readonly AcpQueuedPrompt[], shown: AcpSession | undefined, focus = vi.fn()) {
    return renderHook(() => useAcpQueueViews("paper", queue, shown, "fixture", focus)).result.current;
  }

  it("lists nothing without a conversation", () => {
    expect(views([queued("q1")], undefined)).toEqual([]);
  });

  it("sends a queued prompt into the running turn, or removes it", () => {
    const [first] = views([queued("q1")], running);
    act(() => first.sendNow?.run());
    expect(store.steerQueued).toHaveBeenCalledWith("paper", "saved", "q1");

    act(() => first.remove.run());
    expect(store.removeQueued).toHaveBeenCalledWith("saved", "q1");
  });

  it("sends a failed prompt again, or puts it back in the composer to edit", () => {
    const focus = vi.fn();
    useComposerDrafts.getState().setText(acpComposerId("paper", "fixture", "saved"), "Half typed");
    const [failed] = views([queued("q1", { failed: true, text: "Check the proofs" })], running, focus);

    act(() => failed.retry?.run());
    expect(store.retryQueued).toHaveBeenCalledWith("paper", "saved", "q1");

    act(() => failed.edit?.run());
    expect(store.removeQueued).toHaveBeenCalledWith("saved", "q1");
    expect(draftText(acpComposerId("paper", "fixture", "saved"))).toBe("Check the proofs\n\nHalf typed");
    expect(focus).toHaveBeenCalledOnce();
  });
});
