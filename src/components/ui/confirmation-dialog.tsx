import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { KbdShortcut } from "@/components/ui/kbd";
import { ModalShell } from "@/components/ui/modal-shell";
import { ariaKeyShortcuts } from "@/lib/keyboard";

const ACTIVATES_ON_ENTER =
  'a[href], button, input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="checkbox"], [role="switch"], [role="link"], [role="menuitem"], [role="option"], [role="tab"]';

interface ConfirmationDialogProps {
  open: boolean;
  title: ReactNode;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  destructive?: boolean;
  confirmOnEnter?: boolean;
  confirmDisabled?: boolean;
  children?: ReactNode;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  destructive = false,
  confirmOnEnter = !destructive,
  confirmDisabled = false,
  children,
}: Readonly<ConfirmationDialogProps>) {
  const { t } = useTranslation(["common", "shell"]);
  const titleId = useId();
  const descriptionId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open || !confirmOnEnter) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
        return;
      const target = event.target;
      if (
        target instanceof Element &&
        target !== document.body &&
        target !== document.documentElement &&
        !titleRef.current?.closest('[role="alertdialog"]')?.contains(target)
      ) {
        return;
      }
      if (target instanceof Element && target.closest(ACTIVATES_ON_ENTER)) return;
      if (confirmDisabled) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onConfirm();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, confirmOnEnter, confirmDisabled, onConfirm]);

  if (!open) return null;

  return (
    <ModalShell
      open
      onClose={onCancel}
      closeLabel={t(($) => $.common.actions.cancel)}
      layer="nested"
      width="sm"
      role="alertdialog"
      labelledBy={titleId}
      describedBy={descriptionId}
      className="p-5"
    >
      <h2 ref={titleRef} id={titleId} className="text-sm font-semibold">
        {title}
      </h2>
      <p
        id={descriptionId}
        className="mt-2 max-h-[50vh] select-text overflow-y-auto whitespace-pre-line text-xs leading-relaxed text-muted-foreground"
      >
        {description}
      </p>
      {children}
      <div className="mt-5 flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
          aria-keyshortcuts={ariaKeyShortcuts("Escape")}
          data-modal-initial-focus={confirmOnEnter ? undefined : true}
        >
          {cancelLabel ?? t(($) => $.common.actions.cancel)}
          <KbdShortcut aria-hidden keys="Escape" size="sm" />
        </Button>
        <Button
          variant={destructive ? "destructive" : "default"}
          size="sm"
          disabled={confirmDisabled}
          onClick={onConfirm}
          aria-keyshortcuts={confirmOnEnter ? ariaKeyShortcuts("Enter") : undefined}
          data-modal-initial-focus={confirmOnEnter ? true : undefined}
        >
          {confirmLabel}
          {confirmOnEnter ? (
            <KbdShortcut aria-hidden keys="Enter" size="sm" kbdClassName="bg-background/25 text-current" />
          ) : null}
        </Button>
      </div>
    </ModalShell>
  );
}
