import * as React from "react";
import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      dir="auto"
      className={cn(
        "flex min-h-20 w-full rounded-md border border-input bg-field px-3 py-2 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus-visible:bg-accent/40 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";

export { Textarea };
