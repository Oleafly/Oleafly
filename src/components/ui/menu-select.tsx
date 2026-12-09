import { type ReactNode, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface MenuSelectOption<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
  testId?: string;
  disabled?: boolean;
  disabledReason?: string;
}

export function MenuSelect<Value extends string>({
  id,
  value,
  options,
  onValueChange,
  heading,
  iconOnly = false,
  testId,
  className,
}: Readonly<{
  id?: string;
  value: Value;
  options: readonly MenuSelectOption<Value>[];
  onValueChange: (value: Value) => void;
  heading: string;
  iconOnly?: boolean;
  testId?: string;
  className?: string;
}>) {
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const byPointer = useRef(false);
  const current = options.find((option) => option.value === value) ?? options[0];
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button
        ref={triggerRef}
        id={id}
        type="button"
        variant="ghost"
        size="sm"
        data-testid={testId}
        data-value={current.value}
        aria-label={iconOnly ? current.label : undefined}
        onPointerDown={() => {
          byPointer.current = true;
        }}
        onKeyDown={() => {
          byPointer.current = false;
        }}
        className={cn(
          "h-7 shrink-0 gap-1.5 px-2 text-xs font-medium data-[state=open]:bg-accent [&_svg]:size-3.5",
          className,
        )}
      >
        {current.icon}
        {iconOnly ? null : <span className="whitespace-nowrap">{current.label}</span>}
        <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </Button>
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {iconOnly ? (
        <Tooltip label={current.label} suppressed={open}>
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      <DropdownMenuContent
        align="end"
        className="min-w-44 max-w-72"
        onCloseAutoFocus={(event) => {
          if (!byPointer.current) return;
          event.preventDefault();
          triggerRef.current?.focus({ focusVisible: false });
        }}
      >
        <DropdownMenuLabel>{heading}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValueChange(next as Value)}>
          {options.map((option) => {
            const disabled = option.disabled === true;
            const reason = disabled ? option.disabledReason : undefined;
            const describedBy = reason ? `${reasonId}-${option.value}` : undefined;
            const item = (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                disabled={disabled}
                aria-describedby={describedBy}
                data-testid={option.testId}
                className={cn("text-xs [&_svg]:size-3.5 [&_svg]:shrink-0", disabled && "w-full data-[disabled]:opacity-100")}
              >
                <span className={cn("flex shrink-0 text-muted-foreground", disabled && "opacity-50")}>{option.icon}</span>
                <span className={cn("min-w-0 flex-1 truncate", disabled && "opacity-50")}>{option.label}</span>
              </DropdownMenuRadioItem>
            );
            if (!reason) return item;
            return (
              <Tooltip key={option.value} label={reason} side="left" className="flex w-full">
                {item}
                <span id={describedBy} hidden>
                  {reason}
                </span>
              </Tooltip>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
