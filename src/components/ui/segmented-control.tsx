import { formatNumber } from "@/lib/intl";
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { TAB_HIGHLIGHT, TabCount, tabsListVariants, tabsTriggerVariants } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface SegmentedOption<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
  keys?: string;
  testId?: string;
  count?: number;
  disabled?: boolean;
  disabledReason?: string;
}

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

function enabledIndex(
  options: readonly { disabled?: boolean }[],
  from: number,
  step: 1 | -1,
): number | null {
  const count = options.length;
  for (let offset = 1; offset <= count; offset++) {
    const index = (((from + step * offset) % count) + count) % count;
    if (options[index].disabled !== true) return index;
  }
  return null;
}

function targetIndex(key: string, from: number, options: readonly { disabled?: boolean }[]): number | null {
  if (NEXT.has(key)) return enabledIndex(options, from, 1);
  if (PREVIOUS.has(key)) return enabledIndex(options, from < 0 ? 0 : from, -1);
  if (key === "Home") return enabledIndex(options, -1, 1);
  if (key === "End") return enabledIndex(options, options.length, -1);
  return null;
}

export function SegmentedControl<Value extends string>({
  id,
  value,
  onValueChange,
  options,
  ariaLabel,
  iconOnly = false,
  size = "default",
  className,
  itemClassName,
}: Readonly<{
  id?: string;
  value: Value;
  onValueChange: (value: Value) => void;
  options: readonly SegmentedOption<Value>[];
  ariaLabel: string;
  iconOnly?: boolean;
  size?: "sm" | "default";
  className?: string;
  itemClassName?: string;
}>) {
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const chosen = options.findIndex((option) => option.value === value);
  const stop = chosen >= 0 && options[chosen].disabled !== true ? chosen : options.findIndex((option) => !option.disabled);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = targetIndex(event.key, chosen, options);
    if (next === null) return;
    event.preventDefault();
    onValueChange(options[next].value);
    items.current[next]?.focus();
  };
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(tabsListVariants({ size }), "shrink-0", size === "sm" && "h-auto gap-0.5", className)}
    >
      <SlidingHighlight column className={TAB_HIGHLIGHT} />
      {options.map((option, index) => {
        const checked = index === chosen;
        const disabled = option.disabled === true;
        const item = (
          // biome-ignore lint/a11y/useSemanticElements: a segment holds an icon and a tooltip, which a native radio input cannot
          <button
            key={option.value}
            ref={(node) => {
              items.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            data-state={checked ? "active" : "inactive"}
            aria-disabled={disabled || undefined}
            aria-label={iconOnly ? option.label : undefined}
            tabIndex={index === stop ? 0 : -1}
            data-testid={option.testId}
            onClick={() => {
              if (!disabled) onValueChange(option.value);
            }}
            className={cn(
              tabsTriggerVariants({ size }),
              "py-0",
              size === "sm" ? "min-h-6 gap-1.5" : "min-h-7 gap-2 [&_svg]:size-4 [&_svg]:shrink-0",
              iconOnly && size === "sm" && "w-6 px-0",
              iconOnly && size === "default" && "w-7 px-0",
              !iconOnly && size === "sm" && "px-2.5",
              !checked && "hover:text-foreground",
              disabled && "cursor-not-allowed opacity-50 hover:text-muted-foreground",
              itemClassName,
            )}
          >
            {option.icon}
            {iconOnly ? null : option.label}
            {iconOnly || option.count === undefined ? null : <TabCount value={formatNumber(option.count)} />}
          </button>
        );
        if (disabled && option.disabledReason) {
          return (
            <Tooltip key={option.value} label={option.disabledReason}>
              {item}
            </Tooltip>
          );
        }
        return iconOnly ? (
          <Tooltip key={option.value} label={option.label} keys={option.keys}>
            {item}
          </Tooltip>
        ) : (
          item
        );
      })}
    </div>
  );
}
