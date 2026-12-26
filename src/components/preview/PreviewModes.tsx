import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, ScrollText, Zap } from "lucide-react";
import { formatWorkDuration } from "@/components/ai/work/duration";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { DocumentPdf } from "@/components/ui/extra-icons";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Spinner } from "@/components/ui/spinner";
import { useRootFontSize } from "@/components/ui/text-width";
import { Tooltip } from "@/components/ui/tooltip";
import type { CompileState } from "@/store/compile";
import { type CompileOutcome, compileOutcome, countErrorCards } from "@/lib/compile-problems";
import { intentProps } from "@/lib/preloadable";
import { cn } from "@/lib/utils";

export const COMPILE_LOG_INTENT = "compile-log";

export type PreviewMode = "live" | "pdf" | "logs";

type Severity = "error" | "warning" | "ok";

const SEVERITY_OF: Record<CompileOutcome, Severity> = {
  failed: "error",
  errors: "error",
  warnings: "warning",
  ok: "ok",
};

const RESULT_TONE: Record<Severity, BadgeVariant> = {
  error: "destructive",
  warning: "warning",
  ok: "success",
};
const RESULT_BADGE =
  "h-4 min-w-4 py-0 tabular-nums group-data-[state=active]:bg-primary-foreground/20! group-data-[state=active]:text-primary-foreground!";

function useWidestWidth(look: string) {
  const rem = useRootFontSize();
  const key = `${rem} ${look}`;
  const frame = useRef<HTMLDivElement>(null);
  const [widest, setWidest] = useState({ key, width: 0 });
  useLayoutEffect(() => {
    const width = frame.current?.offsetWidth ?? 0;
    setWidest((current) => {
      if (current.key !== key) return { key, width };
      return width > current.width ? { key, width } : current;
    });
  });
  return { frame, minWidth: widest.key === key && widest.width > 0 ? widest.width : undefined };
}

export function PreviewModes({
  mode,
  onModeChange,
  compact,
  live = null,
  status,
  errors,
  compileTimeMs,
}: Readonly<
  Pick<CompileState, "status" | "errors" | "compileTimeMs"> & {
    mode: PreviewMode;
    onModeChange: (mode: PreviewMode) => void;
    compact: boolean;
    /** The program that draws the live pages, or null without them. */
    live?: string | null;
  }
>) {
  const { t } = useTranslation(["preview"]);
  const { frame, minWidth } = useWidestWidth(`${compact} ${live !== null}`);
  const compiling = status === "compiling";
  const severity = SEVERITY_OF[compileOutcome(status, countErrorCards(errors))];
  const severityTitle = (): string => {
    if (severity === "error") return t(($) => $.preview.toolbar.compiledWithErrors);
    if (severity === "warning") return t(($) => $.preview.toolbar.compiledWithWarnings);
    return t(($) => $.preview.toolbar.compiledSuccessfully);
  };
  const resultText = (): string | null => {
    if (severity === "error") return t(($) => $.preview.toolbar.failed);
    if (compileTimeMs == null) return null;
    return t(($) => $.preview.toolbar.duration, { seconds: (compileTimeMs / 1000).toFixed(1) });
  };
  const text = resultText();
  const resultTip =
    compileTimeMs == null
      ? severityTitle()
      : t(($) => $.preview.toolbar.resultIn, { result: severityTitle(), time: formatWorkDuration(compileTimeMs, "long") });
  const mark =
    severity === "warning" ? <AlertTriangle aria-hidden className="size-2.5" /> : <CheckCircle2 aria-hidden className="size-2.5" />;
  const logs = t(($) => $.preview.toolbar.logs);
  let result: ReactNode;
  if (compiling) {
    result = (
      <Badge aria-hidden variant="muted" size="sm" className={cn(RESULT_BADGE, "relative bg-foreground/10")}>
        <span className="invisible">{text ?? mark}</span>
        <Spinner size="xs" className="absolute inset-0 m-auto" />
      </Badge>
    );
  } else if (status !== "idle") {
    result = (
      <Tooltip label={resultTip}>
        <Badge aria-hidden data-testid="compile-status" data-severity={severity} variant={RESULT_TONE[severity]} size="sm" className={RESULT_BADGE}>
          {text ?? mark}
        </Badge>
      </Tooltip>
    );
  }
  return (
    <div
      ref={frame}
      data-tour="project-compile-logs"
      className="flex shrink-0 items-center whitespace-nowrap"
      style={{ minWidth }}
      {...intentProps(COMPILE_LOG_INTENT)}
    >
      <SegmentedControl<PreviewMode>
        size="sm"
        ariaLabel={t(($) => $.preview.modes.label)}
        value={mode}
        onValueChange={(next) => onModeChange(next === "logs" && mode === "logs" ? "pdf" : next)}
        options={[
          {
            value: "logs",
            label: logs,
            ariaLabel: compiling || status === "idle" ? undefined : `${logs}, ${severityTitle()}`,
            icon: <ScrollText aria-hidden />,
            iconOnly: compact,
            testId: "preview-mode-logs",
            badge: result,
          },
          {
            value: "pdf",
            label: t(($) => $.preview.modes.pdf),
            icon: <DocumentPdf aria-hidden />,
            testId: "preview-mode-pdf",
            hint: live === null ? undefined : t(($) => $.preview.modes.pdfHint),
          },
          ...(live === null
            ? []
            : [
                {
                  value: "live" as const,
                  label: t(($) => $.preview.modes.live),
                  icon: <Zap aria-hidden />,
                  testId: "preview-mode-live",
                  hint: t(($) => $.preview.modes.liveHint, { engine: live }),
                },
              ]),
        ]}
      />
    </div>
  );
}
