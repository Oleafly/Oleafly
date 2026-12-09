import type { ReactNode } from "react";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { MENU_ACTIVE, MENU_ICON } from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";
import type { ChoiceAction, ChoiceInput } from "./ChoicePicker";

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
      <ChoiceRows input={input} />
      {input.footer && <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground">{input.footer}</p>}
      {input.action && <ChoiceActionRow action={input.action} />}
    </>
  );
}
