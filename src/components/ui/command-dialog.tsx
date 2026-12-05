import { Command } from "cmdk";
import type { ComponentProps, ReactNode, Ref } from "react";
import { SEARCH_INPUT } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const COMMAND_ITEM =
  "flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm data-[selected=true]:bg-focus data-[selected=true]:text-focus-foreground data-[selected=true]:**:text-focus-foreground";
export const COMMAND_GROUP =
  "px-1 text-xs font-medium text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5";

type DialogProps = Omit<ComponentProps<typeof Command.Dialog>, "children" | "className" | "overlayClassName">;

export interface CommandDialogShellProps extends DialogProps {
  query: string;
  onQueryChange: (query: string) => void;
  placeholder: string;
  placement?: string;
  className?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  listRef?: Ref<HTMLDivElement>;
  listClassName?: string;
  footer?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}

export function CommandDialogShell({
  query,
  onQueryChange,
  placeholder,
  placement = "top-[20%]",
  className,
  leading,
  trailing,
  listRef,
  listClassName = "max-h-[min(60vh,360px)]",
  footer,
  aside,
  children,
  ...dialog
}: Readonly<CommandDialogShellProps>) {
  return (
    <Command.Dialog
      {...dialog}
      overlayClassName="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm motion-reduce:backdrop-blur-none"
      className={cn("fixed left-1/2 z-[90] w-[min(560px,92vw)] -translate-x-1/2", placement, className)}
    >
      <div className="overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className={cn("flex items-center gap-2 border-b border-border", leading ? "px-3" : "px-4")}>
          {leading}
          <Command.Input
            value={query}
            onValueChange={onQueryChange}
            autoFocus
            {...SEARCH_INPUT}
            placeholder={placeholder}
            className="flex h-12 w-full bg-transparent text-sm placeholder:text-muted-foreground placeholder-shown:text-ellipsis"
          />
          {trailing}
        </div>
        <div className="flex min-h-0">
          <Command.List ref={listRef} className={cn("min-w-0 flex-1 overflow-auto p-1.5", listClassName)}>
            {children}
          </Command.List>
          {aside}
        </div>
        {footer}
      </div>
    </Command.Dialog>
  );
}
