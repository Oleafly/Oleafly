import { useEffect, useRef } from "react";
import { announce } from "@/components/ui/announcer";
import { i18n } from "@/i18n";
import { type CompileOutcome, compileFailed, compileOutcome, countErrorCards } from "@/lib/compile-problems";
import { type CompileState, useCompileStore } from "@/store/compile";
import { runningCompileOrigin } from "@/store/compile-origin";

function outcomeOf(status: CompileState["status"], errors: CompileState["errors"]): CompileOutcome | null {
  if (status !== "success" && !compileFailed(status)) return null;
  return compileOutcome(status, countErrorCards(errors));
}

function outcomeText(outcome: CompileOutcome): string {
  if (outcome === "failed") return i18n.t(($) => $.shell.zen.compileFailed);
  if (outcome === "errors") return i18n.t(($) => $.preview.toolbar.compiledWithErrors);
  if (outcome === "warnings") return i18n.t(($) => $.preview.toolbar.compiledWithWarnings);
  return i18n.t(($) => $.preview.toolbar.compiledSuccessfully);
}

export function CompileAnnouncer() {
  const status = useCompileStore((state) => state.status);
  const errors = useCompileStore((state) => state.errors);
  const previous = useRef(status);
  const spoken = useRef<CompileOutcome | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = status;
    if (before !== "compiling" || status === "compiling") return;
    const outcome = outcomeOf(status, errors);
    if (outcome === null) return;
    if (runningCompileOrigin() === "automatic" && outcome === spoken.current) return;
    spoken.current = outcome;
    announce(outcomeText(outcome));
  }, [status, errors]);
  return null;
}
