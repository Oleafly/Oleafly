import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { TONES } from "@/components/ui/tones";
import { cn } from "@/lib/utils";

const ALERT_SIZE = {
  xs: { text: "text-xs", icon: "size-3.5" },
  sm: { text: "text-sm", icon: "size-4" },
} as const;

export const ALERT_BORDER = {
  destructive: "border-destructive/30",
  warning: "border-amber-500/30",
} as const;

const ALERT_TONE = {
  destructive: "bg-destructive/10 text-destructive",
  warning: cn(TONES.amber.tint, TONES.amber.text),
} as const;

export interface InlineAlertProps {
  readonly children: ReactNode;
  readonly id?: string;
  readonly className?: string;
  readonly icon?: LucideIcon;
  readonly bordered?: boolean;
  readonly size?: keyof typeof ALERT_SIZE;
  readonly tone?: keyof typeof ALERT_TONE;
  readonly live?: boolean;
  readonly actions?: ReactNode;
}

export function InlineAlert({
  children,
  id,
  className,
  icon: Icon,
  bordered = false,
  size = "xs",
  tone = "destructive",
  live = true,
  actions,
}: InlineAlertProps) {
  const scale = ALERT_SIZE[size];
  if (actions) {
    return (
      <div
        className={cn(
          "flex items-center gap-2 rounded-md py-1 pl-3 pr-1",
          ALERT_TONE[tone],
          scale.text,
          bordered && cn("border pl-2.5", ALERT_BORDER[tone]),
          className,
        )}
      >
        {Icon ? <Icon aria-hidden className={cn("shrink-0", scale.icon)} /> : null}
        <span id={id} role={live ? "alert" : undefined} className="min-w-0 flex-1 select-text py-1">
          {children}
        </span>
        <span className="flex shrink-0 items-center gap-1">{actions}</span>
      </div>
    );
  }
  return (
    <p
      id={id}
      role={live ? "alert" : undefined}
      className={cn(
        "select-text rounded-md px-3 py-2",
        ALERT_TONE[tone],
        scale.text,
        bordered && cn("border px-2.5", ALERT_BORDER[tone]),
        Icon && "flex items-start gap-2",
        className,
      )}
    >
      {Icon ? (
        <>
          <Icon aria-hidden className={cn("mt-0.5 shrink-0", scale.icon)} />
          <span>{children}</span>
        </>
      ) : (
        children
      )}
    </p>
  );
}
