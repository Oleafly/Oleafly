import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

type TooltipIconButtonProps = Readonly<
  {
    label: string;
    tooltip?: ReactNode;
    keys?: string;
    side?: "top" | "bottom" | "left" | "right";
    tone?: "default" | "muted";
    children: ReactNode;
  } & Omit<ComponentProps<typeof Button>, "aria-label" | "children">
>;

export function TooltipIconButton({
  label,
  tooltip,
  keys,
  side = "bottom",
  tone = "default",
  className,
  children,
  ...props
}: TooltipIconButtonProps) {
  return (
    <Tooltip label={tooltip ?? label} keys={keys} side={side}>
      <Button
        variant="ghost"
        size="icon"
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        {...props}
        aria-label={label}
        className={cn(
          "size-7",
          tone === "muted" && "text-muted-foreground hover:text-foreground data-[state=open]:bg-accent",
          className,
        )}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
