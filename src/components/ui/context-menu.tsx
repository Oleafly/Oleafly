import * as React from "react";
import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { ChevronRight } from "lucide-react";

import { CheckBadge } from "@/components/ui/check-badge";
import { MenuKeys } from "@/components/ui/kbd";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import {
  MENU_OPEN_SUBMENU,
  MENU_ROW_HIGHLIGHT,
  keepMovedFocus,
  keepTypingInMenu,
  markInput,
} from "@/components/ui/dropdown-menu";
import { cn, FROSTED, isMac } from "@/lib/utils";

const ContextMenu = ContextMenuPrimitive.Root;
const ContextMenuGroup = ContextMenuPrimitive.Group;
const ContextMenuPortal = ContextMenuPrimitive.Portal;
const ContextMenuSub = ContextMenuPrimitive.Sub;
const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup;

const ContextMenuTrigger = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Trigger>
>(({ onClickCapture, ...props }, ref) => (
  <ContextMenuPrimitive.Trigger
    ref={ref}
    onClickCapture={(event) => {
      if (isMac && event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      onClickCapture?.(event);
    }}
    {...props}
  />
));
ContextMenuTrigger.displayName = ContextMenuPrimitive.Trigger.displayName;

const ContextMenuSubTrigger = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.SubTrigger>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubTrigger> & {
    inset?: boolean;
  }
>(({ className, inset, children, ...props }, ref) => (
  <ContextMenuPrimitive.SubTrigger
    ref={ref}
    className={cn(
      `flex select-none items-center whitespace-nowrap rounded-sm px-2 py-1.5 text-sm ${MENU_ROW_HIGHLIGHT} ${MENU_OPEN_SUBMENU} data-[disabled]:pointer-events-none data-[disabled]:opacity-50`,
      inset && "pl-8",
      className
    )}
    {...props}
  >
    {children}
    <ChevronRight className="ml-auto size-4" />
  </ContextMenuPrimitive.SubTrigger>
));
ContextMenuSubTrigger.displayName = ContextMenuPrimitive.SubTrigger.displayName;

const ContextMenuSubContent = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.SubContent>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.SubContent>
>(({ className, onKeyDown, onPointerMove, ...props }, ref) => {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        onKeyDown={(event) => {
          markInput(event);
          onKeyDown?.(event);
        }}
        onKeyPress={keepTypingInMenu}
        onPointerMove={(event) => {
          markInput(event);
          onPointerMove?.(event);
        }}
        ref={ref}
        className={cn(
          "z-[130] min-w-[8rem] overflow-hidden rounded-md border p-1 text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          FROSTED,
          className
        )}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
});
ContextMenuSubContent.displayName = ContextMenuPrimitive.SubContent.displayName;

const ContextMenuContent = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Content>
>(({ className, onKeyDown, onPointerMove, onCloseAutoFocus, ...props }, ref) => {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          keepMovedFocus(event);
        }}
        onKeyDown={(event) => {
          markInput(event);
          onKeyDown?.(event);
        }}
        onKeyPress={keepTypingInMenu}
        onPointerMove={(event) => {
          markInput(event);
          onPointerMove?.(event);
        }}
      ref={ref}
        className={cn(
          "z-[130] min-w-[8rem] overflow-hidden rounded-md border p-1 text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          FROSTED,
          className
        )}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  );
});
ContextMenuContent.displayName = ContextMenuPrimitive.Content.displayName;

const ContextMenuItem = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Item> & {
    inset?: boolean;
    keys?: string;
  }
>(({ className, inset, keys, children, ...props }, ref) => (
  <ContextMenuPrimitive.Item
    ref={ref}
    aria-keyshortcuts={ariaKeyShortcuts(keys)}
    className={cn(
      `relative flex select-none items-center whitespace-nowrap rounded-sm px-2 py-1.5 text-sm [&_svg]:shrink-0 ${MENU_ROW_HIGHLIGHT} data-[disabled]:pointer-events-none data-[disabled]:opacity-50`,
      inset && "pl-8",
      className
    )}
    {...props}
  >
    {children}
    {keys ? <MenuKeys keys={keys} /> : null}
  </ContextMenuPrimitive.Item>
));
ContextMenuItem.displayName = ContextMenuPrimitive.Item.displayName;

const ContextMenuLabel = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Label> & {
    inset?: boolean;
  }
>(({ className, inset, ...props }, ref) => (
  <ContextMenuPrimitive.Label
    ref={ref}
    className={cn(
      "px-2 py-1.5 text-xs font-medium text-muted-foreground",
      inset && "pl-8",
      className
    )}
    {...props}
  />
));
ContextMenuLabel.displayName = ContextMenuPrimitive.Label.displayName;

const ContextMenuCheckboxItem = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.CheckboxItem> & { indicator?: "start" | "end" }
>(({ className, children, checked, indicator = "start", ...props }, ref) => (
  <ContextMenuPrimitive.CheckboxItem
    ref={ref}
    checked={checked}
    className={cn(
      `relative flex cursor-pointer select-none items-center whitespace-nowrap rounded-sm py-1.5 text-sm ${MENU_ROW_HIGHLIGHT} data-[disabled]:pointer-events-none data-[disabled]:opacity-40`,
      indicator === "start" ? "pl-8 pr-2" : "pl-2 pr-8",
      className,
    )}
    {...props}
  >
    <span className={cn("absolute flex size-3.5 items-center justify-center", indicator === "start" ? "left-2" : "right-2")}>
      <ContextMenuPrimitive.ItemIndicator>
        <CheckBadge />
      </ContextMenuPrimitive.ItemIndicator>
    </span>
    {children}
  </ContextMenuPrimitive.CheckboxItem>
));
ContextMenuCheckboxItem.displayName = ContextMenuPrimitive.CheckboxItem.displayName;

const ContextMenuSeparator = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <ContextMenuPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 my-1 h-px bg-border", className)}
    {...props}
  />
));
ContextMenuSeparator.displayName = ContextMenuPrimitive.Separator.displayName;

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuGroup,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuPortal,
  ContextMenuRadioGroup,
};
