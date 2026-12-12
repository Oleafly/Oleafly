// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  openProjectLocation: vi.fn(async () => true),
  tree: [] as { path: string; is_dir: boolean }[],
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn() }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.openProjectLocation }));
vi.mock("@/store/files", () => ({ useFilesStore: { getState: () => ({ projectId: "project", tree: mocks.tree }) } }));

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import type { ToolApprovalRequest } from "@/lib/ai-tools";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { allowsProjectRule, toolApprovalView, useOpenChangedFile, type BuiltInApprovalHandlers } from "./tool-approval";

const row = enAi.approvalRow;
const approval = enAi.approval;

function handlers(extra: Partial<BuiltInApprovalHandlers> = {}): BuiltInApprovalHandlers {
  return { onApprove: vi.fn(), onDecline: vi.fn(), ...extra };
}

const research = {
  tool: "research_task_create",
  summary: "Create the task",
  researchTask: {
    title: "Survey",
    prompt: "Read the papers",
    goal: "Find gaps",
    skills: ["review", "search"],
    commands: "ask",
    network: true,
    reviewPlanFirst: false,
    timeBudgetMinutes: 30,
    start: true,
  },
} as unknown as ToolApprovalRequest;

const mcp = {
  tool: "mcp__files__1a2b3c_read_file",
  summary: "Use read_file from the Files MCP server",
  mcp: { server: "Files", tool: "read_file", argumentsPreview: '{\n  "path": "/Users/ada/paper/refs.bib"\n}' },
} as unknown as ToolApprovalRequest;

const write = {
  tool: "write_file",
  summary: "Write chapters/intro.tex",
  path: "/Users/ada/paper/chapters/intro.tex",
  diff: { path: "/Users/ada/paper/chapters/intro.tex", oldText: "a\nb\nc\n", newText: "a\nB\nc\nd\n" },
} as ToolApprovalRequest;

beforeEach(() => {
  mocks.openProjectLocation.mockClear();
  mocks.tree = [{ path: "/Users/ada/paper/chapters/intro.tex", is_dir: false }];
});

afterEach(() => {
  cleanup();
  resetDisplayHomes();
  document.body.replaceChildren();
});

describe("toolApprovalView", () => {
  it.each([
    [{ tool: "run_command", summary: "$ make", command: "make" }, "command", row.kind.command],
    [{ tool: "write_file", summary: "Write main.tex", path: "main.tex" }, "edit", row.kind.edit],
    [{ tool: "delete_file", summary: "Delete notes.tex", path: "notes.tex" }, "edit", row.kind.edit],
    [{ tool: "literature_search", summary: "Search scholarly indexes for LLMs" }, "internet", row.kind.internet],
    [mcp, "tool", row.kind.tool],
    [research, "task", row.kind.task],
    [{ tool: "create_note", summary: "Create the note", noteDraft: { title: "Ideas", excerpt: "" } }, "note", row.kind.note],
    [{ tool: "desktop_apps", summary: "Open Zotero" }, "permission", row.kind.permission],
  ] as const)("titles %o as a %s request", (req, kind, title) => {
    const view = toolApprovalView(req as unknown as ToolApprovalRequest, handlers());

    expect(view.kind).toBe(kind);
    expect(view.title).toBe(title);
  });

  it("sums each request up on one line, without the $ before a command and with home paths as ~", () => {
    setDisplayHomes(["/Users/ada"]);
    const summary = (req: ToolApprovalRequest) => toolApprovalView(req, handlers()).summary;

    expect(summary({ tool: "run_command", summary: "$ make\nmake test", command: "make &&\nmake test" })).toBe("make && make test");
    expect(summary({ tool: "run_command", summary: "$ ls" })).toBe("ls");
    expect(summary(write)).toBe("~/paper/chapters/intro.tex");
    expect(summary(mcp)).toBe('read_file { "path": "~/paper/refs.bib" }');
    expect(summary(research)).toBe("Survey");
    expect(summary({ tool: "delete_file", summary: "Delete /Users/ada/paper/notes.tex" })).toBe("Delete ~/paper/notes.tex");
  });

  it("carries the proposed old and new text of a write and counts its lines", () => {
    const view = toolApprovalView(write, handlers());

    expect(view.stat).toEqual({ added: 2, removed: 1 });
    expect(view.changes).toEqual([{ path: write.path, oldText: "a\nb\nc\n", newText: "a\nB\nc\nd\n" }]);
    expect(view.paths).toBeUndefined();
    expect(view.review).toBeUndefined();
    expect(view.code).toBeUndefined();
  });

  it("shows the text a new file will hold", () => {
    const create = {
      tool: "create_file",
      summary: "Create file ch1.tex",
      path: "ch1.tex",
      diff: { path: "ch1.tex", oldText: "", newText: "one\ntwo\n" },
    } as ToolApprovalRequest;
    const view = toolApprovalView(create, handlers());

    expect(view.kind).toBe("edit");
    expect(view.summary).toBe("ch1.tex");
    expect(view.stat).toEqual({ added: 2, removed: 0 });
    expect(view.changes).toEqual([{ path: "ch1.tex", oldText: "", newText: "one\ntwo\n" }]);
  });

  it("opens a change it has no text for at its file, except in the chat's own tree or before the file exists", () => {
    const { diff: _diff, ...blind } = write;
    const view = toolApprovalView(blind, handlers());

    expect(view.paths).toEqual([write.path]);
    expect(view.stat).toBeUndefined();
    view.review?.();
    expect(mocks.openProjectLocation).toHaveBeenCalledExactlyOnceWith({ path: write.path, line: 1 }, { opener: "assistant" });
    expect(toolApprovalView(blind, handlers(), { ownTree: true }).review).toBeUndefined();
    mocks.tree = [];
    expect(toolApprovalView(blind, handlers()).review).toBeUndefined();
  });

  it("keeps the request answerable when the file it asks about will not open", async () => {
    const gone = new Error("The file is gone");
    mocks.openProjectLocation.mockRejectedValueOnce(gone);
    const onApprove = vi.fn();
    const { diff: _diff, ...blind } = write;
    const view = toolApprovalView(blind, handlers({ onApprove }));

    view.review?.();
    await expect(mocks.openProjectLocation.mock.results[0]?.value).rejects.toBe(gone);
    view.onChoose("approve");

    expect(onApprove).toHaveBeenCalledOnce();
  });

  it("offers Decline and Approve, then Cancel, the session and the project rule only when it can", () => {
    const all = handlers({ onCancel: vi.fn(), onApproveSession: vi.fn(), onApproveProject: vi.fn() });

    expect(toolApprovalView(write, handlers()).options.map((option) => option.id)).toEqual(["decline", "approve"]);
    expect(toolApprovalView(write, all).options).toEqual([
      { id: "decline", label: row.decline, decision: "decline", testId: "approval-decline" },
      { id: "approve", label: row.approve, decision: "accept", testId: "approval-approve" },
      { id: "cancel", label: enCommon.actions.cancel, decision: "cancel", testId: "approval-cancel" },
      { id: "session", label: row.session, decision: "acceptForSession", testId: "approval-session" },
      { id: "project", label: row.project, decision: "acceptAlways", warning: row.projectWarning, testId: "approval-project" },
    ]);
  });

  it("sends each answer to its handler and hands back a pending one", async () => {
    const saved = Promise.resolve();
    const all = handlers({ onCancel: vi.fn(), onApproveSession: vi.fn(), onApproveProject: () => saved });
    const view = toolApprovalView(write, all);

    view.onChoose("approve");
    view.onChoose("session");
    view.onChoose("cancel");
    view.onChoose("decline");
    expect(view.onChoose("project")).toBe(saved);
    await saved;

    expect(all.onApprove).toHaveBeenCalledOnce();
    expect(all.onApproveSession).toHaveBeenCalledOnce();
    expect(all.onCancel).toHaveBeenCalledOnce();
    expect(all.onDecline).toHaveBeenCalledOnce();
  });

  it("puts the whole command in the detail box, with its folder only when it is not the open project's own", () => {
    const command = { tool: "run_command", summary: "$ make pdf", command: "make pdf", cwd: "/Users/ada/paper", projectId: "project" };
    const view = toolApprovalView(command, handlers());

    expect(view.code).toBe("make pdf");
    expect(view.note).toBeUndefined();
    expect(JSON.stringify(view)).not.toContain("/Users/ada/paper");

    const elsewhere = toolApprovalView({ ...command, cwd: "/Users/ada/trees/one", projectId: "project~0123456789ab" }, handlers());
    expect(elsewhere.fields).toEqual([{ label: approval.workingDirectory, value: "/Users/ada/trees/one", mono: true }]);
    expect(toolApprovalView({ ...command, projectId: undefined }, handlers()).fields).toEqual([
      { label: approval.workingDirectory, value: "/Users/ada/paper", mono: true },
    ]);
    expect(toolApprovalView({ ...command, cwd: undefined, projectId: undefined }, handlers()).fields).toBeUndefined();
  });

  it("shows an MCP call's server, tool and arguments with the note about where they go", () => {
    const view = toolApprovalView(mcp, handlers());

    expect(view.code).toContain('"path": "/Users/ada/paper/refs.bib"');
    expect(view.note).toBe(approval.mcpNote);
    expect(view.fields).toEqual([
      { label: approval.mcpServer, value: "Files", mono: true },
      { label: approval.toolLabel, value: "read_file", mono: true },
    ]);
  });

  it("lays a research task out as fields and its prompt", () => {
    const view = toolApprovalView(research, handlers());

    expect(view.note).toBe(approval.researchTask.note);
    expect(view.fields?.map((field) => [field.label, field.value])).toEqual([
      [approval.researchTask.title, "Survey"],
      [approval.researchTask.goal, "Find gaps"],
      [approval.researchTask.skills, "review, search"],
      [approval.researchTask.commands, approval.researchTask.commandsAsk],
      [approval.researchTask.network, enCommon.state.on],
      [approval.researchTask.timeBudget, approval.researchTask.minutes_other.replace("{{count}}", "30")],
      [approval.researchTask.planFirst, enCommon.actions.no],
      [approval.researchTask.startNow, enCommon.actions.yes],
    ]);
    expect(view.text).toEqual({ label: approval.researchTask.prompt, value: "Read the papers" });
  });

  it("leaves out a research task's empty goal and skills, and says when it keeps the defaults", () => {
    const plain = {
      ...research,
      researchTask: { title: "Survey", prompt: "Read", goal: "", skills: [], network: false, timeBudgetMinutes: null, reviewPlanFirst: true, start: false },
    } as unknown as ToolApprovalRequest;

    expect(toolApprovalView(plain, handlers()).fields?.map((field) => [field.label, field.value])).toEqual([
      [approval.researchTask.title, "Survey"],
      [approval.researchTask.commands, approval.researchTask.commandsAsk],
      [approval.researchTask.network, enCommon.state.off],
      [approval.researchTask.timeBudget, approval.researchTask.timeBudgetDefault],
      [approval.researchTask.planFirst, enCommon.actions.yes],
      [approval.researchTask.startNow, enCommon.actions.no],
    ]);
  });

  it("lays a note out as fields and its text, saying when the text goes on", () => {
    const view = toolApprovalView(
      {
        tool: "create_note",
        summary: "Create the note",
        noteDraft: { title: "Ideas", tags: ["draft", 4], project: null, excerpt: "", truncated: true },
      } as unknown as ToolApprovalRequest,
      handlers(),
    );

    expect(view.summary).toBe("Ideas");
    expect(view.fields).toEqual([
      { label: approval.noteDraft.title, value: "Ideas" },
      { label: approval.noteDraft.project, value: enCommon.state.none },
      { label: approval.noteDraft.tags, value: "draft" },
    ]);
    expect(view.text).toEqual({ label: approval.noteDraft.text, value: approval.noteDraft.empty, more: approval.noteDraft.more });
  });

  it("names the project a note links to and shows its text whole", () => {
    const view = toolApprovalView(
      {
        tool: "create_note",
        summary: "Create the note",
        noteDraft: { title: "Ideas", tags: "draft", project: "Thesis", excerpt: "First idea" },
      } as unknown as ToolApprovalRequest,
      handlers(),
    );

    expect(view.fields).toEqual([
      { label: approval.noteDraft.title, value: "Ideas" },
      { label: approval.noteDraft.project, value: "Thesis" },
    ]);
    expect(view.text).toEqual({ label: approval.noteDraft.text, value: "First idea" });
  });

  it("shows a figure to insert and the summary of any other request", () => {
    const view = toolApprovalView(
      { tool: "insert_figure", summary: "Insert this figure into the document", image: "data:image/png;base64,AA==" } as ToolApprovalRequest,
      handlers(),
    );

    expect(view.code).toBe("Insert this figure into the document");
    expect(view.image).toEqual({ src: "data:image/png;base64,AA==", alt: approval.figureAlt });
  });

  it("ignores details that are not shaped like a request it knows", () => {
    const view = toolApprovalView(
      { tool: "write_file", summary: "Write", researchTask: { title: 4 }, noteDraft: { title: "x" }, mcp: { server: 1 } } as unknown as ToolApprovalRequest,
      handlers(),
    );

    expect(view.kind).toBe("edit");
    expect(view.fields).toBeUndefined();
  });

  it("takes an id, the asking agent's name and an extra note", () => {
    const view = toolApprovalView(
      { tool: "write_file", summary: "Write", path: "main.tex" } as ToolApprovalRequest,
      handlers(),
      { id: "mcp:7", agentName: row.mcpClient, note: approval.sessionAutoApprove },
    );

    expect(view.id).toBe("mcp:7");
    expect(view.title).toBe(`${row.kind.edit} · ${row.mcpClient}`);
    expect(view.agentName).toBe(row.mcpClient);
    expect(view.note).toBe(approval.sessionAutoApprove);
    expect(toolApprovalView(mcp, handlers(), { note: "More." }).note).toBe(`${approval.mcpNote} More.`);
  });

  it("gives each request its own id", () => {
    const req = { tool: "run_command", summary: "$ make" } as ToolApprovalRequest;
    expect(toolApprovalView(req, handlers()).id).toBe(toolApprovalView(req, handlers()).id);
    expect(toolApprovalView({ ...req }, handlers()).id).not.toBe(toolApprovalView(req, handlers()).id);
  });
});

describe("useOpenChangedFile", () => {
  it("opens the file a write asks about at its first change, as the assistant's tab, without taking focus", () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();

    renderHook(() => useOpenChangedFile(write));

    expect(mocks.openProjectLocation).toHaveBeenCalledExactlyOnceWith(
      { path: write.path, line: 2 },
      { opener: "assistant", showEditor: false, keepFocus: true },
    );
    expect(document.activeElement).toBe(composer);
  });

  it("lets the file a write asks about fail to open without an error escaping", async () => {
    const gone = new Error("The file is gone");
    mocks.openProjectLocation.mockRejectedValueOnce(gone);

    renderHook(() => useOpenChangedFile(write));

    expect(mocks.openProjectLocation).toHaveBeenCalledExactlyOnceWith(
      { path: write.path, line: 2 },
      { opener: "assistant", showEditor: false, keepFocus: true },
    );
    await expect(mocks.openProjectLocation.mock.results[0]?.value).rejects.toBe(gone);
  });

  it("leaves the document alone while the user types in an editor", () => {
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.tabIndex = 0;
    document.body.append(editor);
    editor.focus();

    renderHook(() => useOpenChangedFile(write));

    expect(mocks.openProjectLocation).not.toHaveBeenCalled();
  });

  it("leaves the editor alone for a file the write would create", () => {
    mocks.tree = [{ path: "chapters", is_dir: true }];

    renderHook(() => useOpenChangedFile(write));

    expect(mocks.openProjectLocation).not.toHaveBeenCalled();
  });

  it("leaves the editor alone for requests that change no file's text", () => {
    renderHook(() => useOpenChangedFile({ tool: "run_command", summary: "$ make" }));
    renderHook(() => useOpenChangedFile(null));

    expect(mocks.openProjectLocation).not.toHaveBeenCalled();
  });
});

describe("allowsProjectRule", () => {
  it("offers a project rule for commands and file writes, never for deletes", () => {
    expect(["run_command", "write_file", "replace_in_file", "create_file", "rename_file"].map(allowsProjectRule)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(["delete_file", "literature_search", "mcp__papers__search"].map(allowsProjectRule)).toEqual([false, false, false]);
  });
});
