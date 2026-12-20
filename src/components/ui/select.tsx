import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, ChevronUp, Circle } from "lucide-react";

import { usePointerCloseFocus } from "@/components/ui/dropdown-menu";
import { cn, FROSTED } from "@/lib/utils";
import { isImeEnter } from "@/components/ai/composer/ime";
import { CheckBadge } from "@/components/ui/check-badge";
import { SearchField } from "@/components/ui/search-field";

const Select = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      "flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-md border border-input bg-field px-3 py-2 text-sm placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 [&>span]:truncate focus-visible:border-focus focus-visible:bg-accent/40",
      className
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

export interface SelectSearch {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly label: string;
  readonly placeholder?: string;
  readonly onEnter?: () => void;
}

const SEARCH_EDIT_KEYS = new Set(["Backspace", "Delete", "Home", "End", "ArrowLeft", "ArrowRight", " "]);

function typedCharacter(event: React.KeyboardEvent): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

function useSelectSearch(search: SelectSearch | undefined) {
  const input = React.useRef<HTMLInputElement>(null);
  const typing = React.useRef(false);
  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!search) return;
    if (typedCharacter(event) || SEARCH_EDIT_KEYS.has(event.key)) {
      typing.current = true;
      event.stopPropagation();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") typing.current = false;
    if (event.key !== "Enter" || isImeEnter(event)) return;
    event.preventDefault();
    search.onEnter?.();
  };
  const onContentKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const field = input.current;
    if (!search || !field || event.target === field) return;
    const character = typedCharacter(event);
    if (!character && event.key !== "Backspace") return;
    event.preventDefault();
    typing.current = true;
    field.focus();
    search.onChange(character ? search.value + event.key : search.value.slice(0, -1));
  };
  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const field = input.current;
    if (!search || !field) return;
    if (event.target === field) typing.current = true;
    else if (typing.current) field.focus();
  };
  const onPointerMove = () => {
    typing.current = false;
  };
  const onEscape = (event: KeyboardEvent) => {
    if (!search?.value) return;
    event.preventDefault();
    search.onChange("");
  };
  return { input, onSearchKey, onContentKey, onEscape, onFocus, onPointerMove };
}

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & { search?: SelectSearch }
>(({ className, children, position = "popper", search, onKeyDown, onEscapeKeyDown, onFocus, onPointerMove, onCloseAutoFocus, ...props }, ref) => {
  const keys = useSelectSearch(search);
  const closeFocus = usePointerCloseFocus(onCloseAutoFocus);
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-modal-escape-inner=""
        ref={ref}
        onCloseAutoFocus={closeFocus}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (!event.defaultPrevented) keys.onContentKey(event);
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          if (!event.defaultPrevented) keys.onEscape(event);
        }}
        onFocus={(event) => {
          onFocus?.(event);
          keys.onFocus(event);
        }}
        onPointerMove={(event) => {
          onPointerMove?.(event);
          keys.onPointerMove();
        }}
        className={cn(
          "relative z-[130] max-h-96 min-w-[8rem] overflow-hidden rounded-md border text-popover-foreground shadow-md data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          FROSTED,
          position === "popper" &&
            "max-w-[min(max(var(--radix-select-trigger-width),24rem),var(--radix-select-content-available-width))] data-[side=bottom]:translate-y-1 data-[side=top]:-translate-y-1",
          className
        )}
        position={position}
        {...props}
      >
        {search ? (
          <SearchField
            value={search.value}
            onChange={search.onChange}
            inputRef={keys.input}
            onKeyDown={keys.onSearchKey}
            label={search.label}
            placeholder={search.placeholder ?? search.label}
            variant="underline"
            className="mx-2 mt-1"
          />
        ) : null}
        <SelectScrollUpButton />
        <SelectPrimitive.Viewport
          className={cn(
            "p-1",
            position === "popper" &&
              "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]"
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
        <SelectScrollDownButton />
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn("px-2 py-1.5 text-sm font-semibold", className)}
    {...props}
  />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
    icon?: React.ReactNode;
    indicator?: "left" | "right-circle" | "dot";
    trailing?: React.ReactNode;
    description?: React.ReactNode;
  }
>(({ className, children, icon, indicator = "left", trailing, description, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    data-label={React.Children.toArray(children)
      .filter((child): child is string | number => typeof child === "string" || typeof child === "number")
      .join("")}
    className={cn(
      "relative flex w-full cursor-pointer select-none items-center rounded-sm py-1.5 text-sm [overflow-wrap:anywhere] focus:bg-primary/20 focus:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:**:text-focus-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
      indicator === "right-circle" ? "pl-2 pr-8" : "pl-8 pr-2",
      className
    )}
    {...props}
  >
    {indicator === "right-circle" ? null : (
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          {indicator === "dot" ? <Circle aria-hidden className="size-2 fill-primary text-primary" /> : <CheckBadge />}
        </SelectPrimitive.ItemIndicator>
      </span>
    )}
    {indicator === "right-circle" && (
      <span className="absolute right-2 flex h-4 w-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckBadge />
        </SelectPrimitive.ItemIndicator>
      </span>
    )}
    {icon && <span className="mr-1.5 inline-flex shrink-0 items-center">{icon}</span>}
    {description ? (
      <span className="flex min-w-0 flex-col">
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
        <span className="text-xs text-muted-foreground">{description}</span>
      </span>
    ) : (
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    )}
    {trailing ? (
      <span className="ml-auto inline-flex shrink-0 items-center pl-6">{trailing}</span>
    ) : null}
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
