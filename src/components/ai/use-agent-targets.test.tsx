import { afterAll, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const { restore } = await vi.hoisted(async () => {
  vi.resetModules();
  const { initTestI18n, installUiDom } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
  return installUiDom();
});
vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpCatalog: vi.fn(),
}));

import { acpCatalog } from "@/lib/acp";
import { agent } from "@/components/ai/acp/tests/ui-fixtures";
import { useAcpCatalog, useAgentTargets } from "./use-agent-targets";

afterAll(restore);

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function sharedWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("delegation targets", () => {
  it("offers only CLI agents that can start a conversation", async () => {
    vi.mocked(acpCatalog).mockResolvedValue([
      agent("ready"),
      agent("pi", {
        installed: true, cliRequired: true,
        cli: { command: "pi", displayName: "Pi", path: null, version: null, signInCommand: "pi" },
      }),
      agent("bridge", { installed: false }),
    ]);
    const { result } = renderHook(() => useAgentTargets("paper", []), { wrapper });
    await waitFor(() => expect(result.current.map((target) => target.id)).toEqual(["ready"]));
  });

  it("reads the catalog once for delegation targets and the agent picker, and again when it changes", async () => {
    vi.mocked(acpCatalog).mockReset().mockResolvedValue([agent("ready")]);
    const { result } = renderHook(() => ({ targets: useAgentTargets("paper", []), catalog: useAcpCatalog(true) }), {
      wrapper: sharedWrapper(),
    });
    await waitFor(() => expect(result.current.catalog.data).toHaveLength(1));
    expect(result.current.targets.map((target) => target.id)).toEqual(["ready"]);
    expect(acpCatalog).toHaveBeenCalledOnce();
    expect(acpCatalog).toHaveBeenCalledWith(false);

    act(() => window.dispatchEvent(new Event("oleafly:acp-catalog-changed")));
    await waitFor(() => expect(vi.mocked(acpCatalog).mock.calls.length).toBeGreaterThan(1));
  });

  it("reads the catalog again after a change that landed while no picker was open", async () => {
    vi.mocked(acpCatalog).mockReset().mockResolvedValue([agent("ready")]);
    const shared = sharedWrapper();
    const first = renderHook(() => useAcpCatalog(true), { wrapper: shared });
    await waitFor(() => expect(first.result.current.data).toHaveLength(1));
    first.unmount();

    vi.mocked(acpCatalog).mockResolvedValue([agent("ready"), agent("added")]);
    act(() => window.dispatchEvent(new Event("oleafly:acp-catalog-changed")));
    const again = renderHook(() => useAcpCatalog(true), { wrapper: shared });

    await waitFor(() => expect(again.result.current.data).toHaveLength(2));
  });

  it("reads the catalog again when it changes while the first read is still running", async () => {
    let finishFirst: (value: ReturnType<typeof agent>[]) => void = () => {};
    vi.mocked(acpCatalog)
      .mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValue([agent("ready"), agent("added")]);
    const { result } = renderHook(() => useAcpCatalog(true), { wrapper: sharedWrapper() });
    await waitFor(() => expect(acpCatalog).toHaveBeenCalledOnce());

    act(() => window.dispatchEvent(new Event("oleafly:acp-catalog-changed")));
    await act(async () => finishFirst([agent("ready")]));

    await waitFor(() => expect(result.current.data).toHaveLength(2));
  });

  it("does not read the catalog while no project is open", () => {
    vi.mocked(acpCatalog).mockReset().mockResolvedValue([]);
    renderHook(() => useAgentTargets(null, []), { wrapper });
    expect(acpCatalog).not.toHaveBeenCalled();
  });

  it("offers every built-in model that is not blocked, named by its label or its id", () => {
    vi.mocked(acpCatalog).mockReset().mockResolvedValue([]);
    const groups = [{
      id: "my provider",
      name: "My Provider",
      models: [
        { id: "sol/large", name: "Sol Large" },
        { id: "terra" },
        { id: "banned", name: "Banned", trust: "blocked" },
      ],
    }];
    const { result } = renderHook(() => useAgentTargets(null, groups), { wrapper });
    expect(result.current).toEqual([
      {
        id: "api:my%20provider:sol%2Flarge", label: "Sol Large", detail: "My Provider · Oleafly agent",
        runtime: "built-in", providerId: "my provider", modelId: "sol/large",
      },
      {
        id: "api:my%20provider:terra", label: "terra", detail: "My Provider · Oleafly agent",
        runtime: "built-in", providerId: "my provider", modelId: "terra",
      },
    ]);
  });
});
