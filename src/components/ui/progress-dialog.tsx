import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function ProgressDialog({
  title,
  description,
  label,
  amount,
  percent,
  error,
  stopping,
  onStop,
  onClose,
}: Readonly<{
  title: ReactNode;
  description: ReactNode;
  label: string;
  amount?: string | null;
  percent: number | null;
  error: string | null;
  stopping: boolean;
  onStop: () => void;
  onClose: () => void;
}>) {
  const { t } = useTranslation(["common"]);
  const failed = error !== null;
  const leave = failed ? onClose : onStop;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !stopping) leave();
      }}
    >
      <DialogContent
        className="max-w-md"
        closeDisabled={stopping}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="pr-6">
          <DialogTitle className="text-base leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">{description}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-14 flex-col justify-center gap-2">
          {failed ? (
            <p role="alert" className="select-text text-sm leading-relaxed text-destructive">
              {error}
            </p>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                <span>{label}</span>
                {amount ? <span className="tabular-nums">{amount}</span> : null}
              </div>
              <progress aria-label={label} max={100} value={percent ?? undefined} className="sr-only" />
              <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none",
                    percent === null && "w-1/3 animate-pulse motion-reduce:animate-none",
                  )}
                  style={percent === null ? undefined : { width: `${percent}%` }}
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button size="sm" variant={failed ? "default" : "outline"} disabled={stopping} onClick={leave}>
            {failed ? t(($) => $.common.actions.close) : t(($) => $.common.actions.cancel)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
