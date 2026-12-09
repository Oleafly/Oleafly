import { Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";

export function ComposerAttachButton({
  onClick,
  disabled,
  tour,
}: Readonly<{ onClick: () => void; disabled?: boolean; tour?: string }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <TooltipIconButton
      label={t(($) => $.ai.acp.attachFile)}
      side="top"
      tone="muted"
      disabled={disabled}
      onClick={onClick}
      data-tour={tour}
      data-testid="composer-attach"
      className="rounded-full"
    >
      <Paperclip className="translate-y-px" />
    </TooltipIconButton>
  );
}
