import { beforeAll, afterEach, describe, expect, it } from "vitest";
import { applyLocale } from "@/i18n";
import { loadLocaleResources } from "@/i18n/resources";
import zhErrors from "@/i18n/locales/zh-Hans/errors.json" with { type: "json" };
import type { AcpEvent } from "@/lib/acp";
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { createAcpProjector, projectAcpEvents } from "./projection";

function event(sequence: number, kind: string, data: Record<string, unknown>, turnId = "turn-1"): AcpEvent {
  return { sequence, kind, data, turnId, sessionId: "session-1", projectId: "project-1", agentId: "fixture", modelId: null, taskId: null, timestamp: sequence };
}
const chunk = (sequence: number, text: string) => event(sequence, "agent_message_chunk", { content: { type: "text", text } });

beforeAll(() => loadLocaleResources("zh-Hans"), 30_000);

describe("ACP conversation projection", () => {
  afterEach(() => resetDisplayHomes());

  it("shows home paths in agent titles, diffs and stderr as ~", () => {
    setDisplayHomes(["/Users/ada"]);
    const main = "/Users/ada/.oleafly/projects/p/main.tex";
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "read", title: `Read ${main}`, status: "in_progress" }),
      event(2, "tool_call_update", {
        toolCallId: "read",
        status: "completed",
        content: [{ type: "diff", path: main, oldText: "a", newText: "b" }],
      }),
      event(3, "diagnostics", { stderr: `warning: could not open ${main}` }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({
      name: "Read ~/.oleafly/projects/p/main.tex",
      diffs: [{ path: "~/.oleafly/projects/p/main.tex", oldText: "a", newText: "b", truncated: false }],
    });
    expect(rows[0].msg.notices?.[0]).toContain("could not open ~/.oleafly/projects/p/main.tex");
    expect(JSON.stringify(rows)).not.toContain("/Users/ada");
  });

  it("names project files relative to the project in tool titles and inputs, but keeps commands whole", () => {
    const root = "/private/tmp/data/projects/paper";
    const project = createAcpProjector(`${root}/`);
    const rows = project([
      event(1, "tool_call", {
        toolCallId: "read",
        kind: "read",
        title: `Read ${root}/sections/intro.tex`,
        rawInput: { file_path: `${root}/sections/intro.tex` },
        locations: [{ path: `${root}/sections/intro.tex`, line: 1 }],
        status: "in_progress",
      }),
      event(2, "tool_call", {
        toolCallId: "edit",
        kind: "edit",
        title: "Edit intro.tex",
        content: [{ type: "diff", path: `${root}/sections/intro.tex`, oldText: "a", newText: `see ${root}/main.tex` }],
        status: "in_progress",
      }),
      event(3, "tool_call", {
        toolCallId: "run",
        kind: "execute",
        title: `cd ${root} && latexmk`,
        rawInput: { command: `cd ${root} && latexmk` },
        status: "in_progress",
      }),
    ], true);
    const [read, edit, run] = rows[0].msg.toolCalls ?? [];
    expect(edit.diffs).toEqual([{ path: "sections/intro.tex", oldText: "a", newText: `see ${root}/main.tex`, truncated: false }]);
    expect(read.name).toBe("Read sections/intro.tex");
    expect(JSON.parse(read.input ?? "{}").locations).toEqual(["sections/intro.tex"]);
    expect(JSON.parse(run.input ?? "{}").command).toBe(`cd ${root} && latexmk`);
  });

  it("shows home paths in tool output as ~", () => {
    setDisplayHomes(["/Users/ada"]);
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "pwd", title: "Run pwd", status: "in_progress" }),
      event(2, "tool_call_update", {
        toolCallId: "pwd",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "/Users/ada/x\n/Users/ada" } }],
      }),
    ], false);
    expect(rows[0].msg.toolCalls?.[0].output).toBe("~/x\n~");
  });

  it("keeps the agent's reply as written, so copy gets the real path", () => {
    setDisplayHomes(["/Users/ada"]);
    const rows = projectAcpEvents([chunk(1, "I updated /Users/ada/y.")], false);
    expect(rows[0].msg.content).toBe("I updated /Users/ada/y.");
  });

  it("splits the Codex skills budget warning off the answer", () => {
    const project = createAcpProjector();
    const first = [chunk(1, "Warning: Exceeded skills context budget")];
    project(first, true);
    const rows = project(
      [...first, chunk(2, " of 4000 tokens.\nThe revision is ready.")],
      false,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.content).toBe("The revision is ready.");
    expect(rows[0].msg.notices).toEqual([
      "Codex could not list all of its skills. It keeps a 2% context budget for skill descriptions, so trim the skills folder or ask for a skill by name.",
    ]);
  });

  it("keeps text, reasoning and tool activity of a turn in observed order on one reply", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Review this paper" }),
      chunk(2, "I will check the evidence."),
      event(3, "agent_thought_chunk", { content: { type: "text", text: "Checking the reference." } }),
      event(4, "tool_call", { toolCallId: "read", title: "Read reference", status: "in_progress" }),
      chunk(5, "The reference says "), chunk(6, "something different."),
      event(7, "tool_call_update", { toolCallId: "read", status: "completed", content: [{ type: "content", content: { type: "text", text: "Citation result" } }] }),
      event(8, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    expect(rows.map((row) => row.msg.role)).toEqual(["user", "assistant"]);
    const reply = rows[1].msg;
    expect(reply.interimText).toEqual([{ id: "session-1:2", text: "I will check the evidence.", beforeTool: 0 }]);
    expect(reply.reasoningBlocks).toEqual([{ id: "session-1:3", text: "Checking the reference.", beforeTool: 0, ms: 1 }]);
    expect(reply.toolCalls).toEqual([
      { id: "read", name: "Read reference", kind: "other", status: "done", output: "Citation result", startedAt: 4, endedAt: 7 },
    ]);
    expect(reply.content).toBe("The reference says something different.");
    expect(reply).not.toHaveProperty("answerBeforeTool");
    expect(rows[1].turn).toEqual({ startedAt: 1, endedAt: 8, workMs: 7, status: "done" });
  });

  it("preserves earlier message references as tokens arrive", () => {
    const project = createAcpProjector();
    const initial = [event(1, "user_message", { text: "Hi" }), chunk(2, "Hello")];
    const first = project(initial, true);
    const second = project([...initial, chunk(3, " again")], true);
    expect(second[0]).toBe(first[0]);
    expect(second[1].msg.content).toBe("Hello again");
    expect(first[1].msg.content).toBe("Hello");
  });

  it("rebuilds safely when earlier history is loaded", () => {
    const project = createAcpProjector();
    const latest = chunk(4, "Later");
    project([latest], false);
    const rows = project([event(1, "user_message", { text: "Earlier" }), latest], false);
    expect(rows.map((row) => row.msg.content)).toEqual(["Earlier", "Later"]);
    expect(rows[1].turn).toMatchObject({ startedAt: 1 });
  });

  it("marks interrupted tools as stopped rather than running indefinitely", () => {
    const rows = projectAcpEvents([event(1, "tool_call", { toolCallId: "tool", title: "Compile", status: "in_progress" }), event(2, "status", { status: "disconnected" })], false);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({ status: "done", interrupted: true, endedAt: 2 });
  });

  it("settles pending tool display when reopening a crashed transcript", () => {
    const rows = projectAcpEvents([event(1, "tool_call", { toolCallId: "tool", title: "Compile", status: "in_progress" })], false);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({ status: "done", interrupted: true });
  });

  it("does not merge repeated tool IDs across turns", () => {
    const rows = projectAcpEvents([event(1, "tool_call", { toolCallId: "1", title: "First" }), event(2, "tool_call", { toolCallId: "1", title: "Second" }, "turn-2")], true);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.msg.toolCalls?.[0].name)).toEqual(["First", "Second"]);
  });

  it("does not repeat a failure the agent already said in its own words", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Hello" }),
      chunk(2, "Failed to authenticate: OAuth session expired and could not be refreshed"),
      event(3, "turn_complete", { stopReason: "error", error: "Internal error: Failed to authenticate: OAuth session expired and could not be refreshed" }),
    ], false);
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.content).toBe("Failed to authenticate: OAuth session expired and could not be refreshed");
    expect(rows[1].msg).toMatchObject({ failed: true, turn: { status: "failed" } });
    expect(rows[1].msg).not.toHaveProperty("interimText");
  });

  it("still reports a failure the agent never mentioned, after what it said", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Hello" }),
      chunk(2, "Reading the manuscript."),
      event(3, "turn_complete", { stopReason: "error", error: "The agent stopped before completing this turn." }),
    ], false);
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.content).toBe("The agent stopped before completing this turn.");
    expect(rows[1].msg.interimText).toEqual([{ id: "session-1:2", text: "Reading the manuscript.", beforeTool: 0 }]);
    expect(rows[1].msg).toMatchObject({ failed: true, turn: { status: "failed", endedAt: 3 } });
  });

  it("keeps ACP diff blocks as structured changes instead of flattened text", () => {
    const rows = projectAcpEvents([
      event(1, "tool_call", {
        toolCallId: "edit",
        title: "Edit main.tex",
        status: "completed",
        content: [
          { type: "content", content: { type: "text", text: "Applied the edit." } },
          { type: "diff", path: "/paper/main.tex", oldText: "old line", newText: "new line" },
          { type: "diff", path: "/paper/new.tex", oldText: null, newText: "fresh" },
          { type: "diff", path: "/paper/huge.tex", truncated: true, oldSize: 900000, newSize: 900100 },
        ],
      }),
    ], false);
    const tool = rows[0].msg.toolCalls?.[0];
    expect(tool?.output).toBe("Applied the edit.");
    expect(tool?.diffs).toEqual([
      { path: "/paper/main.tex", oldText: "old line", newText: "new line", truncated: false },
      { path: "/paper/new.tex", oldText: null, newText: "fresh", truncated: false },
      { path: "/paper/huge.tex", oldText: null, newText: null, truncated: true },
    ]);
  });

  it("keeps the last diffs when an update carries no content", () => {
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "edit", title: "Edit", content: [{ type: "diff", path: "a.tex", oldText: "a", newText: "b" }] }),
      event(2, "tool_call_update", { toolCallId: "edit", status: "completed" }),
    ], false);
    expect(rows[0].msg.toolCalls?.[0].diffs).toEqual([{ path: "a.tex", oldText: "a", newText: "b", truncated: false }]);
  });

  it("attaches turn changes to the turn's last assistant row without adding a row", () => {
    const changes = {
      turnId: "turn-1",
      snapshotId: "snap-1",
      files: [{ index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 2, added: 1, removed: 0, alsoEditedHere: false, build: false }],
      moreFiles: 0,
      skipped: [],
      overlapped: false,
      unavailable: null,
    };
    const project = createAcpProjector();
    const before = [
      event(1, "user_message", { text: "Fix the intro" }),
      event(2, "tool_call", { toolCallId: "edit", title: "Edit", status: "completed" }),
      chunk(3, "Done."),
    ];
    const first = project(before, true);
    const rows = project([...before, event(4, "turn_changes", changes), event(5, "turn_complete", { stopReason: "end_turn" })], false);
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.turnChanges).toMatchObject({ snapshotId: "snap-1", files: [{ path: "main.tex" }] });
    expect(rows[0].msg.turnChanges).toBeUndefined();
    expect(rows[1]).not.toBe(first[1]);
    expect(rows[0]).toBe(first[0]);
  });

  it("puts turn changes on the turn's reply even when the agent said nothing", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Run the script" }),
      event(2, "turn_changes", { turnId: "turn-1", snapshotId: null, files: [], moreFiles: 0, skipped: [], overlapped: false, unavailable: "timeout" }),
    ], false);
    expect(rows).toHaveLength(2);
    expect(rows[0].msg.turnChanges).toBeUndefined();
    expect(rows[1].msg).toMatchObject({ role: "assistant", content: "", turnChanges: { unavailable: "timeout" } });
  });

  it("keeps a turn's changes on its own turn", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "First" }),
      chunk(2, "One."),
      event(3, "user_message", { text: "Second" }, "turn-2"),
      event(4, "agent_message_chunk", { content: { type: "text", text: "Two." } }, "turn-2"),
      event(5, "turn_changes", { turnId: "turn-1", snapshotId: "late", files: [], moreFiles: 2, skipped: [], overlapped: false, unavailable: null }, "turn-1"),
    ], false);
    expect(rows[1].msg.turnChanges?.snapshotId).toBe("late");
    expect(rows[3].msg.turnChanges).toBeUndefined();
  });

  it("shows the skill chip data on the user row", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Audit the claims", skill: { id: "oleafly-verify-claims", name: "Verify claims" } }),
    ], false);
    expect(rows[0].msg.skill).toEqual({ id: "oleafly-verify-claims", name: "Verify claims" });
  });

  it("finishes a tool whose last update was too large and says why its output is missing", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Tidy the bibliography" }),
      event(2, "tool_call", { toolCallId: "edit", title: "Edit refs.bib", kind: "edit", status: "in_progress" }),
      event(3, "tool_call_update", { sessionUpdate: "tool_call_update", toolCallId: "edit", status: "completed", truncated: true }),
      event(4, "diagnostics", { droppedUpdate: { bytes: 1258291 } }),
      chunk(5, "Done."),
      event(6, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.toolCalls?.[0]).toMatchObject({ name: "Edit refs.bib", status: "done" });
    expect(rows[1].msg.notices).toEqual([
      "Part of the agent's output was too large to show (1.2 MB).",
    ]);
    expect(rows[1].msg.content).toBe("Done.");
  });

  it("explains a dropped update saved before tool calls kept their status", () => {
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "edit", title: "Edit refs.bib", status: "in_progress" }),
      event(2, "diagnostics", { droppedUpdate: { bytes: 3 * 1024 * 1024 } }),
      event(3, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({ status: "done", endedAt: 3 });
    expect(rows[0].msg.toolCalls?.[0]).not.toHaveProperty("interrupted");
    expect(rows[0].msg.notices).toEqual([
      "Part of the agent's output was too large to show (3 MB).",
    ]);
  });

  it("does not split an answer around diagnostics that show nothing", () => {
    const rows = projectAcpEvents([
      chunk(1, "The first half"),
      event(2, "diagnostics", { stderr: "" }),
      event(3, "diagnostics", { droppedUpdate: { bytes: "many" } }),
      chunk(4, " and the second half."),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.content).toBe("The first half and the second half.");
  });
});

describe("ACP projection details", () => {
  it("shows images in a user turn, a returned image and a terminal command", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Look", images: [{ mimeType: "image/png" }, {}], skill: { id: "review" } }),
      event(2, "agent_message_chunk", { content: { type: "image" } }),
      event(3, "agent_message_chunk", { content: { type: "audio" } }),
      event(4, "tool_call", { toolCallId: "sh", status: "pending", content: [{ type: "terminal" }, { type: "other" }] }),
    ], false);

    expect(rows[0].msg).toMatchObject({
      role: "user",
      attachments: [
        { name: "Image 1", mediaType: "image/png" },
        { name: "Image 2", mediaType: "" },
      ],
      skill: { id: "review", name: "review" },
    });
    expect(rows[1].msg.content).toBe("[The agent returned an image.]");
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.answerBeforeTool).toBe(0);
    expect(rows[1].msg.toolCalls?.[0]).toMatchObject({
      name: "Agent tool",
      status: "done",
      interrupted: true,
      output: "The agent is running a terminal command.",
    });
  });

  it("merges streamed thoughts into one reasoning block and closes it at the end of the turn", () => {
    const rows = projectAcpEvents([
      event(1, "agent_thought_chunk", { content: { type: "text", text: "Compare " } }),
      event(2, "agent_thought_chunk", { content: { type: "text", text: "both drafts" } }),
      event(3, "turn_complete", {}),
    ], false);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.reasoningBlocks).toEqual([{ id: "session-1:1", text: "Compare both drafts", beforeTool: 0, ms: 2 }]);
  });

  it("keeps a tool's earlier title, status and output across bare updates", () => {
    const rows = projectAcpEvents([
      event(1, "tool_call", {
        toolCallId: "edit",
        title: "Edit main.tex",
        status: "in_progress",
        content: [{ type: "diff", path: "main.tex", truncated: true }, { type: "diff" }],
      }),
      event(2, "tool_call_update", { toolCallId: "edit", status: "mystery" }),
      event(3, "tool_call_update", { toolCallId: "" }),
    ], true);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({
      name: "Edit main.tex",
      status: "running",
      diffs: [{ path: "main.tex", oldText: null, newText: null, truncated: true }],
    });
  });

  it("lists a plan as the turn's todos", () => {
    const rows = projectAcpEvents([
      event(1, "plan", { entries: [{ status: "completed", content: "Read the draft" }, { status: "pending", content: "Fix the proof" }] }),
      event(2, "plan", { entries: "not a list" }),
    ], false);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.content).toBe("");
    expect(rows[0].todos).toEqual([
      { id: "session-1:1:turn:plan:0", content: "Read the draft", status: "completed" },
      { id: "session-1:1:turn:plan:1", content: "Fix the proof", status: "pending" },
    ]);
  });

  it("explains an update that was too large and ignores empty diagnostics", () => {
    const rows = projectAcpEvents([
      event(1, "diagnostics", { droppedUpdate: { bytes: 2_097_152 } }),
      event(2, "diagnostics", { droppedUpdate: { bytes: Number.NaN } }),
      event(3, "diagnostics", {}),
    ], false);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.notices?.[0]).toMatch(/^Part of the agent's output was too large to show \(2/);
  });

  it("says a failed turn's error once and fails its running tools", () => {
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "t", title: "Run", status: "in_progress" }),
      chunk(2, "Error: rate limited"),
      event(3, "status", { status: "failed", error: "rate limited" }),
      event(4, "status", { status: "running" }),
    ], true);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.toolCalls?.[0].status).toBe("error");
    expect(rows[0].msg.content).toBe("Error: rate limited");
    expect(rows[0].msg.turn?.status).toBe("failed");
  });

  it("adds a failure message the agent did not already give", () => {
    const rows = projectAcpEvents([
      chunk(1, "Working on it"),
      event(2, "tool_call", { toolCallId: "t", title: "Run", status: "completed" }),
      event(3, "status", { status: "disconnected", error: "connection lost" }),
    ], false);

    expect(rows.at(-1)?.msg.content).toBe("connection lost");
  });

  it("adds no row for a failure message that is only whitespace", () => {
    const rows = projectAcpEvents([
      chunk(1, "Working on it"),
      event(2, "turn_complete", { stopReason: "error", error: "  \n\t " }),
      event(3, "status", { status: "failed", error: " " }, "turn-2"),
    ], false);

    expect(rows.map((row) => row.msg.content)).toEqual(["Working on it"]);
  });

  it("hangs file changes on the turn's last assistant row and ignores unknown turns and malformed changes", () => {
    const changes = { snapshotId: "s1", files: [], moreFiles: 0, skipped: [], overlapped: false, unavailable: null };
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Fix it" }),
      chunk(2, "Done."),
      event(3, "turn_changes", { ...changes, turnId: "turn-1" }),
      event(4, "turn_changes", { ...changes, turnId: "turn-9" }),
      event(5, "turn_changes", "nothing" as unknown as Record<string, unknown>),
      event(6, "user_message", { text: "Again" }, "turn-2"),
      event(7, "turn_changes", changes, "turn-2"),
    ], false);

    expect(rows[1].msg.turnChanges?.snapshotId).toBe("s1");
    expect(rows[3].msg.turnChanges?.snapshotId).toBe("s1");
    expect(rows[0].msg.turnChanges).toBeUndefined();
    expect(rows[2].msg.turnChanges).toBeUndefined();
  });

  it("rebuilds the rows when earlier events were replaced", () => {
    const project = createAcpProjector();
    project([chunk(1, "first"), chunk(2, " draft")], false);

    const rows = project([chunk(1, "second")], false);

    expect(rows).toHaveLength(1);
    expect(rows[0].msg.content).toBe("second");
  });

  it("replaces the plan of a turn instead of adding another", () => {
    const rows = projectAcpEvents([
      event(1, "plan", { entries: [{ content: "Read", status: "pending" }] }),
      event(2, "plan", { entries: [{ content: "Read", status: "completed" }, { content: "Write", status: "pending" }] }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].todos?.map((todo) => [todo.content, todo.status])).toEqual([["Read", "completed"], ["Write", "pending"]]);
  });

  it("explains refusal, output limit and request limit stops after the partial answer", () => {
    for (const [reason, phrase] of [["refusal", "declined"], ["max_tokens", "output limit"], ["max_turn_requests", "request limit"]]) {
      const rows = projectAcpEvents([chunk(1, "Partial"), event(2, "turn_complete", { stopReason: reason })], false);
      expect(rows).toHaveLength(2);
      expect(rows[0].msg).toMatchObject({ content: "Partial" });
      expect(rows[0].msg).not.toHaveProperty("notices");
      expect(rows[1].msg.content).toBe("");
      expect(rows[1].msg.notices?.[0]).toContain(phrase);
    }
    const unopened = projectAcpEvents([event(2, "turn_complete", { stopReason: "max_tokens" })], false);
    expect(unopened.map((row) => row.msg.notices?.length ?? 0)).toEqual([1]);
    const done = projectAcpEvents([chunk(1, "Done"), event(2, "turn_complete", { stopReason: "end_turn" })], false);
    expect(done).toHaveLength(1);
  });

  it("shows agent notices inline", () => {
    const rows = projectAcpEvents([event(1, "notice", { severity: "warning", title: "Rate limited", description: "Retrying soon" })], false);
    expect(rows[0].msg.notices).toEqual(["Rate limited: Retrying soon"]);
  });

  it("shows a notice repeated within one turn once", () => {
    const rows = projectAcpEvents([
      event(1, "notice", { title: "Rate limited", description: "Retrying soon" }),
      event(2, "notice", { title: "Rate limited", description: "Retrying soon" }),
    ], false);
    expect(rows.map((row) => row.msg.notices)).toEqual([["Rate limited: Retrying soon"]]);
  });

  it("shows a notice with only a title or only a description, and none with neither", () => {
    const rows = projectAcpEvents([
      event(1, "notice", { title: "Rate limited" }),
      event(2, "notice", { description: "Retrying soon" }),
      event(3, "notice", {}),
    ], false);
    expect(rows.map((row) => row.msg.notices)).toEqual([["Rate limited", "Retrying soon"]]);
  });

  it("shows a failed or cancelled compaction as an error and an unfinished one as running", () => {
    const statusOf = (status: string) =>
      projectAcpEvents([event(1, "compaction", { compactionId: "c", status })], true)[0].msg.toolCalls?.[0].status;
    expect(statusOf("failed")).toBe("error");
    expect(statusOf("cancelled")).toBe("error");
    expect(statusOf("in_progress")).toBe("running");
  });

  it("shows compaction as a step with its summary", () => {
    const rows = projectAcpEvents([
      event(1, "compaction", { compactionId: "c1", status: "in_progress", summary: "" }),
      event(2, "compaction", { compactionId: "c1", status: "completed", summary: "abc" }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({ id: "compaction:c1", status: "done", output: "abc" });
  });

  it("marks steered messages", () => {
    const rows = projectAcpEvents([event(1, "user_message", { text: "Also this", steered: true })], true);
    expect(rows[0].msg.steered).toBe(true);
  });

  it("lists sent files on the user's message", () => {
    const rows = projectAcpEvents([event(1, "user_message", {
      text: "Read these",
      images: [{ mimeType: "image/png" }],
      files: [{ name: "paper.pdf", mime: "application/pdf", size: 10 }],
    })], false);
    expect(rows[0].msg.attachments?.map((entry) => entry.name)).toEqual(["Image 1", "paper.pdf"]);
  });

  it("still renders a 0.4.7 user message with images only", () => {
    const rows = projectAcpEvents([event(1, "user_message", { text: "Old", images: [{ mimeType: "image/jpeg" }] })], false);
    expect(rows[0].msg.attachments).toEqual([{ name: "Image 1", mediaType: "image/jpeg" }]);
  });

  it("marks committed files on the turn's changes in either order", () => {
    const changes = { snapshotId: "s1", files: [{ index: 0, path: "main.tex", change: "modified", beforeSize: 1, afterSize: 2, added: 1, removed: 0, alsoEditedHere: false, build: false }], moreFiles: 0, skipped: [], overlapped: false, unavailable: null };
    const commit = event(4, "turn_commit", { turnId: "turn-1", commit: "abc1234", paths: ["main.tex"] });
    const before = projectAcpEvents([chunk(1, "Done"), event(2, "turn_changes", { ...changes, turnId: "turn-1" }), commit], false);
    expect(before[0].msg.turnChanges?.committed).toEqual({ "main.tex": "abc1234" });
    const after = projectAcpEvents([chunk(1, "Done"), commit, event(5, "turn_changes", { ...changes, turnId: "turn-1" })], false);
    expect(after[0].msg.turnChanges?.committed).toEqual({ "main.tex": "abc1234" });
  });

  it("replaces a message when the agent rewrites it", () => {
    const rows = projectAcpEvents([
      chunk(1, "Draft one"),
      event(2, "agent_message_chunk", { content: { type: "text", text: "Final" }, replace: true }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.content).toBe("Final");
  });

  it("appends tool output chunks", () => {
    const piece = (sequence: number, value: string) => event(sequence, "tool_call_update", {
      toolCallId: "t", status: "in_progress", append: true,
      content: [{ type: "content", content: { type: "text", text: value } }],
    });
    const rows = projectAcpEvents([event(1, "tool_call", { toolCallId: "t", title: "Run" }), piece(2, "ab"), piece(3, "c")], true);
    expect(rows[0].msg.toolCalls?.[0].output).toBe("abc");
  });

  it("keeps a tool call's output and diffs through an update that carries none", () => {
    const diff = { type: "diff", path: "main.tex", oldText: "a", newText: "b" };
    const output = { type: "content", content: { type: "text", text: "first" } };
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "t", title: "Edit", status: "in_progress", content: [diff, output] }),
      event(2, "tool_call_update", { toolCallId: "t", status: "completed" }),
    ], true);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({
      status: "done",
      output: "first",
      diffs: [{ path: "main.tex", oldText: "a", newText: "b", truncated: false }],
    });
  });

  it("replaces output, and drops diffs, when a replacing update has new content without diffs", () => {
    const diff = { type: "diff", path: "main.tex", oldText: "a", newText: "b" };
    const text = (value: string) => ({ type: "content", content: { type: "text", text: value } });
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "t", title: "Edit", status: "in_progress", content: [diff, text("first")] }),
      event(2, "tool_call_update", { toolCallId: "t", status: "in_progress", content: [text("second")] }),
    ], true);
    expect(rows[0].msg.toolCalls?.[0].output).toBe("second");
    expect(rows[0].msg.toolCalls?.[0]).not.toHaveProperty("diffs");
  });

  it("keeps the diffs when an appending update has none", () => {
    const diff = { type: "diff", path: "main.tex", oldText: "a", newText: "b" };
    const text = (value: string) => ({ type: "content", content: { type: "text", text: value } });
    const rows = projectAcpEvents([
      event(1, "tool_call", { toolCallId: "t", title: "Edit", status: "in_progress", content: [diff, text("first")] }),
      event(2, "tool_call_update", { toolCallId: "t", status: "in_progress", append: true, content: [text(" more")] }),
    ], true);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({
      output: "first more",
      diffs: [{ path: "main.tex" }],
    });
  });

  it("records the turn of every row", () => {
    const rows = projectAcpEvents([chunk(1, "Hello")], false);
    expect(rows[0].msg.turnId).toBe("turn-1");
  });
});

describe("ACP failures Oleafly reports", () => {
  const coded = (code: string, params: Record<string, string> = {}) =>
    `${APP_ERROR_PREFIX}${JSON.stringify({ code, params, detail: null })}`;

  afterEach(async () => {
    resetDisplayHomes();
    await applyLocale("en");
  });

  it("shows a coded turn error and a coded notice in the app's language", async () => {
    await applyLocale("zh-Hans");
    const rows = projectAcpEvents([
      chunk(1, "Reading the manuscript."),
      event(2, "notice", {
        severity: "warning",
        title: coded("acp.notice.outside_project"),
        description: coded("acp.notice.outside_project_path", { path: "/etc/hosts" }),
      }),
      event(3, "turn_complete", { stopReason: "error", error: coded("acp.session.silent", { minutes: "20" }) }),
    ], false);

    const notice = `${zhErrors.acp.notice.outside_project}: ${zhErrors.acp.notice.outside_project_path.replace("{{path}}", "/etc/hosts")}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.notices).toEqual([notice]);
    expect(rows[0].msg.content).toBe(zhErrors.acp.session.silent.replace("{{minutes}}", "20"));
    expect(JSON.stringify(rows)).not.toContain(APP_ERROR_PREFIX);
  });

  it("shows paths in a coded error with the home folder as ~", () => {
    setDisplayHomes(["/Users/ada"]);
    const rows = projectAcpEvents([
      event(1, "status", {
        status: "failed",
        error: coded("acp.start.spawn_failed", { kind: "NotFound", path: "/Users/ada/bin/agent" }),
      }),
    ], false);
    expect(rows[0].msg.content).toBe(
      "The agent could not be started. Check its installation and executable permissions. (NotFound: ~/bin/agent)",
    );
  });

  it("says a coded failure once when the status repeats it", () => {
    const failure = coded("acp.session.no_reply_with_output", { output: "panic: boom" });
    const rows = projectAcpEvents([
      chunk(1, "Working on it"),
      event(2, "turn_complete", { stopReason: "error", error: failure }),
      event(3, "status", { status: "disconnected", error: failure }),
    ], false);
    expect(rows).toHaveLength(1);
    expect(rows[0].msg.interimText?.map((run) => run.text)).toEqual(["Working on it"]);
    expect(rows[0].msg.content).toBe("The agent disconnected before replying. Last output from the agent: panic: boom");
  });

  it("passes plain errors and notices from older records through unchanged", () => {
    const rows = projectAcpEvents([
      event(1, "notice", { severity: "warning", title: "The agent ended its turn without replying.", description: "Check the agent's model and sign-in, then try again." }),
      event(2, "turn_complete", { stopReason: "error", error: "The agent did not reply in time and was stopped." }),
    ], false);
    expect(rows[0].msg.notices).toEqual(["The agent ended its turn without replying.: Check the agent's model and sign-in, then try again."]);
    expect(rows[0].msg.content).toBe("The agent did not reply in time and was stopped.");
  });
});

describe("ACP turns", () => {
  const at = (sequence: number, kind: string, data: Record<string, unknown>, timestamp: number, turnId = "turn-1"): AcpEvent =>
    ({ ...event(sequence, kind, data, turnId), timestamp });
  const say = (sequence: number, value: string, timestamp: number, turnId = "turn-1") =>
    at(sequence, "agent_message_chunk", { content: { type: "text", text: value } }, timestamp, turnId);

  it("opens the turn's reply as soon as the prompt arrives", () => {
    const rows = projectAcpEvents([at(1, "user_message", { text: "Fix the intro" }, 1_000)], true);
    expect(rows.map((row) => row.msg.role)).toEqual(["user", "assistant"]);
    expect(rows[0].live).toBe(false);
    expect(rows[1]).toMatchObject({ live: true, turn: { startedAt: 1_000, status: "running" }, msg: { content: "" } });
  });

  it("folds a five-tool turn into one reply that knows how long it worked", () => {
    const reads = Array.from({ length: 5 }, (_, index) =>
      at(index + 2, "tool_call", { toolCallId: `read-${index}`, title: `Read part ${index + 1}`, status: "completed" }, 2_000 + index * 1_000));
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Read the paper" }, 1_000),
      ...reads,
      say(7, "It reads well.", 7_500),
      at(8, "turn_complete", { stopReason: "end_turn" }, 8_000),
    ], false);
    expect(rows).toHaveLength(2);
    expect(rows[1].msg.toolCalls).toHaveLength(5);
    expect(rows[1].msg.content).toBe("It reads well.");
    expect(rows[1].turn).toEqual({ startedAt: 1_000, endedAt: 8_000, workMs: 7_000, status: "done" });
    expect(rows[1].live).toBe(false);
  });

  it("marks tools that ran after the answer started as trailing work", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Fix and save" }, 1),
      at(2, "tool_call", { toolCallId: "edit", title: "Edit intro", status: "completed" }, 2),
      say(3, "I fixed the intro.", 3),
      at(4, "tool_call", { toolCallId: "save", title: "Save notes", status: "completed" }, 4),
      at(5, "turn_complete", { stopReason: "end_turn" }, 5),
    ], false);
    expect(rows[1].msg).toMatchObject({ content: "I fixed the intro.", answerBeforeTool: 1 });
    expect(rows[1].msg).not.toHaveProperty("interimText");
  });

  it("turns earlier commentary into interim text once the agent writes again", () => {
    const project = createAcpProjector();
    const opening = [
      at(1, "user_message", { text: "Check it" }, 1),
      say(2, "Reading first.", 2),
      at(3, "tool_call", { toolCallId: "read", title: "Read main.tex", status: "completed" }, 3),
    ];
    expect(project(opening, true)[1].msg).toMatchObject({ content: "Reading first.", answerBeforeTool: 0 });
    const rows = project([...opening, say(4, "All good.", 4)], true);
    expect(rows[1].msg).toMatchObject({
      content: "All good.",
      interimText: [{ id: "session-1:2", text: "Reading first.", beforeTool: 0 }],
    });
    expect(rows[1].msg).not.toHaveProperty("answerBeforeTool");
  });

  it("changes only the answer while its tokens stream", () => {
    const project = createAcpProjector();
    const opening = [
      at(1, "user_message", { text: "Check it" }, 1),
      say(2, "Reading first.", 2),
      at(3, "tool_call", { toolCallId: "read", title: "Read main.tex", status: "completed" }, 3),
      say(4, "All", 4),
    ];
    const first = project(opening, true);
    const second = project([...opening, say(5, " good.", 5)], true);
    expect(second[0]).toBe(first[0]);
    expect(second[1].msg.content).toBe("All good.");
    expect(second[1].msg.interimText).toBe(first[1].msg.interimText);
    expect(second[1].msg.toolCalls).toBe(first[1].msg.toolCalls);
    expect(second[1].msg.turn).toBe(first[1].msg.turn);
  });

  it("keeps settled turns as they were while a later turn streams", () => {
    const project = createAcpProjector();
    const opening = [
      at(1, "user_message", { text: "One" }, 1),
      say(2, "First.", 2),
      at(3, "turn_complete", { stopReason: "end_turn" }, 3),
      at(4, "user_message", { text: "Two" }, 4, "turn-2"),
      say(5, "Sec", 5, "turn-2"),
    ];
    const first = project(opening, true);
    const second = project([...opening, say(6, "ond.", 6, "turn-2")], true);
    expect(second.slice(0, 3).every((entry, index) => entry === first[index])).toBe(true);
    expect(second[3].msg.content).toBe("Second.");
  });

  it("times a thought until the agent moves on", () => {
    const thinking = [
      at(1, "user_message", { text: "Think" }, 1_000),
      at(2, "agent_thought_chunk", { content: { type: "text", text: "Weighing" } }, 2_000),
      at(3, "agent_thought_chunk", { content: { type: "text", text: " options" } }, 3_000),
    ];
    expect(projectAcpEvents(thinking, true)[1].msg.reasoningBlocks?.[0].ms).toBeUndefined();
    const rows = projectAcpEvents([...thinking, say(4, "Decided.", 6_500)], true);
    expect(rows[1].msg.reasoningBlocks).toEqual([{ id: "session-1:2", text: "Weighing options", beforeTool: 0, ms: 4_500 }]);
  });

  it("leaves a thought untimed when its turn never ended and the next prompt comes hours later", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Think" }, 1_000),
      at(2, "agent_thought_chunk", { content: { type: "text", text: "Weighing" } }, 2_000),
      at(3, "user_message", { text: "Are you there?" }, 18_000_000, "turn-2"),
    ], false);
    expect(rows[1].msg.reasoningBlocks).toEqual([{ id: "session-1:2", text: "Weighing", beforeTool: 0 }]);
  });

  it("splits a turn at a steer and continues it under the steered message", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Review the paper" }, 1_000),
      say(2, "Starting with the intro.", 2_000),
      at(3, "user_message", { text: "Skip the intro", steered: true }, 4_000),
      say(4, "Moving to the methods.", 5_000),
      at(5, "turn_complete", { stopReason: "end_turn" }, 9_000),
    ], false);
    expect(rows.map((row) => [row.msg.role, row.msg.content])).toEqual([
      ["user", "Review the paper"],
      ["assistant", "Starting with the intro."],
      ["user", "Skip the intro"],
      ["assistant", "Moving to the methods."],
    ]);
    expect(rows[1].turn).toEqual({ startedAt: 1_000, endedAt: 4_000, workMs: 3_000, status: "done" });
    expect(rows[2].msg.steered).toBe(true);
    expect(rows[3].turn).toEqual({ startedAt: 4_000, endedAt: 9_000, workMs: 5_000, status: "done", continued: true });
  });

  it("splits only once after back-to-back steers", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Review the paper" }, 1_000),
      at(2, "user_message", { text: "Only the intro", steered: true }, 2_000),
      at(3, "user_message", { text: "And the title", steered: true }, 3_000),
      say(4, "Both are fine.", 4_000),
      at(5, "turn_complete", { stopReason: "end_turn" }, 6_000),
    ], false);
    expect(rows.map((row) => row.msg.role)).toEqual(["user", "user", "user", "assistant"]);
    expect(rows[3].turn).toEqual({ startedAt: 1_000, endedAt: 6_000, workMs: 5_000, status: "done" });
  });

  it("says when the user stopped a turn and when it failed", () => {
    const prompt = at(1, "user_message", { text: "Go" }, 1);
    expect(projectAcpEvents([prompt, at(2, "turn_complete", { stopReason: "cancelled" }, 5)], false)[1].turn)
      .toEqual({ startedAt: 1, endedAt: 5, workMs: 4, status: "stopped" });
    expect(projectAcpEvents([prompt, at(2, "status", { status: "cancelled" }, 3)], false)[1].turn?.status).toBe("stopped");
    expect(projectAcpEvents([prompt, at(2, "status", { status: "disconnected" }, 3)], false)[1].turn?.status).toBe("stopped");
    expect(projectAcpEvents([prompt, at(2, "status", { status: "failed", error: "boom" }, 3)], false)[1].msg)
      .toMatchObject({ content: "boom", failed: true, turn: { status: "failed" } });
  });

  it("keeps a finished turn as it was when the agent fails later", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Go" }, 1),
      say(2, "Done.", 2),
      at(3, "turn_complete", { stopReason: "end_turn" }, 3),
      at(4, "status", { status: "disconnected", error: "connection lost" }, 60_000),
    ], false);
    expect(rows).toHaveLength(3);
    expect(rows[1].msg).toMatchObject({ content: "Done.", turn: { status: "done" } });
    expect(rows[1].msg.failed).toBeUndefined();
    expect(rows[2].msg).toMatchObject({ role: "assistant", content: "connection lost", failed: true });
    expect(rows[2].msg.turn).toBeUndefined();
  });

  it("settles an unfinished turn when the session stops running", () => {
    const project = createAcpProjector();
    const events = [
      at(1, "user_message", { text: "Build" }, 1),
      at(2, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "in_progress" }, 2),
    ];
    expect(project(events, true)[1]).toMatchObject({ live: true, turn: { status: "running" } });
    const settled = project(events, false);
    expect(settled[1]).toMatchObject({ live: false, turn: { startedAt: 1, status: "done" } });
    expect(settled[1].msg.toolCalls?.[0]).toMatchObject({ status: "done", interrupted: true });
  });

  it("does not show a finished turn as live while the next prompt is on its way", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Go" }, 1),
      say(2, "Done.", 2),
      at(3, "turn_complete", { stopReason: "end_turn" }, 3),
    ], true);
    expect(rows[1].live).toBe(false);
  });

  it("ends a turn that never finished when the next prompt starts", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "One" }, 1),
      at(2, "tool_call", { toolCallId: "build", title: "Run latexmk", status: "in_progress" }, 2),
      at(3, "user_message", { text: "Two" }, 3, "turn-2"),
    ], true);
    expect(rows[1].msg.turn?.status).toBe("done");
    expect(rows[1].msg.toolCalls?.[0]).toMatchObject({ status: "done", interrupted: true, endedAt: 3 });
    expect(rows[3]).toMatchObject({ live: true, turn: { startedAt: 3, status: "running" } });
  });

  it("moves the plan to the reply its update came with after a steer", () => {
    const events = [
      at(1, "user_message", { text: "Fix the proof" }, 1),
      at(2, "plan", { entries: [{ content: "Read", status: "in_progress" }] }, 2),
      at(3, "user_message", { text: "Faster", steered: true }, 3),
      say(4, "On it.", 4),
    ];
    expect(projectAcpEvents(events, true).map((row) => row.todos?.length ?? 0)).toEqual([0, 1, 0, 0]);
    const rows = projectAcpEvents([
      ...events,
      at(5, "plan", { entries: [{ content: "Read", status: "completed" }, { content: "Fix", status: "unknown" }] }, 5),
    ], true);
    expect(rows.map((row) => row.todos?.length ?? 0)).toEqual([0, 0, 0, 2]);
    expect(rows[3].todos?.map((todo) => todo.status)).toEqual(["completed", "pending"]);
    expect(rows[3]).toMatchObject({ live: true, msg: { content: "On it." } });
  });

  it("points the live reply at the call the oldest request waits on", () => {
    const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }];
    const events = [
      at(1, "user_message", { text: "Edit both" }, 1),
      at(2, "tool_call", { toolCallId: "first", title: "Edit a.tex", kind: "edit", status: "pending" }, 2),
      at(3, "tool_call", { toolCallId: "second", title: "Edit b.tex", kind: "edit", status: "pending" }, 3),
      at(4, "permission", { id: "p1", toolCallId: "first", title: "Edit a.tex?", options }, 4),
      at(5, "permission", { id: "p2", toolCallId: "second", title: "Edit b.tex?", options }, 5),
    ];
    const project = createAcpProjector();
    const waiting = project(events, true);
    expect(waiting[1]).toMatchObject({ live: true, approvalWaiting: true, approvalWaitingId: "first" });
    expect(project(events, true)[1]).toBe(waiting[1]);
    const next = project([...events, at(6, "permission_resolved", { id: "p1", optionId: "yes", outcome: "selected" }, 6)], true);
    expect(next[1]).not.toBe(waiting[1]);
    expect(next[1]).toMatchObject({ approvalWaiting: true, approvalWaitingId: "second" });
    expect(projectAcpEvents(events, false)[1]).not.toHaveProperty("approvalWaitingId");
    const unnamed = projectAcpEvents([events[0], at(2, "permission", { id: "p3", title: "Run it?", options }, 2)], true);
    expect(unnamed[1].approvalWaiting).toBe(true);
    expect(unnamed[1]).not.toHaveProperty("approvalWaitingId");
  });

  it("stops waiting on a request whose turn ended without an answer", () => {
    const rows = projectAcpEvents([
      at(1, "user_message", { text: "Edit" }, 1),
      at(2, "permission", { id: "p1", toolCallId: "edit", title: "Edit?", options: [] }, 2),
      at(3, "turn_complete", { stopReason: "end_turn" }, 3),
      at(4, "user_message", { text: "Again" }, 4, "turn-2"),
    ], true);
    expect(rows.at(-1)).toMatchObject({ live: true });
    expect(rows.at(-1)).not.toHaveProperty("approvalWaiting");
  });
});

describe("ACP tool rows", () => {
  it("keeps each call's kind, subjects and exit code once it settled", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Build" }),
      event(2, "tool_call", { toolCallId: "build", title: "Run make", kind: "execute", status: "in_progress", rawInput: { command: "make all", env: { TOKEN: "x" } } }),
      event(3, "tool_call_update", { toolCallId: "build", status: "failed", rawOutput: { exit_code: 2, stdout: "boom" } }),
      event(4, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    const tool = rows[1].msg.toolCalls?.[0];
    expect(tool).toMatchObject({ kind: "execute", status: "error", startedAt: 2, endedAt: 3 });
    expect(JSON.parse(tool?.input ?? "{}")).toEqual({ command: "make all" });
    expect(JSON.parse(tool?.meta ?? "{}")).toEqual({ exitCode: 2 });
  });

  it("marks a compaction so the rows draw it as a notice", () => {
    const rows = projectAcpEvents([event(1, "compaction", { compactionId: "c1", status: "completed", summary: "Kept the plan." })], false);
    expect(rows[0].msg.toolCalls?.[0]).toMatchObject({ id: "compaction:c1", kind: "compaction", status: "done" });
  });

  it("records the answer to a permission on the call it gated", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Edit" }),
      event(2, "tool_call", { toolCallId: "edit", title: "Edit main.tex", kind: "edit", status: "pending" }),
      event(3, "permission", { id: "p1", toolCallId: "edit", title: "Edit main.tex?", options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] }),
      event(4, "permission_resolved", { id: "p1", optionId: "no", outcome: "selected" }),
      event(5, "tool_call_update", { toolCallId: "edit", status: "failed" }),
      event(6, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    expect(rows[1].msg.toolCalls).toHaveLength(1);
    expect(rows[1].msg.toolCalls?.[0]).toMatchObject({ id: "edit", approvalOutcome: "declined", approval: "rejected", status: "error" });
  });

  it("draws no approval for a request Oleafly answered itself, but keeps the person's own answers", () => {
    const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }];
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Read the skill" }),
      event(2, "tool_call", { toolCallId: "read", title: "Read SKILL.md", kind: "read", status: "pending" }),
      event(3, "permission", { id: "p1", toolCallId: "read", title: "Read SKILL.md?", options }),
      event(4, "permission_resolved", { id: "p1", optionId: "yes", outcome: "selected", automatic: true }),
      event(5, "permission", { id: "p2", title: "Run the task command?", options }),
      event(6, "permission_resolved", { id: "p2", optionId: null, outcome: "cancelled", automatic: true }),
      event(7, "tool_call", { toolCallId: "edit", title: "Edit main.tex", kind: "edit", status: "pending" }),
      event(8, "permission", { id: "p3", toolCallId: "edit", title: "Edit main.tex?", options }),
      event(9, "permission_resolved", { id: "p3", optionId: null, outcome: "cancelled" }),
      event(10, "turn_complete", { stopReason: "end_turn" }),
    ], false);
    const tools = rows[1].msg.toolCalls ?? [];
    expect(tools.map((tool) => tool.id)).toEqual(["read", "edit"]);
    expect(tools[0]).not.toHaveProperty("approvalOutcome");
    expect(tools[1]).toMatchObject({ approvalOutcome: "dismissed" });
  });

  it("adds a lone approval for a call the agent never reported", () => {
    const rows = projectAcpEvents([
      event(1, "user_message", { text: "Read" }),
      event(2, "permission", { id: "p2", toolCallId: "ghost", title: "Read E2E evidence", options: [{ optionId: "ok", name: "Allow", kind: "allow_always" }] }),
      event(3, "permission_resolved", { id: "p2", optionId: "ok", outcome: "selected" }),
      event(4, "permission", { id: "p3", title: "Something else", options: [] }),
      event(5, "permission_resolved", { id: "p3", optionId: null, outcome: "cancelled" }),
      event(6, "permission", { id: "p4", title: "Expired", options: [] }),
      event(7, "permission_resolved", { id: "p4", outcome: "cancelled" }),
    ], false);
    expect(rows[1].msg.toolCalls).toEqual([
      { id: "approval:p2", name: "Read E2E evidence", status: "done", kind: "approval", approvalOutcome: "approvedAlways", startedAt: 3, endedAt: 3 },
      { id: "approval:p3", name: "Something else", status: "done", kind: "approval", approvalOutcome: "dismissed", startedAt: 5, endedAt: 5 },
    ]);
  });

  it("settles running calls by how the turn ended", () => {
    const run = (end: AcpEvent) =>
      projectAcpEvents([event(1, "user_message", { text: "Go" }), event(2, "tool_call", { toolCallId: "t", title: "Work", status: "in_progress" }), end], false)[1]
        .msg.toolCalls?.[0];
    expect(run(event(3, "turn_complete", { stopReason: "end_turn" }))).toMatchObject({ status: "done" });
    expect(run(event(3, "turn_complete", { stopReason: "cancelled" }))).toMatchObject({ status: "done", interrupted: true });
    expect(run(event(3, "status", { status: "failed" }))).toMatchObject({ status: "error" });
  });
});
