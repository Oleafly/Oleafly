import type { ReactNode } from "react";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SWITCH_THUMB, SWITCH_TRACK } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

export function SettingsSwitchIndicator({ checked }: Readonly<{ checked: boolean }>) {
  const state = checked ? "checked" : "unchecked";
  return (
    <span aria-hidden data-state={state} className={cn("relative", SWITCH_TRACK)}>
      <span data-state={state} className={SWITCH_THUMB} />
    </span>
  );
}

export function SettingsToggleRow({
  label,
  description,
  checked,
  onChange,
  ariaLabel,
  testId,
  adornment,
  icon,
  details,
  disabled = false,
}: Readonly<{
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  ariaLabel?: string;
  testId?: string;
  adornment?: ReactNode;
  icon?: ReactNode;
  details?: ReactNode;
  disabled?: boolean;
}>) {
  return (
    <SettingsRow
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      aria-label={ariaLabel ?? label}
      tabIndex={disabled ? -1 : 0}
      testId={testId}
      onClick={disabled ? undefined : () => onChange(!checked)}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!event.repeat) onChange(!checked);
        }
      }}
      className={cn(
        "transition-colors",
        disabled
          ? "cursor-not-allowed opacity-60"
          : "cursor-pointer hover:bg-accent focus-visible:border-focus focus-visible:bg-focus focus-visible:text-focus-foreground",
      )}
      label={label}
      description={description}
      adornment={adornment}
      icon={icon}
      details={details}
      control={<SettingsSwitchIndicator checked={checked} />}
    />
  );
}
