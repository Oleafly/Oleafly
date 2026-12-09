import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Chip } from "@/components/ui/chip";

export function ComposerChip({
  icon,
  label,
  removeLabel,
  onRemove,
  testId,
  kind,
}: Readonly<{
  icon: ReactNode;
  label: string;
  removeLabel: string;
  onRemove?: () => void;
  testId: string;
  kind?: string;
}>) {
  return (
    <Chip
      data-testid={testId}
      data-context-kind={kind}
      aria-label={onRemove ? removeLabel : undefined}
      disabled={!onRemove}
      onClick={onRemove}
      className="rounded-md border-transparent bg-surface-sunken px-1.5 py-0.5 font-normal hover:border-transparent hover:bg-accent"
    >
      {icon}
      <span className="max-w-[14rem] truncate">{label}</span>
      {onRemove && <X />}
    </Chip>
  );
}
