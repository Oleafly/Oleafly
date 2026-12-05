import { useEffect, useRef } from "react";
import { announce } from "@/components/ui/announcer";
import { i18n } from "@/i18n";
import { type CompileState, useCompileStore } from "@/store/compile";
import { runningCompileOrigin } from "@/store/compile-origin";

type Outcome = "failed" | "errors" | "warnings" | "ok";

function outcomeOf(status: CompileState["status"], errors: CompileState["errors"]): Outcome | null {
  if (status === "error" || status === "unavailable") return "failed";
  if (status !== "success") return null;
  if (errors.some((error) => error.kind === "error")) return "errors";
  return errors.some((error) => error.kind === "warning") ? "warnings" : "ok";
}

function outcomeText(outcome: Outcome): string {
  if (outcome === "failed") return i18n.t(($) => $.shell.zen.compileFailed);
  if (outcome === "errors") return i18n.t(($) => $.preview.toolbar.compiledWithErrors);
  if (outcome === "warnings") return i18n.t(($) => $.preview.toolbar.compiledWithWarnings);
  return i18n.t(($) => $.preview.toolbar.compiledSuccessfully);
}

export function CompileAnnouncer() {
  const status = useCompileStore((state) => state.status);
  const errors = useCompileStore((state) => state.errors);
  const previous = useRef(status);
  const spoken = useRef<Outcome | null>(null);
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
