import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { Spinner } from "@/components/ui/spinner";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";

interface GalleryNav {
  readonly position: number;
  readonly count: number;
  readonly onPrevious?: () => void;
  readonly onNext?: () => void;
}

const STEP =
  "absolute top-1/2 size-9 -translate-y-1/2 rounded-full bg-background/70 opacity-0 shadow-sm backdrop-blur-md transition-opacity group-hover/viewer:opacity-100 focus-visible:opacity-100";

export default function AttachmentPreviewDialog({
  open,
  name,
  url,
  nav,
  onClose,
}: Readonly<{ open: boolean; name: string; url: string | null; nav?: GalleryNav; onClose: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  useEffect(() => {
    if (!open || !nav) return;
    const step = (event: KeyboardEvent) => {
      const go = { ArrowLeft: nav.onPrevious, ArrowRight: nav.onNext }[event.key];
      if (!go) return;
      event.preventDefault();
      go();
    };
    window.addEventListener("keydown", step);
    return () => window.removeEventListener("keydown", step);
  }, [open, nav]);
  if (!open) return null;
  return (
    <ModalShell
      open
      onClose={onClose}
      closeLabel={t(($) => $.common.actions.close)}
      layer="nested"
      width="2xl"
      portal
      animated
      glass
      label={name}
      testId="attachment-preview"
      className="group/viewer flex max-h-[85vh] flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-foreground/10 px-4 py-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
        {nav ? (
          <span data-testid="attachment-preview-position" className="shrink-0 text-xs tabular-nums text-foreground/70">
            {t(($) => $.ai.approvalRow.count, { index: formatNumber(nav.position), total: formatNumber(nav.count) })}
          </span>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-modal-initial-focus
          onClick={onClose}
          aria-label={t(($) => $.common.actions.close)}
          className="size-7 text-foreground/70"
        >
          <X />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto p-4">
        {url ? (
          <img src={url} alt={name} className="mx-auto max-h-[70vh] max-w-full object-contain" />
        ) : (
          <div className="flex h-48 items-center justify-center text-muted-foreground">
            <Spinner size="sm" />
          </div>
        )}
        {nav?.onPrevious ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={nav.onPrevious}
            aria-label={t(($) => $.ai.attachments.previousImage)}
            data-testid="attachment-preview-previous"
            className={cn(STEP, "left-3")}
          >
            <ChevronLeft />
          </Button>
        ) : null}
        {nav?.onNext ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={nav.onNext}
            aria-label={t(($) => $.ai.attachments.nextImage)}
            data-testid="attachment-preview-next"
            className={cn(STEP, "right-3")}
          >
            <ChevronRight />
          </Button>
        ) : null}
      </div>
    </ModalShell>
  );
}
