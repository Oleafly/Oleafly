import { useMemo, useState } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { CheckCircle2, ChevronDown, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { SEARCH_INPUT } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { modelCapabilityChips } from "@/lib/ai-model-state";
import type { ModelMetadata, ModelTrust } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export type ModelSelectorModel = {
  id: string;
  name: string;
  trust?: ModelTrust;
  blockedReason?: string;
  metadata?: ModelMetadata;
};

export type ModelSelectorGroup = {
  id: string;
  name: string;
  models: ModelSelectorModel[];
};

const TRUST_CLASS: Record<ModelTrust, string> = {
  verified:
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  untested: "border-border bg-muted text-muted-foreground",
  blocked: "border-destructive/30 bg-destructive/10 text-destructive",
};

export function ModelTrustBadge({
  trust,
  reason,
  className,
  focusable = false,
}: Readonly<{
  trust: ModelTrust | undefined;
  reason?: string;
  className?: string;
  focusable?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const trustLabel: Record<ModelTrust, string> = {
    verified: t(($) => $.ai.models.trust.verified),
    untested: t(($) => $.ai.models.trust.untested),
    blocked: t(($) => $.ai.models.trust.blocked),
  };
  const trustTitle: Record<ModelTrust, string> = {
    verified: t(($) => $.ai.models.trustTitle.verified),
    untested: t(($) => $.ai.models.trustTitle.untested),
    blocked: t(($) => $.ai.models.trustTitle.blocked),
  };
  if (!trust) return null;
  const reachable = focusable && trust === "blocked";
  const shell = cn(
    "inline-flex shrink-0 items-center rounded-full border px-1.5 py-px text-[0.625rem] font-medium leading-none",
    reachable && "focus-visible:border-focus",
    TRUST_CLASS[trust],
    className,
  );
  const content = (
    <>
      {trustLabel[trust]}
      {trust === "blocked" && reason ? <span className="sr-only">{`. ${reason}`}</span> : null}
    </>
  );
  const badge = reachable ? (
    <button
      type="button"
      data-testid={`ai-model-trust-${trust}`}
      data-trust={trust}
      className={shell}
    >
      {content}
    </button>
  ) : (
    <span data-testid={`ai-model-trust-${trust}`} data-trust={trust} className={shell}>
      {content}
    </span>
  );
  const label = trust === "blocked" && reason ? reason : trustTitle[trust];
  return (
    <Tooltip label={label} side="top" className="inline-flex shrink-0">
      {badge}
    </Tooltip>
  );
}

export function ModelCapabilityChips({
  metadata,
  className,
}: Readonly<{
  metadata: ModelMetadata | undefined;
  className?: string;
}>) {
  const chips = modelCapabilityChips(metadata);
  if (chips.length === 0) return null;
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-1", className)}>
      {chips.map((chip) => (
        <span
          key={chip.id}
          data-testid={`ai-model-chip-${chip.id}`}
          title={chip.title}
          className={cn(
            "inline-flex shrink-0 items-center rounded px-1 py-px text-[0.625rem] leading-none",
            chip.id === "deprecated"
              ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
              : "bg-muted text-muted-foreground",
          )}
        >
          <span aria-hidden="true">{chip.label}</span>
          <span className="sr-only">{chip.title}</span>
        </span>
      ))}
    </span>
  );
}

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
  const [query, setQuery] = useState("");
  const listRef = useScrollTopOnChange(query);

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

  const visibleGroups = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    if (!search) return groups;

    return groups
      .map((group) => ({
        ...group,
        models: group.models.filter((model) =>
          `${group.name} ${model.name} ${model.id}`
            .toLocaleLowerCase()
            .includes(search),
        ),
      }))
      .filter((group) => group.models.length > 0);
  }, [groups, query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
    >
      <Tooltip
        label={t(($) => $.ai.models.triggerTooltip, {
          model: selectedModel?.name || modelId || t(($) => $.ai.models.placeholder),
        })}
        className="min-w-0"
      >
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            role="combobox"
            aria-label={t(($) => $.ai.models.ariaLabel)}
            aria-haspopup="listbox"
            aria-expanded={open}
            disabled={disabled}
            className={cn(
              "ai-model-selector-trigger flex h-9 w-full cursor-pointer items-center justify-between whitespace-nowrap rounded-md border border-input bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-ring",
              compact
                ? "h-6 max-w-44 border-0 bg-transparent px-1.5 py-0 text-[0.625rem] leading-none text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
                : "w-48",
              open && "bg-accent text-foreground",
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
          align={compact ? "end" : "start"}
          sideOffset={4}
          collisionPadding={12}
          className={cn(
            "z-[80] w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
            contentClassName,
          )}
        >
          <Command
            label={t(($) => $.ai.models.searchLabel)}
            shouldFilter={false}
            defaultValue={selectedModel ? JSON.stringify([providerId, selectedModel.id]) : undefined}
            className="bg-transparent"
          >
            <div className="flex h-10 items-center gap-2 border-b px-3">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <Command.Input
                value={query}
                onValueChange={setQuery}
                autoFocus
                {...SEARCH_INPUT}
                placeholder={t(($) => $.ai.models.searchPlaceholder)}
                className="min-w-0 flex-1 bg-transparent text-xs placeholder:text-muted-foreground placeholder-shown:text-ellipsis"
              />
            </div>

            <Command.List ref={listRef} className="max-h-[min(50vh,20rem)] overflow-y-auto p-1.5">
              {visibleGroups.length === 0 && (
                <div className="px-4 py-8 text-center">
                  <p className="text-xs font-medium">{t(($) => $.ai.models.emptyTitle)}</p>
                  <p className="mt-1 text-[0.6875rem] text-muted-foreground">
                    {t(($) => $.ai.models.emptyHint)}
                  </p>
                </div>
              )}

              {visibleGroups.map((group) => (
                <Command.Group
                  key={group.id}
                  heading={group.name}
                  className="px-0.5 text-[0.625rem] font-medium uppercase tracking-wide text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5"
                >
                  {group.models.map((model) => {
                    const selected =
                      group.id === providerId && model.id === modelId;
                    const blocked = model.trust === "blocked";
                    const details = Boolean(model.trust) || modelCapabilityChips(model.metadata).length > 0;
                    return (
                      <Command.Item
                        key={`${group.id}:${model.id}`}
                        value={JSON.stringify([group.id, model.id])}
                        disabled={blocked}
                        data-testid={`ai-model-option-${group.id}-${model.id}`}
                        onSelect={() => {
                          if (blocked) return;
                          onChange(group.id, model.id);
                          close();
                        }}
                        className={cn(
                          "relative flex w-full items-start gap-2 rounded-sm px-2 py-2 pr-8 text-xs font-normal normal-case tracking-normal text-foreground data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground",
                          blocked && "cursor-not-allowed opacity-60",
                        )}
                      >
                        <span className="mt-px shrink-0">
                          <ProviderLogo providerId={group.id} size={14} />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-1">
                          <span className="min-w-0 truncate">{model.name}</span>
                          {details && (
                            <span className="flex min-w-0 flex-wrap items-center gap-1">
                              <ModelTrustBadge trust={model.trust} reason={model.blockedReason} />
                              <ModelCapabilityChips metadata={model.metadata} />
                            </span>
                          )}
                        </span>
                        {selected && (
                          <CheckCircle2 className="absolute right-2 top-2 size-4 text-emerald-500" />
                        )}
                      </Command.Item>
                    );
                  })}
                </Command.Group>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
