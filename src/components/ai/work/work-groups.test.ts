import { describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import type { ChatMessage, ToolEntry } from "@/store/chats";
import { summarizeGroup, toolRowModel, type WorklogT } from "./tool-labels";
import { planWorkRows, thinkingRowShown, thoughtLine, type WorkPlanInput, type WorkRowPlan } from "./work-groups";

const t = i18n.getFixedT("en", "worklog") as WorklogT;

let counter = 0;

function tool(name: string, args: Record<string, unknown> = {}, extra: Partial<ToolEntry> = {}): ToolEntry {
  counter += 1;
  return { id: `${name}-${counter}`, name, status: "done", input: JSON.stringify(args), ...extra };
}

function read(path: string, extra: Partial<ToolEntry> = {}) {
  return tool("read_file", { path }, extra);
}

function run(command: string, extra: Partial<ToolEntry> = {}) {
  return tool("run_command", { command }, extra);
}

function message(toolCalls: ToolEntry[], extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id: "m1", role: "assistant", content: "", toolCalls, ...extra };
}

function plan(msg: ChatMessage, input: Partial<Omit<WorkPlanInput, "msg">> = {}): readonly WorkRowPlan[] {
  return planWorkRows({ msg, live: false, activity: undefined, approvalWaiting: false, hasTodos: false, ...input });
}

function shape(rows: readonly WorkRowPlan[]): string[] {
  return rows.map((row) => {
    switch (row.type) {
      case "tool":
        return `tool:${row.model.label}${row.waiting ? " (waiting)" : ""}`;
      case "group":
        return `group:${row.summary}`;
      case "live":
        return `live:${row.label}${row.shining ? " (shining)" : ""}`;
      case "thinking":
        return `thinking:${row.label}`;
      case "approval":
        return `approval:${row.outcome}`;
      case "thought":
        return "thought";
      case "interim":
        return "interim";
      case "subagent":
        return `subagent:${row.subagent.id}`;
      default:
        return row.type;
    }
  });
}

function models(entries: ToolEntry[]) {
  return entries.map((entry) => toolRowModel(entry, { live: false, t }));
}

describe("summarizeGroup", () => {
  it("names at most two buckets, state changes first, and counts the rest", () => {
    const entries = [read("a.tex"), read("b.tex"), read("c.tex"), run("pnpm test"), run("pnpm lint"), tool("write_file", { path: "a.tex" })];
    expect(summarizeGroup(models(entries), t)).toBe("Ran 2 commands, changed 1 file, and performed 3 other actions");
  });

  it("joins two buckets in the order they were first seen", () => {
    const entries = [read("a.tex"), read("b.tex"), tool("search_project", { query: "x" })];
    expect(summarizeGroup(models(entries), t)).toBe("Read 2 files and searched 1 time");
  });

  it("counts the same file read twice once", () => {
    expect(summarizeGroup(models([read("a.tex"), read("a.tex")]), t)).toBe("Read 1 file");
  });

  it("names an integration and desktop apps first", () => {
    const github = tool("mcp_ext_github_search_0123456789ab", {}, {
      input: JSON.stringify({ mcp: { server: "GitHub", tool: "search" } }),
    });
    expect(summarizeGroup(models([read("a.tex"), github]), t)).toBe("Used GitHub integration and read 1 file");
    const safari = tool("desktop_apps", { tool: "click", args: { app_name: "Safari" } });
    const notes = tool("desktop_apps", { tool: "type", args: { app_name: "Notes" } });
    expect(summarizeGroup(models([safari, notes, run("ls")]), t)).toBe("Used Safari and Notes and ran 1 command");
  });

  it("counts other tools last", () => {
    expect(summarizeGroup(models([tool("toggle_theme"), tool("list_notes")]), t)).toBe("Used 2 tools");
  });
});

describe("planWorkRows settled", () => {
  it("groups consecutive tools and lets a thought join", () => {
    const msg = message([read("a.tex"), read("b.tex")], {
      reasoningBlocks: [{ id: "r1", text: "Check the intro", ms: 400, beforeTool: 1 }],
    });
    const rows = plan(msg);
    expect(shape(rows)).toEqual(["group:Read 2 files"]);
    const group = rows[0];
    expect(group.type === "group" && group.items.map((item) => item.type)).toEqual(["tool", "thought", "tool"]);
    expect(group.key).toBe(`group:${msg.toolCalls?.[0].id}`);
  });

  it("keeps one tool a row and makes one tool plus a thought a header", () => {
    expect(shape(plan(message([read("a.tex")])))).toEqual(["tool:Read a.tex"]);
    const withThought = message([read("a.tex")], {
      reasoningBlocks: [{ id: "r1", text: "Look first", ms: 100, beforeTool: 0 }],
    });
    expect(shape(plan(withThought))).toEqual(["group:Read 1 file"]);
  });

  it("reads a run of only thoughts as Thought", () => {
    const msg = message([], {
      reasoningBlocks: [
        { id: "r1", text: "One", ms: 100, beforeTool: 0 },
        { id: "r2", text: "Two", ms: 100, beforeTool: 0 },
      ],
    });
    expect(shape(plan(msg))).toEqual(["group:Thought (×2)"]);
    expect(shape(plan(message([], { reasoningBlocks: [{ id: "r1", text: "One", ms: 1, beforeTool: 0 }] })))).toEqual(["thought"]);
  });

  it("breaks groups at commentary, failures, outcomes, resolved approvals and the todo row", () => {
    const failed = read("bad.tex", { status: "error" });
    const gated = run("rm -rf build", { approvalOutcome: "approvedAlways", approval: "approved" });
    const msg = message(
      [read("a.tex"), read("b.tex"), read("c.tex"), failed, read("d.tex"), read("e.tex"), tool("literature_search", { query: "x" }), read("f.tex"), read("g.tex"), gated],
      { interimText: [{ id: "i1", text: "Now the next part.", beforeTool: 2 }] },
    );
    expect(shape(plan(msg, { hasTodos: true }))).toEqual([
      "todo",
      "group:Read 2 files",
      "interim",
      "tool:Read c.tex",
      "tool:Failed to read bad.tex",
      "group:Read 2 files",
      "tool:Searched papers for x",
      "group:Read 2 files",
      "approval:approvedAlways",
      "tool:rm -rf build",
    ]);
  });

  it("leaves a call that was simply approved in its group", () => {
    const approved = (path: string) => read(path, { approvalOutcome: "approved", approval: "approved" });
    expect(shape(plan(message([approved("a.tex"), approved("b.tex"), approved("c.tex")])))).toEqual(["group:Read 3 files"]);
    const lone: ToolEntry = { id: "approval:p1", name: "Allow edits", kind: "approval", status: "done", approvalOutcome: "approved" };
    expect(shape(plan(message([lone])))).toEqual(["approval:approved"]);
  });

  it("keeps outcomes, failures and subagent cards outside the fold", () => {
    const spawn = tool("spawn_agent", { task_name: "review" }, { output: JSON.stringify({ id: "agent-1", taskPath: "/r", status: "running" }) });
    const msg = message([read("a.tex"), spawn, read("bad.tex", { status: "error" }), read("b.tex")], {
      subagents: [
        { id: "agent-1", label: "review", state: "done" },
        { id: "agent-2", label: "later", state: "done" },
      ],
    });
    const rows = plan(msg);
    expect(shape(rows)).toEqual(["tool:Read a.tex", "subagent:agent-1", "tool:Failed to read bad.tex", "tool:Read b.tex", "subagent:agent-2"]);
    expect(rows.map((row) => row.kept)).toEqual([false, true, true, false, true]);
  });

  it("hides the todo tools and draws a lone approval only as its resolved row", () => {
    const lone: ToolEntry = { id: "approval:p1", name: "Allow edits", kind: "approval", status: "done", approvalOutcome: "declined" };
    expect(shape(plan(message([tool("update_todos"), lone, read("a.tex")])))).toEqual(["approval:declined", "tool:Read a.tex"]);
  });

  it("keeps 1,000 entries in their order", () => {
    const entries = Array.from({ length: 1_000 }, (_, index) =>
      index % 2 === 0 ? read(`f${index}.tex`, { status: "error" }) : run(`echo ${index}`, { status: "error", meta: JSON.stringify({ exit_code: 1 }) }),
    );
    const rows = plan(message(entries));
    expect(rows).toHaveLength(1_000);
    expect(rows.map((row) => (row.type === "tool" ? row.index : -1))).toEqual(entries.map((_, index) => index));
  });

  it("splits rows by the answer they sit before or after", () => {
    const msg = message([read("a.tex"), read("b.tex"), read("c.tex"), read("d.tex")], { answerBeforeTool: 2 });
    const rows = plan(msg);
    expect(rows.map((row) => `${row.side}:${row.type === "group" ? row.summary : row.type}`)).toEqual([
      "before:Read 2 files",
      "after:Read 2 files",
    ]);
  });

  it("puts thoughts and commentary written after the answer after it too", () => {
    const msg = message([read("a.tex"), read("b.tex")], {
      answerBeforeTool: 1,
      reasoningBlocks: [{ id: "r1", text: "Look again", ms: 50, beforeTool: 2 }],
      interimText: [{ id: "i1", text: "One more thing.", beforeTool: 2 }],
    });
    expect(plan(msg).map((row) => `${row.side}:${row.type}`)).toEqual(["before:tool", "after:group", "after:interim"]);
  });

  it("reads the single reasoning text of an older reply as one thought", () => {
    const rows = plan(message([], { reasoning: "Check the intro first", reasoningMs: 300 }));
    expect(shape(rows)).toEqual(["thought"]);
    expect(rows[0].type === "thought" && rows[0].block).toEqual({ text: "Check the intro first", ms: 300, beforeTool: 0 });
  });

  it("keys rows of entries saved without ids by their place in the turn", () => {
    const legacy = (entry: ToolEntry): ToolEntry => {
      const { id: _id, ...rest } = entry;
      return rest;
    };
    const picture = legacy(tool("preview_figure", {}, { image: "data:image/png;base64,iVBORw0KGgo=" }));
    const msg = message([legacy(read("a.tex")), legacy(run("ls")), legacy(read("b.tex", { status: "error" })), picture], {
      reasoningBlocks: [{ text: "Plan", ms: 20, beforeTool: 1 }],
    });
    expect(plan(msg).map((row) => row.key)).toEqual(["group:legacy-0", "tool:legacy-2", "tool:legacy-3", "picture:3"]);
    const approval: ToolEntry = { name: "Allow edits", kind: "approval", status: "done", approvalOutcome: "declined" };
    const notice = legacy(tool("compact", {}, { kind: "compaction" }));
    expect(plan(message([approval, notice])).map((row) => row.key)).toEqual(["approval:legacy-0", "notice:legacy-1"]);
  });

  it("marks a group of different kinds of steps as mixed", () => {
    const rows = plan(message([read("a.tex"), run("ls")]));
    expect(rows.map((row) => (row.type === "group" ? row.glyph : row.type))).toEqual(["mixed"]);
    expect(plan(message([read("a.tex"), read("b.tex")])).map((row) => (row.type === "group" ? row.glyph : row.type))).toEqual([
      "read",
    ]);
  });

  it("keeps only the newest compaction notice outside the fold, and the last picture of the turn", () => {
    const first = tool("compact", {}, { kind: "compaction" });
    const second = tool("compact", {}, { kind: "compaction" });
    const older = tool("preview_figure", {}, { image: "data:image/png;base64,iVBORw0KGgo=" });
    const newer = tool("preview_figure", {}, { image: "data:image/png;base64,iVBORw0KGgo=" });
    const rows = plan(message([first, older, second, newer]));
    expect(rows.filter((row) => row.type === "notice").map((row) => [row.key, row.kept])).toEqual([
      [`notice:${first.id}`, false],
      [`notice:${second.id}`, true],
    ]);
    expect(rows.filter((row) => row.type === "picture").map((row) => row.key)).toEqual([`picture:${newer.id}`]);
    expect(plan(message([first, newer]), { live: true, activity: null }).some((row) => row.type === "picture")).toBe(false);
  });
});

describe("planWorkRows live", () => {
  it("draws the trailing stretch as one live row labelled by the newest running entry", () => {
    const msg = message([read("a.tex"), run("pnpm test", { status: "running" }), read("b.tex")]);
    expect(shape(plan(msg, { live: true, activity: "Thinking" }))).toEqual(["live:Running pnpm (shining)"]);
  });

  it("says Ran pnpm once it finished while the turn still shines", () => {
    const msg = message([read("a.tex"), run("pnpm test")]);
    expect(shape(plan(msg, { live: true, activity: "Thinking" }))).toEqual(["live:Ran pnpm (shining)"]);
  });

  it("lets a failed newest tool stand alone with the thinking row after it", () => {
    const msg = message([read("a.tex"), read("b.tex"), run("pnpm test", { status: "error", meta: JSON.stringify({ exit_code: 1 }) })]);
    expect(shape(plan(msg, { live: true, activity: "Thinking" }))).toEqual([
      "group:Read 2 files",
      "tool:pnpm test",
      "thinking:Thinking",
    ]);
  });

  it("stops the shine and hides the thinking row while an approval waits", () => {
    const msg = message([read("a.tex"), run("rm -rf build", { status: "running" })]);
    expect(shape(plan(msg, { live: true, activity: "Thinking", approvalWaiting: true }))).toEqual([
      "tool:Read a.tex",
      "tool:rm -rf build (waiting)",
    ]);
    expect(shape(plan(message([read("a.tex")]), { live: true, activity: "Thinking", approvalWaiting: true }))).toEqual([
      "live:Read a.tex",
    ]);
  });

  it("marks the oldest unanswered running call as waiting, not a later queued one", () => {
    const msg = message([
      tool("write_file", { path: "a.tex" }, { status: "running", approval: "approved" }),
      tool("wait_agent", { agent: "Scout" }, { status: "running" }),
      run("rm -rf build", { status: "running" }),
      read("b.tex", { status: "running" }),
    ]);
    const waiting = plan(msg, { live: true, activity: "Thinking", approvalWaiting: true }).filter(
      (row) => row.type === "tool" && row.waiting,
    );
    expect(waiting.map((row) => (row.type === "tool" ? row.entry.input : null))).toEqual([
      JSON.stringify({ command: "rm -rf build" }),
    ]);
  });

  it("marks exactly the call whose approval waits when its id is known", () => {
    const first = run("rm -rf build", { status: "running" });
    const second = run("git push", { status: "running" });
    const msg = message([read("a.tex"), first, second]);
    const waiting = (rows: readonly WorkRowPlan[]) =>
      rows.flatMap((row) => (row.type === "tool" && row.waiting ? [row.entry.id] : []));
    expect(waiting(plan(msg, { live: true, activity: "Thinking", approvalWaiting: true, approvalWaitingId: second.id }))).toEqual([
      second.id,
    ]);
    expect(waiting(plan(msg, { live: true, activity: "Thinking", approvalWaiting: true }))).toEqual([first.id]);
  });

  it("marks no row when the waiting id names no running row, and still stops the shine", () => {
    const done = run("ls");
    const other = run("rm -rf build", { status: "running" });
    const msg = message([done, other]);
    for (const approvalWaitingId of [done.id, "not-reported-yet"]) {
      const rows = plan(msg, { live: true, activity: "Thinking", approvalWaiting: true, approvalWaitingId });
      expect(rows.flatMap((row) => (row.type === "tool" && row.waiting ? [row.entry.id] : []))).toEqual([]);
      expect(shape(rows)).toEqual(["live:Running rm"]);
    }
  });

  it("treats a known waiting id as a waiting approval on its own", () => {
    const gated = run("rm -rf build", { status: "running" });
    const rows = plan(message([read("a.tex"), gated]), { live: true, activity: "Thinking", approvalWaitingId: gated.id });
    expect(shape(rows)).toEqual(["tool:Read a.tex", "tool:rm -rf build (waiting)"]);
  });

  it("draws an earlier stretch that still runs as a live row of its own", () => {
    const server = run("pnpm dev", { status: "running" });
    const msg = message([server, read("a.tex")], { interimText: [{ id: "i1", text: "The server is starting.", beforeTool: 1 }] });
    const rows = plan(msg, { live: true, activity: "Thinking" });
    expect(shape(rows)).toEqual(["live:Running pnpm (shining)", "interim", "live:Read a.tex (shining)"]);
    expect(rows.map((row) => row.key)).toEqual([`group:${server.id}`, "interim:i1", "live:m1"]);
    const settled = message([{ ...server, status: "done" }, read("a.tex")], { interimText: msg.interimText });
    expect(shape(plan(settled, { live: true, activity: "Thinking" }))).toEqual(["tool:pnpm dev", "interim", "live:Read a.tex (shining)"]);
  });

  it("still shows the thinking row after an earlier stretch that runs", () => {
    const interimText = [{ id: "i1", text: "The server is starting.", beforeTool: 1 }];
    const server = run("pnpm dev", { status: "running" });
    expect(shape(plan(message([server], { interimText }), { live: true, activity: "Thinking" }))).toEqual([
      "live:Running pnpm (shining)",
      "interim",
      "thinking:Thinking",
    ]);
    const gated = run("rm -rf build", { status: "running" });
    expect(
      shape(plan(message([server, gated], { interimText }), { live: true, activity: "Thinking", approvalWaitingId: gated.id })),
    ).toEqual(["live:Running pnpm", "interim", "tool:rm -rf build (waiting)"]);
  });

  it("keeps a trailing stretch that still runs live while reply text streams", () => {
    const msg = message([read("a.tex"), run("pnpm dev", { status: "running" })]);
    expect(shape(plan(msg, { live: true, activity: null }))).toEqual(["live:Running pnpm (shining)"]);
  });

  it("gives the thinking row the live row's key so one row turns from one into the other", () => {
    const key = (msg: ChatMessage, activity?: string | null) => plan(msg, { live: true, activity }).map((row) => row.key);
    const running = read("a.tex", { status: "running" });
    expect(key(message([]))).toEqual(["live:m1"]);
    expect(key(message([running]))).toEqual(["live:m1"]);
    expect(key(message([{ ...running, status: "done" }], { interimText: [{ id: "i1", text: "Next.", beforeTool: 1 }] }))).toEqual([
      `tool:${running.id}`,
      "interim:i1",
      "live:m1",
    ]);
  });

  it("shows neither the live row nor the thinking row while reply text streams", () => {
    const msg = message([read("a.tex"), read("b.tex")]);
    expect(shape(plan(msg, { live: true, activity: null }))).toEqual(["group:Read 2 files"]);
    expect(shape(plan(message([]), { live: true, activity: null }))).toEqual([]);
  });

  it("shows the thinking row with the activity label when nothing else is live", () => {
    expect(shape(plan(message([]), { live: true, activity: "Retrying (2/3)" }))).toEqual(["thinking:Retrying (2/3)"]);
    expect(shape(plan(message([]), { live: true }))).toEqual(["thinking:Thinking"]);
    const thinking = message([], { reasoningBlocks: [{ id: "r1", text: "", beforeTool: 0 }] });
    expect(shape(plan(thinking, { live: true }))).toEqual(["thought"]);
  });

  it("renders earlier stretches as settled groups", () => {
    const msg = message([read("a.tex"), read("b.tex"), read("c.tex")], {
      interimText: [{ id: "i1", text: "Next.", beforeTool: 2 }],
    });
    expect(shape(plan(msg, { live: true, activity: "Thinking" }))).toEqual(["group:Read 2 files", "interim", "live:Read c.tex (shining)"]);
  });

  it("keeps the live row's key while the stretch grows", () => {
    const first = message([read("a.tex", { status: "running" })]);
    const second = message([...(first.toolCalls ?? []), read("b.tex", { status: "running" })]);
    const key = (msg: ChatMessage) => plan(msg, { live: true, activity: "Thinking" }).map((row) => row.key);
    expect(key(first)).toEqual(["live:m1"]);
    expect(key(second)).toEqual(["live:m1"]);
  });

  it("marks a running row of a turn that ended as stopped", () => {
    const msg = message([read("a.tex", { status: "running" })]);
    expect(shape(plan(msg))).toEqual(["tool:Stopped reading a.tex"]);
  });

  it("says Thinking once the newest step of the live stretch is a thought in progress", () => {
    const msg = message([read("a.tex"), read("b.tex")], { reasoningBlocks: [{ id: "r1", text: "", beforeTool: 2 }] });
    const [row] = plan(msg, { live: true, activity: "Thinking" });
    expect(row.type === "live" && [row.label, row.thinking, row.thought]).toEqual(["Thinking", true, null]);
  });

  it("shows the newest finished thought above the live label", () => {
    const msg = message([read("a.tex", { status: "running" })], {
      reasoningBlocks: [{ id: "r1", text: "**Reading the intro** before the edit", ms: 30, beforeTool: 0 }],
    });
    const [row] = plan(msg, { live: true, activity: "Thinking" });
    expect(row.type === "live" && [row.label, row.thinking, row.thought]).toEqual(["Reading a.tex", false, "Reading the intro"]);
  });
});

describe("thoughtLine", () => {
  it("unwraps markdown markers but keeps underscores inside words and lone asterisks", () => {
    expect(thoughtLine("Call `read_file` on chapter_1.tex next")).toBe("Call read_file on chapter_1.tex next");
    expect(thoughtLine("Check that 2*3 is _really_ **six**.")).toBe("Check that 2*3 is really six.");
    expect(thoughtLine("**Planning the fix** then more")).toBe("Planning the fix");
    expect(thoughtLine("- See [the log](https://example.org) first")).toBe("See the log first");
  });

  it("has no line for a thought with no words in it", () => {
    expect(thoughtLine("")).toBeNull();
    expect(thoughtLine("- ")).toBeNull();
  });
});

describe("thinkingRowShown", () => {
  it("shows only while live, without a live row, an approval or streaming text", () => {
    expect(thinkingRowShown({ live: true, activity: "Thinking", liveRowShown: false, approvalWaiting: false })).toBe(true);
    expect(thinkingRowShown({ live: true, activity: undefined, liveRowShown: false, approvalWaiting: false })).toBe(true);
    expect(thinkingRowShown({ live: true, activity: null, liveRowShown: false, approvalWaiting: false })).toBe(false);
    expect(thinkingRowShown({ live: true, activity: "Thinking", liveRowShown: true, approvalWaiting: false })).toBe(false);
    expect(thinkingRowShown({ live: true, activity: "Thinking", liveRowShown: false, approvalWaiting: true })).toBe(false);
    expect(thinkingRowShown({ live: false, activity: "Thinking", liveRowShown: false, approvalWaiting: false })).toBe(false);
  });
});
