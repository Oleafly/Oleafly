import { GitFork, X } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { Button } from "@/components/ui/button";
import { EmptyArt } from "@/components/ui/empty-art";
import { Input } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { Spinner } from "@/components/ui/spinner";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";

export function ForkProjectDialog({
  open,
  source,
  value,
  onChange,
  onSubmit,
  onClose,
  busy,
}: Readonly<{
  open: boolean;
  source: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  busy: boolean;
}>) {
  const { t } = useTranslation(["library"]);
  const close = t(($) => $.library.projects.forkDialog.close);
  const placeholder = t(($) => $.library.projects.forkDialog.namePlaceholder);
  return (
    <ModalShell open={open} onClose={onClose} closeLabel={close} width="md" labelledBy="fork-project-title" className="space-y-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="fork-project-title" className="text-base font-semibold">
            {t(($) => $.library.projects.forkDialog.title)}
          </h2>
          <p className="text-xs text-muted-foreground">
            <Trans
              ns="library"
              i18nKey={($) => $.library.projects.forkDialog.description}
              values={{ name: source }}
              components={{ name: <span className="font-medium text-foreground" /> }}
            />
          </p>
        </div>
        <TooltipIconButton label={close} onClick={onClose}>
          <X className="size-4" />
        </TooltipIconButton>
      </div>
      <EmptyArt name="fork" className="mx-auto" />
      <div className="flex items-center gap-2">
        <Input
          data-modal-initial-focus
          aria-label={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.repeat && !isImeEnter(event) && !busy) onSubmit();
          }}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm dark:bg-field"
        />
        <Button onClick={onSubmit} disabled={busy}>
          {busy ? <Spinner /> : <GitFork className="size-4" />}
          {t(($) => $.library.projects.forkDialog.confirm)}
        </Button>
      </div>
    </ModalShell>
  );
}
