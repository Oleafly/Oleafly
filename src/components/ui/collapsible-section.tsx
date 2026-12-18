import * as React from "react";
import { ChevronRight } from "lucide-react";
import { Collapse } from "@/components/ui/collapse";
import { cn } from "@/lib/utils";

const HEADER = {
  card: "gap-2 p-3",
  group: "gap-1.5 px-3 pb-1 pt-2.5",
  row: "gap-2 px-3 py-2.5",
} as const;

function chevron(open: boolean, size: string) {
  return (
    <ChevronRight
      aria-hidden
      data-slot="collapsible-chevron"
      className={cn(
        "pointer-events-none shrink-0 text-muted-foreground motion-safe:transition-transform",
        size,
        open && "rotate-90",
      )}
    />
  );
}

export function CollapsibleSection({
  id,
  title,
  description,
  icon: Icon,
  leading,
  trailing,
  trailingAlign = "center",
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  className,
  headingLevel: Heading = "h3",
  variant = "card",
  children,
}: Readonly<{
  id: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  trailingAlign?: "center" | "title";
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  headingLevel?: "h2" | "h3" | "h4";
  variant?: "card" | "group" | "row";
  children: React.ReactNode;
}>) {
  const card = variant === "card";
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const open = controlledOpen ?? uncontrolledOpen;
  const contentId = `${id}-content`;
  const titleId = `${id}-title`;
  const toggle = () => {
    const next = !open;
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  return (
    <section
      aria-labelledby={titleId}
      data-testid={id}
      data-state={open ? "open" : "closed"}
      className={cn(card && "overflow-hidden rounded-lg border bg-card", className)}
    >
      <div
        className={cn(
          "relative flex",
          trailingAlign === "title" ? "items-start" : "items-center",
          HEADER[variant],
        )}
      >
        <button
          type="button"
          data-testid={`${id}-toggle`}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
          className={cn(
            "flex min-w-0 flex-1 rounded-md text-left after:absolute after:inset-0 after:content-[''] focus-visible:bg-focus focus-visible:text-focus-foreground",
            card ? "items-start" : "items-center",
            variant === "group" ? "gap-1.5" : "gap-2",
          )}
        >
          {card ? null : chevron(open, "size-3.5")}
          {leading ?? (Icon ? <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : null)}
          <span className="min-w-0 flex-1">
            <Heading
              id={titleId}
              className={
                variant === "group" ? "text-xs font-normal text-muted-foreground" : "text-sm font-medium leading-snug"
              }
            >
              {title}
            </Heading>
            {description ? (
              <span className="block text-xs leading-relaxed text-muted-foreground">{description}</span>
            ) : null}
          </span>
        </button>
        {trailing ? <div className="relative flex shrink-0 items-center gap-2">{trailing}</div> : null}
        {card ? chevron(open, cn("size-4", trailingAlign === "title" && "mt-0.5")) : null}
      </div>
      <Collapse id={contentId} open={open} keepMounted="shell" className={card ? "space-y-3 px-3 pb-3" : undefined}>
        {children}
      </Collapse>
    </section>
  );
}
