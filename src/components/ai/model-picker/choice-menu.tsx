import { type KeyboardEvent, type ReactNode, useId } from "react";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { MENU_ACTIVE, MENU_ICON } from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";
import type { ChoiceAction, ChoiceInputCard, ChoiceInput } from "./ChoicePicker";

function leadingMark(item: ChoiceItem): ReactNode {
  if (item.marker) return <span className="mt-1 flex shrink-0">{item.marker}</span>;
  const Icon = item.icon;
  if (!Icon) return null;
  return (
    <Icon
      aria-hidden
      className={cn("mt-0.5 size-4 shrink-0", item.destructive ? "text-destructive" : "text-muted-foreground")}
    />
  );
}

function ChoiceRow({
  item,
  checked,
  disabled,
  onSelect,
}: Readonly<{ item: ChoiceItem; checked: boolean; disabled?: boolean; onSelect: () => void }>) {
  return (
    <DropdownMenuCheckboxItem
      role="menuitemradio"
      checked={checked}
      disabled={disabled}
      data-testid={item.testId}
      onSelect={onSelect}
      className={cn("items-start gap-2", checked && MENU_ACTIVE)}
    >
      {leadingMark(item)}
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{item.label}</span>
        {item.description && <span className="text-xs text-muted-foreground">{item.description}</span>}
      </span>
      {item.badge && (
        <Badge variant="muted" size="sm" className="ml-auto self-center">
          {item.badge}
        </Badge>
      )}
    </DropdownMenuCheckboxItem>
  );
}

function ChoiceRows({ input }: Readonly<{ input: ChoiceInput }>) {
  return (
    <DropdownMenuGroup aria-label={input.heading ?? input.name}>
      {input.heading && <DropdownMenuLabel>{input.heading}</DropdownMenuLabel>}
      {input.disabled && input.reason && (
        <p className="px-2 pb-1 text-xs text-muted-foreground">{input.reason}</p>
      )}
      {input.items.map((item) => (
        <ChoiceRow
          key={item.value}
          item={item}
          checked={item.value === input.value}
          disabled={input.disabled}
          onSelect={() => input.onChange(item.value)}
        />
      ))}
    </DropdownMenuGroup>
  );
}

function stopKeys(event: KeyboardEvent) {
  event.stopPropagation();
}

function ChoiceCardBody({ input, card }: Readonly<{ input: ChoiceInput; card: ChoiceInputCard }>) {
  const switchId = useId();
  const disabled = input.disabled === true;
  return (
    <DropdownMenuGroup aria-label={input.heading ?? input.name}>
      {input.heading && <DropdownMenuLabel>{input.heading}</DropdownMenuLabel>}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: keeps keys typed in the card away from the menu's typeahead and arrow handling; the card's own controls stay keyboard reachable */}
      <div className="flex flex-col gap-2 px-2 pb-1.5" onKeyDown={stopKeys}>
        {disabled && input.reason && <p className="text-xs text-muted-foreground">{input.reason}</p>}
        <SegmentedControl
          value={input.value ?? ""}
          onValueChange={input.onChange}
          options={input.items.map((item) => ({ value: item.value, label: item.label, testId: item.testId, disabled }))}
          ariaLabel={input.heading ?? input.name}
          size="sm"
        />
        <p className="text-xs text-muted-foreground">{card.status}</p>
        {card.toggle && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <label htmlFor={switchId}>{card.toggle.label}</label>
            <Switch
              id={switchId}
              checked={card.toggle.pressed}
              disabled={disabled}
              onCheckedChange={card.toggle.onChange}
              data-testid={card.toggle.testId}
            />
          </div>
        )}
        {card.reset && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={disabled || card.reset.disabled}
            data-testid={card.reset.testId}
            onClick={card.reset.onSelect}
            className="self-start"
          >
            {card.reset.label}
          </Button>
        )}
        {card.note && <p className="text-xs text-muted-foreground">{card.note}</p>}
      </div>
    </DropdownMenuGroup>
  );
}

function ChoiceActionRow({ action }: Readonly<{ action: ChoiceAction }>) {
  const Icon = action.icon;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem data-testid={action.testId} onSelect={action.onSelect}>
        <Icon aria-hidden className={MENU_ICON} />
        {action.label}
      </DropdownMenuItem>
    </>
  );
}

export default function ChoiceMenu({ input }: Readonly<{ input: ChoiceInput }>) {
  return (
    <>
      {input.card ? <ChoiceCardBody input={input} card={input.card} /> : <ChoiceRows input={input} />}
      {input.footer && <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground">{input.footer}</p>}
      {input.action && <ChoiceActionRow action={input.action} />}
    </>
  );
}
