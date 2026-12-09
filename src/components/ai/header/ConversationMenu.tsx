import { Pencil } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { HeaderMenuItem } from "@/components/ai/assistant-contracts";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { MENU_ICON } from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";

function menuOrder(items: readonly HeaderMenuItem[]): HeaderMenuItem[] {
  return [...items.filter((item) => !item.destructive), ...items.filter((item) => item.destructive)];
}

export function ConversationMenu({
  menu,
  onRename,
  onCloseAutoFocus,
  children,
}: Readonly<{
  menu: readonly HeaderMenuItem[];
  onRename: (() => void) | null;
  onCloseAutoFocus: (event: Event) => void;
  children?: ReactNode;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const items = menuOrder(menu);
  return (
    <DropdownMenuContent
      align="start"
      aria-label={t(($) => $.ai.acp.header.menu)}
      aria-labelledby={undefined}
      className="w-56"
      onCloseAutoFocus={onCloseAutoFocus}
    >
      {onRename && (
        <DropdownMenuItem onSelect={onRename}>
          <Pencil className={MENU_ICON} />
          {t(($) => $.common.actions.rename)}
        </DropdownMenuItem>
      )}
      {items.map((item, index) => {
        const Icon = item.icon;
        const before = index > 0 || onRename !== null;
        const startsDanger = item.destructive === true && !items[index - 1]?.destructive;
        return (
          <Fragment key={item.id}>
            {before && (item.separatorBefore || startsDanger) && <DropdownMenuSeparator />}
            <DropdownMenuItem
              disabled={item.disabled}
              data-testid={item.testId}
              onSelect={item.onSelect}
              className={cn(item.destructive && "text-destructive focus:text-destructive")}
            >
              {Icon && <Icon className={item.destructive ? "size-4 shrink-0" : MENU_ICON} />}
              <DropdownMenuItemText label={item.label} detail={item.reason} />
            </DropdownMenuItem>
          </Fragment>
        );
      })}
      {children && (onRename !== null || items.length > 0) && <DropdownMenuSeparator />}
      {children}
    </DropdownMenuContent>
  );
}
