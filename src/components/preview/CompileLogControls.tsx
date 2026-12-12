import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, ScrollText, XCircle } from "lucide-react";
import { useRootFontSize } from "@/components/ui/text-width";
import type { CompileState } from "@/store/compile";
import { intentProps } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

export const COMPILE_LOG_INTENT = "compile-log";

function useWidestWidth() {
  const rem = useRootFontSize();
  const frame = useRef<HTMLDivElement>(null);
  const [widest, setWidest] = useState({ rem, width: 0 });
  useLayoutEffect(() => {
    const width = frame.current?.offsetWidth ?? 0;
    setWidest((current) => {
      if (current.rem !== rem) return { rem, width };
      return width > current.width ? { rem, width } : current;
    });
  });
  return { frame, minWidth: widest.rem === rem && widest.width > 0 ? widest.width : undefined };
}

export function CompileLogControls({ active, onToggle, status, errors, compileTimeMs }: Readonly<
  Pick<CompileState, "status" | "errors" | "compileTimeMs"> & { active: boolean; onToggle: () => void }
>) {
  const { t } = useTranslation(["preview"]);
  const { frame, minWidth } = useWidestWidth();
  const compiling = status === "compiling";
  const hasError = status === "error" || status === "unavailable" || errors.some((error) => error.kind === "error");
  const nonErrorSeverity: "warning" | "ok" = errors.some((error) => error.kind === "warning") ? "warning" : "ok";
  const severity = hasError ? "error" : nonErrorSeverity;
  const severityToneClass = () => {
    if (severity === "error") return "text-red-500";
    if (severity === "warning") return "text-amber-500";
    return "text-emerald-500";
  };
  const severityTitle = (): string => {
    if (severity === "error") return t(($) => $.preview.toolbar.compiledWithErrors);
    if (severity === "warning") return t(($) => $.preview.toolbar.compiledWithWarnings);
    return t(($) => $.preview.toolbar.compiledSuccessfully);
  };
  const statusLabel = (): string => {
    if (severity === "error") return t(($) => $.preview.toolbar.failed);
    if (compileTimeMs == null) return severityTitle();
    return t(($) => $.preview.toolbar.duration, {
      seconds: (compileTimeMs / 1000).toFixed(1),
    });
  };
  const renderSeverityIcon = () => {
    if (severity === "error") return <XCircle className="size-3.5" />;
    if (severity === "warning") return <AlertTriangle className="size-3.5" />;
    return <CheckCircle2 className="size-3.5" />;
  };
  return (
      <div
        ref={frame}
        data-tour="project-compile-logs"
        className="flex shrink-0 items-center gap-1 whitespace-nowrap"
        style={{ minWidth }}
      >
        <button
          type="button"
          onClick={onToggle}
          {...intentProps(COMPILE_LOG_INTENT)}
          aria-label={
            active
              ? t(($) => $.preview.toolbar.showPdf)
              : t(($) => $.preview.toolbar.showLogs)
          }
          aria-pressed={active}
          className={cn(
            "flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium",
            active
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          <ScrollText className="size-3.5" />
          {t(($) => $.preview.toolbar.logs)}
          {errors.length > 0 && (
            <span
              className={cn(
                "rounded-full px-1.5 text-[0.625rem] font-semibold text-white",
                severity === "error" ? "bg-red-500" : "bg-amber-500"
              )}
            >
              {errors.length}
            </span>
          )}
        </button>

        {!compiling && status !== "idle" && (
          <span
            className={cn(
              "flex items-center gap-1 text-[0.625rem] font-medium tabular-nums",
              severityToneClass()
            )}
            title={severityTitle()}
            data-testid="compile-status"
            data-severity={severity}
          >
            {renderSeverityIcon()}
            {statusLabel()}
          </span>
        )}

      </div>

  );
}
