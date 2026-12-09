import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, type LucideIcon, MinusCircle, RefreshCw } from "lucide-react";
import { WORK_LINE } from "@/components/ai/work/work-line";
import { WORK_TRAILING, WorkIcon } from "@/components/ai/work/work-row";
import { Button } from "@/components/ui/button";
import { SECTION_HEADING_CLASS } from "@/components/ui/section-heading";
import { TONES } from "@/components/ui/tones";
import { EmptyState, LoadingState } from "@/components/ui/empty";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { withOccurrenceKeys } from "@/lib/occurrence-keys";
import type { EvidenceCheckId, EvidenceItem, EvidenceReport, EvidenceStatus } from "@/lib/research-tasks";
import { cn } from "@/lib/utils";

function checkLabel(id: EvidenceCheckId): string {
  switch (id) {
    case "build":
      return i18n.t(($) => $.researchTools.evidence.checks.build);
    case "references":
      return i18n.t(($) => $.researchTools.evidence.checks.references);
    case "bibliography":
      return i18n.t(($) => $.researchTools.evidence.checks.bibliography);
    case "numbers":
      return i18n.t(($) => $.researchTools.evidence.checks.numbers);
    case "figures":
      return i18n.t(($) => $.researchTools.evidence.checks.figures);
  }
}

function statusLabel(status: EvidenceStatus): string {
  switch (status) {
    case "pass":
      return i18n.t(($) => $.researchTools.evidence.status.pass);
    case "warn":
      return i18n.t(($) => $.researchTools.evidence.status.warn);
    case "skipped":
      return i18n.t(($) => $.researchTools.evidence.status.skipped);
  }
}

export function evidenceItemText(item: EvidenceItem): string {
  const p = item.params;
  switch (item.code) {
    case "build.failed":
      return i18n.t(($) => $.researchTools.evidence.items.buildFailed, { errors: p.errors ?? "" });
    case "build.skipped":
      return i18n.t(($) => $.researchTools.evidence.items.buildSkipped, { reason: p.reason ?? "" });
    case "references.unresolved":
      return i18n.t(($) => $.researchTools.evidence.items.referencesUnresolved, { key: p.key ?? "" });
    case "references.notChecked":
      return i18n.t(($) => $.researchTools.evidence.items.referencesNotChecked);
    case "bib.unverified":
      return i18n.t(($) => $.researchTools.evidence.items.bibUnverified, { key: p.key ?? "" });
    case "bib.titleMismatch":
      return i18n.t(($) => $.researchTools.evidence.items.bibTitleMismatch, {
        key: p.key ?? "",
        found: p.found ?? "",
      });
    case "bib.lookupFailed":
      return i18n.t(($) => $.researchTools.evidence.items.bibLookupFailed, { key: p.key ?? "" });
    case "numbers.mismatch":
      return i18n.t(($) => $.researchTools.evidence.items.numbersMismatch, {
        value: p.value ?? "",
        run: p.run ?? "",
        recorded: p.recorded ?? "",
      });
    case "numbers.unknownRun":
      return i18n.t(($) => $.researchTools.evidence.items.numbersUnknownRun, { run: p.run ?? "" });
    case "numbers.noLedgerRow":
      return i18n.t(($) => $.researchTools.evidence.items.numbersNoLedgerRow, { run: p.run ?? "" });
    case "figures.missing":
      return i18n.t(($) => $.researchTools.evidence.items.figuresMissing, { path: p.path ?? "" });
    case "figures.unused":
      return i18n.t(($) => $.researchTools.evidence.items.figuresUnused, { path: p.path ?? "" });
    default:
      return item.code;
  }
}

const STATUS_LOOK: Record<EvidenceStatus, { icon: LucideIcon; tone: string; text: string }> = {
  pass: { icon: CheckCircle2, tone: cn(TONES.emerald.icon, "opacity-100"), text: TONES.emerald.text },
  warn: { icon: AlertTriangle, tone: cn(TONES.amber.icon, "opacity-100"), text: TONES.amber.text },
  skipped: { icon: MinusCircle, tone: "", text: "" },
};

interface EvidenceChecklistProps {
  report: EvidenceReport | null;
  checking: boolean;
  onRefresh: () => Promise<void>;
}

const SHOWN_ITEMS = 50;

export function EvidenceChecklist({ report, checking, onRefresh }: Readonly<EvidenceChecklistProps>) {
  const { t } = useTranslation(["researchTools"]);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = checking || refreshing;
  const refresh = async () => {
    setRefreshing(true);
    setFailure(null);
    try {
      await onRefresh();
    } catch (cause) {
      setFailure(describeError(cause));
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <section aria-labelledby="research-evidence" className="space-y-1" data-testid="research-evidence">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h5 id="research-evidence" className={SECTION_HEADING_CLASS}>
            {t(($) => $.researchTools.evidence.title)}
          </h5>
          <p className="text-xs text-muted-foreground">{t(($) => $.researchTools.evidence.hint)}</p>
        </div>
        <Button
          size="xs"
          variant="ghost"
          className="text-muted-foreground hover:text-foreground"
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshCw aria-hidden />
          {refreshing ? t(($) => $.researchTools.evidence.running) : t(($) => $.researchTools.evidence.refresh)}
        </Button>
      </div>
      {failure ? (
        <p role="alert" className="select-text px-0.5 text-xs text-destructive">
          {failure}
        </p>
      ) : null}
      {report ? (
        <ul data-testid="research-evidence-checks" className="flex flex-col">
          {report.checks.map((check) => {
            const look = STATUS_LOOK[check.status];
            return (
              <li key={check.id} data-evidence-status={check.status} className="min-w-0">
                <div className={WORK_LINE}>
                  <WorkIcon icon={look.icon} className={look.tone} />
                  <span className="min-w-0 flex-1 truncate">{checkLabel(check.id)}</span>
                  <span className={cn(WORK_TRAILING, look.text)}>{statusLabel(check.status)}</span>
                </div>
                {check.items.length > 0 ? (
                  <ul className="ml-7 space-y-0.5 pb-1 text-xs text-muted-foreground">
                    {withOccurrenceKeys(check.items.slice(0, SHOWN_ITEMS), (item) => item.code).map(({ item, key }) => (
                      <li key={key} className="select-text break-words">
                        {evidenceItemText(item)}
                        {item.file ? (
                          <span className="ml-1 font-mono">
                            {item.file}
                            {item.line ? `:${item.line}` : ""}
                          </span>
                        ) : null}
                      </li>
                    ))}
                    {check.items.length > SHOWN_ITEMS ? (
                      <li data-testid="research-evidence-more">
                        {t(($) => $.researchTools.evidence.more, { count: check.items.length - SHOWN_ITEMS })}
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {busy ? (
        <LoadingState size="compact" label={t(($) => $.researchTools.evidence.running)} />
      ) : null}
      {!report && !busy && !failure ? (
        <EmptyState size="compact" className="py-3" description={t(($) => $.researchTools.evidence.empty)} />
      ) : null}
    </section>
  );
}
