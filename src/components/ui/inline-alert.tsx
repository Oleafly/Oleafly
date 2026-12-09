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
}: InlineAlertProps) {
  const scale = ALERT_SIZE[size];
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
