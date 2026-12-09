import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  acpSessionExport: vi.fn(),
  acpEvents: vi.fn(),
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: vi.fn() }));
vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  writeBytesFile: vi.fn(),
}));

import { acpEvents, acpSessionExport } from "@/lib/acp";
import { pickSavePath } from "@/lib/native-file-dialog";
import { writeBytesFile } from "@/lib/tauri";
import { formatDateTime } from "@/lib/intl";
import { claudeOptions, event, geminiControls, initTestI18n, session } from "./tests/ui-fixtures";
import { conversationMarkdown, exportConversation } from "./export-conversation";

beforeAll(async () => {
  await initTestI18n();
});
beforeEach(() => {
  vi.resetAllMocks();
});

const started = Date.UTC(2026, 8, 20, 9, 30);
const updated = Date.UTC(2026, 8, 20, 10, 5);

function transcript() {
  return [
    event(1, "user_message", { text: "Audit the claims", skill: { id: "oleafly-verify-claims", name: "Verify claims" } }),
    event(2, "agent_thought_chunk", { content: { type: "text", text: "private reasoning" } }),
    event(3, "tool_call", {
      toolCallId: "edit",
      title: "Edit main.tex",
      status: "completed",
      content: [{ type: "diff", path: "main.tex", oldText: "a", newText: "b" }],
    }),
    event(4, "agent_message_chunk", { content: { type: "text", text: "I wrote research/claims.md." } }),
    event(5, "turn_changes", {
      turnId: "turn",
      snapshotId: "snap",
      files: [
        { index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 1, added: 3, removed: 1, alsoEditedHere: false, build: false },
        { index: 1, path: "research/claims.md", change: "added", beforeSize: null, afterSize: 9, added: 9, removed: 0, alsoEditedHere: false, build: false },
        { index: 2, path: "main.aux", change: "modified", beforeSize: 1, afterSize: 1, added: null, removed: null, alsoEditedHere: false, build: true },
      ],
      moreFiles: 2,
      skipped: [],
      overlapped: false,
      unavailable: null,
    }),
    event(6, "turn_complete", { stopReason: "end_turn" }),
  ];
}

describe("conversationMarkdown", () => {
  it("writes a readable header with the project name, agent, model, start commit and dates", () => {
    const markdown = conversationMarkdown({
      session: session("saved", {
        projectPath: "/Users/someone/Papers/thesis",
        title: "Claim audit",
        createdAt: started,
        updatedAt: updated,
        startRevision: "0123456789abcdef",
        startDirty: true,
      }),
      events: transcript(),
      projectName: "Thesis",
      agentName: "Research CLI",
    });
    expect(markdown.startsWith("# Claim audit\n\n")).toBe(true);
    expect(markdown).toContain("- Project: Thesis\n");
    expect(markdown).toContain("- Agent: Research CLI 1.2.3\n");
    expect(markdown).toContain("- Model: First model\n");
    expect(markdown).toContain("- Started at commit: 0123456 with uncommitted changes\n");
    expect(markdown).toContain(`- Started: ${formatDateTime(started)}\n`);
    expect(markdown).toContain(`- Last updated: ${formatDateTime(updated)}\n`);
    expect(markdown).not.toContain("/Users/someone");
  });

  it("lists turns, skills, tools and each turn's changed files without the agent's private reasoning", () => {
    const markdown = conversationMarkdown({
      session: session("saved", { title: "", startRevision: "abcdef0123", startDirty: false }),
      events: transcript(),
      projectName: "Thesis",
      agentName: "Research CLI",
    });
    expect(markdown.startsWith("# Conversation\n")).toBe(true);
    expect(markdown).toContain("- Started at commit: abcdef0\n");
    expect(markdown).toContain("## You\n\nAudit the claims\n\n_Skill: Verify claims_\n");
    expect(markdown).toContain("## Research CLI\n");
    expect(markdown).toContain("- Tool: Edit main.tex\n  - main.tex\n");
    expect(markdown).toContain("I wrote research/claims.md.");
    expect(markdown).toContain(
      "**Changed files**\n\n- main.tex (Modified, +3 -1)\n- research/claims.md (Added, +9 -0)\n- main.aux (Modified)\n- and 2 more files\n",
    );
    expect(markdown).not.toContain("private reasoning");
    expect(markdown.match(/## Research CLI/g)).toHaveLength(1);
  });

  it("says when the agent chose the model", () => {
    const markdown = conversationMarkdown({
      session: session("saved", { controls: { modelId: null, modelConfigId: null, models: [] } }),
      events: [],
      projectName: null,
      agentName: "Pi",
    });
    expect(markdown).toContain("- Model: Chosen by the agent\n");
    expect(markdown).not.toContain("- Project:");
    expect(markdown).not.toContain("Started at commit");
  });
});

describe("exportConversation", () => {
  const target = session("saved", { title: "Claim audit: part 2/3" });

  it("offers Markdown first and writes it from every stored event", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("/tmp/out.md");
    vi.mocked(acpEvents).mockResolvedValue({ events: transcript(), hasMore: false });
    await expect(exportConversation({ projectId: "paper", session: target, projectName: "Thesis", agentName: "Research CLI" })).resolves.toBe(true);
    expect(pickSavePath).toHaveBeenCalledWith({
      defaultPath: "Claim audit part 2 3.md",
      filters: [{ name: "Markdown", extensions: ["md"] }, { name: "JSON", extensions: ["json"] }],
    });
    expect(acpEvents).toHaveBeenCalledOnce();
    expect(acpEvents).toHaveBeenCalledWith("paper", "saved", 0, 500);
    const [path, base64] = vi.mocked(writeBytesFile).mock.calls[0];
    expect(path).toBe("/tmp/out.md");
    const text = new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
    expect(text).toContain("- Tool: Edit main.tex");
    expect(text).toContain("+3 -1");
    expect(acpSessionExport).not.toHaveBeenCalled();
  });

  it("lets the backend write JSON when the file name ends in .json", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("/tmp/Out.JSON");
    await exportConversation({ projectId: "paper", session: target, projectName: "Thesis", agentName: "Research CLI" });
    expect(acpSessionExport).toHaveBeenCalledWith("paper", "saved", "/tmp/Out.JSON");
    expect(acpEvents).not.toHaveBeenCalled();
    expect(writeBytesFile).not.toHaveBeenCalled();
  });

  it("reads a long transcript a page at a time and writes the same Markdown as one pass", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("/tmp/long.md");
    const all = transcript();
    const pages = [all.slice(0, 3), all.slice(3, 5), all.slice(5)];
    vi.mocked(acpEvents).mockImplementation(async (_project, _session, after = 0) => {
      const index = after === 0 ? 0 : after === 3 ? 1 : 2;
      return { events: pages[index], hasMore: index < pages.length - 1 };
    });

    await exportConversation({ projectId: "paper", session: target, projectName: "Thesis", agentName: "Research CLI" });

    expect(vi.mocked(acpEvents).mock.calls.map((call) => call.slice(2))).toEqual([[0, 500], [3, 500], [5, 500]]);
    const text = new TextDecoder().decode(Uint8Array.from(atob(vi.mocked(writeBytesFile).mock.calls[0][1]), (char) => char.charCodeAt(0)));
    const expected = conversationMarkdown({ session: target, events: all, projectName: "Thesis", agentName: "Research CLI" });
    expect(text).toBe(expected);
  });

  it("writes only the header for a conversation with no events", async () => {
    vi.mocked(pickSavePath).mockResolvedValue("/tmp/empty.md");
    vi.mocked(acpEvents).mockResolvedValue({ events: [], hasMore: false });

    await exportConversation({ projectId: "paper", session: target, projectName: null, agentName: "Pi" });

    const text = new TextDecoder().decode(Uint8Array.from(atob(vi.mocked(writeBytesFile).mock.calls[0][1]), (char) => char.charCodeAt(0)));
    expect(text.startsWith("# Claim audit: part 2/3\n")).toBe(true);
    expect(text).not.toContain("## You");
  });

  it("does nothing when the save dialog is cancelled", async () => {
    vi.mocked(pickSavePath).mockResolvedValue(null);
    await expect(exportConversation({ projectId: "paper", session: target, projectName: null, agentName: "Pi" })).resolves.toBe(false);
    expect(acpSessionExport).not.toHaveBeenCalled();
    expect(writeBytesFile).not.toHaveBeenCalled();
  });
});

describe("conversationMarkdown edge cases", () => {
  it("names a model missing from the list by its id, and an agent without a version", () => {
    const markdown = conversationMarkdown({
      session: session("saved", { agentVersion: null, controls: { modelId: "house-model", modelConfigId: null, models: [] } }),
      events: [],
      projectName: null,
      agentName: "Pi",
    });

    expect(markdown).toContain("- Agent: Pi\n");
    expect(markdown).toContain("- Model: house-model\n");
  });

  it("keeps tools without diffs and skips a turn that changed nothing", () => {
    const markdown = conversationMarkdown({
      session: session(),
      events: [
        event(1, "user_message", { text: "Tidy up" }),
        event(2, "tool_call", { toolCallId: "read", title: "Read notes", status: "completed" }),
        event(3, "turn_changes", {
          turnId: "turn", snapshotId: null, files: [], moreFiles: 0, skipped: [], overlapped: false, unavailable: null,
        }),
        event(4, "turn_complete", { stopReason: "end_turn" }),
      ],
      projectName: "Thesis",
      agentName: "Research CLI",
    });

    expect(markdown).toContain("- Tool: Read notes\n");
    expect(markdown).not.toContain("- Tool: Read notes\n  -");
    expect(markdown).not.toContain("Changed files");
  });

  it("writes a turn's plan, commentary, tools and answer in the order they happened", () => {
    const markdown = conversationMarkdown({
      session: session(),
      events: [
        event(1, "user_message", { text: "Fix the intro" }),
        event(2, "plan", { entries: [{ content: "Read the intro", status: "completed" }, { content: "Rewrite it", status: "pending" }] }),
        event(3, "agent_message_chunk", { content: { type: "text", text: "Reading the intro first." } }),
        event(4, "tool_call", { toolCallId: "read", title: "Read intro.tex", status: "completed" }),
        event(5, "agent_message_chunk", { content: { type: "text", text: "The intro is fixed." } }),
        event(6, "tool_call", { toolCallId: "save", title: "Save notes", status: "completed" }),
        event(7, "turn_complete", { stopReason: "end_turn" }),
      ],
      projectName: null,
      agentName: "Research CLI",
    });

    expect(markdown).toContain([
      "## Research CLI",
      "",
      "- [x] Read the intro",
      "- [ ] Rewrite it",
      "",
      "Reading the intro first.",
      "",
      "- Tool: Read intro.tex",
      "",
      "The intro is fixed.",
      "",
      "- Tool: Save notes",
      "",
    ].join("\n"));
  });

  it("keeps the agent's diagnostics and stop reasons after its answer", () => {
    const markdown = conversationMarkdown({
      session: session(),
      events: [
        event(1, "user_message", { text: "Build it" }),
        event(2, "agent_message_chunk", { content: { type: "text", text: "Half of the build ran." } }),
        event(3, "diagnostics", { stderr: "latexmk: missing file refs.bib\nsecond line" }),
        event(4, "turn_complete", { stopReason: "max_tokens" }),
      ],
      projectName: null,
      agentName: "Research CLI",
    });

    expect(markdown).toContain([
      "Half of the build ran.",
      "",
      "> The agent reported: latexmk: missing file refs.bib",
      "> second line",
      "",
      "> The agent reached its output limit and stopped.",
      "",
    ].join("\n"));
  });

  it("writes a deleted file with only its removed lines counted", () => {
    const markdown = conversationMarkdown({
      session: session(),
      events: [
        event(1, "user_message", { text: "Remove the old draft" }),
        event(2, "agent_message_chunk", { content: { type: "text", text: "Removed." } }),
        event(3, "turn_changes", {
          turnId: "turn", snapshotId: "snap",
          files: [{ index: 0, path: "old.tex", change: "deleted", beforeSize: 4, afterSize: null, added: null, removed: 12, alsoEditedHere: false, build: false }],
          moreFiles: 0, skipped: [], overlapped: false, unavailable: null,
        }),
        event(4, "turn_complete", { stopReason: "end_turn" }),
      ],
      projectName: "Thesis",
      agentName: "Research CLI",
    });

    expect(markdown).toContain("**Changed files**\n\n- old.tex (Deleted, +0 -12)\n");
    expect(markdown).not.toContain("more files");
  });
});

describe("exportConversation file names", () => {
  it("falls back to the untitled name when the title is only punctuation", async () => {
    vi.mocked(pickSavePath).mockResolvedValue(null);

    await exportConversation({ projectId: "paper", session: session("saved", { title: "///" }), projectName: null, agentName: "Pi" });

    expect(vi.mocked(pickSavePath).mock.calls[0][0]).toMatchObject({ defaultPath: "Conversation.md" });
  });
});

describe("conversationMarkdown header details", () => {
  const base = (overrides: Parameters<typeof session>[1]) => conversationMarkdown({
    session: session("saved", { title: "Claim audit", createdAt: started, updatedAt: updated, ...overrides }),
    events: [],
    projectName: null,
    agentName: "Claude Code",
  });

  it("adds mode, effort, approval mode and commits to the Markdown header", () => {
    const markdown = base({
      controls: { models: [], modelId: "opus", modelConfigId: null, options: claudeOptions() },
      permissionProfile: "approve-for-me",
      commits: [
        { turnId: "t1", commit: "abc1234def", paths: ["main.tex"], message: "Fix intro\nLonger body", createdAt: 1 },
        { turnId: "t2", commit: "9876543210", paths: ["refs.bib"], message: "", createdAt: 2 },
      ],
    });
    expect(markdown).toContain("- Mode: Default\n");
    expect(markdown).toContain("- Effort: Medium\n");
    expect(markdown).toContain("- Approval mode: Approve for me\n");
    expect(markdown).toContain("**Commits**\n\n- abc1234 Fix intro\n- 9876543\n");
    expect(markdown).not.toContain("Longer body");
    expect(markdown).not.toContain("- Project:");
  });

  it("names every approval mode and keeps an unknown one as it is", () => {
    expect(base({ permissionProfile: "ask-for-approval" })).toContain("- Approval mode: Ask for approval\n");
    expect(base({ permissionProfile: "full-access" })).toContain("- Approval mode: Full access\n");
    expect(base({ permissionProfile: "custom" })).toContain("- Approval mode: Custom (approvals.toml)\n");
    expect(base({ permissionProfile: "lab-policy" })).toContain("- Approval mode: lab-policy\n");
    expect(base({})).not.toContain("Approval mode");
  });

  it("writes a legacy mode by name, or by id when the agent did not list it", () => {
    expect(base({ controls: geminiControls() })).toContain("- Mode: Default\n");
    expect(base({ controls: { ...geminiControls(), modeId: "auto" } })).toContain("- Mode: auto\n");
    const noEffort = base({ controls: { models: [], modelId: null, modelConfigId: null, options: [] } });
    expect(noEffort).not.toContain("- Mode:");
    expect(noEffort).not.toContain("- Effort:");
    expect(noEffort).not.toContain("**Commits**");
  });
});
