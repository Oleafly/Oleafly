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
    children: ReactNode;
  } & Omit<ComponentProps<typeof Button>, "aria-label" | "children">
>;

export function TooltipIconButton({ label, tooltip, keys, side = "bottom", className, children, ...props }: TooltipIconButtonProps) {
  return (
    <Tooltip label={tooltip ?? label} keys={keys} side={side}>
      <Button
        variant="ghost"
        size="icon"
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        {...props}
        aria-label={label}
        className={cn("size-7", className)}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
