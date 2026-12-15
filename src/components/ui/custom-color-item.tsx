import { CheckBadge } from "@/components/ui/check-badge";
import { CustomSwatch } from "@/components/ui/color-picker";
import { ColorPickerPanel } from "@/components/ui/color-picker-panel";
import type { ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { useSettledValue } from "@/hooks/use-settled-value";

export interface ColorSubmenuKit {
  Sub: typeof ContextMenuSub;
  SubTrigger: typeof ContextMenuSubTrigger;
  SubContent: typeof ContextMenuSubContent;
}

export function CustomColorItem({
  kit: { Sub, SubTrigger, SubContent },
  color,
  custom,
  label,
  onPick,
}: Readonly<{
  kit: ColorSubmenuKit;
  color: string;
  custom: boolean;
  label: string;
  onPick: (hex: string) => void;
}>) {
  const [picking, pick] = useSettledValue(onPick);
  return (
    <Sub>
      <SubTrigger aria-label={label} data-testid="custom-color-item">
        <CustomSwatch value={picking ?? (custom ? color : "")} className="mr-2" />
        {label}
        {custom && <CheckBadge className="ml-auto" />}
      </SubTrigger>
      <SubContent className="w-auto p-2">
        <ColorPickerPanel value={picking ?? color} onChange={pick} />
      </SubContent>
    </Sub>
  );
}
