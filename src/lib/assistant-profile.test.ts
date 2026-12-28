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
  "remember_note",
  "forget_note",
  "list_notes",
  "run_command",
  "show_location",
  "set_main_doc",
  "desktop_apps",
  "create_research_task",
  "research_task_status",
  "verify_pdf_pages",
  "load_skill",
  "read_skill_file",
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

  it("auto-selects compile-fix on local models for pasted errors, live error fixes, and follow-ups", () => {
    expect(
      assistantProfile(true, [], {
        text: "Fix these errors in my paper:\n\\documentclass{article}\n! Missing } inserted.\nl.29 \\frac{1}{2",
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "figures/plot.tex:12: Undefined control sequence",
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile errors in main.tex",
        hasLiveCompileErrors: true,
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "fix the rest",
        hasLiveCompileErrors: true,
        priorWasCompileFix: true,
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "yes, go ahead",
        hasLiveCompileErrors: true,
        priorWasCompileFix: true,
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "yes, please fix it",
        hasLiveCompileErrors: true,
        priorWasCompileFix: true,
      }),
    ).toBe("compile-fix");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile errors in main.tex",
        hasLiveCompileErrors: false,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile error and draw a TikZ figure of the circuit",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Rewrite the introduction and fix compile errors",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Explain why ! Missing $ inserted happened",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "What does ! Missing $ inserted mean?",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "! Missing } inserted. 这个报错是什么意思？",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Fix the undefined control sequence and also add a new bibliography section",
        hasLiveCompileErrors: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Also check my citations please",
        hasLiveCompileErrors: true,
        priorWasCompileFix: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Tell me more about that warning",
        hasLiveCompileErrors: true,
        priorWasCompileFix: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile errors",
        hasLiveCompileErrors: true,
        chatOnly: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [COMPILE_ERRORS_CONTEXT], {
        chatOnly: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile errors",
        hasLiveCompileErrors: true,
        canCompileFix: false,
      }),
    ).toBe("local");
    expect(
      assistantProfile(true, [], {
        text: "Fix the compile errors",
        hasLiveCompileErrors: true,
        planGated: true,
      }),
    ).toBe("local");
    expect(
      assistantProfile(false, [], {
        text: "! Missing } inserted.\nl.29 \\frac{1}{2",
        hasLiveCompileErrors: true,
      }),
    ).toBe("full");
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

  it("leaves out the theme toggle and the five specialized on-request groups while keeping core tools", () => {
    const kept = names(profileTools(TOOLS, "local", intent()));
    expect(kept).toEqual([
      "compile",
      "create_file",
      "create_research_task",
      "desktop_apps",
      "forget_note",
      "get_log",
      "get_pdf_text",
      "list_notes",
      "load_skill",
      "read_file",
      "read_skill_file",
      "remember_note",
      "replace_in_file",
      "research_task_status",
      "run_command",
      "set_main_doc",
      "show_location",
      "update_todos",
      "verify_pdf_pages",
      "write_file",
    ]);
  });

  it("drops verify_pdf_pages on text-only local models", () => {
    const kept = profileTools(TOOLS, "local", intent({ vision: false }));
    expect(kept).not.toHaveProperty("verify_pdf_pages");
    expect(kept).toHaveProperty("get_pdf_text");
  });

  it("keeps core, memory, shell, navigation, and skill tools available for non-English local prompts", () => {
    const kept = profileTools(TOOLS, "local", intent({ text: "记住这个约定并跳转到第30行" }));
    expect(kept).toHaveProperty("remember_note");
    expect(kept).toHaveProperty("run_command");
    expect(kept).toHaveProperty("show_location");
    expect(kept).toHaveProperty("set_main_doc");
    expect(kept).toHaveProperty("load_skill");
  });

  it("preserves box warnings in compile and get_log when the user asks about layout warnings", async () => {
    const warningLog = [
      ...Array.from({ length: 40 }, (_, i) => `(/usr/local/texlive/pkg${i}.sty Package: pkg${i})`),
      "Overfull \\hbox (12pt too wide) in paragraph at lines 10--12",
    ].join("\n");
    const tools = profileTools(
      {
        ...TOOLS,
        compile: {
          description: "Compile",
          execute: () =>
            Promise.resolve({
              success: true,
              errors: [],
              diagnostics: [{ severity: "warning", message: "Overfull \\hbox (12pt too wide)" }],
            }),
        },
        get_log: {
          description: "Log",
          execute: () => Promise.resolve({ log: warningLog }),
        },
      },
      "local",
      intent({ text: "Fix the Overfull hbox warnings in main.tex" }),
    );
    const compileOut = (await tools.compile.execute?.({})) as { diagnostics?: { message: string }[] };
    expect(compileOut.diagnostics).toEqual([{ severity: "warning", message: "Overfull \\hbox (12pt too wide)" }]);
    const logOut = (await tools.get_log.execute?.({})) as { log: string };
    expect(logOut.log).toContain("Overfull \\hbox (12pt too wide)");
  });

  it("distills compile and get_log results and shortens descriptions on local turns", async () => {
    const noisyLog = [
      ...Array.from({ length: 50 }, (_, i) => `(/usr/local/texlive/pkg${i}.sty Package: pkg${i})`),
      "! Undefined control sequence.",
      "l.12 \\badcmd",
      ...Array.from({ length: 30 }, (_, i) => `Overfull \\hbox at line ${i + 1}`),
    ].join("\n");
    const compile = vi.fn(() =>
      Promise.resolve({
        success: false,
        has_pdf: false,
        log_tail: noisyLog,
        errors: [
          {
            file: "main.tex",
            line: 12,
            message: "Undefined control sequence",
            explanation: "Long verbose text.",
            source_line: "\\badcmd",
            hints: ["Check spelling"],
          },
        ],
        diagnostics: [
          { severity: "warning", message: "Overfull \\hbox (12pt too wide)" },
          { severity: "warning", message: "Citation 'a' undefined" },
        ],
      }),
    );
    const getLog = vi.fn(() => Promise.resolve({ log: noisyLog }));
    const tools = profileTools(
      {
        ...TOOLS,
        compile: { description: "Compile again until success is true.", execute: compile },
        get_log: { description: "Return the full log.", execute: getLog },
      },
      "local",
      intent(),
    );

    expect(tools.compile.description).not.toMatch(/until success/);
    const compileOut = (await tools.compile.execute?.({})) as Record<string, unknown>;
    expect(compileOut).not.toHaveProperty("log_tail");
    expect(compileOut.errors).toEqual([
      {
        file: "main.tex",
        line: 12,
        column: undefined,
        end_column: undefined,
        message: "Undefined control sequence",
        source_line: "\\badcmd",
        hints: ["Check spelling"],
      },
    ]);
    expect(compileOut.diagnostics).toEqual([{ severity: "warning", message: "Citation 'a' undefined" }]);

    const logOut = (await tools.get_log.execute?.({})) as { log: string };
    expect(logOut.log).toContain("! Undefined control sequence.");
    expect(logOut.log).not.toContain("pkg0.sty");
    expect(logOut.log.length).toBeLessThan(200);
  });

  it("distills get_log on compile-fix turns too", async () => {
    const noisyLog = `${"Package: noise\n".repeat(80)}! Missing $ inserted.\nl.4 x_1`;
    const tools = profileTools(
      { ...TOOLS, get_log: { description: "Full log", execute: () => Promise.resolve({ log: noisyLog }) } },
      "compile-fix",
      intent(),
    );
    const out = (await tools.get_log.execute?.({})) as { log: string };
    expect(out.log).toBe("! Missing $ inserted.\nl.4 x_1");
  });

  it("handles edge compile and log payloads on local turns", async () => {
    const noisyLog = `${"Package: noise\n".repeat(60)}! Fatal error occurred.\nl.9 \\broken`;
    const manyErrors = Array.from({ length: 10 }, (_, i) => ({ file: "main.tex", line: i + 1, message: `Err ${i}` }));
    const manyDiagnostics = Array.from({ length: 10 }, (_, i) => ({ severity: "warning", message: `Warn ${i}` }));

    const toolsA = profileTools(
      {
        ...TOOLS,
        compile: {
          description: "Compile",
          execute: () => Promise.resolve({ success: false, errors: [], log_tail: noisyLog, diagnostics: manyDiagnostics }),
        },
        get_log: { description: "Log", execute: () => Promise.resolve({ status: "empty" }) },
      },
      "local",
      intent(),
    );
    const outA = (await toolsA.compile.execute?.({})) as Record<string, unknown>;
    expect(outA.log_tail).toBe("! Fatal error occurred.\nl.9 \\broken");
    expect(outA.more_diagnostics).toBe(5);
    expect(await toolsA.get_log.execute?.({})).toEqual({ status: "empty" });

    const toolsB = profileTools(
      {
        ...TOOLS,
        compile: { description: "Compile", execute: () => Promise.resolve({ success: false, errors: manyErrors }) },
        get_log: { description: "Log", execute: () => Promise.resolve("plain") },
      },
      "local",
      intent(),
    );
    const outB = (await toolsB.compile.execute?.({})) as Record<string, unknown>;
    expect(outB.more_errors).toBe(2);
    expect(await toolsB.get_log.execute?.({})).toBe("plain");

    const toolsC = profileTools(
      { ...TOOLS, compile: { description: "Compile", execute: () => Promise.resolve(null) } },
      "local",
      intent(),
    );
    expect(await toolsC.compile.execute?.({})).toBeNull();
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
