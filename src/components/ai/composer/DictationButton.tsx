import { Mic } from "lucide-react";
import {
  COMPOSER_CONTROL,
  COMPOSER_ICON,
  COMPOSER_ICON_CONTROL,
  COMPOSER_ICON_WIDTH,
  composerControlWidth,
} from "@/components/ai/model-picker/composer-control";
import { Tooltip } from "@/components/ui/tooltip";
import { type ToolbarControl, ToolbarMenuItem } from "@/components/ui/toolbar-overflow";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

export const DICTATION_FOLD = 5;

interface DictationButtonProps {
  readonly label: string;
  readonly keys: string;
  readonly iconOnly?: boolean;
  readonly onStart: () => void;
}

export function DictationButton({ label, keys, iconOnly = false, onStart }: DictationButtonProps) {
  return (
    <Tooltip label={label} keys={keys} side="top" className="ml-auto shrink-0">
      <button
        type="button"
        aria-label={iconOnly ? label : undefined}
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        data-testid="composer-dictate"
        onClick={onStart}
        className={cn(COMPOSER_CONTROL, iconOnly && COMPOSER_ICON_CONTROL)}
      >
        <Mic aria-hidden className={COMPOSER_ICON} />
        {!iconOnly && <span>{label}</span>}
      </button>
    </Tooltip>
  );
}

export function dictationControl({ label, keys, onStart }: Omit<DictationButtonProps, "iconOnly">): ToolbarControl {
  return {
    id: "dictation",
    width: composerControlWidth({ label, icon: true, chevron: false }),
    foldOrder: DICTATION_FOLD,
    render: () => <DictationButton label={label} keys={keys} onStart={onStart} />,
    collapsed: {
      width: COMPOSER_ICON_WIDTH,
      render: () => <DictationButton label={label} keys={keys} onStart={onStart} iconOnly />,
    },
    renderMenu: () => (
      <ToolbarMenuItem key="dictation" icon={Mic} label={label} keys={keys} onSelect={onStart} />
    ),
  };
}
