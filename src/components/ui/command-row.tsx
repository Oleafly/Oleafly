import type { ReactNode } from "react";
import { Check, ChevronRight, Star } from "lucide-react";
import { KbdShortcut } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

const KEYCAP = "h-[1.125rem] min-w-[1.125rem] rounded-[0.3125rem] bg-foreground/[0.08] px-1 text-[0.625rem] text-foreground/75";

export function CommandKeys({ keys, className }: Readonly<{ keys: string; className?: string }>) {
  return <KbdShortcut keys={keys} kbdClassName={KEYCAP} className={cn("gap-0.5", className)} aria-hidden />;
}

export function CommandRowContent({
  icon,
  title,
  subtitle,
  keys,
  alias,
  hint,
  current = false,
  favorite = false,
  opensPage = false,
}: Readonly<{
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  keys?: string;
  alias?: string;
  hint?: string;
  current?: boolean;
  favorite?: boolean;
  opensPage?: boolean;
}>) {
  return (
    <>
      {icon ? (
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-foreground/[0.06] text-foreground/80 [&_svg]:size-3.5"
        >
          {icon}
        </span>
      ) : null}
      <span data-command-title="" className="min-w-0 truncate text-foreground">{title}</span>
      {subtitle ? <span className="min-w-0 shrink truncate text-muted-foreground">{subtitle}</span> : null}
      {favorite ? <Star aria-hidden className="size-3 shrink-0 fill-current text-amber-500" /> : null}
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-3">
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        {alias ? <kbd className={cn(KEYCAP, "inline-flex items-center px-1.5 font-mono")}>{alias}</kbd> : null}
        {keys ? <CommandKeys keys={keys} /> : null}
        {current ? <Check aria-hidden className="size-4 text-primary" /> : null}
        {opensPage ? <ChevronRight aria-hidden className="size-4 text-muted-foreground" /> : null}
      </span>
    </>
  );
}

export function CommandFooter({
  context,
  primary,
  actions,
}: Readonly<{
  context: ReactNode;
  primary?: string;
  actions?: { label: string; keys: string };
}>) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-t border-border/60 px-3 text-xs text-muted-foreground">
      <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{context}</span>
      {primary ? (
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-foreground">
          {primary}
          <CommandKeys keys="Enter" />
        </span>
      ) : null}
      {actions ? (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          <span className="flex shrink-0 items-center gap-1.5">
            {actions.label}
            <CommandKeys keys={actions.keys} />
          </span>
        </>
      ) : null}
    </div>
  );
}
