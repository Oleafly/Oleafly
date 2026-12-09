import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import { memo, type ReactElement, type ReactNode, Suspense, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  AssistantModelPickerProps,
  ModelPickerModel,
  PickerEntry,
  PickerSource,
  PickerStatus,
} from "@/components/ai/assistant-contracts";
import { isImeEnter } from "@/components/ai/composer/ime";
import { POPOVER_GLASS } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { TONES } from "@/components/ui/tones";
import { Tooltip } from "@/components/ui/tooltip";
import { isUnavailableModel } from "@/lib/ai-model-groups";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { COMPOSER_CHEVRON, COMPOSER_CONTROL, MODEL_POPUP_SIZE, usePromptFocusReturn } from "./composer-control";
import { UnavailableBadge } from "./model-badges";

const ModelPickerPopup = lazy(() => import("./ModelPickerPopup"), { warm: true });
const PickerTooltip = lazy(() => import("./PickerTooltip"), { warm: true });

export function preloadModelPicker(): Promise<unknown> {
  return Promise.all([ModelPickerPopup.preload(), PickerTooltip.preload()]);
}

const STATUS_DOT: Record<PickerStatus["tone"], string> = {
  ready: TONES.emerald.dot,
  busy: "bg-primary motion-safe:animate-pulse forced-colors:animate-none",
  attention: TONES.amber.dot,
  error: "bg-destructive",
  idle: "bg-muted-foreground",
};

interface SelectedEntry {
  readonly source: PickerSource;
  readonly entry: PickerEntry;
}

function selectedPickerEntry(model: ModelPickerModel): SelectedEntry | null {
  for (const source of model.sources) {
    const entry = source.entries.find((candidate) => candidate.id === model.selectedEntryId);
    if (entry) return { source, entry };
  }
  return null;
}

function selectedUnavailable(model: ModelPickerModel, selected: SelectedEntry | null): boolean {
  if (!selected || model.selectedModelId === null) return false;
  const groups = selected.source.groupsFor(selected.entry.id);
  if (groups === "after-start") return false;
  return groups.some((group) =>
    group.models.some((picked) => picked.id === model.selectedModelId && isUnavailableModel(picked)),
  );
}

function TooltipBody({ model, unavailable }: Readonly<{ model: ModelPickerModel; unavailable: boolean }>) {
  return (
    <Suspense fallback={<span className="block">{model.selectedLabel}</span>}>
      <PickerTooltip model={model} unavailable={unavailable} />
    </Suspense>
  );
}

function PopupFallback() {
  return (
    <div aria-busy="true" className={cn("grid place-items-center", MODEL_POPUP_SIZE)}>
      <Spinner size="sm" className="text-muted-foreground" />
    </div>
  );
}

function AssistantModelPickerView({ model, open, onOpenChange, dataTour }: AssistantModelPickerProps): ReactElement {
  const { t } = useTranslation(["common", "ai"]);
  const [ownOpen, setOwnOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusReturn = usePromptFocusReturn(trigger);
  const statusId = useId();
  const disabled = model.disabled === true;
  const wanted = open ?? ownOpen;
  const shown = wanted && !disabled;
  useEffect(() => {
    if (!disabled || !wanted) return;
    if (open === undefined) setOwnOpen(false);
    onOpenChange?.(false);
  }, [disabled, wanted, open, onOpenChange]);
  const change = (next: boolean) => {
    if (next && disabled) return;
    if (next) focusReturn.arm();
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  const selected = selectedPickerEntry(model);
  const unavailable = selectedUnavailable(model, selected);
  const logo: ReactNode = selected?.entry.logo(16) ?? null;
  const describedBy = [model.status ? statusId : null, unavailable ? `${statusId}-unavailable` : null]
    .filter((id): id is string => id !== null)
    .join(" ");
  const preload = () => {
    void preloadModelPicker();
  };
  return (
    <span data-tour={dataTour} className="inline-flex min-w-0 max-w-full">
      <PopoverPrimitive.Root open={shown} onOpenChange={change}>
        <Tooltip
          label={<TooltipBody model={model} unavailable={unavailable} />}
          side="top"
          suppressed={shown}
          className="min-w-0 max-w-full"
        >
          <PopoverPrimitive.Trigger asChild>
            <button
              ref={trigger}
              type="button"
              role="combobox"
              aria-label={t(($) => $.ai.models.ariaLabel)}
              aria-expanded={shown}
              aria-disabled={disabled || undefined}
              aria-describedby={describedBy || undefined}
              data-testid="assistant-model-picker"
              data-runtime={model.runtime}
              data-acp-status={model.runtime === "acp" ? model.status?.tone : undefined}
              onPointerEnter={preload}
              onFocus={preload}
              className={cn(COMPOSER_CONTROL, "min-w-13 max-w-full shrink")}
            >
              {logo !== null && (
                <span className="relative flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">
                  {logo}
                  {model.status && (
                    <span
                      aria-hidden
                      data-tone={model.status.tone}
                      data-testid="assistant-model-status"
                      className={cn(
                        "absolute -bottom-0.5 -right-0.5 size-1.5 rounded-full border border-background",
                        STATUS_DOT[model.status.tone],
                      )}
                    />
                  )}
                </span>
              )}
              <span className="min-w-0 max-w-56 truncate">{model.selectedLabel}</span>
              {unavailable && <UnavailableBadge testId="assistant-model-unavailable" />}
              <ChevronDown aria-hidden className={COMPOSER_CHEVRON} />
            </button>
          </PopoverPrimitive.Trigger>
        </Tooltip>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            side="top"
            align="start"
            sideOffset={4}
            collisionPadding={12}
            aria-label={t(($) => $.ai.models.ariaLabel)}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              if (isImeEnter(event)) event.preventDefault();
            }}
            onInteractOutside={focusReturn.onInteractOutside}
            onCloseAutoFocus={focusReturn.onCloseAutoFocus}
            data-glass=""
            className={cn(
              "z-[80] rounded-lg border text-popover-foreground data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
              POPOVER_GLASS,
            )}
          >
            <Suspense fallback={<PopupFallback />}>
              <ModelPickerPopup model={model} onClose={() => change(false)} />
            </Suspense>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      {model.status && (
        <span id={statusId} className="sr-only">
          {model.status.label}
        </span>
      )}
      {unavailable && (
        <span id={`${statusId}-unavailable`} className="sr-only">
          {t(($) => $.ai.models.unavailableNote)}
        </span>
      )}
    </span>
  );
}

export const AssistantModelPicker = memo(AssistantModelPickerView);
