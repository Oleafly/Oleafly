import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { DELEGATED_TOOLTIP_ATTRIBUTE } from "@/components/ui/delegated-tooltip";
import { Tooltip } from "@/components/ui/tooltip";
import { modelCapabilityChips } from "@/lib/ai-model-state";
import type { ModelMetadata, ModelTrust } from "@/lib/tauri";
import { cn } from "@/lib/utils";

const TRUST_CLASS: Record<ModelTrust, string> = {
  verified:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  untested: "border-border bg-muted text-muted-foreground",
  blocked: "border-destructive/30 bg-destructive/10 text-destructive",
};

export function ModelTrustBadge({
  trust,
  reason,
  className,
  focusable = false,
}: Readonly<{
  trust: ModelTrust | undefined;
  reason?: string;
  className?: string;
  focusable?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const trustLabel: Record<ModelTrust, string> = {
    verified: t(($) => $.ai.models.trust.verified),
    untested: t(($) => $.ai.models.trust.untested),
    blocked: t(($) => $.ai.models.trust.blocked),
  };
  const trustTitle: Record<ModelTrust, string> = {
    verified: t(($) => $.ai.models.trustTitle.verified),
    untested: t(($) => $.ai.models.trustTitle.untested),
    blocked: t(($) => $.ai.models.trustTitle.blocked),
  };
  if (!trust) return null;
  const reachable = focusable && trust === "blocked";
  const shell = cn(
    "inline-flex shrink-0 items-center rounded-full border px-1.5 py-px text-[0.625rem] font-medium leading-none",
    reachable && "focus-visible:border-focus",
    TRUST_CLASS[trust],
    className,
  );
  const content = (
    <>
      {trustLabel[trust]}
      {trust === "blocked" && reason ? <span className="sr-only">{`. ${reason}`}</span> : null}
    </>
  );
  const badge = reachable ? (
    <button
      type="button"
      data-testid={`ai-model-trust-${trust}`}
      data-trust={trust}
      className={shell}
    >
      {content}
    </button>
  ) : (
    <span data-testid={`ai-model-trust-${trust}`} data-trust={trust} className={shell}>
      {content}
    </span>
  );
  const label = trust === "blocked" && reason ? reason : trustTitle[trust];
  return (
    <Tooltip label={label} side="top" className="inline-flex shrink-0">
      {badge}
    </Tooltip>
  );
}

export function UnavailableBadge({
  quiet = false,
  delegated = false,
  testId,
}: Readonly<{ quiet?: boolean; delegated?: boolean; testId?: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <Badge
      aria-hidden={quiet || undefined}
      variant="outline"
      size="sm"
      data-testid={testId}
      {...(delegated ? { [DELEGATED_TOOLTIP_ATTRIBUTE]: t(($) => $.ai.models.unavailableNote) } : {})}
      className="rounded-sm text-muted-foreground"
    >
      {t(($) => $.ai.models.unavailable)}
    </Badge>
  );
}

export function ModelCapabilityChips({
  metadata,
  className,
  delegated = false,
}: Readonly<{
  metadata: ModelMetadata | undefined;
  className?: string;
  delegated?: boolean;
}>) {
  const chips = modelCapabilityChips(metadata);
  if (chips.length === 0) return null;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1", className)}>
      {chips.map((chip) => {
        const shown = (
          <span
            key={chip.id}
            data-testid={`ai-model-chip-${chip.id}`}
            {...(delegated ? { [DELEGATED_TOOLTIP_ATTRIBUTE]: chip.title } : {})}
            className={cn(
              "inline-flex shrink-0 items-center rounded px-1 py-px text-[0.625rem] leading-none",
              chip.id === "deprecated"
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                : "bg-muted text-muted-foreground",
            )}
          >
            <span aria-hidden="true">{chip.label}</span>
            <span className="sr-only">{chip.title}</span>
          </span>
        );
        return delegated ? (
          shown
        ) : (
          <Tooltip key={chip.id} label={chip.title} side="top" className="shrink-0">
            {shown}
          </Tooltip>
        );
      })}
    </span>
  );
}
