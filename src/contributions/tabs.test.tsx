// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { railTabLabel, registry, type AppContext } from "@oleafly/registry";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { PreloadableComponent } from "@/lib/preloadable";
import { useGitStatusStore } from "@/store/git-status";
import { useMcpActivityStore } from "@/store/mcp-activity";
import { registerRailTabs } from "./tabs";

const ctx: AppContext = { projectId: null, projectKind: null, theme: "light" };

const labelOf = (id: string) => {
  const tab = registry.railTabs.find((entry) => entry.id === id);
  return tab ? railTabLabel(tab, ctx) : undefined;
};

function tabOf(id: string) {
  const tab = registry.railTabs.find((entry) => entry.id === id);
  if (!tab) throw new Error(`the ${id} tab was not registered`);
  return tab;
}

describe("rail tab labels", () => {
  afterEach(() => {
    registry.railTabs.length = 0;
  });

  it("uses clear navigation tooltips", () => {
    registry.railTabs.length = 0;
    registerRailTabs();

    expect(labelOf("files")).toBe(enShell.rail.files);
    expect(labelOf("search")).toBe(enShell.rail.search);
    expect(labelOf("source")).toBe(enShell.rail.sourceControl);
    expect(labelOf("preflight")).toBe(enShell.rail.preflight);
    expect(labelOf("refs")).toBe(enShell.rail.references);
    expect(labelOf("research")).toBe(enShell.rail.research);
    expect(labelOf("mcp")).toBe(enShell.rail.mcp);
  });

  it("puts live collaboration left of research tasks", () => {
    registry.railTabs.length = 0;
    registerRailTabs();
    const ids = registry.railTabs.map((tab) => tab.id);

    expect(ids.indexOf("collab")).toBeLessThan(ids.indexOf("research"));
  });
});

describe("rail tab badges and panels", () => {
  afterEach(() => {
    registry.railTabs.length = 0;
    useGitStatusStore.setState({ count: 0 });
    useMcpActivityStore.setState({ unread: 0 });
  });

  it("counts the changed files on Source control and the unread MCP activity", () => {
    registerRailTabs();
    const useSourceBadge = tabOf("source").useBadge;
    const useMcpBadge = tabOf("mcp").useBadge;
    const source = renderHook(() => useSourceBadge?.());
    const mcp = renderHook(() => useMcpBadge?.());
    expect(source.result.current).toBe(0);
    expect(mcp.result.current).toBe(0);

    act(() => {
      useGitStatusStore.setState({ count: 3 });
      useMcpActivityStore.setState({ unread: 2 });
    });

    expect(source.result.current).toBe(3);
    expect(mcp.result.current).toBe(2);
  });

  it("shows MCP activity only while MCP is on", () => {
    registerRailTabs();
    const when = tabOf("mcp").when;
    expect(when?.({ ...ctx, mcpEnabled: true })).toBe(true);
    expect(when?.({ ...ctx, mcpEnabled: false })).toBe(false);
  });

  it("loads the References and Research panels ahead of their first open", async () => {
    registerRailTabs();
    for (const id of ["refs", "research"]) {
      const panel = tabOf(id).panel as PreloadableComponent<object>;
      await panel.preload();
      expect(panel.loaded()).toBe(true);
    }
  }, 30_000);
});
