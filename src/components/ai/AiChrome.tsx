import type { ReactNode } from "react";
import { Wand2 } from "lucide-react";
import { cn } from "@/lib/utils";

const AI_PROMPT_SURFACE = "ai-prompt-surface";

export function AiMark({ className }: Readonly<{ className?: string }>) {
  return (
    <span
      className={cn("flex size-7 shrink-0 items-center justify-center text-primary", className)}
      aria-hidden
    >
      <Wand2 className="size-5" />
    </span>
  );
}

export function AiChrome({
  children,
  className,
  contentClassName,
}: Readonly<{
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}>) {
  return (
    <div className={cn("rounded-xl bg-primary p-0.5 shadow-lg shadow-primary/15", className)}>
      <div
        className={cn(
          AI_PROMPT_SURFACE,
          "rounded-[10px] backdrop-blur-sm",
          contentClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
