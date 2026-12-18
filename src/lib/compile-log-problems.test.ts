import type { LogCategory, LogDiagnostic, LogSeverity } from "@oleafly/latex";
import { describe, expect, it } from "vitest";
import type { CompileError } from "@/lib/tauri";
import { type CompileProblemSource, compileProblems } from "./compile-log-problems";

function diagnostic(severity: LogSeverity, category: LogCategory, message: string, line: number | null = null): LogDiagnostic {
  return { severity, category, message, file: "main.tex", line };
}

function card(kind: "error" | "warning", message: string, line: number | null = null): CompileError {
  return { kind, message, line, file: "main.tex", explanation: null };
}

function source(overrides: Partial<CompileProblemSource>): CompileProblemSource {
  return { status: "success", log: "", mainDoc: "main.tex", errors: [], diagnostics: [], ...overrides };
}

const BANG_LOG = ["! Undefined control sequence.", "l.33 \\badmacro", "               ", "? "].join("\n");

describe("compileProblems", () => {
  it("sorts the log's findings into the groups the Logs view shows", () => {
    const err = diagnostic("error", "error", "Undefined control sequence.", 4);
    const ref = diagnostic("warning", "undefined-reference", "Reference `fig:a' on page 1 undefined", 9);
    const cite = diagnostic("warning", "undefined-citation", "Citation `knuth' on page 1 undefined", 10);
    const warn = diagnostic("warning", "package-warning", "Package hyperref Warning: Token not allowed", 11);
    const box = diagnostic("typesetting", "overfull-box", "Overfull \\hbox (3.0pt too wide)", 12);
    const info = diagnostic("info", "info", "Package caption Info: Begin", 13);
    const missing = diagnostic("warning", "missing-character", "Missing character: There is no ü in font cmr10!", 14);
    const nullfont = diagnostic("warning", "missing-character", "Missing character: There is no x in font nullfont!", 15);

    const problems = compileProblems(source({ diagnostics: [err, ref, cite, warn, box, info, missing, nullfont] }));

    expect(problems).toMatchObject({ errors: 1, warnings: 3, info: 2, references: 2 });
    expect(problems.groups).toEqual({
      cards: [err, ref, cite, warn],
      errs: [err],
      refs: [ref, cite],
      warns: [warn],
      boxes: [box],
      infos: [info, nullfont],
      missing: [missing],
    });
  });

  it("counts a finding the compiler already reported as a card once", () => {
    const err = diagnostic("error", "error", "! LaTeX Error: Environment foo undefined.", 5);
    const cite = diagnostic("warning", "undefined-citation", "Package natbib Warning: Citation `x' undefined on input line 9.", 9);
    const cards = [
      card("error", "LaTeX Error: Environment foo undefined.\nSee the LaTeX manual.", 5),
      card("warning", "Package natbib Warning: Citation `x' undefined", null),
    ];

    const problems = compileProblems(source({ errors: cards, diagnostics: [err, cite] }));

    expect(problems).toMatchObject({ errors: 1, warnings: 1, info: 0, references: 1 });
    expect(problems.groups.cards).toEqual([]);
  });

  it("keeps a finding that differs from the card in line, text or severity", () => {
    const otherLine = diagnostic("error", "error", "Undefined control sequence.", 7);
    const otherText = diagnostic("error", "error", "Missing $ inserted.", 5);
    const warningForErrorCard = diagnostic("warning", "package-warning", "Package foo Error: Broken", null);
    const box = diagnostic("typesetting", "overfull-box", "Undefined control sequence.", 5);
    const cards = [card("error", "Undefined control sequence.", 5), card("error", "Package foo Error: Broken.", null)];

    const problems = compileProblems(source({ errors: cards, diagnostics: [otherLine, otherText, warningForErrorCard, box] }));

    expect(problems.groups.errs).toEqual([otherLine, otherText]);
    expect(problems.groups.warns).toEqual([warningForErrorCard]);
    expect(problems.groups.boxes).toEqual([box]);
    expect(problems).toMatchObject({ errors: 4, warnings: 1, info: 0 });
  });

  it("matches card text however the log words the same message", () => {
    const fromClass = diagnostic("warning", "package-warning", "Class article Warning: Unused option...", null);
    const fromModule = diagnostic("error", "error", "Module xparse Error: Bad argument on input line 8.", 8);
    const cards = [card("warning", "Class article: Unused option"), card("error", "Module xparse: Bad argument", 8)];

    const problems = compileProblems(source({ errors: cards, diagnostics: [fromClass, fromModule] }));

    expect(problems.groups.cards).toEqual([]);
    expect(problems).toMatchObject({ errors: 1, warnings: 1 });
  });

  it("parses the raw log when the compiler sent no structured findings", () => {
    const problems = compileProblems(source({ log: BANG_LOG, diagnostics: null }));
    expect(problems.errors).toBe(1);
    expect(problems.groups.errs[0]).toMatchObject({ message: "Undefined control sequence.", line: 33 });
  });

  it("reads no findings from a Typst log, an empty log or a running compile", () => {
    expect(compileProblems(source({ log: BANG_LOG, diagnostics: null, mainDoc: "main.typ" })).errors).toBe(0);
    expect(compileProblems(source({ log: "", diagnostics: null })).errors).toBe(0);
    expect(compileProblems(source({ log: BANG_LOG, diagnostics: null, status: "compiling" })).errors).toBe(0);
  });

  it("answers the same question once", () => {
    const errors = [card("warning", "Label multiply defined")];
    const diagnostics = [diagnostic("info", "info", "Package caption Info: Begin")];
    const first = compileProblems(source({ errors, diagnostics }));

    expect(compileProblems(source({ errors, diagnostics }))).toBe(first);
    expect(compileProblems(source({ errors, diagnostics, status: "error" }))).toBe(first);
    expect(compileProblems(source({ errors, diagnostics, status: "compiling" }))).not.toBe(first);
    expect(compileProblems(source({ errors: [...errors], diagnostics }))).not.toBe(first);
    expect(compileProblems(source({ errors, diagnostics: [...diagnostics] }))).not.toBe(first);
    expect(compileProblems(source({ errors, diagnostics, log: "changed" }))).not.toBe(first);
    expect(compileProblems(source({ errors, diagnostics, mainDoc: "other.tex" }))).not.toBe(first);
  });
});
