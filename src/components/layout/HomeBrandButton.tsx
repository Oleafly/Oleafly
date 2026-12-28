import { useTranslation } from "react-i18next";
import { ArrowLeft, Home } from "lucide-react";
import { LeafLogo } from "@/components/layout/LeafLogo";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { goBack, goHome, useWayBackName } from "@/features/project-trail";
import { cn } from "@/lib/utils";

function BrandMark({ compact, brand, className }: Readonly<{ compact: boolean; brand: string; className: string }>) {
  return (
    <span data-toolbar-part="brand" className={cn("flex items-center gap-1.5", className)}>
      <LeafLogo className="size-5" />
      <span data-brand-label className={cn(compact && "invisible absolute")}>{brand}</span>
    </span>
  );
}

export function HomeBrandButton({
  onClick,
  className,
  compact = false,
  label,
  brand = "Oleafly",
}: Readonly<{
  onClick: () => void;
  className?: string;
  compact?: boolean;
  label?: string;
  brand?: string;
}>) {
  const { t } = useTranslation(["shell"]);
  return (
    <Tooltip
      label={label ?? t(($) => $.shell.home.tooltip)}
      side="bottom"
      className={className}
    >
      <button
        type="button"
        data-toolbar-part="home"
        onClick={onClick}
        aria-label={label ?? t(($) => $.shell.home.ariaLabel)}
        className="group grid h-9 place-items-center rounded-lg px-2 text-sm font-semibold tracking-tight hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
      >
        <BrandMark compact={compact} brand={brand} className="col-start-1 row-start-1 group-hover:invisible group-focus-visible:invisible" />
        <span className="invisible col-start-1 row-start-1 flex items-center gap-1.5 group-hover:visible group-focus-visible:visible">
          <Home className="size-5" />
          <span data-brand-label className={cn(compact && "invisible absolute")}>{t(($) => $.shell.home.label)}</span>
        </span>
      </button>
    </Tooltip>
  );
}

const WAY_BUTTON = "size-9 rounded-lg [&_svg]:size-5";

export function ProjectHomeButtons({ compact }: Readonly<{ compact: boolean }>) {
  const { t } = useTranslation(["shell"]);
  const back = useWayBackName();
  if (back === null) {
    return (
      <div data-toolbar-part="home-group" className="shrink-0">
        <HomeBrandButton compact={compact} onClick={() => void goHome()} />
      </div>
    );
  }
  return (
    <div
      data-toolbar-part="home-group"
      className="group relative flex h-9 shrink-0 items-center px-2 text-sm font-semibold tracking-tight"
    >
      <BrandMark
        compact={compact}
        brand="Oleafly"
        className="group-hover:invisible group-has-[:focus-visible]:invisible [@media(hover:none)]:hidden"
      />
      <span className="pointer-events-none absolute inset-y-0 start-0 z-10 flex items-center gap-1.5 bg-background opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static [@media(hover:none)]:opacity-100">
        <TooltipIconButton
          label={t(($) => $.shell.home.back, { name: back })}
          data-toolbar-part="back"
          className={WAY_BUTTON}
          onClick={() => void goBack()}
        >
          <ArrowLeft aria-hidden className="rtl:rotate-180" />
        </TooltipIconButton>
        <TooltipIconButton
          label={t(($) => $.shell.home.ariaLabel)}
          tooltip={t(($) => $.shell.home.goHome)}
          data-toolbar-part="home"
          className={WAY_BUTTON}
          onClick={() => void goHome()}
        >
          <Home aria-hidden />
        </TooltipIconButton>
      </span>
    </div>
  );
}
