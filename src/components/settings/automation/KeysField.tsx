import { X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { KbdShortcut } from "@/components/ui/kbd";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { bindingOf } from "@/features/actions/key-bindings";
import { useNativeShortcutsPaused } from "@/lib/native-dock-shortcuts";
import { cn } from "@/lib/utils";
import { bindingFromEvent, bindingKey, type ShortcutBinding } from "@/store/shortcuts";

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"]);

interface KeyRules {
  /** Why the keys can't be used, or null. */
  refusal: (binding: ShortcutBinding) => string | null;
  /** What to know about keys that can be used. */
  remark: (binding: ShortcutBinding) => string | null;
}

/** Records one shortcut. `refusal` and `remark` decide which keys it takes and what it says about them. */
export function KeysField({
  id,
  value,
  onChange,
  refusal,
  remark,
  testId,
}: Readonly<{ id: string; value: string; onChange: (keys: string) => void; testId: string } & KeyRules>) {
  const { t } = useTranslation(["automation"]);
  const [recording, setRecording] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const fieldRef = useInitialFocus<HTMLButtonElement>(recording);
  // For keys that something else got after they were set here.
  const said = useMemo(() => {
    const binding = value ? bindingOf(value) : null;
    return binding ? (refusal(binding) ?? remark(binding)) : null;
  }, [refusal, remark, value]);
  useNativeShortcutsPaused(recording);
  const take = (binding: ShortcutBinding) => {
    const reason = refusal(binding);
    setRefused(reason);
    if (reason !== null) return;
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
          data-testid={testId}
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
          <TooltipIconButton
            type="button"
            label={t(($) => $.automation.keys.remove)}
            tone="muted"
            className="size-9"
            onClick={() => {
              setRefused(null);
              onChange("");
            }}
          >
            <X />
          </TooltipIconButton>
        ) : null}
      </div>
      {refused ?? said ? (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
          {refused ?? said}
        </p>
      ) : null}
    </div>
  );
}
