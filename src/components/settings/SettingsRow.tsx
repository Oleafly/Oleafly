import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SettingsRowProps = Readonly<
  Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
    label: ReactNode;
    description?: ReactNode;
    adornment?: ReactNode;
    details?: ReactNode;
    icon?: ReactNode;
    control?: ReactNode;
    /** A line across the bottom of the card, for a question about what the control just did. */
    footer?: ReactNode;
    testId?: string;
  }
>;

export function SettingsRow({
  label,
  description,
  adornment,
  details,
  icon,
  control,
  footer,
  testId,
  className,
  ...props
}: SettingsRowProps) {
  const title = adornment ? (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-medium">{label}</span>
      {adornment}
    </div>
  ) : (
    <div className="text-sm font-medium">{label}</div>
  );
  const text = (
    <div className="min-w-0 flex-1 break-words">
      {title}
      {description ? <div className="mt-1 text-xs text-muted-foreground">{description}</div> : null}
      {details}
    </div>
  );
  return (
    <div
      data-testid={testId}
      {...props}
      className={cn(
        "flex items-center justify-between gap-4 rounded-lg border bg-card p-3",
        footer && "flex-wrap gap-y-3",
        className,
      )}
    >
      {icon ? (
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {icon}
          {text}
        </div>
      ) : (
        text
      )}
      {control}
      {footer ? (
        <div className="-mx-3 -mb-1 shrink-0 basis-[calc(100%+1.5rem)] border-t px-3 pt-2">{footer}</div>
      ) : null}
    </div>
  );
}
