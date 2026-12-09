import { beforeAll, describe, expect, it, vi } from "vitest";
import { Maximize2 } from "lucide-react";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import { initTestI18n, session } from "./tests/ui-fixtures";
import { acpHeaderModel, type AcpHeaderContext } from "./acp-header";

beforeAll(async () => {
  await initTestI18n();
});

function context(overrides: Partial<AcpHeaderContext> = {}): AcpHeaderContext {
  return {
    session: session("saved", { title: "Claim audit", capabilities: { ...session().capabilities, fork: true, logout: true } }),
    agentName: "Research CLI",
    canStart: true,
    hasHistory: true,
    onNewConversation: vi.fn(),
    onOpenHistory: vi.fn(),
    onRename: vi.fn(),
    onFork: vi.fn(),
    onExport: vi.fn(),
    onSignOut: vi.fn(),
    onDelete: vi.fn(),
    onUsageReport: vi.fn(),
    onMcpServers: vi.fn(),
    onAgentSetup: vi.fn(),
    ...overrides,
  };
}

const FLOAT: HeaderAction = { id: "float", label: "Float the assistant", icon: Maximize2, onSelect: vi.fn(), testId: "ai-chat-float" };

describe("the CLI conversation header", () => {
  it("shows the conversation title and its menu", () => {
    const ctx = context();
    const header = acpHeaderModel(ctx);
    expect(header).toMatchObject({
      title: "Claim audit",
      untitledLabel: "Untitled conversation",
      onRename: ctx.onRename,
      testId: "acp-assistant-header",
    });
    expect(header.menu.map((item) => [item.id, item.label, item.disabled ?? false, item.testId])).toEqual([
      ["fork", "Fork conversation", false, "acp-fork"],
      ["export", "Export conversation…", false, "acp-export-conversation"],
      ["sign-out", "Sign out of Research CLI", false, "acp-sign-out"],
      ["delete", "Delete", false, "acp-delete-conversation"],
    ]);
    const remove = header.menu.at(-1);
    expect(remove).toMatchObject({ destructive: true, separatorBefore: true });
    expect(header.menu.slice(0, -1).some((item) => item.destructive || item.separatorBefore)).toBe(false);
    expect(header.menu.some((item) => item.reason)).toBe(false);
  });

  it("calls the conversation's actions from the menu", () => {
    const ctx = context();
    for (const item of acpHeaderModel(ctx).menu) item.onSelect();
    for (const handler of [ctx.onFork, ctx.onExport, ctx.onSignOut, ctx.onDelete]) {
      expect(handler).toHaveBeenCalledOnce();
    }
  });

  it("lists New conversation and History first and the rest after them", () => {
    const ctx = context({ float: FLOAT });
    const { actions } = acpHeaderModel(ctx);
    expect(actions.map((action) => [action.id, action.label, action.testId])).toEqual([
      ["new-conversation", "New conversation", "acp-new-conversation"],
      ["history", "Chat history", "acp-history-picker"],
      ["float", "Float the assistant", "ai-chat-float"],
      ["usage-report", "Usage report", "acp-usage-report"],
      ["mcp-servers", "Assistant MCP settings", "acp-mcp-servers"],
      ["agent-setup", "Agent setup", "acp-agent-setup"],
    ]);
    expect(actions.slice(0, 2).every((action) => !action.disabled)).toBe(true);
    for (const action of actions) action.onSelect();
    for (const handler of [ctx.onNewConversation, ctx.onOpenHistory, ctx.onUsageReport, ctx.onMcpServers, ctx.onAgentSetup]) {
      expect(handler).toHaveBeenCalledOnce();
    }
    expect(acpHeaderModel(context({ float: null })).actions.map((action) => action.id)).not.toContain("float");
  });

  it("puts the start commit, protocol preview and remote host in the title's tooltip", () => {
    const remote = acpHeaderModel(context({
      session: session("saved", {
        startRevision: "0123456789abcdef",
        startDirty: true,
        capabilities: { ...session().capabilities, protocol: 2 },
        remote: { host: "lab.example.org", folder: "/srv/paper" },
      }),
    }));
    expect(remote.titleTooltip).toBe(
      "Started at 0123456 with uncommitted changes · Protocol preview · Hermes runs on lab.example.org over SSH. Its changes stay on that machine.",
    );
    expect(acpHeaderModel(context({ session: session("saved", { startRevision: "abcdef0123" }) })).titleTooltip)
      .toBe("Started at abcdef0");
    expect(acpHeaderModel(context({ session: session() }))).not.toHaveProperty("titleTooltip");
  });

  it("says why Fork and Delete wait while the agent works", () => {
    const header = acpHeaderModel(context({
      session: session("saved", { status: "running", capabilities: { ...session().capabilities, fork: true, logout: true } }),
    }));
    const byId = Object.fromEntries(header.menu.map((item) => [item.id, item]));
    expect(byId.fork).toMatchObject({ disabled: true, reason: "Wait for the agent to finish before you fork." });
    expect(byId["sign-out"]).toMatchObject({ disabled: true });
    expect(byId.delete).toMatchObject({ disabled: true, reason: "Stop the agent before you delete this conversation." });
    expect(byId.export.disabled).toBe(false);
    expect(header.actions.slice(0, 2).every((action) => action.disabled)).toBe(true);
  });

  it("says when the agent cannot fork, and leaves Sign out out when the agent has none", () => {
    const header = acpHeaderModel(context({ session: session() }));
    expect(header.menu.find((item) => item.id === "fork")).toMatchObject({
      disabled: true,
      reason: "This agent cannot fork conversations.",
    });
    expect(header.menu.map((item) => item.id)).not.toContain("sign-out");
  });

  it("locks the menu and the bar while an action runs or nothing can start", () => {
    const header = acpHeaderModel(context({ busy: true }));
    expect(header.menu.every((item) => item.disabled)).toBe(true);
    const idle = acpHeaderModel(context({ canStart: false, hasHistory: false }));
    expect(idle.actions.slice(0, 2).map((action) => action.disabled)).toEqual([true, true]);
  });

  it("shows an untitled conversation and no menu before a conversation exists", () => {
    expect(acpHeaderModel(context({ session: session("saved", { title: "  " }) })).title).toBeNull();
    const empty = acpHeaderModel(context({ session: null }));
    expect(empty).toMatchObject({ title: null, menu: [] });
    expect(empty).not.toHaveProperty("onRename");
    expect(empty.actions.map((action) => action.id)).toContain("new-conversation");
  });

  it("offers nothing to rename or delete in a delegated conversation", () => {
    const header = acpHeaderModel(context({
      session: session("child", { parentSessionId: "chat-1", title: "Delegated", startRevision: "abcdef0123" }),
    }));
    expect(header).toMatchObject({ title: "Delegated", menu: [] });
    expect(header).not.toHaveProperty("onRename");
    expect(header).not.toHaveProperty("titleTooltip");
  });
});
