import type { ComponentProps } from "react";
import { ArrowDown } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";

export function DownloadButton({
  busy = false,
  ...props
}: Readonly<{ busy?: boolean } & Omit<ComponentProps<typeof TooltipIconButton>, "children">>) {
  return (
    <TooltipIconButton type="button" variant="default" side="left" className="rounded-full" {...props}>
      {busy ? <Spinner size="sm" /> : <ArrowDown aria-hidden />}
    </TooltipIconButton>
  );
}
