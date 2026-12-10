import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("./tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpRefreshModels: vi.fn(),
}));

import { acpRefreshModels, type AcpModelCatalog } from "@/lib/acp";
import { agent, deferred } from "./tests/ui-fixtures";
import { pickerAgents, useAcpModelCatalog, useAcpModelLists, useAcpModelRefresh } from "./acp-picker-data";

afterAll(restore);

let client: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client }, children);
}

function catalog(agentId: string, extra: Partial<AcpModelCatalog> = {}): AcpModelCatalog {
  return { agentId, models: [{ modelId: "opus", name: "Opus" }], options: [], checkedAt: 1, error: null, ...extra };
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(acpRefreshModels).mockReset();
});

describe("refreshing an agent's model list from the picker", () => {
  it("asks once per agent while the picker stays open, without forcing", async () => {
    vi.mocked(acpRefreshModels).mockImplementation(async (agentId) => catalog(agentId));
    const { result, rerender, unmount } = renderHook(({ agentId }) => useAcpModelRefresh(agentId), {
      wrapper,
      initialProps: { agentId: "claude" as string | null },
    });
    await waitFor(() => expect(acpRefreshModels).toHaveBeenCalledExactlyOnceWith("claude", false));
    rerender({ agentId: null });
    rerender({ agentId: "codex" });
    rerender({ agentId: "claude" });
    await waitFor(() => expect(acpRefreshModels).toHaveBeenCalledTimes(2));
    expect(acpRefreshModels).toHaveBeenLastCalledWith("codex", false);
    expect(result.current).toBeNull();
    unmount();

    renderHook(() => useAcpModelRefresh("claude"), { wrapper });
    await waitFor(() => expect(acpRefreshModels).toHaveBeenCalledTimes(3));
  });

  it("offers Retry after a failure, forces the check and ignores clicks while one runs", async () => {
    vi.mocked(acpRefreshModels).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useAcpModelRefresh("claude"), { wrapper });
    await waitFor(() => expect(result.current?.label).toBe("Retry"));
    expect(result.current).toMatchObject({ disabled: false, testId: "ai-model-list-retry-claude" });

    const retried = deferred<AcpModelCatalog>();
    vi.mocked(acpRefreshModels).mockReturnValueOnce(retried.promise);
    const retry = result.current;
    act(() => {
      retry?.run();
      retry?.run();
    });
    await waitFor(() => expect(result.current).toBeNull());
    act(() => retry?.run());
    expect(acpRefreshModels).toHaveBeenCalledTimes(2);
    expect(acpRefreshModels).toHaveBeenLastCalledWith("claude", true);
    vi.mocked(acpRefreshModels).mockRejectedValueOnce(new Error("still offline"));
    await act(async () => retried.reject(new Error("still offline")));
    await waitFor(() => expect(result.current?.label).toBe("Retry"));
  });

  it("keeps Retry turned off while a stale list is checked again", async () => {
    vi.mocked(acpRefreshModels).mockResolvedValueOnce(catalog("claude", { error: "The agent did not answer." }));
    const { result } = renderHook(() => useAcpModelRefresh("claude"), { wrapper });
    await waitFor(() => expect(result.current?.disabled).toBe(false));
    const again = deferred<AcpModelCatalog>();
    vi.mocked(acpRefreshModels).mockReturnValueOnce(again.promise);
    act(() => result.current?.run());
    await waitFor(() => expect(result.current?.disabled).toBe(true));
    await act(async () => again.resolve(catalog("claude")));
    await waitFor(() => expect(result.current).toBeNull());
  });

  it("offers Retry when the agent answered with a stale list and an error", async () => {
    vi.mocked(acpRefreshModels).mockResolvedValue(catalog("claude", { error: "The agent did not answer." }));
    const { result } = renderHook(() => useAcpModelRefresh("claude"), { wrapper });
    await waitFor(() => expect(result.current?.label).toBe("Retry"));
  });

  it("asks nothing without an agent", () => {
    const { result } = renderHook(() => useAcpModelRefresh(null), { wrapper });
    expect(result.current).toBeNull();
    expect(acpRefreshModels).not.toHaveBeenCalled();
  });
});

describe("reading the model lists the picker fetched", () => {
  it("watches each agent's list without fetching it", async () => {
    const { result } = renderHook(() => ({ lists: useAcpModelLists(["claude", "codex"]), one: useAcpModelCatalog("codex") }), { wrapper });
    expect(result.current.lists.get("claude")).toEqual({ catalog: undefined, checking: false, failed: false });
    act(() => client.setQueryData(["acp", "models", "codex"], catalog("codex")));
    await waitFor(() => expect(result.current.lists.get("codex")?.catalog?.agentId).toBe("codex"));
    expect(result.current.one?.agentId).toBe("codex");
    expect(acpRefreshModels).not.toHaveBeenCalled();
  });

  it("keeps the same empty result with no agents", () => {
    const { result, rerender } = renderHook(() => useAcpModelLists([]), { wrapper });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
    expect(first.size).toBe(0);
  });
});

describe("the agents the picker lists", () => {
  const ids = (list: ReturnType<typeof pickerAgents>) => list.map((entry) => entry.definition.id);
  const catalogAgents = ["a", "b", "c", "d"].map((id) => agent(id, { definition: { ...agent().definition, id } }));

  it("keeps the catalog order without preferences", () => {
    expect(ids(pickerAgents(catalogAgents, null, null))).toEqual(["a", "b", "c", "d"]);
  });

  it("orders by the saved order, then the catalog's, and hides what the person hid", () => {
    const preferences = { experimentalV2: false, experimentalProviders: false, inactivityMinutes: 30, hiddenAgents: ["b", "c"], agentOrder: ["d", "c", "a"] };
    expect(ids(pickerAgents(catalogAgents, preferences, null))).toEqual(["d", "a"]);
    expect(ids(pickerAgents(catalogAgents, preferences, "c"))).toEqual(["d", "c", "a"]);
  });
});
