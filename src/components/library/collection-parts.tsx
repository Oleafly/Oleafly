import type { ReactNode } from "react";
import { Palette } from "lucide-react";
import { useTranslation } from "react-i18next";
import { BOOK_COLOR_OPTIONS, useBookColorLabels } from "@/components/library/Book";
import { LIBRARY_ITEM, LIBRARY_ITEM_LOCKED } from "@/components/library/marquee-selection";
import { CheckBadge } from "@/components/ui/check-badge";
import { ColorDot } from "@/components/ui/color-swatch";
import { CustomColorItem } from "@/components/ui/custom-color-item";
import type { MenuKit } from "@/components/ui/menu-kit";
import { isSelectionModifier, useLibrarySelectionStore } from "@/store/library-selection";

export const LIST_ROW =
  "group relative isolate grid min-h-[5.25rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-border/60 px-3 before:absolute before:inset-x-0 before:inset-y-1 before:-z-10 before:rounded-lg before:transition-colors last:border-b-0 hover:before:bg-accent/35 sm:grid-cols-[minmax(0,1fr)_9rem_auto] lg:grid-cols-[minmax(0,1fr)_7rem_7rem_9rem_6.5rem] lg:gap-4 lg:px-4";
export const LIST_ROW_SELECTED = "before:bg-primary/10 hover:before:bg-primary/15";
export const LIST_ROW_TARGET = "before:bg-primary/15 hover:before:bg-primary/15";
export const LIST_INDENT_PX = 36;
export const ROW_BUTTON =
  "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground";
export const ROW_MENU_BUTTON = `${ROW_BUTTON} opacity-70 group-hover:opacity-100 data-[state=open]:opacity-100`;
export const TILE_MENU_BUTTON =
  "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100";
export const LIFTED = "opacity-[0.28]";

export const TILE_BADGE = <CheckBadge className="size-[1.125rem] shadow-sm [&_svg]:size-2.5" />;
export const ROW_BADGE = <CheckBadge className="absolute -right-1.5 -top-1.5 shadow-sm" />;

export function selectionItem(key: string, selected: boolean, locked = false) {
  return {
    [LIBRARY_ITEM]: key,
    [LIBRARY_ITEM_LOCKED]: locked ? "" : undefined,
    "data-selected": selected ? "true" : undefined,
  };
}

export function toggleSelected(event: Readonly<{ metaKey: boolean; ctrlKey: boolean }>, key: string): boolean {
  if (!isSelectionModifier(event)) return false;
  useLibrarySelectionStore.getState().toggle(key);
  return true;
}

export function keepOnlySelection(key: string): void {
  const { ids, clear } = useLibrarySelectionStore.getState();
  if (!ids.has(key)) clear();
}

export function RowPlace({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="mt-0.5 block truncate text-xs text-muted-foreground">{children}</span>;
}

export function BookColorMenu({
  kit,
  label,
  color,
  disabled = false,
  onPick,
}: Readonly<{ kit: MenuKit; label: string; color: string; disabled?: boolean; onPick: (hex: string) => void }>) {
  const { t } = useTranslation(["library"]);
  const colorLabels = useBookColorLabels();
  const { Item, Sub, SubTrigger, SubContent } = kit;
  return (
    <Sub>
      <SubTrigger disabled={disabled}>
        <Palette className="mr-2 size-4" /> {label}
      </SubTrigger>
      <SubContent className="w-44">
        {BOOK_COLOR_OPTIONS.map((option) => (
          <Item key={option.hex} onClick={() => onPick(option.hex)}>
            <ColorDot color={option.hex} size="md" className="mr-2" />
            {colorLabels[option.name] ?? option.name}
            {color === option.hex && <CheckBadge className="ml-auto" />}
          </Item>
        ))}
        <CustomColorItem
          kit={{ Sub, SubTrigger, SubContent }}
          color={color}
          custom={!BOOK_COLOR_OPTIONS.some((option) => option.hex === color)}
          label={t(($) => $.library.colors.custom)}
          onPick={onPick}
        />
      </SubContent>
    </Sub>
  );
}
