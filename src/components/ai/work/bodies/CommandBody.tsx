import { useTranslation } from "react-i18next";
import { CodeBlock } from "@/components/ui/code-block";
import { cn } from "@/lib/utils";
import type { ToolRowStatus } from "../tool-kind";
import "../worklog-catalog";

export const BODY_CODE = "max-h-80 whitespace-pre-wrap break-words rounded-md bg-muted/45 px-2.5 py-1.5 pr-8 text-xs leading-relaxed";

export function CommandBody({
  command,
  output,
  status,
  exitCode,
  timedOut,
  truncated,
}: Readonly<{
  command: string;
  output: string;
  status: ToolRowStatus;
  exitCode?: number | null;
  timedOut?: boolean;
  truncated?: boolean;
}>) {
  const { t } = useTranslation(["worklog", "core"]);
  const settled = status !== "running";
  return (
    <div data-testid="command-body" className="space-y-2">
      {command && <CodeBlock code={command} preClassName={cn(BODY_CODE, "text-foreground/85")} />}
      {output ? (
        <CodeBlock code={output} preClassName={cn(BODY_CODE, "text-muted-foreground")} />
      ) : (
        settled && <p className="italic text-muted-foreground">{t(($) => $.worklog.body.noOutput)}</p>
      )}
      {truncated && <p className="text-muted-foreground">{t(($) => $.worklog.body.outputCut)}</p>}
      {typeof exitCode === "number" && exitCode !== 0 && (
        <p className="font-mono text-destructive">{t(($) => $.worklog.summary.exitCode, { code: exitCode })}</p>
      )}
      {timedOut && <p className="text-destructive">{t(($) => $.core.toolActivity.status.timedOut)}</p>}
      {status === "stopped" && <p className="text-muted-foreground">{t(($) => $.core.toolActivity.status.cancelled)}</p>}
    </div>
  );
}
