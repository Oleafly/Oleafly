import type { MouseEventHandler, ReactNode } from "react";
import { MenuKeys } from "@/components/ui/kbd";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

export function MenuRow({
  icon,
  label,
  keys,
  onClick,
  onMouseDown,
  className,
}: Readonly<{
  icon: ReactNode;
  label: ReactNode;
  keys?: string;
  onClick: () => void;
  onMouseDown?: MouseEventHandler<HTMLButtonElement>;
  className?: string;
}>) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseDown={onMouseDown}
      aria-keyshortcuts={ariaKeyShortcuts(keys)}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-primary/20 focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:**:text-focus-foreground",
        className,
      )}
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {keys ? <MenuKeys keys={keys} /> : null}
    </button>
  );
}
