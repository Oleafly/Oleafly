import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { type ButtonHTMLAttributes, memo, type ReactNode, type RefAttributes, Suspense, useEffect, useRef, useState } from "react";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { announce } from "@/components/ui/announcer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { POPOVER_CONTENT } from "@/components/ui/popover";
import { TONES } from "@/components/ui/tones";
import { MENU_ACTIVE, type ToolbarControl, ToolbarMenuItem, ToolbarSubMenu } from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { matchesShortcut, type ShortcutId, useShortcutStore } from "@/store/shortcuts";
import {
  COMPOSER_CHEVRON,
  COMPOSER_CONTROL,
  COMPOSER_ICON,
  COMPOSER_ICON_CONTROL,
  COMPOSER_ICON_WIDTH,
  composerControlWidth,
  usePromptFocusReturn,
} from "./composer-control";

const MAX_LABEL = 160;

const ChoiceMenu = lazy(() => import("./choice-menu"), { warm: true });

function preloadMenu() {
  void ChoiceMenu.preload();
}

type ChoiceForm = "bar" | "collapsed";

export interface ChoiceAction {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onSelect: () => void;
  readonly testId?: string;
}

export interface ChoiceInputCard {
  readonly note?: string;
  readonly shortcut?: ShortcutId;
  readonly toggle?: {
    readonly label: string;
    readonly pressed: boolean;
    readonly onChange: (next: boolean) => void;
    readonly testId?: string;
  };
}

export interface ChoiceInput {
  readonly id: string;
  readonly items: readonly ChoiceItem[];
  readonly value: string | null;
  readonly onChange: (value: string) => void;
  readonly name: string;
  readonly icon: LucideIcon;
  readonly heading?: string;
  readonly tooltip?: readonly string[];
  readonly showIcon?: boolean;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly footer?: string;
  readonly fallback?: string;
  readonly action?: ChoiceAction;
  readonly card?: ChoiceInputCard;
  readonly testId?: string;
}

export interface ToggleInput {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  readonly icon: LucideIcon;
  readonly pressed: boolean;
  readonly onChange: (next: boolean) => void;
  readonly tooltip?: readonly string[];
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly attention?: boolean;
  readonly testId?: string;
}

interface Placement {
  readonly foldOrder?: number;
}

function currentChoice(input: ChoiceInput): ChoiceItem | null {
  return input.items.find((item) => item.value === input.value) ?? null;
}

function cycleChoice({ items, value, onChange }: ChoiceInput): void {
  const next = items[(items.findIndex((item) => item.value === value) + 1) % items.length];
  if (!next || next.value === value) return;
  onChange(next.value);
  announce(next.label);
}

function menuWidth(input: ChoiceInput): string {
  return input.items.some((item) => item.description) ? "w-72" : "min-w-44";
}

function ControlTooltip({
  name,
  tooltip,
  disabled,
  reason,
}: Readonly<{ name: string; tooltip?: readonly string[]; disabled?: boolean; reason?: string }>) {
  const [title, ...rest] = tooltip ?? [name];
  const lines = disabled && reason ? [...rest, reason] : rest;
  return (
    <>
      <span className="block">{title}</span>
      {lines.map((line) => (
        <span key={line} className="block font-normal">
          {line}
        </span>
      ))}
    </>
  );
}

function ChoicePickerView({ form, ...input }: Readonly<ChoiceInput & { form: ChoiceForm }>) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusReturn = usePromptFocusReturn(trigger);
  const current = currentChoice(input);
  const empty = input.items.length === 0;
  const blocked = input.disabled === true || empty;
  const { card } = input;
  const shut = card ? empty : blocked;
  const shown = open && !shut;
  useEffect(() => {
    if (shut) setOpen(false);
  }, [shut]);
  const Icon = current?.icon ?? input.icon;
  const iconOnly = form === "collapsed";
  const change = (next: boolean) => {
    if (next && blocked) return;
    if (next) focusReturn.arm();
    setOpen(next);
  };
  const button: ButtonHTMLAttributes<HTMLButtonElement> & RefAttributes<HTMLButtonElement> & { "data-testid"?: string; "data-form": ChoiceForm } = {
    ref: trigger,
    type: "button",
    "aria-label": input.name,
    "aria-disabled": blocked || undefined,
    "data-testid": input.testId,
    "data-form": form,
    onPointerEnter: preloadMenu,
    onFocus: preloadMenu,
    className: cn(COMPOSER_CONTROL, iconOnly && COMPOSER_ICON_CONTROL),
    children: (
      <>
        {(iconOnly || input.showIcon) &&
          (current?.marker ?? (
            <Icon aria-hidden className={cn(COMPOSER_ICON, current?.destructive && "text-destructive opacity-100")} />
          ))}
        {!iconOnly && (
          <span className="min-w-0 max-w-40 truncate">{current?.barLabel ?? current?.label ?? input.fallback}</span>
        )}
        {!iconOnly && !empty && <ChevronDown aria-hidden className={COMPOSER_CHEVRON} />}
      </>
    ),
  };
  const withTooltip = (opener: ReactNode) => (
    <Tooltip
      label={<ControlTooltip name={input.name} tooltip={input.tooltip} disabled={input.disabled} reason={input.reason} />}
      side="top"
      suppressed={shown}
      className="min-w-0 shrink"
    >
      {opener}
    </Tooltip>
  );
  const menu = (
    <Suspense fallback={null}>
      <ChoiceMenu input={input} />
    </Suspense>
  );
  if (card) {
    return (
      <PopoverPrimitive.Root open={shown} onOpenChange={change}>
        {withTooltip(
          <PopoverPrimitive.Trigger asChild>
            <button {...button} />
          </PopoverPrimitive.Trigger>,
        )}
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            side="top"
            align="start"
            sideOffset={4}
            collisionPadding={12}
            aria-label={input.heading ?? input.name}
            onInteractOutside={focusReturn.onInteractOutside}
            onCloseAutoFocus={focusReturn.onCloseAutoFocus}
            onKeyDown={(event) => {
              if (!card.shortcut || input.disabled) return;
              if (!matchesShortcut(event.nativeEvent, useShortcutStore.getState().bindings[card.shortcut])) return;
              event.preventDefault();
              cycleChoice(input);
            }}
            className={cn(POPOVER_CONTENT, "z-[100] rounded-lg bg-popover text-popover-foreground")}
          >
            {menu}
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
    );
  }
  return (
    <DropdownMenu modal={false} open={shown} onOpenChange={change}>
      {withTooltip(
        <DropdownMenuTrigger asChild>
          <button
            {...button}
            onClick={(event) => {
              if (event.detail === 0) change(!shown);
            }}
          />
        </DropdownMenuTrigger>,
      )}
      <DropdownMenuContent
        side="top"
        align="start"
        onInteractOutside={focusReturn.onInteractOutside}
        onCloseAutoFocus={focusReturn.onCloseAutoFocus}
        className={menuWidth(input)}
      >
        {menu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const ChoicePicker = memo(ChoicePickerView);

function ChoiceSubMenu({ input }: Readonly<{ input: ChoiceInput }>) {
  return (
    <ToolbarSubMenu icon={input.icon} label={input.name} ariaLabel={input.name}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keeps keys typed in a card away from the menu's typeahead and arrow handling; the card's own controls stay keyboard reachable */}
      <div onKeyDown={input.card && ((event) => event.stopPropagation())}>
        <Suspense fallback={null}>
          <ChoiceMenu input={input} />
        </Suspense>
      </div>
    </ToolbarSubMenu>
  );
}

function barWidth(input: ChoiceInput): number {
  const current = currentChoice(input);
  return composerControlWidth({
    label: current?.barLabel ?? current?.label ?? input.fallback,
    icon: input.showIcon,
    chevron: input.items.length > 0,
    maxLabel: MAX_LABEL,
  });
}

export function choicePickerControl({ foldOrder, ...input }: ChoiceInput & Placement): ToolbarControl | null {
  const empty = input.items.length === 0;
  if (empty && input.fallback === undefined) return null;
  return {
    id: input.id,
    width: barWidth(input),
    foldOrder,
    render: () => <ChoicePicker {...input} form="bar" />,
    collapsed: { width: COMPOSER_ICON_WIDTH, render: () => <ChoicePicker {...input} form="collapsed" /> },
    renderMenu: () => (empty ? null : <ChoiceSubMenu key={input.id} input={input} />),
    ...(input.card?.shortcut && !input.disabled ? { shortcut: input.card.shortcut, run: () => cycleChoice(input) } : {}),
  };
}

function ToggleView(input: Readonly<ToggleInput>) {
  const Icon = input.icon;
  return (
    <Tooltip
      label={<ControlTooltip name={input.name} tooltip={input.tooltip} disabled={input.disabled} reason={input.reason} />}
      side="top"
      className="min-w-0 shrink"
    >
      <button
        type="button"
        aria-label={input.name}
        aria-pressed={input.pressed}
        aria-disabled={input.disabled || undefined}
        data-testid={input.testId}
        data-state={input.pressed ? "on" : "off"}
        onClick={() => {
          if (!input.disabled) input.onChange(!input.pressed);
        }}
        className={cn(COMPOSER_CONTROL, "relative", input.pressed && MENU_ACTIVE)}
      >
        <Icon aria-hidden className={cn(COMPOSER_ICON, input.pressed && "opacity-100")} />
        <span className="min-w-0 max-w-40 truncate">{input.label}</span>
        {input.attention && (
          <span aria-hidden data-attention="" className={cn("absolute right-1 top-1 size-1.5 rounded-full", TONES.amber.dot)} />
        )}
      </button>
    </Tooltip>
  );
}

const Toggle = memo(ToggleView);

export function toggleControl({ foldOrder, ...input }: ToggleInput & Placement): ToolbarControl {
  return {
    id: input.id,
    width: composerControlWidth({ label: input.label, icon: true, chevron: false, maxLabel: MAX_LABEL }),
    foldOrder,
    active: input.pressed,
    render: () => <Toggle {...input} />,
    renderMenu: () => (
      <ToolbarMenuItem
        key={input.id}
        icon={input.icon}
        label={input.name}
        checked={input.pressed}
        disabled={input.disabled}
        onSelect={() => input.onChange(!input.pressed)}
      />
    ),
  };
}
