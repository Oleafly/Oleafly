import { describe, expect, it } from "vitest";
import type { CompileError } from "@/lib/tauri";
import { compileFailed, compileOutcome, countErrorCards, NO_PROBLEMS } from "./compile-problems";

function card(kind: string): CompileError {
  return { kind, message: kind, line: null, file: null, explanation: null };
}

describe("compileFailed", () => {
  it("is true only for a compile that did not finish", () => {
    expect(compileFailed("error")).toBe(true);
    expect(compileFailed("unavailable")).toBe(true);
    for (const status of ["idle", "compiling", "success"] as const) expect(compileFailed(status)).toBe(false);
  });
});

describe("countErrorCards", () => {
  it("counts error cards as errors and every other card as a warning", () => {
    expect(countErrorCards([card("error"), card("warning"), card("error"), card("badbox")])).toEqual({ errors: 2, warnings: 2 });
  });

  it("counts nothing without cards", () => {
    expect(countErrorCards([])).toEqual({ errors: 0, warnings: 0 });
  });
});

describe("compileOutcome", () => {
  it("puts a failed compile first, then errors, then warnings", () => {
    expect(compileOutcome("error", { errors: 0, warnings: 0 })).toBe("failed");
    expect(compileOutcome("unavailable", { errors: 2, warnings: 1 })).toBe("failed");
    expect(compileOutcome("success", { errors: 1, warnings: 3 })).toBe("errors");
    expect(compileOutcome("success", { errors: 0, warnings: 3 })).toBe("warnings");
    expect(compileOutcome("success", { errors: 0, warnings: 0 })).toBe("ok");
    expect(compileOutcome("idle", { errors: 0, warnings: 0 })).toBe("ok");
  });
});

describe("NO_PROBLEMS", () => {
  it("is all zeros", () => {
    expect(NO_PROBLEMS).toEqual({ errors: 0, warnings: 0, info: 0 });
  });
});
