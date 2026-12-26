import { describe, expect, it, vi } from "vitest";
import type { ToolSet } from "@/lib/chat-types";
import {
  assistantProfile,
  COMPILE_ERRORS_CONTEXT,
  COMPILED_ONCE,
  compileFixSystemPrompt,
  leftOutToolGroups,
  leftOutToolsLine,
  profileTools,
  type ToolIntent,
} from "./assistant-profile";

const NAMES = [
  "read_file",
  "replace_in_file",
  "write_file",
  "create_file",
  "compile",
  "get_log",
  "get_pdf_text",
  "update_todos",
  "toggle_theme",
  "spawn_agent",
  "wait_agent",
  "close_agent",
  "literature_search",
  "verify_citation",
  "project_library_search",
  "list_research_roots",
  "read_research_root_file",
  "preview_figure",
  "insert_figure",
  "load_image",
  "open_overleaf_live",
  "list_overleaf_projects",
  "load_skill",
];

const TOOLS: ToolSet = Object.fromEntries(NAMES.map((name) => [name, { execute: () => Promise.resolve({}) }]));

function intent(overrides: Partial<ToolIntent> = {}): ToolIntent {
  return {
    text: "Tighten the introduction",
    usedTools: [],
    overleafLinked: false,
    delegationMentioned: false,
    skillRequested: false,
    ...overrides,
  };
}

function names(tools: ToolSet): string[] {
  return Object.keys(tools).sort();
}

describe("assistantProfile", () => {
  it("picks the compile-fix profile for a compile errors hand-off on any model", () => {
    expect(assistantProfile(false, [COMPILE_ERRORS_CONTEXT])).toBe("compile-fix");
    expect(assistantProfile(true, ["terminal", COMPILE_ERRORS_CONTEXT])).toBe("compile-fix");
  });

  it("picks the local profile for a local model and the full one otherwise", () => {
    expect(assistantProfile(true, ["terminal"])).toBe("local");
    expect(assistantProfile(false, [])).toBe("full");
  });
});

describe("profileTools", () => {
  it("keeps every tool for the full profile", () => {
    expect(profileTools(TOOLS, "full", intent())).toBe(TOOLS);
  });

  it("keeps only reading, editing, compiling and the log for a compile fix", () => {
    expect(names(profileTools(TOOLS, "compile-fix", intent({ text: "draw a figure and cite papers" })))).toEqual([
      "compile",
      "get_log",
      "read_file",
      "replace_in_file",
      "write_file",
    ]);
  });

  it("runs one compile in a compile fix and turns away every edit or compile after it", async () => {
    const compile = vi.fn(() => Promise.resolve({ success: false }));
    const replace = vi.fn(() => Promise.resolve({ success: true }));
    const source: ToolSet = { ...TOOLS, compile: { execute: compile }, replace_in_file: { execute: replace } };
    const tools = profileTools(source, "compile-fix", intent());

    await expect(tools.replace_in_file.execute?.({ path: "main.tex" })).resolves.toEqual({ success: true });
    await expect(tools.compile.execute?.({})).resolves.toMatchObject({ success: false });
    await expect(tools.replace_in_file.execute?.({ path: "main.tex" })).resolves.toBe(COMPILED_ONCE);
    await expect(tools.compile.execute?.({})).resolves.toBe(COMPILED_ONCE);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);

    const nextTurn = profileTools(source, "compile-fix", intent());
    await expect(nextTurn.compile.execute?.({})).resolves.toMatchObject({ success: false });
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it("gives a compile fix a one-shot compile that reports only the first errors", async () => {
    const errors = Array.from({ length: 10 }, (_, index) => ({
      file: "main.tex",
      line: 1,
      column: index + 1,
      end_column: index + 2,
      message: `Error ${index + 1}`,
      kind: "error",
      explanation: "A long explanation.",
      source_line: "\\documentclasst[11pt]{article}",
      log_excerpt: `! Error ${index + 1}`,
    }));
    const compile = vi.fn(() =>
      Promise.resolve({
        success: false,
        errors,
        has_pdf: false,
        log_tail: "x".repeat(4000),
        diagnostics: [{ message: "Overfull hbox", severity: "warning" }],
        document: "main.tex",
      }),
    );
    const tools = profileTools({ ...TOOLS, compile: { description: "Compile until success is true.", execute: compile } }, "compile-fix", intent());

    expect(tools.compile.description).not.toMatch(/until success/);
    expect(await tools.compile.execute?.({})).toEqual({
      success: false,
      has_pdf: false,
      document: "main.tex",
      errors: errors
        .slice(0, 8)
        .map(({ file, line, column, end_column, message, source_line }) => ({ file, line, column, end_column, message, source_line })),
      more_errors: 2,
      next_step: expect.stringContaining("Make no more tool calls. Reply to the user now"),
    });
  });

  it("tells a compile fix to finish in a sentence or two when the document compiled", async () => {
    const tools = profileTools({ ...TOOLS, compile: { execute: () => Promise.resolve({ success: true, errors: [] }) } }, "compile-fix", intent());
    expect(await tools.compile.execute?.({})).toEqual({
      success: true,
      errors: [],
      next_step: expect.stringContaining("The document compiled."),
    });
  });

  it("leaves compiling unlimited outside a compile fix", async () => {
    const compile = vi.fn(() => Promise.resolve({ success: true }));
    const tools = profileTools({ ...TOOLS, compile: { execute: compile } }, "local", intent());
    await tools.compile.execute?.({});
    await tools.compile.execute?.({});
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it("leaves out the theme toggle and every on-request group for a plain local turn", () => {
    const kept = names(profileTools(TOOLS, "local", intent()));
    expect(kept).toEqual([
      "compile",
      "create_file",
      "get_log",
      "get_pdf_text",
      "load_skill",
      "read_file",
      "replace_in_file",
      "update_todos",
      "write_file",
    ]);
  });

  it("loads a group when the turn asks for it", () => {
    const kept = profileTools(TOOLS, "local", intent({ text: "Find papers on heat flux and draw a figure of the rod" }));
    expect(kept).toHaveProperty("literature_search");
    expect(kept).toHaveProperty("verify_citation");
    expect(kept).toHaveProperty("preview_figure");
    expect(kept).not.toHaveProperty("spawn_agent");
    expect(kept).not.toHaveProperty("open_overleaf_live");
    expect(kept).not.toHaveProperty("toggle_theme");
  });

  it("keeps a group the chat already used or named", () => {
    expect(profileTools(TOOLS, "local", intent({ usedTools: ["literature_search"] }))).toHaveProperty("verify_citation");
    expect(profileTools(TOOLS, "local", intent({ text: "run list_research_roots" }))).toHaveProperty("read_research_root_file");
  });

  it("loads Overleaf tools for a linked project and delegation tools for a named agent", () => {
    expect(profileTools(TOOLS, "local", intent({ overleafLinked: true }))).toHaveProperty("open_overleaf_live");
    expect(profileTools(TOOLS, "local", intent({ text: "Open it on Overleaf" }))).toHaveProperty("list_overleaf_projects");
    expect(profileTools(TOOLS, "local", intent({ delegationMentioned: true }))).toHaveProperty("spawn_agent");
    expect(profileTools(TOOLS, "local", intent({ text: "Split this across subagents" }))).toHaveProperty("wait_agent");
  });

  it("loads every group when the user asks for a skill", () => {
    const kept = profileTools(TOOLS, "local", intent({ skillRequested: true }));
    expect(kept).toHaveProperty("literature_search");
    expect(kept).toHaveProperty("spawn_agent");
    expect(kept).not.toHaveProperty("toggle_theme");
  });

  it("does not read a word that only contains a trigger as a request", () => {
    const kept = profileTools(TOOLS, "local", intent({ text: "Fix the paragraph spacing" }));
    expect(kept).not.toHaveProperty("preview_figure");
  });
});

describe("leftOutToolGroups", () => {
  it("names only the groups that were offered and not asked for", () => {
    expect(leftOutToolGroups(NAMES, intent({ text: "Draw a diagram" }))).toEqual([
      "delegation",
      "literature",
      "researchFolders",
      "overleaf",
    ]);
    expect(leftOutToolGroups(["read_file", "preview_figure"], intent())).toEqual(["figures"]);
  });

  it("writes one line the model can explain to the user", () => {
    expect(leftOutToolsLine([])).toBe("");
    const line = leftOutToolsLine(["literature", "figures"]);
    expect(line).toContain("literature and citation search, figure drawing");
    expect(line).toContain("ask them to name it in their next message");
  });
});

describe("compileFixSystemPrompt", () => {
  const prompt = compileFixSystemPrompt({
    projectName: "Thesis",
    mainDocument: "main.typ",
    engineLabel: "Typst",
    sourceVocabulary: "Typst",
  });

  it("names the project and its engine", () => {
    expect(prompt).toContain('the project "Thesis"');
    expect(prompt).toContain("Main document: main.typ. The document engine is Typst.");
  });

  it("asks for one confirming compile and no open-ended loop", () => {
    expect(prompt).toContain("call compile once");
    expect(prompt).toContain("Do not compile again.");
    expect(prompt).not.toMatch(/until it succeeds|verify_pdf_pages|get_pdf_text/);
  });

  it("steers toward exact small edits instead of whole-file rewrites", () => {
    expect(prompt).toContain("replace_in_file");
    expect(prompt).toContain("one backslash wherever the file has one");
    expect(prompt).toContain("Never rewrite a whole file.");
  });

  it("falls back to this project without a name", () => {
    expect(
      compileFixSystemPrompt({ projectName: null, mainDocument: "main.tex", engineLabel: "LaTeX", sourceVocabulary: "LaTeX" }),
    ).toContain("compile errors in this project fixed");
  });
});
