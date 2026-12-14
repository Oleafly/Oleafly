import { cn } from "@/lib/utils";

function fill(value: number, max: number): string {
  const share = value / max;
  if (share >= 0.8) return "bg-emerald-500";
  if (share >= 0.6) return "bg-amber-500";
  return "bg-rose-500";
}

export function RatingBars({
  value,
  max = 5,
  label,
  className,
}: Readonly<{ value: number; max?: number; label: string; className?: string }>) {
  const on = fill(value, max);
  return (
    <span role="img" aria-label={label} className={cn("inline-flex items-center gap-0.5", className)}>
      {Array.from({ length: max }, (_, position) => position).map((position) => (
        <span
          key={position}
          aria-hidden
          className={cn("h-1 w-3 rounded-full", position < value ? on : "bg-muted-foreground/25")}
        />
      ))}
    </span>
  );
}
