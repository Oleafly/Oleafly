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
  useFilesStore: { getState: () => ({ files: mocks.open, mainDoc: mocks.mainDoc }) },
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
import {
  askAiAboutCompileErrors,
  COMPILE_FIX_REQUEST,
  compileErrorsWithSources,
} from "./ask-ai-compile-errors";

const LATEX = [
  "\\begin{equation}",
  "  \\frac{\\partial u}{\\partial t} = \\alpha \\frac{\\partial^2 u}{\\partial x^2,",
  "  \\label{eq:heat}",
  "\\end{equation}",
  "\\begin{itemize}",
  "  \\item The series converges.",
  "  \\item The scheme is stable.",
  "  \\item Both agree.",
  "",
  "\\section{Conclusion}",
].join("\n");

interface HandedOff {
  prompt: string;
  options: { autoSend: boolean; context: ComposerContextItem[] };
  text: string;
}

async function handedOff(): Promise<HandedOff> {
  expect(mocks.handoff).toHaveBeenCalledOnce();
  const [prompt, options] = mocks.handoff.mock.calls[0] as [string, HandedOff["options"]];
  const expanded = await expandComposerContext("project-1", options.context);
  expect(expanded).toHaveLength(1);
  return { prompt, options, text: expanded[0].text };
}

describe("askAiAboutCompileErrors", () => {
  beforeEach(() => {
    mocks.handoff.mockClear();
    mocks.ensure.mockClear();
    mocks.errors = [];
    mocks.lastAttemptIdentity = null;
    mocks.mainDoc = "";
    mocks.open = {};
    mocks.disk = {};
  });

  it("hands the errors over as one compile errors item with no typed prompt", async () => {
    mocks.errors = [{ line: 2, file: "main.tex", message: "Opening brace is not closed", kind: "error", explanation: null }];
    mocks.open = { "main.tex": { content: LATEX } };
    await askAiAboutCompileErrors();
    const { prompt, options } = await handedOff();
    expect(prompt).toBe("");
    expect(options.autoSend).toBe(false);
    expect(options.context).toEqual([
      expect.objectContaining({ kind: COMPILE_ERRORS_CONTEXT, label: "Compile errors" }),
    ]);
  });

  it("puts the source lines around a LaTeX error under it, from the open buffer, with more lines after it than before", async () => {
    mocks.errors = [
      { line: 2, file: "./main.tex", message: "Opening brace is not closed", kind: "error", explanation: null },
      { line: 5, file: "main.tex", message: "Unclosed environment \\begin{itemize}", kind: "error", explanation: null },
    ];
    mocks.open = { "main.tex": { content: LATEX } };
    await askAiAboutCompileErrors();
    const { text } = await handedOff();
    expect(text.split("\n")[0]).toBe(COMPILE_FIX_REQUEST);
    expect(text).toContain(
      [
        "- ./main.tex:2: Opening brace is not closed",
        "      1 | \\begin{equation}",
        "    > 2 |   \\frac{\\partial u}{\\partial t} = \\alpha \\frac{\\partial^2 u}{\\partial x^2,",
        "      3 |   \\label{eq:heat}",
        "      4 | \\end{equation}",
      ].join("\n"),
    );
    expect(text).toContain(
      [
        "- main.tex:5: Unclosed environment \\begin{itemize}",
        "       3 |   \\label{eq:heat}",
        "       4 | \\end{equation}",
        "    >  5 | \\begin{itemize}",
        "       6 |   \\item The series converges.",
        "       7 |   \\item The scheme is stable.",
        "       8 |   \\item Both agree.",
        "       9 | ",
        "      10 | \\section{Conclusion}",
      ].join("\n"),
    );
    expect(text).not.toMatch(/recompile until|verify the resulting document/);
  });

  it("reads a closed Typst file from disk and marks the error columns with hints", async () => {
    mocks.errors = [
      {
        line: 3,
        file: "chapters/intro.typ",
        message: "unknown variable: foo",
        kind: "error",
        explanation: "Typst does not know this name.",
        column: 8,
        end_column: 11,
        source_line: "Hello #foo world.",
        hints: ["if you meant to display multiple letters as is, try adding spaces between each letter: `f o o`"],
      },
      {
        line: 1,
        file: "main.typ",
        message: "unknown font family: x",
        kind: "warning",
        explanation: null,
        column: 17,
        end_column: 20,
        source_line: '#set text(font: "x")',
      },
    ];
    mocks.disk = { "chapters/intro.typ": "= Intro\n\nHello #foo world.\n" };
    await askAiAboutCompileErrors();
    const { text } = await handedOff();
    expect(text).toContain("- chapters/intro.typ:3:8: unknown variable: foo");
    expect(text).toContain("    hint: if you meant to display multiple letters as is");
    expect(text).toContain("    > 3 | Hello #foo world.\n        |        ^^^");
    expect(text).not.toContain("unknown font family");
  });

  it("falls back to the compiler's own excerpt when the file cannot be read", async () => {
    mocks.errors = [
      {
        line: 3,
        file: "chapters/intro.typ",
        message: "unknown variable: foo",
        kind: "error",
        explanation: null,
        column: 8,
        end_column: 11,
        source_line: "Hello #foo world.",
      },
    ];
    await askAiAboutCompileErrors();
    const { text } = await handedOff();
    expect(text).toContain("    3 | Hello #foo world.\n      |        ^^^");
  });

  it("keeps errors without a position and points at the log when nothing was parsed", async () => {
    mocks.errors = [
      { line: 42, file: "main.md", message: "Pandoc failed.", kind: "error", explanation: null },
      { line: null, file: null, message: "Emergency stop.", kind: "error", explanation: null },
    ];
    await askAiAboutCompileErrors();
    expect((await handedOff()).text).toContain("- main.md:42: Pandoc failed.\n- Emergency stop.");

    mocks.handoff.mockClear();
    mocks.errors = [];
    await askAiAboutCompileErrors();
    expect((await handedOff()).text).toContain("Read the log with get_log.");
  });

  it("normalizes Windows paths, falls back to the main document, and shows referenced input lines", async () => {
    const longLatex = [
      "\\documentclass{article}",
      "\\begin{document}",
      "\\begin{itemize}",
      "  \\item One",
      ...Array.from({ length: 20 }, (_, i) => `Line ${i + 5}`),
      "\\end{document}",
    ].join("\n");
    mocks.mainDoc = "main.tex";
    mocks.open = { "main.tex": { content: longLatex } };
    mocks.disk = { "chapters/intro.tex": "a\n\\badcmd\nc\n" };
    mocks.errors = [
      {
        line: 25,
        file: ".\\main.tex",
        message: "\\begin{itemize} on input line 3 ended by \\end{document}.",
        kind: "error",
        explanation: null,
      },
      {
        line: 2,
        file: "chapters\\intro.tex",
        message: "Undefined control sequence.",
        kind: "error",
        explanation: null,
      },
      {
        line: 4,
        file: null,
        message: "Missing $ inserted.",
        kind: "error",
        explanation: null,
      },
      {
        line: 2,
        file: "C:\\Users\\test\\main.tex",
        message: "Absolute Windows path error",
        kind: "error",
        explanation: null,
        source_line: "\\broken",
        column: 1,
      },
    ];
    const text = await compileErrorsWithSources("project-1", mocks.errors);
    expect(text).toContain(">  3 | \\begin{itemize}");
    expect(text).toContain("...");
    expect(text).toContain("> 25 | \\end{document}");
    expect(text).toContain("> 2 | \\badcmd");
    expect(text).toContain("> 4 |   \\item One");
    expect(text).toContain("2 | \\broken");
  });

  it("rejects absolute and parent-traversal paths, shows forward referenced lines, and previews snapshots", async () => {
    const longLatex = Array.from({ length: 20 }, (_, i) => `Line ${i + 1}`).join("\n");
    mocks.mainDoc = "main.tex";
    mocks.open = { "main.tex": { content: longLatex } };
    mocks.errors = [
      {
        line: 2,
        file: "main.tex",
        message: "Mismatch on input line 18.",
        kind: "error",
        explanation: null,
      },
      {
        line: 3,
        file: "../outside.tex",
        message: "Traversal path error",
        kind: "error",
        explanation: null,
        source_line: "\\outside",
        column: 1,
      },
      {
        line: 4,
        file: "/etc/passwd",
        message: "Absolute Unix path error",
        kind: "error",
        explanation: null,
        source_line: "\\abs",
        column: 1,
      },
    ];
    const text = await compileErrorsWithSources("project-1", mocks.errors);
    expect(text).toContain(">  2 | Line 2");
    expect(text).toContain("...");
    expect(text).toContain("> 18 | Line 18");
    expect(text).toContain("\\outside");
    expect(text).not.toContain("> 3 | Line 3");
    expect(text).toContain("\\abs");
    expect(text).not.toContain("> 4 | Line 4");

    await askAiAboutCompileErrors();
    const [, options] = mocks.handoff.mock.calls[0] as [string, HandedOff["options"]];
    const preview = composerContextInfo(COMPILE_ERRORS_CONTEXT).preview;
    expect(preview?.(options.context[0].refId)).toContain("main.tex:2: Mismatch on input line 18.");
    expect(preview?.("missing")).toBeNull();
  });

  it("does nothing until an AI provider is configured", async () => {
    mocks.ensure.mockResolvedValueOnce(false);
    await askAiAboutCompileErrors();
    expect(mocks.handoff).not.toHaveBeenCalled();
  });
});
