import { Minus } from "lucide-react";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

function band(score: number): { stroke: string; text: string } {
  if (score >= 85) return { stroke: "stroke-emerald-500", text: "text-emerald-500" };
  if (score >= 60) return { stroke: "stroke-amber-500", text: "text-amber-500" };
  return { stroke: "stroke-red-500", text: "text-red-500" };
}

export const ScoreRing = memo(function ScoreRing({ label, score }: { label: string; score: number | null }) {
  const { t } = useTranslation(["common", "preflight"]);
  const r = 26;
  const circ = 2 * Math.PI * r;
  const scored = score === null ? null : { ...band(score), dash: (Math.max(0, Math.min(100, score)) / 100) * circ };

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative size-[68px]">
        <svg
          viewBox="0 0 68 68"
          className="size-full -rotate-90"
          role="img"
          aria-label={
            score === null
              ? t(($) => $.preflight.score.notEvaluated, { label })
              : t(($) => $.preflight.score.readiness, { label, score })
          }
        >
          <circle cx="34" cy="34" r={r} className="fill-none stroke-border" strokeWidth="6" />
          {scored && (
            <circle
              cx="34"
              cy="34"
              r={r}
              className={cn("fill-none transition-all", scored.stroke)}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={`${scored.dash} ${circ}`}
            />
          )}
        </svg>
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums",
            scored?.text ?? "text-muted-foreground/60",
          )}
        >
          {score ?? <Minus aria-hidden className="size-5" />}
        </div>
      </div>
      <span className="text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {!scored && <span className="-mt-1 text-xs text-muted-foreground/80">{t(($) => $.preflight.score.notScored)}</span>}
    </div>
  );
});
