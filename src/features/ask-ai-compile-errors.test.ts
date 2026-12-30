import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompileError } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({
  errors: [] as CompileError[],
  lastAttemptIdentity: null as { mainDocument: string } | null,
  mainDoc: "" as string,
  open: {} as Record<string, { content: string }>,
  disk: {} as Record<string, string>,
  ensure: vi.fn(async () => true),
  handoff: vi.fn(),
}));

vi.mock("@/store/compile", () => ({
  useCompileStore: {
    getState: () => ({ errors: mocks.errors, lastAttemptIdentity: mocks.lastAttemptIdentity }),
  },
}));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ projectId: "project-1", files: mocks.open, mainDoc: mocks.mainDoc }) },
}));
vi.mock("@/lib/tauri", () => ({
  readFileContent: vi.fn((_projectId: string, path: string) =>
    path in mocks.disk ? Promise.resolve(mocks.disk[path]) : Promise.reject(new Error(`missing ${path}`)),
  ),
}));
vi.mock("@/i18n", () => ({ i18n: { t: () => "Compile errors" } }));
vi.mock("@/features/assistant-handoff", () => ({
  ensureAiProviderOrOpenSettings: mocks.ensure,
  handoffToAssistant: mocks.handoff,
}));

import { COMPILE_ERRORS_CONTEXT } from "@/lib/assistant-profile";
import {
  composerContextInfo,
  type ComposerContextItem,
  expandComposerContext,
} from "@/lib/composer-context";
import { askAiAboutCompileErrors, compileErrorsItem } from "./ask-ai-compile-errors";

const REQUEST = "Fix these compile errors with the smallest change, then compile to confirm.";

const LATEX = [
  "\\begin{equation}",
  "  \\frac{\\partial u}{\\partial t} = \\alpha \\frac{\\partial^2 u}{\\partial x^2,",
  "  \\label{eq:heat}",
  "\\end{equation}",
  "\\begin{itemize}",
  "  \\item The series converges.",
  "  \\item Both agree.",
  "",
  "\\section{Conclusion}",
].join("\n");

const LISTS = [
  "\\begin{itemize}",
  "  \\item One",
  "\\end{itemize}",
  "Three kinds of sites:",
  "",
  "\\begin{itemize}",
  "  \\item Two",
].join("\n");

function compileError(error: Partial<CompileError>): CompileError {
  return { line: null, file: "main.tex", message: "Missing $ inserted.", kind: "error", explanation: null, ...error };
}

async function textFor(errors: readonly Partial<CompileError>[], projectId = "project-1"): Promise<string> {
  const [expanded] = await expandComposerContext(projectId, [compileErrorsItem(errors.map(compileError))]);
  return expanded.text;
}

function numbered(count: number, width = 60): string[] {
  return Array.from({ length: count }, (_, index) => `Row ${index + 1} `.padEnd(width, "x"));
}

beforeEach(() => {
  mocks.handoff.mockClear();
  mocks.ensure.mockClear();
  mocks.errors = [];
  mocks.lastAttemptIdentity = null;
  mocks.mainDoc = "";
  mocks.open = {};
  mocks.disk = {};
});

describe("askAiAboutCompileErrors", () => {
  it("hands the errors over as one compile errors item with no typed prompt, and leaves warnings out", async () => {
    mocks.errors = [
      compileError({ line: 2, message: "Opening brace is not closed" }),
      compileError({ line: 1, message: "unknown font family: x", kind: "warning" }),
    ];
    mocks.open = { "main.tex": { content: LATEX } };
    await askAiAboutCompileErrors();
    expect(mocks.handoff).toHaveBeenCalledOnce();
    const [prompt, options] = mocks.handoff.mock.calls[0] as [
      string,
      { autoSend: boolean; context: ComposerContextItem[] },
    ];
    expect(prompt).toBe("");
    expect(options.autoSend).toBe(false);
    expect(options.context).toEqual([
      expect.objectContaining({ kind: COMPILE_ERRORS_CONTEXT, label: "Compile errors" }),
    ]);
    const [expanded] = await expandComposerContext("project-1", options.context);
    expect(expanded.heading).toBe("Compile errors");
    expect(expanded.text).toContain("Opening brace is not closed");
    expect(expanded.text).not.toContain("unknown font family");
  });

  it("previews the errors without their source", () => {
    const item = compileErrorsItem([
      compileError({ line: 2, file: ".\\chapters\\intro.tex", message: "Undefined control sequence." }),
      compileError({ file: null, message: "Emergency stop." }),
    ]);
    const preview = composerContextInfo(COMPILE_ERRORS_CONTEXT).preview;
    expect(preview?.(item.refId)).toBe("chapters/intro.tex:2: Undefined control sequence.\nEmergency stop.");
    expect(preview?.("missing")).toBeNull();
  });

  it("does nothing until an AI provider is configured", async () => {
    mocks.ensure.mockResolvedValueOnce(false);
    await askAiAboutCompileErrors();
    expect(mocks.handoff).not.toHaveBeenCalled();
  });
});

describe("the compile errors text", () => {
  it("quotes the line of each error and shows the file once below them, ready to copy from", async () => {
    mocks.open = { "main.tex": { content: LATEX } };
    const text = await textFor([
      { line: 2, file: "./main.tex", message: "Opening brace is not closed" },
      { line: 5, message: "Unclosed environment \\begin{itemize}" },
    ]);
    expect(text).toBe(
      [
        REQUEST,
        "- main.tex:2: Opening brace is not closed in this line: \\frac{\\partial u}{\\partial t} = \\alpha \\frac{\\partial^2 u}{\\partial x^2,",
        "- main.tex:5: Unclosed environment \\begin{itemize} in this line: \\begin{itemize}",
        "",
        "main.tex:",
        "```",
        LATEX,
        "```",
      ].join("\n"),
    );
  });

  it("tells equal lines apart by the line before them", async () => {
    mocks.open = { "main.tex": { content: LISTS } };
    expect(await textFor([{ line: 6, message: "Unclosed environment \\begin{itemize}" }])).toContain(
      "- main.tex:6: Unclosed environment \\begin{itemize} in this line: \\begin{itemize} (the one after this line: Three kinds of sites:)\n",
    );
  });

  it("points at the line before an empty one", async () => {
    mocks.open = { "main.tex": { content: "Here a_t is the gain.\n\nMore text." } };
    expect(await textFor([{ line: 2 }])).toContain(
      "- main.tex:2: Missing $ inserted. right after this line: Here a_t is the gain.\n",
    );
  });

  it("quotes the line a message only gives a number for", async () => {
    mocks.open = { "main.tex": { content: ["\\begin{document}", LISTS, "\\end{document}"].join("\n") } };
    expect(await textFor([{ line: 9, message: "\\begin{itemize} on input line 7 ended by \\end{document}." }])).toContain(
      [
        "- main.tex:9: \\begin{itemize} on input line 7 ended by \\end{document}. in this line: \\end{document}",
        "    line 7 is: \\begin{itemize} (the one after this line: Three kinds of sites:)",
        "",
      ].join("\n"),
    );
  });

  it("reads a closed Typst file from disk and names the marked text and the hints", async () => {
    mocks.disk = { "chapters/intro.typ": "= Intro\n\nHello #foo world." };
    const text = await textFor([
      {
        line: 3,
        file: "chapters/intro.typ",
        message: "unknown variable: foo",
        column: 8,
        end_column: 11,
        source_line: "Hello #foo world.",
        hints: ["if you meant to display multiple letters as is, try adding spaces between each letter: `f o o`"],
      },
    ]);
    expect(text).toBe(
      [
        REQUEST,
        '- chapters/intro.typ:3:8: unknown variable: foo at "foo" in this line: Hello #foo world.',
        "    hint: if you meant to display multiple letters as is, try adding spaces between each letter: `f o o`",
        "",
        "chapters/intro.typ:",
        "```",
        "= Intro\n\nHello #foo world.",
        "```",
      ].join("\n"),
    );
  });

  it("shows each file once, in the order of its first error", async () => {
    mocks.open = { "main.tex": { content: "one\ntwo" } };
    mocks.disk = { "chapters/intro.tex": "a\n\\badcmd" };
    const text = await textFor([
      { line: 2, file: "chapters\\intro.tex", message: "Undefined control sequence." },
      { line: 1 },
      { line: 1, file: "chapters/intro.tex" },
    ]);
    expect(text.split("\n\n").slice(1)).toEqual([
      "chapters/intro.tex:\n```\na\n\\badcmd\n```",
      "main.tex:\n```\none\ntwo\n```",
    ]);
  });

  it("cuts a long file down to the lines around each error and says which lines are missing", async () => {
    const rows = numbered(200);
    mocks.open = { "main.tex": { content: rows.join("\n") } };
    const text = await textFor([{ line: 60 }, { line: 100, message: "Mismatch on input line 140." }]);
    expect(text.slice(text.indexOf("main.tex:\n"))).toBe(
      [
        "main.tex:",
        "```",
        "[lines 1 to 47 are not shown]",
        ...rows.slice(47, 72),
        "[lines 73 to 87 are not shown]",
        ...rows.slice(87, 112),
        "[lines 113 to 127 are not shown]",
        ...rows.slice(127, 152),
        "[lines 153 to 200 are not shown]",
        "```",
      ].join("\n"),
    );
  });

  it("shows fewer lines around each error when there are many errors in long lines", async () => {
    const rows = numbered(200, 200);
    mocks.open = { "main.tex": { content: rows.join("\n") } };
    const text = await textFor(Array.from({ length: 8 }, (_, index) => ({ line: 20 * (index + 1) })));
    for (let line = 20; line <= 160; line += 20) {
      expect(text).toContain(`\n${rows.slice(line - 2, line + 1).join("\n")}\n`);
      expect(text).not.toContain(rows[line + 1]);
    }
    expect(text.length).toBeLessThan(9_000);
  });

  it("keeps the line of an error whole and cuts the long lines around it", async () => {
    const rows = numbered(9, 2_000);
    mocks.open = { "main.tex": { content: rows.join("\n") } };
    const text = await textFor([{ line: 5 }]);
    expect(text).toContain(`\n${rows[4]}\n`);
    expect(text).toContain(`\n${rows[3].slice(0, 400)}…\n`);
    expect(text).toContain(`in this line: ${rows[4].slice(0, 200)}…\n`);
  });

  it("stays small when every error is in a line of thousands of characters", async () => {
    mocks.open = { "main.tex": { content: numbered(80, 20_000).join("\n") } };
    const errors = Array.from({ length: 8 }, (_, index) => ({
      line: 10 * (index + 1),
      message: `Mismatch on input line ${10 * index + 5}.`,
    }));
    expect((await textFor(errors)).length).toBeLessThan(12_000);
  });

  it("never cuts a character in half", async () => {
    mocks.open = { "main.tex": { content: `${"x".repeat(199)}\u{1D44E}${"y".repeat(50)}` } };
    expect(await textFor([{ line: 1 }])).toContain(`in this line: ${"x".repeat(199)}…\n`);
  });

  it("drops the carriage returns of a Windows file", async () => {
    mocks.open = { "main.tex": { content: "one\r\ntwo\r\nthree" } };
    const text = await textFor([{ line: 2 }]);
    expect(text).toContain("in this line: two\n");
    expect(text).toContain("```\none\ntwo\nthree\n```");
  });

  it("fences a source that has fences of its own", async () => {
    mocks.open = { "main.md": { content: "# Title\n```{r}\nplot(x)\n```" } };
    expect(await textFor([{ line: 2, file: "main.md", message: "Pandoc failed." }])).toContain(
      "main.md:\n````\n# Title\n```{r}\nplot(x)\n```\n````",
    );
  });

  it("falls back to the compiler's own excerpt when the file cannot be read", async () => {
    const text = await textFor([
      {
        line: 3,
        file: "chapters/intro.typ",
        message: "unknown variable: foo",
        column: 8,
        end_column: 11,
        source_line: "Hello #foo world.",
        hints: ["check the name"],
      },
    ]);
    expect(text).toBe(
      [
        REQUEST,
        "- chapters/intro.typ:3:8: unknown variable: foo",
        "    3 | Hello #foo world.",
        "      |        ^^^",
        "    hint: check the name",
      ].join("\n"),
    );
  });

  it("never reads a file outside the project", async () => {
    mocks.disk = { "../outside.tex": "secret", "/etc/passwd": "secret", "C:/Users/test/main.tex": "secret" };
    const text = await textFor([
      { line: 1, file: "../outside.tex" },
      { line: 1, file: "/etc/passwd" },
      { line: 1, file: "C:\\Users\\test\\main.tex" },
    ]);
    expect(text).not.toContain("secret");
    expect(text).toContain("- ../outside.tex:1: Missing $ inserted.\n- /etc/passwd:1: Missing $ inserted.\n");
  });

  it("shows the main document for errors that name no file", async () => {
    mocks.mainDoc = "main.tex";
    mocks.open = { "main.tex": { content: "one\ntwo" } };
    const text = await textFor([
      { line: 2, file: null },
      { file: null, message: "Emergency stop." },
    ]);
    expect(text).toBe(
      [REQUEST, "- line 2: Missing $ inserted. in this line: two", "- Emergency stop.", "", "main.tex:", "```", "one\ntwo", "```"].join("\n"),
    );
  });

  it("prefers the document that was compiled over the main document of the editor", async () => {
    mocks.mainDoc = "main.tex";
    mocks.lastAttemptIdentity = { mainDocument: "slides.tex" };
    mocks.open = { "main.tex": { content: "paper" }, "slides.tex": { content: "slides" } };
    expect(await textFor([{ file: null, message: "Emergency stop." }])).toContain("slides.tex:\n```\nslides\n```");
  });

  it("sends the assistant to the file when an error has no line and the file is too long to show", async () => {
    mocks.open = { "main.tex": { content: numbered(200).join("\n") } };
    expect(await textFor([{ message: "Emergency stop." }])).toBe(
      [REQUEST, "- main.tex: Emergency stop.", "", "The source of main.tex is not shown. Read it with read_file."].join("\n"),
    );
  });

  it("leaves out the place of a line the file no longer has", async () => {
    mocks.open = { "main.tex": { content: "one\ntwo" } };
    expect(await textFor([{ line: 9 }])).toContain("- main.tex:9: Missing $ inserted.\n\nmain.tex:\n```\none\ntwo\n```");
  });

  it("sends the assistant to the log when nothing was parsed", async () => {
    expect(await textFor([])).toBe(
      `${REQUEST}\nThe app has no parsed error to show. Read the log with get_log and the source with read_file.`,
    );
  });

  it("reads the saved file for a chat with its own copy, not the one open in the editor", async () => {
    mocks.open = { "main.tex": { content: "in the editor" } };
    mocks.disk = { "main.tex": "in the copy" };
    expect(await textFor([{ line: 1 }], "copy-1")).toContain("in this line: in the copy\n");
    expect(await textFor([{ line: 1 }])).toContain("in this line: in the editor\n");
  });
});
