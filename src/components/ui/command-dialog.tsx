import { Command } from "cmdk";
import type { ComponentProps, KeyboardEvent, ReactNode, Ref } from "react";
import { SEARCH_INPUT } from "@/components/ui/input";
import { cn, FROSTED, isLinux } from "@/lib/utils";

export const COMMAND_ITEM =
  "flex h-10 cursor-default items-center gap-3 rounded-lg px-2.5 text-sm data-[selected=true]:bg-primary/20 data-[selected=true]:text-foreground";
export const COMMAND_ROW = cn(COMMAND_ITEM, "[contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]");
export const COMMAND_GROUP =
  "px-1 text-sm [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-[0.6875rem] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground";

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
  inputRef?: Ref<HTMLInputElement>;
  onInputKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  footer?: ReactNode;
  aside?: ReactNode;
  overlay?: ReactNode;
  children: ReactNode;
}

export function CommandDialogShell({
  query,
  onQueryChange,
  placeholder,
  placement = "top-[18%]",
  className,
  leading,
  trailing,
  listRef,
  listClassName = "max-h-[min(60vh,26rem)]",
  inputRef,
  onInputKeyDown,
  footer,
  aside,
  overlay,
  children,
  ...dialog
}: Readonly<CommandDialogShellProps>) {
  return (
    <Command.Dialog
      {...dialog}
      overlayClassName="fixed inset-0 z-[90] bg-black/25"
      className={cn("fixed left-1/2 z-[90] w-[min(46rem,92vw)] -translate-x-1/2", placement, className)}
    >
      <div
        data-glass=""
        className={cn(
          "relative overflow-hidden rounded-2xl border text-popover-foreground shadow-2xl",
          FROSTED,
          !isLinux && "bg-surface-raised/90",
        )}
      >
        <div className="flex items-center gap-2 border-b border-border/60 px-4">
          {leading}
          <Command.Input
            ref={inputRef}
            value={query}
            onValueChange={onQueryChange}
            onKeyDown={onInputKeyDown}
            autoFocus
            {...SEARCH_INPUT}
            placeholder={placeholder}
            className="flex h-14 w-full bg-transparent text-[0.9375rem] placeholder:text-muted-foreground placeholder-shown:text-ellipsis"
          />
          {trailing}
        </div>
        <div className={cn("flex min-h-0", overlay && "min-h-[17rem]")}>
          <Command.List ref={listRef} className={cn("min-w-0 flex-1 overflow-auto p-1.5", listClassName)}>
            {children}
          </Command.List>
          {aside}
        </div>
        {footer}
        {overlay}
      </div>
    </Command.Dialog>
  );
}
