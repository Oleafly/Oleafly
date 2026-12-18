import { isNullfontMissingCharacter, parseLatexLog, type LogDiagnostic } from "@oleafly/latex";
import { countErrorCards, type ProblemCounts } from "@/lib/compile-problems";
import type { CompileError } from "@/lib/tauri";
import type { CompileStatus } from "@/store/compile";

export interface CompileProblemSource {
  readonly status: CompileStatus;
  readonly log: string;
  readonly mainDoc: string;
  readonly errors: readonly CompileError[];
  readonly diagnostics: readonly LogDiagnostic[] | null;
}

export interface DiagnosticGroups {
  readonly cards: readonly LogDiagnostic[];
  readonly errs: readonly LogDiagnostic[];
  readonly refs: readonly LogDiagnostic[];
  readonly warns: readonly LogDiagnostic[];
  readonly boxes: readonly LogDiagnostic[];
  readonly infos: readonly LogDiagnostic[];
  readonly missing: readonly LogDiagnostic[];
}

export interface CompileProblems extends ProblemCounts {
  readonly references: number;
  readonly groups: DiagnosticGroups;
}

type DiagnosticBucket = Exclude<keyof DiagnosticGroups, "cards">;

interface ReportedError {
  readonly text: string;
  readonly warning: boolean;
  readonly line: number | null;
}

const NO_DIAGNOSTICS: readonly LogDiagnostic[] = [];
const CARD_BUCKETS: ReadonlySet<DiagnosticBucket> = new Set<DiagnosticBucket>(["errs", "refs", "warns"]);

function errorText(message: string): string {
  const text = (message.split("\n")[0] ?? "")
    .trim()
    .replace(/^!\s*/, "")
    .replace(/^LaTeX(?: (?:Error|Warning))?:\s*/, "")
    .replace(/^((?:Package|Class|Module) \S+) (?:Error|Warning):\s*/, "$1: ")
    .replace(/ on input line \d+\.?$/, "");
  let end = text.length;
  while (end > 0 && text[end - 1] === ".") end -= 1;
  return text.slice(0, end);
}

function reportedAsCard(diagnostic: LogDiagnostic, errors: readonly ReportedError[]): boolean {
  if (errors.length === 0) return false;
  const text = errorText(diagnostic.message);
  return errors.some(
    (error) =>
      (diagnostic.severity === "error" || error.warning) &&
      error.text === text &&
      (error.line == null || diagnostic.line == null || error.line === diagnostic.line),
  );
}

function isUndefinedReference(diagnostic: LogDiagnostic): boolean {
  return diagnostic.category === "undefined-reference" || diagnostic.category === "undefined-citation";
}

function diagnosticBucket(diagnostic: LogDiagnostic): DiagnosticBucket {
  if (diagnostic.severity === "error") return "errs";
  if (isUndefinedReference(diagnostic)) return "refs";
  if (diagnostic.category === "missing-character") {
    return isNullfontMissingCharacter(diagnostic.message) ? "infos" : "missing";
  }
  if (diagnostic.severity === "typesetting") return "boxes";
  if (diagnostic.severity === "info") return "infos";
  return "warns";
}

function groupDiagnostics(structured: readonly LogDiagnostic[], errors: readonly CompileError[]): DiagnosticGroups {
  const reported = errors.map((error) => ({
    text: errorText(error.message),
    warning: error.kind === "warning",
    line: error.line,
  }));
  const buckets: Record<DiagnosticBucket, LogDiagnostic[]> = {
    errs: [],
    refs: [],
    warns: [],
    boxes: [],
    infos: [],
    missing: [],
  };
  for (const diagnostic of structured) {
    const bucket = diagnosticBucket(diagnostic);
    if (!CARD_BUCKETS.has(bucket) || !reportedAsCard(diagnostic, reported)) buckets[bucket].push(diagnostic);
  }
  return { cards: [...buckets.errs, ...buckets.refs, ...buckets.warns], ...buckets };
}

function structuredDiagnostics({ status, log, mainDoc, diagnostics }: CompileProblemSource): readonly LogDiagnostic[] {
  if (diagnostics) return diagnostics;
  if (!log || status === "compiling" || /\.typ$/i.test(mainDoc)) return NO_DIAGNOSTICS;
  return parseLatexLog(log, mainDoc);
}

function sameSource(left: CompileProblemSource, right: CompileProblemSource): boolean {
  return (
    left.log === right.log &&
    left.mainDoc === right.mainDoc &&
    left.errors === right.errors &&
    left.diagnostics === right.diagnostics &&
    (left.status === "compiling") === (right.status === "compiling")
  );
}

let last: { source: CompileProblemSource; problems: CompileProblems } | null = null;

export function compileProblems(source: CompileProblemSource): CompileProblems {
  if (last && sameSource(last.source, source)) return last.problems;
  const structured = structuredDiagnostics(source);
  const groups = groupDiagnostics(structured, source.errors);
  const cards = countErrorCards(source.errors);
  const problems: CompileProblems = {
    errors: cards.errors + groups.errs.length,
    warnings: cards.warnings + groups.refs.length + groups.warns.length,
    info: groups.infos.length,
    references: structured.filter((diagnostic) => isUndefinedReference(diagnostic)).length,
    groups,
  };
  last = { source, problems };
  return problems;
}
