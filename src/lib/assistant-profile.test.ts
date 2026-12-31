import { describe, expect, it, vi } from "vitest";
import type { ToolSet } from "@/lib/chat-types";
import {
  assistantProfile,
  COMPILE_ERRORS_CONTEXT,
  compileFixSystemPrompt,
  lastCompileErrors,
  leftOutToolGroups,
  leftOutToolsLine,
  newTurnEnding,
  profileTools,
  stopBeforeStep,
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
      assistantProfile(false, [], {
        text: "! Missing } inserted.\nl.29 \\frac{1}{2",
        hasLiveCompileErrors: true,
      }),
    ).toBe("full");
  });

  it("treats the answer to a compile fix plan as the same fix", () => {
    const answered = { hasLiveCompileErrors: true, priorWasCompileFix: true, followsPlan: true };
    expect(assistantProfile(true, [], { ...answered, text: "Carry out the approved plan." })).toBe("compile-fix");
    expect(assistantProfile(true, [], { ...answered, text: "Close the list after the last item instead" })).toBe("compile-fix");
    expect(assistantProfile(true, [], { ...answered, text: "Also add a paragraph about humidity" })).toBe("local");
    expect(assistantProfile(true, [], { ...answered, text: "Why line 26?" })).toBe("local");
    expect(assistantProfile(true, [], { ...answered, text: "Carry out the approved plan.", priorWasCompileFix: false })).toBe("local");
    expect(assistantProfile(true, [], { ...answered, text: "Carry out the approved plan.", hasLiveCompileErrors: false })).toBe("local");
    expect(assistantProfile(true, [], { ...answered, text: "Close the list after the last item instead", followsPlan: false })).toBe("local");
    expect(assistantProfile(false, [], { ...answered, text: "Carry out the approved plan." })).toBe("full");
  });

  it("hands compile errors to the normal assistant when the tools for a fix are turned off", () => {
    expect(assistantProfile(true, [COMPILE_ERRORS_CONTEXT], { canCompileFix: false })).toBe("local");
    expect(assistantProfile(false, [COMPILE_ERRORS_CONTEXT], { canCompileFix: false })).toBe("full");
  });
});

const NOT_FOUND = { error: "find string not found in file" };
const SAVED = { success: true };

describe("profileTools", () => {
  it("keeps every tool for the full profile", () => {
    expect(profileTools(TOOLS, "full", intent())).toBe(TOOLS);
  });

  it("offers a compile fix only the tools it needs", () => {
    const text = "draw a figure and cite papers";
    const offered = (overrides: Partial<ToolIntent>) => names(profileTools(TOOLS, "compile-fix", intent({ text, ...overrides })));
    expect(offered({})).toEqual(["compile", "get_log", "read_file", "replace_in_file", "write_file"]);
    expect(offered({ local: true })).toEqual(["compile", "replace_in_file"]);
    expect(offered({ local: true, text: "Read the log with get_log and the source with read_file." })).toEqual([
      "compile",
      "get_log",
      "read_file",
      "replace_in_file",
    ]);
  });

  it("offers a compile fix in Plan mode the plan tool instead of the tools that change files", () => {
    const offered = (overrides: Partial<ToolIntent>) => names(profileTools(TOOLS, "compile-fix", intent({ planGated: true, ...overrides })));
    expect(offered({ local: true })).toEqual(["update_todos"]);
    expect(offered({})).toEqual(["get_log", "read_file", "update_todos"]);
  });

  it("ends a compile fix when the document compiled", async () => {
    const replace = vi.fn(() => Promise.resolve({ success: true }));
    const ending = newTurnEnding();
    const tools = profileTools(
      { ...TOOLS, compile: { execute: () => Promise.resolve({ success: true, errors: [] }) }, replace_in_file: { execute: replace } },
      "compile-fix",
      intent(),
      ending,
    );
    await expect(tools.replace_in_file.execute?.({ path: "main.tex" })).resolves.toEqual({ success: true });
    await expect(tools.compile.execute?.({})).resolves.toEqual({
      success: true,
      errors: [],
      next_step: expect.stringContaining("The document compiled. Make no more tool calls."),
    });
    expect(ending).toMatchObject({ compiled: true, stop: null });

    await expect(tools.replace_in_file.execute?.({ path: "main.tex" })).resolves.toEqual({
      success: false,
      error: expect.stringContaining("Not run: The document compiled."),
    });
    expect(replace).toHaveBeenCalledTimes(1);
  });

  const texError = (line: number, message: string, source_line: string) => ({ file: "main.tex", line, message, source_line });
  const LIST = texError(26, "Unclosed environment", String.raw`\begin{itemize}`);
  const BRACE = texError(68, "Opening brace is not closed", String.raw`It is \emph{possible.`);
  const MATH = texError(37, "Missing $ inserted.", "where a_t is the gain");

  const listed = (...errors: ReturnType<typeof texError>[]) => errors.map((error) => ({ ...error, kind: "error", explanation: null }));

  function fixTurn(compiles: (readonly object[])[], listedErrors = listed()) {
    const results = [...compiles];
    const edited: object[] = [];
    const compile = vi.fn(() => Promise.resolve({ success: false, errors: results.shift() ?? [] }));
    const ending = newTurnEnding();
    const source = { ...TOOLS, compile: { execute: compile }, replace_in_file: { execute: () => Promise.resolve(edited.shift()) } };
    const tools = profileTools(source, "compile-fix", intent({ listedErrors }), ending);
    const edit = (result: object, input: object = { path: "main.tex", find: "a", replace: "b" }) => {
      edited.push(result);
      return tools.replace_in_file.execute?.(input);
    };
    const round = async (...edits: object[]) => {
      for (const result of edits) await edit(result);
      return tools.compile.execute?.({});
    };
    return { compile, edit, ending, round };
  }

  const ERRORS_REMAIN =
    "Errors remain. If the user asked to fix only some of the errors, stop and say what is left. Otherwise fix them now in one reply: one replace_in_file call for each error, then one compile call.";
  const GOING_ON = { closed: null, stop: null };
  const GAVE_UP = { closed: expect.stringContaining("That was the last compile"), compiled: false, stop: "errors_left" };

  it("goes on with a compile fix while each round fixes something, up to the last compile", async () => {
    const { compile, ending, round } = fixTurn([[LIST, BRACE], [BRACE, BRACE], [BRACE], [MATH]]);
    for (const errors of [[LIST, BRACE], [BRACE, BRACE], [BRACE]]) {
      await expect(round(SAVED)).resolves.toMatchObject({ errors, next_step: ERRORS_REMAIN });
      expect(ending).toMatchObject(GOING_ON);
    }

    await expect(round(SAVED)).resolves.toMatchObject({
      next_step: expect.stringContaining("That was the last compile for this fix. Make no more tool calls."),
    });
    expect(ending).toMatchObject(GAVE_UP);
    await expect(round()).resolves.toMatchObject({ success: false, error: expect.stringContaining("Not run:") });
    expect(compile).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["leaves every error", [[LIST, BRACE, MATH], [LIST, BRACE], [{ ...LIST, line: 27 }, { ...BRACE, line: 69 }]]],
    ["only adds errors", [[BRACE], [MATH, BRACE]]],
    ["brings back the errors of an earlier round", [[LIST], [BRACE, MATH], [LIST]]],
    ["still has no error to show", [[], []]],
  ])("ends a compile fix when a round %s", async (_name, rounds) => {
    const { compile, ending, round } = fixTurn(rounds);
    for (const _round of rounds.slice(1)) {
      await round(SAVED);
      expect(ending).toMatchObject(GOING_ON);
    }
    await round(SAVED);
    expect(ending).toMatchObject(GAVE_UP);
    expect(compile).toHaveBeenCalledTimes(rounds.length);
  });

  it("does not judge a compile fix by a round that saved none of its edits", async () => {
    const { ending, round } = fixTurn([[BRACE], [BRACE]]);
    for (const edits of [[NOT_FOUND], [NOT_FOUND], [SAVED, NOT_FOUND]]) {
      expect(ending).toMatchObject(GOING_ON);
      await round(...edits);
    }
    expect(ending).toMatchObject(GAVE_UP);
  });

  it("compiles again only after an edit was saved, and gives the same answer until then", async () => {
    const { compile, ending, round } = fixTurn([[LIST], [BRACE], [MATH], [LIST, MATH]]);
    const same = await round(SAVED);
    await expect(round(NOT_FOUND)).resolves.toEqual(same);
    await expect(round(SAVED)).resolves.toMatchObject({ errors: [BRACE] });
    await round(NOT_FOUND);
    await round(SAVED);
    expect(ending).toMatchObject(GOING_ON);
    expect(compile).toHaveBeenCalledTimes(3);

    await expect(round(SAVED)).resolves.toMatchObject({ errors: [LIST, MATH] });
    expect(ending).toMatchObject(GAVE_UP);
  });

  it.each([
    ["three rounds saved nothing", [[NOT_FOUND], [NOT_FOUND], [NOT_FOUND]]],
    ["the model compiles again and tries no edit", [[]]],
    ["the user declined the edits", [[{ declined: true }]]],
  ])("ends a compile fix without another compile when %s", async (_name, rounds) => {
    const { compile, ending, round } = fixTurn([[LIST]]);
    await round(SAVED);
    for (const edits of rounds) {
      expect(ending).toMatchObject(GOING_ON);
      await round(...edits);
    }
    expect(ending).toMatchObject(GAVE_UP);
    expect(compile).toHaveBeenCalledTimes(1);
  });

  it("takes an error from the user's message that the model left alone as one to leave", async () => {
    const { ending, round } = fixTurn([[LIST, BRACE], [{ ...BRACE, line: 69 }]], listed(LIST, BRACE));
    await round(NOT_FOUND);
    expect(ending).toMatchObject(GOING_ON);
    await round(SAVED);
    expect(ending).toMatchObject(GAVE_UP);
  });

  it.each([
    ["the edit for an error failed", [BRACE], listed(LIST, BRACE), [SAVED, NOT_FOUND]],
    ["an edit went to something else", [BRACE], listed(LIST, BRACE), [SAVED, SAVED]],
    ["the model has not edited anything yet", [BRACE], listed(LIST, BRACE), []],
    ["the fix brought up an error the user has not seen", [MATH], listed(LIST, BRACE), [SAVED]],
    ["no error is fixed yet", [LIST, BRACE], listed(LIST, BRACE), [SAVED]],
    ["the compile failed with no error to show", [], listed(LIST), [SAVED]],
    ["the user asked for nothing in particular", [BRACE], listed(), [SAVED]],
  ])("goes on with a compile fix when %s", async (_name, left, listedErrors, edits) => {
    const { ending, round } = fixTurn([left], listedErrors);
    await expect(round(...edits)).resolves.toMatchObject({ next_step: ERRORS_REMAIN });
    expect(ending).toMatchObject(GOING_ON);
  });

  it("does not ask a compile fix to work on warnings", async () => {
    const moved = { ...texError(48, "LaTeX Warning: `h' float specifier changed to `ht'.", ""), kind: "warning" };
    const { ending, round } = fixTurn([[moved, BRACE], [moved, BRACE]]);
    await expect(round(SAVED)).resolves.toMatchObject({ errors: [BRACE] });

    await round(SAVED);
    expect(ending).toMatchObject(GAVE_UP);
  });

  it.each([
    [{ success: false, errors: [], reason: "The compiler is still being downloaded." }],
    [{ error: "Error: the project is closed" }],
  ])("asks for a report, not another edit, when the compile could not check the fix", async (result) => {
    const ending = newTurnEnding();
    const tools = profileTools({ ...TOOLS, compile: { execute: () => Promise.resolve(result) } }, "compile-fix", intent(), ending);
    await expect(tools.compile.execute?.({})).resolves.toEqual({
      ...result,
      next_step: expect.stringContaining("The compile could not check the fix. Make no more tool calls."),
    });
    expect(ending).toMatchObject({ closed: expect.any(String), compiled: false, stop: null });
  });

  it("reports the first errors with their hints and leaves warnings out of a compile fix", async () => {
    const errors = Array.from({ length: 10 }, (_, index) => ({
      file: "main.typ",
      line: 1,
      column: index + 1,
      end_column: index + 2,
      message: `Error ${index + 1}`,
      kind: "error",
      explanation: "A long explanation.",
      source_line: "#let x = foo",
      hints: ["did you mean `bar`?"],
    }));
    const tools = profileTools(
      {
        ...TOOLS,
        compile: {
          description: "Compile until success is true.",
          execute: () =>
            Promise.resolve({
              success: false,
              errors,
              has_pdf: false,
              log_tail: "x".repeat(4000),
              diagnostics: [{ message: "Citation 'a' undefined", severity: "warning" }],
              document: "main.typ",
            }),
        },
      },
      "compile-fix",
      intent(),
    );

    expect(tools.compile.description).not.toMatch(/until success/);
    expect(await tools.compile.execute?.({})).toEqual({
      success: false,
      has_pdf: false,
      document: "main.typ",
      errors: errors
        .slice(0, 8)
        .map(({ file, line, column, end_column, message, source_line, hints }) => ({ file, line, column, end_column, message, source_line, hints })),
      more_errors: 2,
      next_step: expect.stringContaining("Errors remain."),
    });
  });

  it("says what to do after an edit that failed", async () => {
    const { edit, round } = fixTurn([[BRACE]]);
    const failed = (hint: string) => ({ ...NOT_FOUND, next_step: expect.stringContaining(hint) });
    const unchanged = { path: "main.tex", find: BRACE.source_line, replace: BRACE.source_line };
    await expect(edit(NOT_FOUND)).resolves.toEqual(failed("Copy the text to find exactly"));
    await expect(edit(NOT_FOUND, unchanged)).resolves.toEqual(failed("Put the corrected text in replace"));
    await expect(edit(SAVED)).resolves.toEqual(SAVED);
    await expect(edit(NOT_FOUND, unchanged)).resolves.toEqual(failed("Your earlier edits are already in the file. Call compile now"));

    await round();
    await expect(edit(NOT_FOUND)).resolves.toEqual(failed("Copy the text to find exactly"));
    await expect(edit({ declined: true })).resolves.toEqual({ declined: true });
  });

  it.each(["local", "compile-fix"] as const)("saves a %s plan once, with nothing marked as done", async (profile) => {
    const save = vi.fn((input: unknown) => {
      const { todos } = input as { todos: unknown[] };
      return Promise.resolve({ success: true, count: todos.length, todos });
    });
    const read = vi.fn(() => Promise.resolve({}));
    const ending = newTurnEnding();
    const tools = profileTools(
      { ...TOOLS, update_todos: { description: "Replace the checklist.", execute: save }, read_file: { execute: read } },
      profile,
      intent({ local: true, planGated: true, text: "read_file" }),
      ending,
    );
    expect(tools.update_todos.description).toMatch(/^Save the plan for the user to approve/);

    await expect(tools.update_todos.execute?.({ todos: [] })).resolves.toEqual({ success: true, count: 0, todos: [] });
    expect(ending.closed).toBeNull();

    const saved = [
      { id: "1", content: "Close the list on line 29", status: "pending" },
      { id: "2", content: "Reword the abstract", status: "cancelled" },
    ];
    await expect(
      tools.update_todos.execute?.({ todos: [{ ...saved[0], status: "completed" }, saved[1]] }),
    ).resolves.toEqual({ success: true, count: 2, todos: saved, next_step: expect.stringContaining("The plan is saved. Make no more tool calls.") });
    expect(ending.stop).toBeNull();

    await expect(tools.read_file.execute?.({ path: "main.tex" })).resolves.toMatchObject({ error: expect.stringContaining("Not run: The plan is saved.") });
    expect(read).not.toHaveBeenCalled();
  });

  it("lets a turn that does the work update its checklist as often as it needs", async () => {
    const save = vi.fn((input: unknown) => Promise.resolve({ success: true, count: 1, todos: (input as { todos: unknown }).todos }));
    const tools = profileTools({ ...TOOLS, update_todos: { execute: save } }, "local", intent());
    const done = { todos: [{ id: "1", content: "Rewrite the abstract", status: "completed" }] };
    await tools.update_todos.execute?.({ todos: [{ ...done.todos[0], status: "in_progress" }] });
    await expect(tools.update_todos.execute?.(done)).resolves.toEqual({ success: true, count: 1, todos: done.todos });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("passes everything the caller sends on to the tool", async () => {
    const run = vi.fn((..._args: unknown[]) => Promise.resolve({ exec: true }));
    const tools = profileTools({ ...TOOLS, run_command: { execute: run } }, "local", intent());
    const execute = tools.run_command.execute as (...args: unknown[]) => Promise<unknown>;
    await execute({ command: "ls" }, { toolCallId: "call-1" });
    expect(run).toHaveBeenCalledWith({ command: "ls" }, { toolCallId: "call-1" });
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
          { file: "main.tex", line: 40, message: "Float moved", kind: "warning" },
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
      expect.objectContaining({ message: "Float moved", kind: "warning" }),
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

describe("stopBeforeStep", () => {
  it("lets a turn go on until its work is over, then allows one closing reply", () => {
    const ending = newTurnEnding();
    expect(stopBeforeStep(ending, [])).toBeNull();
    expect(stopBeforeStep(ending, [])).toBeNull();
    ending.closed = "The document compiled.";
    expect(stopBeforeStep(ending, [])).toBeNull();
    expect(stopBeforeStep(ending, [])).toBe("done");
  });

  it("ends a turn at once when a closing reply would not help", () => {
    const ending = newTurnEnding();
    ending.closed = "That was the last compile for this fix.";
    ending.stop = "errors_left";
    expect(stopBeforeStep(ending, [])).toBe("errors_left");
  });

  const read = (path: string) => ({ name: "read_file", args: { path }, output: { content: `The text of ${path}` } });
  const failedEdit = (find: string) => ({ name: "replace_in_file", args: { find }, output: { ...NOT_FOUND, path: find } });
  const compile = { name: "compile", args: {}, output: { success: false, errors: ["Missing $ inserted."] } };

  function stops(...steps: Parameters<typeof stopBeforeStep>[1][]) {
    const ending = newTurnEnding();
    return steps.map((calls) => stopBeforeStep(ending, calls));
  }

  it("ends a turn after three steps in a row that only bring answers it already has", () => {
    const [a, b, c] = ["a.tex", "b.tex", "c.tex"].map(read);
    expect(stops([], [a, b, compile], [a], [compile], [a, c], [a], [compile, b], [c])).toEqual([
      ...Array(7).fill(null),
      "repeated",
    ]);
  });

  it("takes the same failure for a repeat whatever the model sent, and a step for one however many calls it has", () => {
    const [first, ...rest] = ["a", "b", "c", "d", "e", "f", "g"].map(failedEdit);
    expect(stops([first, ...rest.slice(3)], ...rest.slice(0, 3).map((edit) => [edit]))).toEqual([null, null, null, "repeated"]);
  });

  it.each([
    ["a command", { name: "run_command", args: { command: "tail build.log" }, output: { stdout: "" } }],
    ["an agent", { name: "wait_agent", args: {}, output: { error: "No agent has finished yet." } }],
  ])("does not take waiting for %s for a repeat", (_name, wait) => {
    expect(stops(...Array(6).fill([wait]), ...Array(6).fill([wait, compile]))).toEqual(Array(12).fill(null));
  });
});

describe("lastCompileErrors", () => {
  const error = { file: "main.tex", line: 28, column: null, message: "Missing } inserted" };
  const compile = (result: unknown) => ({ name: "compile", output: JSON.stringify(result, null, 2) });

  it("reads the errors the newest compile in the chat reported", () => {
    const messages = [
      { toolCalls: [compile({ success: false, errors: [{ ...error, line: 3 }] })] },
      { toolCalls: [compile({ success: false, errors: [error] }), { name: "read_file", output: "text" }] },
      {},
    ];
    expect(lastCompileErrors(messages)).toEqual([{ ...error, kind: "error" }]);
  });

  it("keeps a warning a warning", () => {
    const warning = { ...error, kind: "warning" };
    expect(lastCompileErrors([{ toolCalls: [compile({ success: false, errors: [warning] })] }])).toEqual([warning]);
  });

  it("skips a compile that was refused or has no result yet", () => {
    const messages = [
      {
        toolCalls: [
          compile({ success: false, errors: [error] }),
          { name: "compile", output: "Error: Not run: that was the last compile for this fix." },
          { name: "compile", output: '{ "success": false, "errors": [ {' },
          { name: "compile" },
        ],
      },
    ];
    expect(lastCompileErrors(messages)).toEqual([{ ...error, kind: "error" }]);
  });

  it("tells a clean compile apart from a chat that never compiled", () => {
    expect(lastCompileErrors([{ toolCalls: [compile({ success: true, errors: [] })] }])).toEqual([]);
    expect(lastCompileErrors([{ toolCalls: [{ name: "read_file", output: '{"errors":[]}' }] }, {}])).toBeNull();
    expect(lastCompileErrors([])).toBeNull();
  });
});

describe("compileFixSystemPrompt", () => {
  const input = {
    projectName: "Thesis",
    mainDocument: "main.typ",
    engineLabel: "Typst",
    sourceVocabulary: "Typst",
  };
  const prompt = compileFixSystemPrompt(input);

  it("names the project and its engine", () => {
    expect(prompt).toContain('the project "Thesis"');
    expect(prompt).toContain("Main document: main.typ. The document engine is Typst.");
  });

  it("asks for every fix in one reply, and for no open-ended loop", () => {
    expect(prompt).toContain("one replace_in_file call for each error, then one compile call");
    expect(prompt).toContain("If the compile still reports errors, fix those the same way and compile again.");
    expect(prompt).not.toMatch(/until it succeeds|verify_pdf_pages|get_pdf_text/);
  });

  it("steers toward exact small edits instead of whole-file rewrites", () => {
    expect(prompt).toContain("one backslash wherever the file has one");
    expect(prompt).toContain("Never rewrite a whole file.");
  });

  it("mentions reading only when the turn has a tool for it", () => {
    expect(prompt).not.toContain("read_file");
    expect(compileFixSystemPrompt({ ...input, canRead: true })).toContain("Use read_file only when that is not enough.");
  });

  it("asks for a plan in Plan mode and names no tool that is not offered", () => {
    const planning = compileFixSystemPrompt({ ...input, planTurn: "planning" });
    expect(planning).toContain("Plan mode is on, so this turn only plans the fix.");
    expect(planning).toContain("Reply with one update_todos call: one pending item for each error");
    expect(planning).not.toMatch(/replace_in_file|compile call/);
  });

  it("holds the fix to the plan the user approved, and a new plan to what the user asked for", () => {
    const plan = "1. Close the list on line 29\n2. Close the brace on line 68";
    const execution = compileFixSystemPrompt({ ...input, planTurn: "execution", plan });
    expect(execution).toContain("one replace_in_file call for each error");
    expect(execution).toContain(`The user approved this plan:\n${plan}\nMake these changes and nothing else. If the compile then finds new errors, fix those too.`);

    const revision = compileFixSystemPrompt({ ...input, planTurn: "revision", plan });
    expect(revision).toContain("Plan mode is on, so this turn only plans the fix.");
    expect(revision).toContain(`The user's message asks for changes to this plan:\n${plan}\nSend the whole revised plan with update_todos.`);
    expect(compileFixSystemPrompt({ ...input, planTurn: "revision" })).not.toContain("asks for changes");
  });

  it("falls back to this project without a name", () => {
    expect(
      compileFixSystemPrompt({ projectName: null, mainDocument: "main.tex", engineLabel: "LaTeX", sourceVocabulary: "LaTeX" }),
    ).toContain("compile errors in this project fixed");
  });
});
