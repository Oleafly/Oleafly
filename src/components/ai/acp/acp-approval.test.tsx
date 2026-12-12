// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import type { AcpPermission } from "@/lib/acp";
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import { initTestI18n } from "./tests/ui-fixtures";
import { acpApprovalView } from "./acp-approval";

const row = enAi.approvalRow;

beforeAll(async () => {
  await initTestI18n();
});
afterEach(() => {
  resetDisplayHomes();
});

function permission(overrides: Partial<AcpPermission> = {}): AcpPermission {
  return {
    id: "request", sessionId: "saved", turnId: "turn", title: "Edit main.tex", toolCallId: "tool",
    options: [
      { optionId: "allow-always", name: "Always allow", kind: "allow_always" },
      { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
      { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      { optionId: "reject-always", name: "Never allow", kind: "reject_always" },
      { optionId: "ask", name: "Ask later", kind: "custom" },
    ],
    expiresAt: 1_000,
    ...overrides,
  };
}

describe("a CLI agent's permission request on the approval strip", () => {
  it("titles the request by its kind, sums it up on one line and keeps its expiry", () => {
    const view = acpApprovalView(permission({ title: "Run\nmake test" }), { onChoose: vi.fn() });
    expect(view).toMatchObject({
      id: "saved:request",
      kind: "permission",
      title: row.kind.permission,
      summary: "Run make test",
      code: "Run\nmake test",
      expiry: { at: 1_000, text: enAi.acp.permission.expired },
    });
    expect(view).not.toHaveProperty("agentName");
    expect(view).not.toHaveProperty("error");
  });

  it("puts Decline and Approve on reject_once and allow_once, Cancel first in the menu, and the agent's own labels after it", () => {
    const view = acpApprovalView(permission(), { onChoose: vi.fn() });
    expect(view.options).toEqual([
      { id: "option:reject-once", label: row.decline, decision: "decline", testId: "approval-decline" },
      { id: "option:allow-once", label: row.approve, decision: "accept", testId: "approval-approve" },
      { id: "cancel", label: enCommon.actions.cancel, decision: "cancel", testId: "approval-cancel" },
      { id: "option:allow-always", label: "Always allow", decision: "acceptAlways", warning: row.agentRule, testId: "approval-option-allow-always" },
      { id: "option:reject-always", label: "Never allow", warning: row.agentRule, testId: "approval-option-reject-always" },
      { id: "option:ask", label: "Ask later", testId: "approval-option-ask" },
    ]);
  });

  it("answers by the request's id with the agent's option, and with none for Cancel", async () => {
    const onChoose = vi.fn(async () => {});
    const view = acpApprovalView(permission({ id: "request-1" }), { onChoose });
    await view.onChoose("option:allow-once");
    await view.onChoose("cancel");
    expect(onChoose.mock.calls).toEqual([["request-1", "allow-once"], ["request-1", null]]);
  });

  it("reads the kind of tool the agent asked about", () => {
    const kind = (value: string | null) => acpApprovalView(permission({ kind: value }), { onChoose: vi.fn() }).kind;
    expect([kind("edit"), kind("delete"), kind("move")]).toEqual(["edit", "edit", "edit"]);
    expect([kind("read"), kind("search")]).toEqual(["read", "read"]);
    expect(kind("execute")).toBe("command");
    expect(kind("fetch")).toBe("internet");
    expect([kind("think"), kind(null)]).toEqual(["permission", "permission"]);
  });

  it("shows a home path in the agent's request as ~ on the strip and keeps the request as sent for the detail", () => {
    setDisplayHomes(["/Users/ada"]);
    const title = "Edit /Users/ada/.oleafly/projects/p/main.tex";
    const view = acpApprovalView(permission({ title }), { onChoose: vi.fn() });
    expect(view.summary).toBe("Edit ~/.oleafly/projects/p/main.tex");
    expect(view.code).toBe(title);
  });

  it("carries the proposed changes and the files it names, and nothing for a request without targets", () => {
    const diffs = [{ path: "main.tex", oldText: "old intro", newText: "new intro", truncated: false }];
    const view = acpApprovalView(permission({ locations: ["main.tex", "notes.md"], diffs }), { onChoose: vi.fn() });
    expect(view.changes).toEqual(diffs);
    expect(view.paths).toEqual(["main.tex", "notes.md"]);

    const bare = acpApprovalView(permission(), { onChoose: vi.fn() });
    expect(bare).not.toHaveProperty("changes");
    expect(bare).not.toHaveProperty("paths");
  });

  it("says which folder approving links, and whether agents may edit in it", () => {
    setDisplayHomes(["/Users/ada"]);
    const folder = "/Users/ada/WorkDrive";
    const read = acpApprovalView(permission({ grant: { folder, write: false } }), { onChoose: vi.fn() });
    expect(read.note).toBe(enAi.acp.permission.grantRead.replace("{{folder}}", "~/WorkDrive"));
    const write = acpApprovalView(permission({ grant: { folder, write: true } }), { onChoose: vi.fn() });
    expect(write.note).toBe(enAi.acp.permission.grantWrite.replace("{{folder}}", "~/WorkDrive"));
    expect(acpApprovalView(permission(), { onChoose: vi.fn() })).not.toHaveProperty("note");
  });

  it("leaves an edit's title to the strip when the change itself is shown, and keeps it otherwise", () => {
    const change = { path: "main.tex", oldText: "old", newText: "new", truncated: false };
    const code = (overrides: Partial<AcpPermission>) => acpApprovalView(permission(overrides), { onChoose: vi.fn() }).code;
    expect(code({ kind: "edit", diffs: [change] })).toBeUndefined();
    expect(code({ kind: "edit", diffs: [{ ...change, truncated: true }] })).toBe("Edit main.tex");
    expect(code({ kind: "edit", diffs: [] })).toBe("Edit main.tex");
    expect(code({ kind: "execute", diffs: [change] })).toBe("Edit main.tex");
    expect(code({ kind: "edit", diffs: [change], title: "Edit main.tex\nand more" })).toBe("Edit main.tex\nand more");
  });

  it("names a delegated request after the sub-agent and shows a failed answer", () => {
    const view = acpApprovalView(permission({ kind: "execute" }), {
      delegatedBy: "Claude Code",
      error: "The answer could not be sent.",
      onChoose: vi.fn(),
    });
    expect(view).toMatchObject({
      title: `${row.kind.command} · Claude Code`,
      agentName: "Claude Code",
      error: "The answer could not be sent.",
    });
    expect(acpApprovalView(permission(), { error: null, onChoose: vi.fn() })).not.toHaveProperty("error");
  });
});
