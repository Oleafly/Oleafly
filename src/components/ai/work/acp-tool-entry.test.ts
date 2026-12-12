import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import type { ToolEntry } from "@/store/chats";
import {
  acpApprovalEntry,
  acpApprovalOutcome,
  acpSettledTool,
  acpToolEntry,
  acpTurnEndStatus,
} from "./acp-tool-entry";
import { toolRowModel, type WorklogT } from "./tool-labels";

const t = i18n.getFixedT("en", "worklog") as WorklogT;

function input(entry: ToolEntry): Record<string, unknown> {
  return JSON.parse(entry.input ?? "{}") as Record<string, unknown>;
}

describe("acpToolEntry", () => {
  it("keeps the ACP kind, status and title for every kind", () => {
    for (const kind of ["read", "edit", "delete", "move", "search", "execute", "think", "fetch", "other", "switch_mode"]) {
      const entry = acpToolEntry({ toolCallId: "c1", title: `Do ${kind}`, kind, status: "in_progress" }, undefined, 10);
      expect(entry).toMatchObject({ id: "c1", name: `Do ${kind}`, kind, status: "running", startedAt: 10 });
    }
    expect(acpToolEntry({ toolCallId: "c2", title: "No kind" }, undefined, 1).kind).toBe("other");
  });

  it("keeps only the subjects of the raw input and the location paths", () => {
    const entry = acpToolEntry(
      {
        toolCallId: "c1",
        title: "Read main.tex",
        kind: "read",
        status: "completed",
        rawInput: { file_path: "/p/main.tex", offset: 10, limit: 20, content: "never stored", secret: "x" },
        locations: [{ path: "/p/main.tex", line: 10 }, { path: "/p/other.tex" }],
      },
      undefined,
      5,
    );
    expect(input(entry)).toEqual({ path: "/p/main.tex", offset: 10, limit: 20, locations: ["/p/main.tex", "/p/other.tex"] });
    const search = acpToolEntry(
      { toolCallId: "s1", title: "grep", kind: "search", rawInput: { pattern: "\\cite", path: "/p/src" } },
      undefined,
      5,
    );
    expect(input(search)).toMatchObject({ query: "\\cite", folder: "src" });
    const command = acpToolEntry({ toolCallId: "e1", title: "Run `pnpm test`", kind: "execute" }, undefined, 5);
    expect(input(command).command).toBe("pnpm test");
    const array = acpToolEntry({ toolCallId: "e2", title: "Run", kind: "execute", rawInput: { command: ["git", "status"] } }, undefined, 5);
    expect(input(array).command).toBe("git status");
  });

  it("merges updates: absent keeps, null clears, an empty object keeps", () => {
    const first = acpToolEntry(
      { toolCallId: "c1", title: "Read a", kind: "read", status: "pending", rawInput: { path: "/p/a.tex" }, locations: [{ path: "/p/a.tex" }] },
      undefined,
      1,
    );
    const kept = acpToolEntry({ toolCallId: "c1", status: "in_progress", rawInput: {} }, first, 2);
    expect(input(kept)).toEqual({ path: "/p/a.tex", locations: ["/p/a.tex"] });
    expect(kept.name).toBe("Read a");
    expect(kept.kind).toBe("read");
    const replaced = acpToolEntry({ toolCallId: "c1", rawInput: { path: "/p/b.tex" } }, kept, 3);
    expect(input(replaced).path).toBe("/p/b.tex");
    expect(input(replaced).locations).toEqual(["/p/a.tex"]);
    const cleared = acpToolEntry({ toolCallId: "c1", rawInput: null, locations: null }, replaced, 4);
    expect(cleared.input).toBeUndefined();
  });

  it("reads the exit code only once the call settled", () => {
    const running = acpToolEntry(
      { toolCallId: "e1", title: "Run", kind: "execute", status: "in_progress", rawOutput: { exitCode: 0 } },
      undefined,
      1,
    );
    expect(running.meta).toBeUndefined();
    const settled = acpToolEntry({ toolCallId: "e1", status: "failed", rawOutput: { exit_code: 2, stdout: "x" } }, running, 2);
    expect(JSON.parse(settled.meta ?? "{}")).toEqual({ exitCode: 2 });
    expect(settled).toMatchObject({ status: "error", startedAt: 1, endedAt: 2 });
    expect(toolRowModel(settled, { live: false, t }).summary).toBe("exit 2");
  });

  it("appends streamed output and keeps the diffs of an edit", () => {
    const first = acpToolEntry(
      {
        toolCallId: "d1",
        title: "Edit a",
        kind: "edit",
        content: [{ type: "diff", path: "/p/a.tex", oldText: "a", newText: "b" }, { type: "content", content: { type: "text", text: "done" } }],
      },
      undefined,
      1,
    );
    expect(first.diffs).toEqual([{ path: "/p/a.tex", oldText: "a", newText: "b", truncated: false }]);
    expect(first.output).toBe("done");
    expect(input(first).locations).toEqual(["/p/a.tex"]);
    const more = acpToolEntry({ toolCallId: "d1", append: true, content: [{ type: "content", content: { type: "text", text: " again" } }] }, first, 2);
    expect(more.output).toBe("done again");
    expect(more.diffs).toEqual(first.diffs);
  });

  it("keeps the MCP server and tool an agent named", () => {
    const entry = acpToolEntry(
      { toolCallId: "m1", title: "Use tool", kind: "other", status: "completed", rawInput: { server: "oleafly-research", tool: "search_project", query: "x" } },
      undefined,
      1,
    );
    expect(input(entry)).toMatchObject({ server: "oleafly-research", tool: "search_project", query: "x" });
    expect(toolRowModel(entry, { live: false, t }).label).toBe("Searched for x");
  });

  it("trails a fetched page's title only when the row's label doesn't already say it", () => {
    const titled = (rawInput?: Record<string, unknown>) =>
      toolRowModel(
        acpToolEntry({ toolCallId: "f1", title: "Europe PMC", kind: "fetch", status: "completed", rawInput, rawOutput: { title: "Europe PMC" } }, undefined, 1),
        { live: false, t },
      );
    expect(titled()).toMatchObject({ label: "Europe PMC", summary: undefined });
    expect(titled({ url: "https://europepmc.org/search?query=x" })).toMatchObject({
      label: "Opened europepmc.org/search",
      summary: "Europe PMC",
    });
  });

  it("keeps the app a desktop call names, never the text it types", () => {
    const entry = acpToolEntry(
      {
        toolCallId: "d1",
        title: "mcp__oleafly-desktop-apps__desktop_apps",
        kind: "other",
        status: "completed",
        rawInput: { tool: "type_text", args: { app_name: "Safari", text: "my password" } },
      },
      undefined,
      1,
    );
    expect(input(entry)).toMatchObject({ tool: "type_text", args: { app_name: "Safari" } });
    expect(entry.input).not.toContain("my password");
    expect(toolRowModel(entry, { live: false, t }).label).toBe("Typed in Safari");
  });

  it("keeps a decision made earlier on the call", () => {
    const first: ToolEntry = { id: "c1", name: "Run", kind: "execute", status: "running", approvalOutcome: "approved" };
    expect(acpToolEntry({ toolCallId: "c1", status: "completed" }, first, 2).approvalOutcome).toBe("approved");
  });

  describe("home paths", () => {
    beforeEach(() => setDisplayHomes(["/Users/ada"]));
    afterEach(() => resetDisplayHomes());

    it("shows the home folder in the agent's title as ~, otherwise as written", () => {
      expect(acpToolEntry({ toolCallId: "c1", title: "Read /Users/ada/p/a_b.tex", kind: "read" }, undefined, 1).name).toBe(
        "Read ~/p/a_b.tex",
      );
    });
  });
});

describe("acpApprovalOutcome", () => {
  const permission = {
    id: "p1",
    toolCallId: "c1",
    title: "Allow edits",
    options: [
      { optionId: "once", name: "Allow", kind: "allow_once" },
      { optionId: "always", name: "Always", kind: "allow_always" },
      { optionId: "no", name: "Reject", kind: "reject_once" },
      { optionId: "never", name: "Never", kind: "reject_always" },
    ],
  };

  it.each([
    ["once", "approved"],
    ["always", "approvedAlways"],
    ["no", "declined"],
    ["never", "declinedAlways"],
  ])("maps the %s option to %s", (optionId, outcome) => {
    expect(acpApprovalOutcome(permission, { id: "p1", optionId, outcome: "selected" })).toEqual({ toolCallId: "c1", outcome });
  });

  it("calls a request the user dismissed dismissed", () => {
    expect(acpApprovalOutcome(permission, { id: "p1", optionId: null, outcome: "cancelled" })).toEqual({
      toolCallId: "c1",
      outcome: "dismissed",
    });
    expect(acpApprovalOutcome({ id: "p2", options: [] }, { id: "p2", optionId: "x", outcome: "selected" })).toEqual({
      toolCallId: null,
      outcome: "dismissed",
    });
  });

  it("records no answer for a request that expired unanswered", () => {
    expect(acpApprovalOutcome(permission, { id: "p1", outcome: "cancelled" })).toBeNull();
  });

  it("turns a permission for a call the agent never reported into a lone approval entry", () => {
    const entry = acpApprovalEntry(permission, "declined", 7);
    expect(entry).toMatchObject({ id: "approval:p1", name: "Allow edits", kind: "approval", status: "done", approvalOutcome: "declined", approval: "rejected" });
  });
});

describe("acpTurnEndStatus", () => {
  it("settles a turn by how it ended", () => {
    expect(acpTurnEndStatus("end_turn", "")).toBe("done");
    expect(acpTurnEndStatus("max_tokens", "")).toBe("done");
    expect(acpTurnEndStatus("cancelled", "")).toBe("stopped");
    expect(acpTurnEndStatus("error", "")).toBe("failed");
    expect(acpTurnEndStatus("", "failed")).toBe("failed");
    expect(acpTurnEndStatus("", "cancelled")).toBe("stopped");
    expect(acpTurnEndStatus("", "disconnected")).toBe("stopped");
  });

  it("settles running tools with the turn and leaves finished ones alone", () => {
    const running: ToolEntry = { id: "c1", name: "Run", kind: "execute", status: "running" };
    expect(acpSettledTool(running, "done", 9)).toMatchObject({ status: "done", endedAt: 9 });
    expect(acpSettledTool(running, "stopped", 9)).toMatchObject({ status: "done", interrupted: true });
    expect(acpSettledTool(running, "failed", 9)).toMatchObject({ status: "error" });
    const done: ToolEntry = { ...running, status: "done" };
    expect(acpSettledTool(done, "failed", 9)).toBe(done);
  });
});
