import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolApprovalRequest } from "@/lib/ai-tools";
import { decideToolApproval } from "@oleafly/ai-tools/approval-risk";
import { allowedForSession, allowForSession, approvalSessionKey, clearSessionAllowances } from "./session-allowance";
import { createToolWaits } from "./tool-waits";

afterEach(() => {
  clearSessionAllowances("paper");
  clearSessionAllowances("thesis");
  clearSessionAllowances(null);
});

describe("session allowances", () => {
  it("keys every file change alike, so allowing a new file also allows later edits", () => {
    const key = approvalSessionKey({ tool: "create_file", summary: "Create notes.tex", path: "notes.tex" });
    expect(approvalSessionKey({ tool: "write_file", summary: "Write main.tex", path: "main.tex" })).toBe(key);
    expect(approvalSessionKey({ tool: "replace_in_file", summary: "Edit main.tex", path: "main.tex" })).toBe(key);
    expect(approvalSessionKey({ tool: "fetch_url", summary: "Open a page" })).not.toBe(key);

    allowForSession("chat-1", "paper", "ask-for-approval", key);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", approvalSessionKey({ tool: "replace_in_file", summary: "Edit main.tex" }))).toBe(true);
    expect(decideToolApproval({ mode: "ask-for-approval", toolCall: { name: "delete_file" }, risk: "write", sessionAllowed: true })).toBe("prompt");
  });

  it("keys a command on its exact text and folder, so no other command goes through", () => {
    const command = (text: string, cwd?: string): ToolApprovalRequest => ({ tool: "run_command", summary: `$ ${text}`, command: text, cwd });
    const key = approvalSessionKey(command("make pdf", "/papers/one"));

    expect(approvalSessionKey(command("make pdf", "/papers/one"))).toBe(key);
    expect(approvalSessionKey(command("make  pdf", "/papers/one"))).not.toBe(key);
    expect(approvalSessionKey(command("make pdf; rm -rf .", "/papers/one"))).not.toBe(key);
    expect(approvalSessionKey(command("make pdf", "/papers/two"))).not.toBe(key);
    expect(approvalSessionKey(command("make pdf"))).not.toBe(key);
    expect(approvalSessionKey({ tool: "run_command", summary: "$ make" })).not.toBe(
      approvalSessionKey({ tool: "run_command", summary: "$ make clean" }),
    );

    allowForSession("chat-1", "paper", "ask-for-approval", key);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", approvalSessionKey(command("make clean", "/papers/one")))).toBe(false);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", key)).toBe(true);
  });

  it("keys an MCP tool on its server, its name and the exact arguments", () => {
    const search = (server: string, tool: string, argumentsKey: string) =>
      approvalSessionKey({
        tool: "mcp__papers__search",
        summary: "Use search",
        mcp: { server, tool, argumentsPreview: "{}", argumentsKey },
      } as ToolApprovalRequest);
    const key = search("Papers", "search", '{"query":"a"}');

    expect(search("Papers", "search", '{"query":"a"}')).toBe(key);
    expect(search("Papers", "search", '{"query":"b"}')).not.toBe(key);
    expect(search("Papers", "remove", '{"query":"a"}')).not.toBe(key);
    expect(search("Other", "search", '{"query":"a"}')).not.toBe(key);
  });

  it("remembers a tool for one chat in one approval mode", () => {
    allowForSession("chat-1", "paper", "ask-for-approval", "run_command");
    allowForSession("chat-1", "paper", "ask-for-approval", "write_file");

    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "run_command")).toBe(true);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "write_file")).toBe(true);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "delete_file")).toBe(false);
    expect(allowedForSession("chat-2", "paper", "ask-for-approval", "run_command")).toBe(false);
  });

  it("does not carry a chat's allowance into another project", () => {
    allowForSession("chat-1", "paper", "ask-for-approval", "run_command");

    expect(allowedForSession("chat-1", "thesis", "ask-for-approval", "run_command")).toBe(false);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "run_command")).toBe(false);
  });

  it("forgets everything for a chat once its approval mode changes", () => {
    allowForSession("chat-1", "paper", "ask-for-approval", "run_command");

    expect(allowedForSession("chat-1", "paper", "approve-for-me", "run_command")).toBe(false);
    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "run_command")).toBe(false);
  });

  it("clears the allowances of one project's chats", () => {
    allowForSession("chat-1", "paper", "ask-for-approval", "run_command");
    allowForSession("chat-2", "thesis", "ask-for-approval", "run_command");

    clearSessionAllowances("paper");

    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "run_command")).toBe(false);
    expect(allowedForSession("chat-2", "thesis", "ask-for-approval", "run_command")).toBe(true);
  });

  it("keeps the allowances of the chats it is told to keep", () => {
    allowForSession("chat-1", "paper", "ask-for-approval", "run_command");
    allowForSession("chat-2", "paper", "ask-for-approval", "run_command");
    allowForSession("workspace:t3", "paper", "ask-for-approval", "run_command");

    clearSessionAllowances("paper", new Set(["chat-2", "workspace:t3"]));

    expect(allowedForSession("chat-1", "paper", "ask-for-approval", "run_command")).toBe(false);
    expect(allowedForSession("chat-2", "paper", "ask-for-approval", "run_command")).toBe(true);
    expect(allowedForSession("workspace:t3", "paper", "ask-for-approval", "run_command")).toBe(true);
  });
});

describe("tool waits", () => {
  const context = () => ({ signal: new AbortController().signal, waiting: vi.fn(), started: vi.fn() });
  const search = { tool: "literature_search", summary: "Search scholarly indexes" } as ToolApprovalRequest;

  it("hands each approval the oldest waiting call of its tool with its id, once", () => {
    const waits = createToolWaits();
    const first = context();
    const second = context();
    waits.add({ id: "call-1", name: "literature_search" }, first);
    waits.add({ id: "call-2", name: "run_command" }, context());
    waits.add({ id: "call-3", name: "literature_search" }, second);
    waits.add({ id: "call-4", name: "literature_search" }, undefined);

    expect(waits.claim(search)).toEqual({ callId: "call-1", context: first });
    expect(waits.claim(search)).toEqual({ callId: "call-3", context: second });
    expect(waits.claim(search)).toEqual({ callId: "call-4", context: undefined });
    expect(waits.claim(search)).toBeUndefined();
  });

  it("prefers the waiting call whose command or path is the one asked about", () => {
    const waits = createToolWaits();
    waits.add({ id: "call-1", name: "write_file", args: { path: "intro.tex" } }, context());
    waits.add({ id: "call-2", name: "write_file", args: { path: "methods.tex" } }, context());
    waits.add({ id: "call-3", name: "run_command", args: { command: "make" } }, context());
    waits.add({ id: "call-4", name: "run_command", args: { command: "make clean" } }, context());

    expect(waits.claim({ tool: "write_file", summary: "Write", path: "methods.tex" })?.callId).toBe("call-2");
    expect(waits.claim({ tool: "write_file", summary: "Write", path: "other.tex" })?.callId).toBe("call-1");
    expect(waits.claim({ tool: "run_command", summary: "$ make clean", command: "make clean" })?.callId).toBe("call-4");
    expect(waits.claim({ tool: "run_command", summary: "$ make", command: "make" })?.callId).toBe("call-3");
  });

  it("forgets a call once its result is in", () => {
    const waits = createToolWaits();
    waits.add({ id: "call-1", name: "run_command" }, context());
    waits.drop("call-1");

    expect(waits.claim({ tool: "run_command", summary: "$ make" })).toBeUndefined();
  });
});
