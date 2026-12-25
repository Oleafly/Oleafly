import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";

/** Asks for one name. Pass `nested` when it opens over another dialog, such as Settings. */
export function NameDialog({
  open,
  titleId,
  title,
  value,
  onChange,
  onSubmit,
  onClose,
  closeLabel,
  placeholder,
  submitLabel,
  submitIcon,
  error,
  nested = false,
}: Readonly<{
  open: boolean;
  titleId: string;
  title: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  closeLabel: string;
  placeholder: string;
  submitLabel: string;
  submitIcon: ReactNode;
  error?: string | null;
  nested?: boolean;
}>) {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      closeLabel={closeLabel}
      width="md"
      labelledBy={titleId}
      layer={nested ? "nested" : "dialog"}
      className="p-5"
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <TooltipIconButton label={closeLabel} onClick={onClose}>
          <X className="size-4" />
        </TooltipIconButton>
      </div>
      <div className="flex items-center gap-2">
        <Input
          data-modal-initial-focus
          aria-label={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-input bg-background dark:bg-field px-3 py-2 text-sm"
        />
        <Button onClick={onSubmit}>
          {submitIcon}
          {submitLabel}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
    </ModalShell>
  );
}
