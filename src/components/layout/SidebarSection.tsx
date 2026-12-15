import { ChevronDown, ChevronRight, MoreHorizontal, type LucideIcon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { type SectionReorder, useSectionReorder } from "./section-reorder";

export const SIDEBAR_TITLE_CLASS =
  "text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-sidebar-foreground/75";

export function SidebarCount({ count, label }: Readonly<{ count: number; label?: string }>) {
  return (
    <output
      aria-label={label}
      className={cn(
        badgeVariants({ variant: "primaryGhost", size: "sm" }),
        "font-mono font-normal tabular-nums tracking-normal",
      )}
    >
      {count}
    </output>
  );
}

export function SidebarPanelHeader({
  icon: Icon,
  title,
  adornment,
  children,
  className,
}: Readonly<{
  icon: LucideIcon;
  title: string;
  adornment?: ReactNode;
  children?: ReactNode;
  className?: string;
}>) {
  return (
    <header
      className={cn(
        "flex h-9 shrink-0 items-center gap-1.5 border-b border-sidebar-border px-2.5",
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <h2 className={cn("min-w-0 truncate", SIDEBAR_TITLE_CLASS)}>
        <Tooltip label={title} className="inline">
          {title}
        </Tooltip>
      </h2>
      {adornment}
      {children ? (
        <>
          <span aria-hidden className="flex-1" />
          {children}
        </>
      ) : null}
    </header>
  );
}

function reorderToggleProps(reorder: SectionReorder | null, id: string) {
  if (!reorder) return {};
  return {
    "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
    onPointerDown: (event: Parameters<SectionReorder["begin"]>[1]) => reorder.begin(id, event),
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      reorder.step(id, event.key === "ArrowUp" ? -1 : 1, event.currentTarget);
    },
  };
}

export function SidebarSection({
  id,
  title,
  titleHint,
  icon,
  ariaLabel,
  ariaBusy,
  menuLabel,
  count,
  countLabel,
  titleAdornment,
  open,
  onOpenChange,
  actions,
  menu,
  children,
  className,
  contentClassName,
  headingLevel,
}: Readonly<{
  id: string;
  title: string;
  titleHint?: string;
  icon?: ReactNode;
  ariaLabel?: string;
  ariaBusy?: boolean;
  menuLabel?: string;
  count?: number;
  countLabel?: string;
  titleAdornment?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions?: ReactNode;
  menu?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  headingLevel?: "h2" | "h3" | "h4";
}>) {
  const contentId = `${id}-content`;
  const reorder = useSectionReorder();
  const Heading = headingLevel;
  const toggle = (
    <button
      type="button"
      aria-label={title}
      aria-expanded={open}
      aria-controls={contentId}
      {...reorderToggleProps(reorder, id)}
      onClick={() => onOpenChange(!open)}
      className={cn(
        "flex h-full min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left [&_svg]:shrink-0",
        SIDEBAR_TITLE_CLASS,
      )}
    >
      {open ? (
        <ChevronDown aria-hidden className="size-3 shrink-0" />
      ) : (
        <ChevronRight aria-hidden className="size-3 shrink-0" />
      )}
      {icon}
      <span className="truncate">
        <Tooltip label={titleHint ?? title} wide className="inline">
          {title}
        </Tooltip>
      </span>
      {typeof count === "number" ? <SidebarCount count={count} label={countLabel} /> : null}
      {titleAdornment}
    </button>
  );
  return (
    <section
      data-testid={id}
      aria-label={ariaLabel ?? title}
      aria-busy={ariaBusy}
      className={cn(
        "group/section flex min-h-0 flex-col border-b border-sidebar-border",
        className,
      )}
    >
      <div
        data-section-header={id}
        className={cn(
          "flex h-9 shrink-0 items-center pr-2 transition-colors hover:bg-sidebar-accent focus-within:bg-sidebar-accent",
          open && "border-b border-sidebar-border/65",
          reorder?.dragging === id && "bg-sidebar-accent",
        )}
      >
        {Heading ? (
          <Heading aria-label={title} className="flex h-full min-w-0 flex-1">
            {toggle}
          </Heading>
        ) : (
          toggle
        )}
        {actions ? (
          <div
            data-testid={`${id}-actions`}
            className="hidden shrink-0 items-center gap-0.5 text-muted-foreground group-hover/section:flex group-focus-within/section:flex has-[[data-state=open]]:flex"
          >
            {actions}
          </div>
        ) : null}
        {menu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="hidden size-6 text-muted-foreground group-hover/section:inline-flex group-focus-within/section:inline-flex data-[state=open]:inline-flex"
                aria-label={menuLabel ?? title}
              >
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div
        id={contentId}
        hidden={!open}
        className={cn("min-h-0 pb-1", contentClassName)}
      >
        {open ? children : null}
      </div>
    </section>
  );
}
