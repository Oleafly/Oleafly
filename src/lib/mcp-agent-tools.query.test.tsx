// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { mcpAgentToolsList, type McpAgentServer } from "@/lib/tauri";
import { notifyMcpAgentToolsChanged, useMcpAgentTools } from "./mcp-agent-tools";

vi.mock("@/lib/tauri", () => ({
  mcpAgentToolsList: vi.fn(),
  mcpAgentToolAuthorize: vi.fn(),
  mcpAgentToolCall: vi.fn(),
}));

describe("useMcpAgentTools", () => {
  it("lists the servers' tools, lists them again when they change, and stops listening once gone", async () => {
    const papers: McpAgentServer = { name: "Papers", tools: [] };
    const code: McpAgentServer = { name: "Code", tools: [] };
    vi.mocked(mcpAgentToolsList).mockResolvedValueOnce([papers]).mockResolvedValueOnce([papers, code]);
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(() => useMcpAgentTools(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([papers]));

    act(() => notifyMcpAgentToolsChanged());
    await waitFor(() => expect(result.current.data).toEqual([papers, code]));

    unmount();
    notifyMcpAgentToolsChanged();
    expect(mcpAgentToolsList).toHaveBeenCalledTimes(2);
    client.clear();
  });
});
