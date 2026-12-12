import { describe, expect, it } from "vitest";
import {
  PLAN_MODE_TOOL_ERROR,
  allowsSessionApproval,
  decideToolApproval,
  isReadOnlyTool,
  planModeTools,
  riskRequiresConfirm,
  toolRisk,
} from "./approval-risk";

describe("toolRisk", () => {
  it("classifies read-only project tools as read", () => {
    for (const tool of [
      "read_file",
      "list_files",
      "project_map",
      "search_project",
      "get_pdf_text",
      "get_log",
      "read_skill_file",
      "show_location",
      "spawn_agent",
      "send_message",
      "followup_task",
      "wait_agent",
      "interrupt_agent",
      "list_agents",
      "close_agent",
    ]) {
      expect(toolRisk(tool)).toBe("read");
    }
  });

  it("treats desktop_apps as a write so the Rust gate decides per action", () => {
    expect(toolRisk("desktop_apps")).toBe("write");
    expect(isReadOnlyTool("desktop_apps")).toBe(false);
  });

  it("classifies file mutations as write", () => {
    for (const tool of [
      "write_file",
      "replace_in_file",
      "create_file",
      "rename_file",
      "delete_file",
      "set_main_doc",
      "insert_figure",
    ]) {
      expect(toolRisk(tool)).toBe("write");
    }
  });

  it("classifies remote lookups as network", () => {
    for (const tool of [
      "literature_search",
      "verify_citation",
    ]) {
      expect(toolRisk(tool)).toBe("network");
    }
  });

  it("asks before opening an Overleaf project live and keeps it out of plan mode", () => {
    expect(toolRisk("open_overleaf_live")).toBe("write");
    expect(isReadOnlyTool("open_overleaf_live")).toBe(false);
    expect(
      decideToolApproval({ mode: "approve-for-me", toolCall: { name: "open_overleaf_live" }, risk: "write" }),
    ).toBe("prompt");
    expect(toolRisk("list_overleaf_projects")).toBe("network");
    expect(toolRisk("import_overleaf_projects")).toBe("write");
  });

  it("treats unknown tools as write so they never run silently", () => {
    expect(toolRisk("brand_new_tool")).toBe("write");
  });

  it("classifies run_command as shell", () => {
    expect(toolRisk("run_command")).toBe("shell");
  });
});

describe("riskRequiresConfirm", () => {
  it("only read runs without a prompt", () => {
    expect(riskRequiresConfirm("read")).toBe(false);
    expect(riskRequiresConfirm("write")).toBe(true);
    expect(riskRequiresConfirm("shell")).toBe(true);
    expect(riskRequiresConfirm("network")).toBe(false);
  });
});

describe("decideToolApproval", () => {
  it.each([
    ["ask-for-approval", "read_file", "read", "auto-approve"],
    ["ask-for-approval", "write_file", "write", "prompt"],
    ["approve-for-me", "read_file", "read", "auto-approve"],
    ["approve-for-me", "write_file", "write", "prompt"],
    ["full-access", "read_file", "read", "auto-approve"],
    ["full-access", "write_file", "write", "auto-approve"],
    ["custom", "read_file", "read", "auto-approve"],
    ["custom", "write_file", "write", "prompt"],
  ] as const)("routes %s for %s", (mode, name, risk, expected) => {
    expect(
      decideToolApproval({
        mode,
        toolCall: { name },
        risk,
      }),
    ).toBe(expected);
  });

  it("prompts for network access only in Ask for approval", () => {
    expect(
      decideToolApproval({
        mode: "ask-for-approval",
        toolCall: { name: "literature_search" },
        risk: "network",
      }),
    ).toBe("prompt");
    expect(
      decideToolApproval({
        mode: "approve-for-me",
        toolCall: { name: "literature_search" },
        risk: "network",
      }),
    ).toBe("auto-approve");
  });

  it.each([
    ["ask-for-approval", "prompt"],
    ["approve-for-me", "prompt"],
    ["full-access", "auto-approve"],
    ["custom", "auto-approve"],
  ] as const)("applies an allow rule only in Custom mode (%s)", (mode, expected) => {
    expect(
      decideToolApproval({
        mode,
        toolCall: { name: "write_file" },
        risk: "write",
        projectRules: { write_file: "allow" },
      }),
    ).toBe(expected);
  });

  it.each(["ask-for-approval", "approve-for-me", "full-access", "custom"] as const)(
    "returns deny-per-rules for an explicit denial in %s mode",
    (mode) => {
      for (const [name, risk] of [
        ["read_file", "read"],
        ["write_file", "write"],
        ["run_command", "shell"],
        ["literature_search", "network"],
      ] as const) {
        expect(
          decideToolApproval({
            mode,
            toolCall: { name },
            risk,
            projectRules: { [name]: "deny" },
          }),
          name,
        ).toBe("deny-per-rules");
      }
    },
  );

  it("lets a tool allowed for this session through, after deny rules and never for a delete", () => {
    const ask = (name: string, projectRules: Record<string, "allow" | "deny"> = {}) =>
      decideToolApproval({
        mode: "ask-for-approval",
        toolCall: { name },
        risk: toolRisk(name),
        projectRules,
        sessionAllowed: true,
      });

    expect(ask("run_command")).toBe("auto-approve");
    expect(ask("write_file")).toBe("auto-approve");
    expect(ask("run_command", { run_command: "deny" })).toBe("deny-per-rules");
    expect(ask("delete_file")).toBe("prompt");
    expect(ask("research_task_create")).toBe("prompt");
    expect(
      decideToolApproval({ mode: "ask-for-approval", toolCall: { name: "run_command" }, risk: "shell", sessionAllowed: false }),
    ).toBe("prompt");
  });

  it("offers a session allowance for every tool but deletes and the app's own requests", () => {
    expect(["run_command", "write_file", "literature_search", "mcp__papers__search"].map(allowsSessionApproval)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(["delete_file", "research_task_create", "create_note"].map(allowsSessionApproval)).toEqual([false, false, false]);
  });

  it("leaves tools without a rule on the mode's risk policy", () => {
    const projectRules = { run_command: "deny" as const };
    expect(
      decideToolApproval({
        mode: "full-access",
        toolCall: { name: "write_file" },
        risk: "write",
        projectRules,
      }),
    ).toBe("auto-approve");
    expect(
      decideToolApproval({
        mode: "approve-for-me",
        toolCall: { name: "write_file" },
        risk: "write",
        projectRules,
      }),
    ).toBe("prompt");
  });
});

describe("plan mode tool classification", () => {
  it("keeps only inspection tools", () => {
    for (const tool of [
      "read_file",
      "list_files",
      "project_map",
      "search_project",
      "project_library_search",
      "get_pdf_text",
      "get_log",
      "get_todos",
      "update_todos",
      "list_notes",
      "load_image",
      "verify_pdf_pages",
      "load_skill",
      "read_skill_file",
      "show_location",
      "list_agents",
      "literature_search",
      "verify_citation",
    ]) {
      expect(isReadOnlyTool(tool), tool).toBe(true);
    }
  });

  it("treats every mutating, compiling, executing, delegating, or unknown tool as unavailable", () => {
    for (const tool of [
      "write_file",
      "replace_in_file",
      "create_file",
      "rename_file",
      "delete_file",
      "set_main_doc",
      "insert_figure",
      "preview_figure",
      "compile",
      "run_command",
      "desktop_apps",
      "toggle_theme",
      "remember_note",
      "forget_note",
      "spawn_agent",
      "send_message",
      "followup_task",
      "wait_agent",
      "interrupt_agent",
      "close_agent",
      "git_commit",
      "mcp__papers__search_papers",
      "brand_new_tool",
    ]) {
      expect(isReadOnlyTool(tool), tool).toBe(false);
    }
  });

  it("filters a tool set down to the read-only tools", () => {
    const filtered = planModeTools({
      read_file: { description: "read" },
      write_file: { description: "write" },
      compile: { description: "compile" },
      run_command: { description: "shell" },
      update_todos: { description: "plan" },
      mcp__papers__search_papers: { description: "mcp" },
    });
    expect(Object.keys(filtered)).toEqual(["read_file", "update_todos"]);
  });

  it("exposes the gate error the execution layer returns", () => {
    expect(PLAN_MODE_TOOL_ERROR).toBe(
      "Plan mode: this tool runs only after the plan is approved. Add the step to the plan with update_todos instead of calling it now.",
    );
  });
});
