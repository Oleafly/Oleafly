import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ComposerChip({
  icon,
  label,
  detail,
  removeLabel,
  onRemove,
  testId,
  kind,
  status,
  className,
}: Readonly<{
  icon: ReactNode;
  label: string;
  detail?: ReactNode;
  removeLabel: string;
  onRemove?: () => void;
  testId: string;
  kind?: string;
  status?: "ready" | "processing" | "error";
  className?: string;
}>) {
  return (
    <div
      data-testid={testId}
      data-context-kind={kind}
      data-status={status}
      aria-busy={status === "processing" || undefined}
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-md bg-surface-sunken px-1.5 py-1 text-xs",
        className,
      )}
    >
      {icon}
      <span className="max-w-[14rem] truncate">{label}</span>
      {detail && <span className="min-w-0 truncate text-[0.625rem] text-muted-foreground">{detail}</span>}
      {onRemove && (
        <Button
          danger
          type="button"
          variant="ghost"
          size="icon"
          aria-label={removeLabel}
          onClick={onRemove}
          className="relative -my-0.5 -mr-0.5 size-5 rounded-full after:absolute after:-inset-0.5 [&_svg]:size-3"
        >
          <X />
        </Button>
      )}
    </div>
  );
}
