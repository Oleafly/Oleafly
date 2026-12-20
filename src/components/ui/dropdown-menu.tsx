import * as React from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { ChevronLeft, ChevronRight, Circle } from "lucide-react";
import { cn, FROSTED } from "@/lib/utils";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { CheckBadge } from "@/components/ui/check-badge";
import { MenuKeys } from "@/components/ui/kbd";
import { useInsideModalShell } from "@/components/ui/modal-shell-context";

type SubmenuSide = "left" | "right";

export const MENU_ROW_HIGHLIGHT =
  "focus:bg-primary/20 focus:text-foreground in-data-keys:focus-visible:bg-focus in-data-keys:focus-visible:text-focus-foreground in-data-keys:focus-visible:**:text-focus-foreground";

export const MENU_OPEN_SUBMENU = "not-focus-visible:data-[state=open]:bg-primary/20";

const TRIGGER = 'button, [role="button"], [aria-haspopup]';
const FOCUS_HISTORY = 12;
let lastInput: "keys" | "pointer" = "pointer";
let focusHistory: HTMLElement[] = [];
let inputWatched = false;

function watchInput() {
  if (inputWatched) return;
  inputWatched = true;
  window.addEventListener("keydown", () => { lastInput = "keys"; }, true);
  window.addEventListener("pointerdown", () => { lastInput = "pointer"; }, true);
  window.addEventListener("focusin", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    focusHistory = [...focusHistory.filter((element) => element !== target && element.isConnected), target].slice(-FOCUS_HISTORY);
  }, true);
}

function lastConnectedFocus(): HTMLElement | undefined {
  for (let index = focusHistory.length - 1; index >= 0; index -= 1) {
    if (focusHistory[index].isConnected) return focusHistory[index];
  }
  return undefined;
}

export function usePointerCloseFocus(onCloseAutoFocus?: (event: Event) => void): (event: Event) => void {
  React.useEffect(watchInput, []);
  return (event) => {
    onCloseAutoFocus?.(event);
    if (event.defaultPrevented || lastInput === "keys") return;
    event.preventDefault();
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = lastConnectedFocus();
    if (target && !target.matches(TRIGGER)) target.focus({ preventScroll: true });
  };
}

export function markInput(event: React.KeyboardEvent<HTMLElement> | React.PointerEvent<HTMLElement>) {
  event.currentTarget.toggleAttribute("data-keys", event.type === "keydown");
}

const SubmenuSideContext = React.createContext<SubmenuSide>("right");

const LEFT_TO_RIGHT = { dir: "ltr" };

function useTextDirection() {
  return React.useContext(SubmenuSideContext) === "left" ? LEFT_TO_RIGHT : undefined;
}

// Radix opens submenus on the left only in a right-to-left menu, so the menu is rtl and its panels are drawn ltr.
function DropdownMenu({
  submenuSide = "right",
  modal,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root> & { submenuSide?: SubmenuSide }) {
  const insideModal = useInsideModalShell();
  return (
    <SubmenuSideContext.Provider value={submenuSide}>
      <DropdownMenuPrimitive.Root
        {...props}
        modal={modal ?? !insideModal}
        dir={submenuSide === "left" ? "rtl" : props.dir}
      />
    </SubmenuSideContext.Provider>
  );
}

const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
const DropdownMenuGroup = DropdownMenuPrimitive.Group;
const DropdownMenuSub = DropdownMenuPrimitive.Sub;
const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;

const DropdownMenuContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(({ className, sideOffset = 4, onKeyDown, onPointerMove, onCloseAutoFocus, ...props }, ref) => {
  const textDirection = useTextDirection();
  const closeFocus = usePointerCloseFocus(onCloseAutoFocus);
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        {...textDirection}
        data-modal-escape-inner=""
        ref={ref}
        sideOffset={sideOffset}
        onCloseAutoFocus={closeFocus}
        onKeyDown={(event) => {
          markInput(event);
          onKeyDown?.(event);
        }}
        onPointerMove={(event) => {
          markInput(event);
          onPointerMove?.(event);
        }}
        className={cn(
          "z-[130] min-w-40 overflow-hidden rounded-md border p-1 text-popover-foreground shadow-xl data-[state=closed]:hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          FROSTED,
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
});
DropdownMenuContent.displayName = DropdownMenuPrimitive.Content.displayName;

const DropdownMenuItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & { inset?: boolean; keys?: string }
>(({ className, inset, keys, children, ...props }, ref) => (
  <DropdownMenuPrimitive.Item
    ref={ref}
    aria-keyshortcuts={ariaKeyShortcuts(keys)}
    className={cn(
      `relative flex cursor-pointer select-none items-center whitespace-nowrap gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors ${MENU_ROW_HIGHLIGHT} data-[disabled]:pointer-events-none data-[disabled]:opacity-40`,
      inset && "pl-8",
      className,
    )}
    {...props}
  >
    {children}
    {keys ? <MenuKeys keys={keys} /> : null}
  </DropdownMenuPrimitive.Item>
));
DropdownMenuItem.displayName = DropdownMenuPrimitive.Item.displayName;

const DropdownMenuLabel = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Label> & { inset?: boolean }
>(({ className, inset, ...props }, ref) => (
  <DropdownMenuPrimitive.Label
    ref={ref}
    className={cn(
      "px-2 py-1.5 text-xs font-medium text-muted-foreground",
      inset && "pl-8",
      className,
    )}
    {...props}
  />
));
DropdownMenuLabel.displayName = DropdownMenuPrimitive.Label.displayName;

const DropdownMenuSeparator = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <DropdownMenuPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 my-1 h-px bg-border", className)}
    {...props}
  />
));
DropdownMenuSeparator.displayName = DropdownMenuPrimitive.Separator.displayName;

const DropdownMenuSubTrigger = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.SubTrigger>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubTrigger> & { inset?: boolean }
>(({ className, inset, children, ...props }, ref) => {
  const opensLeft = React.useContext(SubmenuSideContext) === "left";
  return (
    <DropdownMenuPrimitive.SubTrigger
      ref={ref}
      className={cn(
        `flex cursor-pointer select-none items-center whitespace-nowrap gap-2 rounded-sm px-2 py-1.5 text-sm ${MENU_ROW_HIGHLIGHT} ${MENU_OPEN_SUBMENU}`,
        inset && "pl-8",
        className,
      )}
      {...props}
    >
      {opensLeft && <ChevronLeft className="size-4 shrink-0" />}
      {children}
      {!opensLeft && <ChevronRight className="ml-auto size-4" />}
    </DropdownMenuPrimitive.SubTrigger>
  );
});
DropdownMenuSubTrigger.displayName = DropdownMenuPrimitive.SubTrigger.displayName;

const DropdownMenuSubContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.SubContent>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.SubContent>
>(({ className, onKeyDown, onPointerMove, ...props }, ref) => {
  const textDirection = useTextDirection();
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        {...textDirection}
        data-modal-escape-inner=""
        ref={ref}
        onKeyDown={(event) => {
          markInput(event);
          onKeyDown?.(event);
        }}
        onPointerMove={(event) => {
          markInput(event);
          onPointerMove?.(event);
        }}
        className={cn(
          "z-[130] min-w-40 overflow-hidden rounded-md border p-1 text-popover-foreground shadow-xl data-[state=closed]:hidden",
          FROSTED,
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
});
DropdownMenuSubContent.displayName = DropdownMenuPrimitive.SubContent.displayName;

const DropdownMenuCheckboxItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.CheckboxItem> & { indicator?: "start" | "end"; mark?: "check" | "dot" }
>(({ className, children, checked, indicator = "start", mark = "check", ...props }, ref) => (
  <DropdownMenuPrimitive.CheckboxItem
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
      <DropdownMenuPrimitive.ItemIndicator>
        {mark === "dot" ? <Circle data-slot="menu-dot" className="size-2 fill-primary text-primary" /> : <CheckBadge />}
      </DropdownMenuPrimitive.ItemIndicator>
    </span>
    {children}
  </DropdownMenuPrimitive.CheckboxItem>
));
DropdownMenuCheckboxItem.displayName = DropdownMenuPrimitive.CheckboxItem.displayName;

const DropdownMenuRadioItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.RadioItem>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.RadioItem>
>(({ className, children, ...props }, ref) => (
  <DropdownMenuPrimitive.RadioItem
    ref={ref}
    className={cn(
      `relative flex cursor-pointer select-none items-center whitespace-nowrap gap-2 rounded-sm py-1.5 pl-8 pr-2 text-sm ${MENU_ROW_HIGHLIGHT} data-[disabled]:pointer-events-none data-[disabled]:opacity-40`,
      className,
    )}
    {...props}
  >
    <span className="absolute left-2 flex size-3.5 items-center justify-center">
      <DropdownMenuPrimitive.ItemIndicator>
        <Circle className="size-2 fill-primary text-primary" />
      </DropdownMenuPrimitive.ItemIndicator>
    </span>
    {children}
  </DropdownMenuPrimitive.RadioItem>
));
DropdownMenuRadioItem.displayName = DropdownMenuPrimitive.RadioItem.displayName;

function DropdownMenuItemText({
  label,
  detail,
  wrap = false,
}: Readonly<{ label: React.ReactNode; detail?: React.ReactNode; wrap?: boolean }>) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate">{label}</span>
      {detail && (
        <span className={cn("text-xs text-muted-foreground", wrap ? "whitespace-normal" : "truncate")}>{detail}</span>
      )}
    </span>
  );
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuGroup,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
};
