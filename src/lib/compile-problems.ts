import type { CompileError } from "@/lib/tauri";
import type { CompileStatus } from "@/store/compile";

export interface CardCounts {
  readonly errors: number;
  readonly warnings: number;
}

export interface ProblemCounts extends CardCounts {
  readonly info: number;
}

export type CompileOutcome = "failed" | "errors" | "warnings" | "ok";

export const NO_PROBLEMS: ProblemCounts = { errors: 0, warnings: 0, info: 0 };

export function compileFailed(status: CompileStatus): boolean {
  return status === "error" || status === "unavailable";
}

export function countErrorCards(errors: readonly CompileError[]): CardCounts {
  let failures = 0;
  for (const error of errors) if (error.kind === "error") failures += 1;
  return { errors: failures, warnings: errors.length - failures };
}

export function compileOutcome(status: CompileStatus, cards: CardCounts): CompileOutcome {
  if (compileFailed(status)) return "failed";
  if (cards.errors > 0) return "errors";
  return cards.warnings > 0 ? "warnings" : "ok";
}
