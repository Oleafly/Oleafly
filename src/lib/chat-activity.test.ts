import { describe, expect, it, vi } from "vitest";
import {
  coalesceTranscriptEvents,
  createResearchArtifactAction,
  resolveSourceUrl,
  safeWebUrl,
  settledToolStatus,
  skillsBudgetNotice,
  splitAgentNotices,
  toolCallInput,
  toolResultMeta,
} from "./chat-activity";

describe("splitAgentNotices", () => {
  it("keeps ordinary text untouched", () => {
    expect(splitAgentNotices("The revision is ready.")).toEqual({
      notices: [],
      text: "The revision is ready.",
    });
  });

  it("splits the Codex skills budget warning off the answer", () => {
    const split = splitAgentNotices(
      "Warning: Exceeded skills context budget of 4000 tokens.\nThe revision is ready.",
    );
    expect(split.notices).toEqual([skillsBudgetNotice()]);
    expect(split.text).toBe("The revision is ready.");
  });

  it("reports the warning once when it is the whole message", () => {
    const split = splitAgentNotices("warning: exceeded skills context budget of 4000 tokens.");
    expect(split.notices).toEqual([skillsBudgetNotice()]);
    expect(split.text).toBe("");
  });

  it("leaves the warning in place when it does not open the message", () => {
    const value = "Done.\nWarning: Exceeded skills context budget of 4000 tokens.";
    expect(splitAgentNotices(value)).toEqual({ notices: [], text: value });
  });
});

describe("toolCallInput", () => {
  it("keeps the allow-listed subjects of a call and drops everything else", () => {
    const input = toolCallInput({
      path: "main.tex",
      content: "a whole file",
      query: "\\cite",
      ids: ["a", "b"],
      is_dir: true,
      limit: 40,
      prompt: "never stored",
    });
    expect(JSON.parse(input ?? "{}")).toEqual({ path: "main.tex", query: "\\cite", ids: ["a", "b"], is_dir: true, limit: 40 });
    expect(toolCallInput({ content: "only content" })).toBeUndefined();
    expect(toolCallInput("not an object")).toBeUndefined();
  });

  it("keeps only the app, address and keys of a desktop action, never the typed text", () => {
    const input = JSON.parse(
      toolCallInput({ tool: "type", args: { app_name: "Safari", text: "my password", url: "https://example.org" } }) ?? "{}",
    );
    expect(input).toEqual({ tool: "type", args: { app_name: "Safari", url: "https://example.org" } });
    expect(JSON.parse(toolCallInput({ tool: "launch_app", args: { name: "TextEdit" } }) ?? "{}")).toEqual({
      tool: "launch_app",
      args: { name: "TextEdit" },
    });
  });

  it("counts edits and todos instead of storing them", () => {
    expect(JSON.parse(toolCallInput({ edits: [{}, {}, {}], todos: [{}] }) ?? "{}")).toEqual({ edits: 3, todos: 1 });
  });

  it("stores the MCP server and tool the call went to", () => {
    expect(JSON.parse(toolCallInput({ query: "x" }, { server: "GitHub", tool: "search_issues" }) ?? "{}")).toEqual({
      query: "x",
      mcp: { server: "GitHub", tool: "search_issues" },
    });
    expect(JSON.parse(toolCallInput(undefined, { server: "Files", tool: "list" }) ?? "{}")).toEqual({
      mcp: { server: "Files", tool: "list" },
    });
  });

  it("cuts each string at 2,000 characters and the whole input at 4,000", () => {
    expect(JSON.parse(toolCallInput({ command: "y".repeat(5_000) }) ?? "{}").command).toHaveLength(2_000);
    const input = toolCallInput({ command: "a".repeat(2_000), query: "b".repeat(2_000), find: "c".repeat(2_000) }) ?? "";
    expect(input.length).toBeLessThanOrEqual(4_000);
    expect(JSON.parse(input)).toHaveProperty("find");
  });
});

describe("toolResultMeta", () => {
  it("keeps the scalar facts a row needs and nothing else", () => {
    const meta = toolResultMeta({
      path: "main.tex",
      offset: 12,
      lines_returned: 29,
      total_lines: 400,
      truncated: true,
      content: "the file text",
      exit_code: 2,
      results: [{ title: "x" }],
      nested: { error: "hidden" },
    });
    expect(JSON.parse(meta ?? "{}")).toEqual({
      path: "main.tex",
      offset: 12,
      lines_returned: 29,
      total_lines: 400,
      truncated: true,
      exit_code: 2,
    });
    expect(toolResultMeta("plain text")).toBeUndefined();
    expect(toolResultMeta({ content: "only content" })).toBeUndefined();
  });

  it("stays under 2 KB however long the error is", () => {
    const meta = toolResultMeta({ error: "e".repeat(10_000), title: "t".repeat(10_000), status: "failed" }) ?? "";
    expect(meta.length).toBeLessThanOrEqual(2_048);
    expect(JSON.parse(meta).status).toBe("failed");
  });
});

describe("settledToolStatus", () => {
  it("fails a result that says it failed", () => {
    expect(settledToolStatus({ error: "No project open" })).toBe("error");
    expect(settledToolStatus({ isError: true, content: [] })).toBe("error");
    expect(settledToolStatus({ success: false })).toBe("error");
    expect(settledToolStatus({ exit_code: 2 })).toBe("error");
    expect(settledToolStatus({ exitCode: 1 })).toBe("error");
    expect(settledToolStatus({ timed_out: true, exit_code: null })).toBe("error");
    expect(settledToolStatus({ timedOut: true })).toBe("error");
  });

  it("keeps everything else done", () => {
    expect(settledToolStatus({ exit_code: 0, status: "Success" })).toBe("done");
    expect(settledToolStatus({ error: null, status: "failed" })).toBe("done");
    expect(settledToolStatus({ declined: true, status: "declined" })).toBe("done");
    expect(settledToolStatus("plain text")).toBe("done");
    expect(settledToolStatus(null)).toBe("done");
  });
});

describe("web links", () => {
  it("accepts only web links", () => {
    expect(safeWebUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeWebUrl("file:///tmp/paper.pdf")).toBeUndefined();
    expect(safeWebUrl("https://example.org/paper")).toBe("https://example.org/paper");
  });

  it("resolves a source from its address, DOI or OpenAlex id", () => {
    expect(resolveSourceUrl({ doi: "https://doi.org/10.1000/xyz" })).toBe("https://doi.org/10.1000/xyz");
    expect(resolveSourceUrl({ sourceId: "W123" })).toBe("https://openalex.org/W123");
    expect(resolveSourceUrl({ url: "ftp://example.org" })).toBeUndefined();
  });

  it("never routes a linked source to a same-named manuscript file", async () => {
    const openProject = vi.fn();
    const inspectLinked = vi.fn().mockResolvedValue({
      relativePath: "notes.md",
      content: "linked notes",
      truncated: false,
      isBinary: false,
    });
    const openArtifact = createResearchArtifactAction("paper", { openProject, inspectLinked });
    await openArtifact({ scope: "linked", rootId: "references", relativePath: "notes.md" });
    expect(inspectLinked).toHaveBeenCalledWith("paper", { scope: "linked", rootId: "references", relativePath: "notes.md" });
    expect(openProject).not.toHaveBeenCalled();
  });
});

describe("coalesceTranscriptEvents", () => {
  const entry = (sequence: number, event: { kind: string; text?: string; name?: string }) => ({
    sequence,
    event,
  });

  it("merges consecutive streamed text deltas into one entry per segment", () => {
    const merged = coalesceTranscriptEvents([
      entry(1, { kind: "status", text: "Starting" }),
      entry(2, { kind: "text", text: "The " }),
      entry(3, { kind: "text", text: "manuscript " }),
      entry(4, { kind: "text", text: "is ready." }),
      entry(5, { kind: "tool", name: "read_file" }),
      entry(6, { kind: "text", text: "Done." }),
    ]);

    expect(merged.map((item) => item.sequence)).toEqual([1, 2, 5, 6]);
    expect(merged[1].event).toEqual({ kind: "text", text: "The manuscript is ready." });
    expect(merged[3].event).toEqual({ kind: "text", text: "Done." });
  });

  it("keeps reasoning and text segments apart and leaves other kinds untouched", () => {
    const merged = coalesceTranscriptEvents([
      entry(1, { kind: "reasoning", text: "Think " }),
      entry(2, { kind: "reasoning", text: "harder." }),
      entry(3, { kind: "text", text: "Answer" }),
      entry(4, { kind: "status", text: "a" }),
      entry(5, { kind: "status", text: "b" }),
    ]);

    expect(merged.map((item) => item.event)).toEqual([
      { kind: "reasoning", text: "Think harder." },
      { kind: "text", text: "Answer" },
      { kind: "status", text: "a" },
      { kind: "status", text: "b" },
    ]);
  });

  it("does not mutate the input entries", () => {
    const first = entry(1, { kind: "text", text: "a" });
    const second = entry(2, { kind: "text", text: "b" });
    const merged = coalesceTranscriptEvents([first, second]);
    expect(first.event.text).toBe("a");
    expect(merged).toHaveLength(1);
    expect(merged[0]).not.toBe(first);
  });
});

describe("createResearchArtifactAction", () => {
  const ports = () => ({
    openProject: vi.fn().mockResolvedValue(undefined),
    inspectLinked: vi.fn().mockResolvedValue(undefined),
  });

  it("does nothing without an open project", async () => {
    const p = ports();
    await createResearchArtifactAction(null, p)({ scope: "project", path: "a.tex" });
    expect(p.openProject).not.toHaveBeenCalled();
    expect(p.inspectLinked).not.toHaveBeenCalled();
  });

  it("routes a linked artifact to the linked inspector", async () => {
    const p = ports();
    const target = {
      scope: "linked" as const,
      rootId: "references",
      relativePath: "a.pdf",
    };
    await createResearchArtifactAction("proj", p)(target);
    expect(p.inspectLinked).toHaveBeenCalledWith("proj", target);
  });

  it("ignores an artifact belonging to a different project", async () => {
    const p = ports();
    await createResearchArtifactAction("proj", p)({
      scope: "project",
      projectId: "other",
      path: "a.tex",
    });
    expect(p.openProject).not.toHaveBeenCalled();
  });

  it("opens an artifact in the open project", async () => {
    const p = ports();
    const target = { scope: "project" as const, projectId: "proj", path: "a.tex" };
    await createResearchArtifactAction("proj", p)(target);
    expect(p.openProject).toHaveBeenCalledWith("proj", target);
  });
});
