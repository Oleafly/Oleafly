import { X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { KbdShortcut } from "@/components/ui/kbd";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { actionWithKeys, appKeyOwner, bindingOf } from "@/features/actions/key-bindings";
import { useNativeShortcutsPaused } from "@/lib/native-dock-shortcuts";
import { cn } from "@/lib/utils";
import { bindingFromEvent, bindingKey, type ShortcutBinding } from "@/store/shortcuts";

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"]);

function ownerText(owner: string, t: ReturnType<typeof useTranslation<["automation", "settings"]>>["t"]): string {
  return owner ? t(($) => $.settings.shortcuts.error.conflict, { action: owner }) : t(($) => $.automation.keys.reserved);
}

/** For keys that another action has too, or that the app got after they were set here. */
function useClash(value: string, self: string): string | null {
  const { t } = useTranslation(["automation", "settings"]);
  return useMemo(() => {
    const binding = value ? bindingOf(value) : null;
    if (!binding) return null;
    const owner = appKeyOwner(binding);
    if (owner !== null) return ownerText(owner, t);
    const action = actionWithKeys(binding, self);
    return action ? t(($) => $.automation.keys.usedByAction, { name: action.name }) : null;
  }, [self, t, value]);
}

export function ActionKeysField({ id, value, self, onChange }: Readonly<{ id: string; value: string; self: string; onChange: (keys: string) => void }>) {
  const { t } = useTranslation(["automation", "settings"]);
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const fieldRef = useInitialFocus<HTMLButtonElement>(recording);
  const clash = useClash(value, self);
  useNativeShortcutsPaused(recording);
  const take = (binding: ShortcutBinding) => {
    const owner = appKeyOwner(binding);
    if (owner !== null) {
      setRefused(ownerText(owner, t));
      return;
    }
    setRefused(null);
    setRecording(false);
    onChange(bindingKey(binding));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    if (event.key === "Tab") {
      setRecording(false);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (MODIFIER_KEYS.has(event.key)) return;
    if (event.key === "Escape") {
      setRecording(false);
      setRefused(null);
      return;
    }
    const binding = bindingFromEvent(event.nativeEvent);
    if (binding) take(binding);
    else setRefused(t(($) => $.automation.keys.needsModifier));
  };
  return (
    <div className="space-y-1.5">
      <div className="flex h-9 items-center gap-1">
        <button
          ref={fieldRef}
          id={id}
          type="button"
          data-testid="action-keys"
          data-modal-escape-inner={recording ? "" : undefined}
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={onKeyDown}
          className={cn(
            "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-sm hover:bg-accent focus-visible:border-primary",
            recording && "border-primary bg-primary/5",
          )}
        >
          {recording ? (
            <span className="text-primary">{t(($) => $.automation.keys.press)}</span>
          ) : value ? (
            <KbdShortcut keys={value} />
          ) : (
            <span className="text-muted-foreground">{t(($) => $.automation.keys.set)}</span>
          )}
        </button>
        {value ? (
          <TooltipIconButton type="button" label={t(($) => $.automation.keys.remove)} tone="muted" className="size-9" onClick={() => onChange("")}>
            <X />
          </TooltipIconButton>
        ) : null}
      </div>
      {refused ?? clash ? (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
          {refused ?? clash}
        </p>
      ) : null}
    </div>
  );
}
