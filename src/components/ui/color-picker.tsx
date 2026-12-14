import { ColorPickerPanel } from "@/components/ui/color-picker-panel";
import { SWATCH_EDGE } from "@/components/ui/color-swatch";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const RAINBOW =
  "bg-[radial-gradient(circle,#fff_0%,rgb(255_255_255/0)_70%),conic-gradient(from_90deg,#f00,#f0f,#00f,#0ff,#0f0,#ff0,#f00)]";

export function CustomSwatch({ value, className }: Readonly<{ value: string; className?: string }>) {
  return (
    <span
      aria-hidden
      className={cn("block size-4 shrink-0 rounded-full", SWATCH_EDGE, !value && RAINBOW, className)}
      style={value ? { backgroundColor: value } : undefined}
    />
  );
}

export function ColorPicker({
  value,
  onChange,
  ariaLabel,
  disabled = false,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  disabled?: boolean;
}>) {
  return (
    <Popover
      ariaLabel={ariaLabel}
      contentAriaLabel={ariaLabel}
      disabled={disabled}
      closeOnClick={false}
      triggerClassName="size-6 shrink-0 rounded-full p-0 disabled:opacity-40"
      trigger={<CustomSwatch value={value} />}
    >
      <ColorPickerPanel value={value} onChange={onChange} />
    </Popover>
  );
}
