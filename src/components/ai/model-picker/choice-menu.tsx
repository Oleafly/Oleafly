import { type ReactNode, useId } from "react";
import { ShieldCheck } from "lucide-react";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { LevelSlider } from "@/components/ui/level-slider";
import { Switch } from "@/components/ui/switch";
import { MENU_ACTIVE, MENU_ICON } from "@/components/ui/toolbar-overflow";
import { keyTokens } from "@/lib/keyboard";
import { cn } from "@/lib/utils";
import { type ShortcutId, useShortcutKey } from "@/store/shortcuts";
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

function ShortcutKeys({ shortcut }: Readonly<{ shortcut: ShortcutId }>) {
  const tokens = keyTokens(useShortcutKey(shortcut));
  return tokens.length > 0 ? <Kbd className="h-6 rounded-md px-2 text-sm">{tokens.join(" ")}</Kbd> : null;
}

function ChoiceCardBody({ input, card }: Readonly<{ input: ChoiceInput; card: ChoiceInputCard }>) {
  const switchId = useId();
  const disabled = input.disabled === true;
  return (
    <div className="flex w-72 flex-col gap-3 px-2.5 py-2">
      <LevelSlider
        label={input.heading ?? input.name}
        stops={input.items}
        value={input.value}
        fallback={input.fallback}
        onValueChange={input.onChange}
        disabled={disabled}
        trailing={card.shortcut && <ShortcutKeys shortcut={card.shortcut} />}
        testId={input.testId && `${input.testId}-slider`}
      />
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
      {disabled && input.reason && <p className="text-xs text-muted-foreground">{input.reason}</p>}
      {card.note && <p className="text-xs text-muted-foreground">{card.note}</p>}
    </div>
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
      {input.footer && (
        <>
          <DropdownMenuSeparator />
          <p
            data-testid="choice-menu-footer"
            className="m-1 flex items-start gap-2 rounded-md bg-muted/60 px-2 py-1.5 text-xs leading-snug text-muted-foreground"
          >
            <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" />
            <span>{input.footer}</span>
          </p>
        </>
      )}
      {input.action && <ChoiceActionRow action={input.action} />}
    </>
  );
}
