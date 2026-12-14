import { Suspense, useMemo, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { lazy } from "@/lib/preloadable";
import type { ModelMetadata, ModelTrust } from "@/lib/tauri";
import { cn, FROSTED } from "@/lib/utils";

export { ModelCapabilityChips, ModelTrustBadge } from "@/components/ai/model-picker/model-badges";

const ModelSearchList = lazy(
  () => import("@/components/ai/model-picker/ModelList").then((module) => ({ default: module.ModelSearchList })),
  { warm: true },
);

function preloadList() {
  void ModelSearchList.preload();
}

export type ModelSelectorModel = {
  id: string;
  name: string;
  trust?: ModelTrust;
  blockedReason?: string;
  metadata?: ModelMetadata;
  unavailable?: boolean;
};

export type ModelSelectorGroup = {
  id: string;
  name: string;
  models: ModelSelectorModel[];
};

export function ModelSelector({
  providerId,
  modelId,
  groups,
  onChange,
  disabled,
  compact,
  className,
  contentClassName,
  open: controlledOpen,
  onOpenChange,
}: Readonly<{
  providerId: string;
  modelId: string;
  groups: ModelSelectorGroup[];
  onChange: (providerId: string, modelId: string) => void;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  contentClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;

  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const selectedModel = useMemo(
    () =>
      groups
        .find((group) => group.id === providerId)
        ?.models.find((model) => model.id === modelId),
    [groups, modelId, providerId],
  );

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <Tooltip
        label={t(($) => $.ai.models.triggerTooltip, {
          model: selectedModel?.name || modelId || t(($) => $.ai.models.placeholder),
        })}
        className={cn("min-w-0", !compact && "w-full")}
      >
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            role="combobox"
            aria-label={t(($) => $.ai.models.ariaLabel)}
            aria-haspopup="listbox"
            aria-expanded={open}
            disabled={disabled}
            onPointerEnter={preloadList}
            onFocus={preloadList}
            className={cn(
              "ai-model-selector-trigger flex h-9 w-full cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-md border border-input bg-field px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-focus focus-visible:bg-accent/40",
              compact
                ? "h-6 max-w-44 border-0 bg-transparent px-1.5 py-0 text-xs leading-none text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
                : "w-48",
              compact && open && "bg-accent text-foreground",
              className,
            )}
          >
            <span className="flex h-full min-w-0 items-center gap-1.5 leading-none">
              {providerId && (
                <span className="flex size-4 shrink-0 items-center justify-center [&>svg]:block">
                  <ProviderLogo providerId={providerId} size={compact ? 14 : 16} />
                </span>
              )}
              <span className="ai-model-selector-value truncate leading-none">
                {selectedModel?.name || modelId || t(($) => $.ai.models.placeholder)}
              </span>
            </span>
            <ChevronDown className="ai-model-selector-chevron size-4 shrink-0 self-center opacity-50" />
          </button>
        </PopoverPrimitive.Trigger>
      </Tooltip>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          data-glass=""
          align={compact ? "end" : "start"}
          sideOffset={4}
          collisionPadding={12}
          className={cn(
            "z-[80] overflow-hidden rounded-md border text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
            compact
              ? "w-[min(20rem,calc(100vw-1.5rem))]"
              : "w-[var(--radix-popover-trigger-width)] min-w-[min(20rem,calc(100vw-1.5rem))]",
            FROSTED,
            contentClassName,
          )}
        >
          <Suspense
            fallback={
              <div aria-busy="true" className="grid h-24 place-items-center">
                <Spinner size="sm" className="text-muted-foreground" />
              </div>
            }
          >
            <ModelSearchList
              groups={groups}
              current={providerId ? { groupId: providerId, modelId } : null}
              onPick={(pick) => {
                onChange(pick.groupId, pick.modelId);
                setOpen(false);
              }}
            />
          </Suspense>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
