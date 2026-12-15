import { useTranslation } from "react-i18next";
import { TickSlider } from "@/components/ui/tick-slider";

export interface FontSizeControlProps {
  value: number;
  onChange: (size: number) => void;
  presets: readonly number[];
  range: Readonly<{ min: number; max: number; step: number }>;
  clamp: (value: number) => number;
  ariaLabel: string;
  testId: string;
  disabled?: boolean;
}

export type FontSizeAutomatic = Readonly<{ label: string; description: string; value: number; size: number }>;

export function FontSizeControl({
  value,
  onChange,
  presets,
  range,
  clamp,
  ariaLabel,
  testId,
  disabled = false,
}: Readonly<FontSizeControlProps>) {
  const { t } = useTranslation(["settings"]);
  const min = Math.max(range.min, Math.min(presets[0] ?? range.min, value));
  const max = Math.min(range.max, Math.max(presets.at(-1) ?? range.max, value));
  return (
    <TickSlider
      label={ariaLabel}
      testId={testId}
      min={min}
      max={max}
      step={0.5}
      tickEvery={1}
      labelEvery={Math.max(1, Math.ceil((max - min) / 6))}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(clamp(next))}
      format={(option) => t(($) => $.settings.appearance.fontSizeOption, { size: option })}
    />
  );
}
