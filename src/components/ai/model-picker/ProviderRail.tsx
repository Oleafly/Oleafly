import { CircleAlert, CirclePlus, Star } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { ContractAction, ModelPickerModel, PickerEntry, PickerSource } from "@/components/ai/assistant-contracts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { PickerT } from "./composer-control";

const BAR_HEIGHT = 20;
const PLACEHOLDERS = 3;

export const FAVORITES_RAIL_KEY = "favorites";

export type RailItem =
  | { readonly kind: "favorites"; readonly key: string }
  | { readonly kind: "entry"; readonly key: string; readonly source: PickerSource; readonly entry: PickerEntry }
  | { readonly kind: "error"; readonly key: string; readonly source: PickerSource; readonly retry?: ContractAction }
  | { readonly kind: "setup"; readonly key: string; readonly source: PickerSource }
  | { readonly kind: "loading"; readonly key: string; readonly source: PickerSource };

type SourceItem = Exclude<RailItem, { kind: "favorites" }>;

export const FAVORITES_ITEM: RailItem = { kind: "favorites", key: FAVORITES_RAIL_KEY };

export function railKey(sourceId: string, entryId: string): string {
  return JSON.stringify([sourceId, entryId]);
}

function sourceItems(source: PickerSource): SourceItem[] {
  if (source.state === "error") {
    return [{ kind: "error", key: railKey(source.id, "error"), source, retry: source.retry }];
  }
  if (source.entries.length > 0) {
    return source.entries.map((entry) => ({ kind: "entry", key: railKey(source.id, entry.id), source, entry }));
  }
  if (source.state === "loading") {
    return Array.from({ length: PLACEHOLDERS }, (_, index) => ({
      kind: "loading",
      key: railKey(source.id, `loading-${index}`),
      source,
    }));
  }
  return source.id === "built-in" ? [{ kind: "setup", key: railKey(source.id, "setup"), source }] : [];
}

export function railSections(sources: readonly PickerSource[]): SourceItem[][] {
  return sources.map(sourceItems).filter((section) => section.length > 0);
}

export function initialRailKey(items: readonly RailItem[], model: ModelPickerModel): string | null {
  const usable = items.filter((item): item is SourceItem => item.kind !== "loading" && item.kind !== "favorites");
  const selected = usable.find((item) => item.kind === "entry" && item.entry.id === model.selectedEntryId);
  if (selected) return selected.key;
  const runtimeSource = model.runtime === "acp" ? "acp" : "built-in";
  const own = usable.find((item) => item.source.id === runtimeSource);
  if (own) return own.key;
  if (items.some((item) => item.kind === "loading" && item.source.id === runtimeSource)) return null;
  return usable[0]?.key ?? null;
}

function entryRailName(entry: PickerEntry, t: PickerT): string {
  if (entry.readiness === "ready") return entry.name;
  if (entry.readiness === "setup") return t(($) => $.ai.models.railNotReady, { name: entry.name });
  return t(($) => $.ai.models.railUnavailable, { name: entry.name });
}

function RailButton({
  item,
  active,
  tabbable,
  register,
  onActivate,
}: Readonly<{
  item: Exclude<RailItem, { kind: "loading" }>;
  active: boolean;
  tabbable: boolean;
  register: (key: string, element: HTMLButtonElement | null) => void;
  onActivate: (key: string) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const reasonId = useId();
  let name: string;
  let icon: ReactNode;
  let reason: string | undefined;
  let testId: string;
  if (item.kind === "favorites") {
    name = t(($) => $.ai.models.favorites);
    icon = <Star aria-hidden className="fill-current" />;
    testId = "ai-model-rail-favorites";
  } else if (item.kind === "entry") {
    const { entry } = item;
    name = entryRailName(entry, t);
    icon = entry.logo(20);
    reason = entry.readiness === "ready" ? undefined : entry.reason;
    testId = entry.testId ?? `ai-model-rail-${entry.id}`;
  } else if (item.kind === "error") {
    name = t(($) => $.ai.models.agentsFailed);
    icon = <CircleAlert aria-hidden className="text-destructive" />;
    testId = "ai-model-rail-error";
  } else {
    name = t(($) => $.ai.models.setUpProvider);
    icon = <CirclePlus aria-hidden className="text-muted-foreground" />;
    testId = "ai-model-rail-setup";
  }
  const unreachable = item.kind === "entry" && item.entry.readiness === "unavailable";
  return (
    <>
      <Tooltip
        side="left"
        relative={false}
        label={
          reason ? (
            <>
              <span className="block">{name}</span>
              <span className="block font-normal">{reason}</span>
            </>
          ) : (
            name
          )
        }
      >
        <Button
          ref={(element) => register(item.key, element)}
          type="button"
          variant="ghost"
          aria-label={name}
          aria-pressed={active}
          aria-disabled={unreachable || undefined}
          aria-describedby={reason ? reasonId : undefined}
          tabIndex={tabbable ? 0 : -1}
          data-rail-key={item.key}
          data-readiness={item.kind === "entry" ? item.entry.readiness : undefined}
          data-testid={testId}
          onClick={() => onActivate(item.key)}
          className={cn("size-9 shrink-0 rounded-md p-0 [&_svg]:size-5", unreachable && "hover:bg-transparent")}
        >
          <span className={cn("flex items-center justify-center", unreachable && "opacity-50")}>{icon}</span>
        </Button>
      </Tooltip>
      {reason && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  );
}

function nextKey(keys: readonly string[], from: string | null, key: string): string | null {
  if (keys.length === 0) return null;
  const index = from === null ? -1 : keys.indexOf(from);
  if (key === "Home") return keys[0];
  if (key === "End") return keys[keys.length - 1];
  if (key === "ArrowDown") return keys[index === -1 ? 0 : Math.min(keys.length - 1, index + 1)];
  if (key === "ArrowUp") return keys[index === -1 ? keys.length - 1 : Math.max(0, index - 1)];
  return null;
}

export function ProviderRail({
  sections,
  active,
  label,
  onActivate,
  onEnterList,
  railRef,
}: Readonly<{
  sections: readonly (readonly RailItem[])[];
  active: string | null;
  label: string;
  onActivate: (key: string) => void;
  onEnterList: () => void;
  railRef?: Ref<HTMLDivElement>;
}>) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [bar, setBar] = useState<number | null>(null);
  const keys = sections.flat().flatMap((item) => (item.kind === "loading" ? [] : [item.key]));
  const tabKey = active !== null && keys.includes(active) ? active : (keys[0] ?? null);
  const register = useCallback((key: string, element: HTMLButtonElement | null) => {
    if (element) buttons.current.set(key, element);
    else buttons.current.delete(key);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change in the sections moves the active button, so the bar is measured again
  useLayoutEffect(() => {
    const element = active === null ? null : buttons.current.get(active);
    setBar(element ? element.offsetTop + (element.offsetHeight - BAR_HEIGHT) / 2 : null);
  }, [active, sections]);
  const pick = (key: string) => {
    onActivate(key);
    onEnterList();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowRight" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      onEnterList();
      return;
    }
    const from = (event.target as HTMLElement).closest<HTMLElement>("[data-rail-key]")?.dataset.railKey ?? null;
    const next = nextKey(keys, from, event.key);
    if (next === null || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    onActivate(next);
    buttons.current.get(next)?.focus();
  };
  return (
    <div
      ref={railRef}
      role="toolbar"
      aria-orientation="vertical"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="no-scrollbar relative flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain bg-muted/30 p-1"
    >
      {sections.map((section, index) => (
        <Fragment key={section[0].key}>
          {index > 0 && <hr aria-orientation="horizontal" className="h-px w-9 shrink-0 border-0 bg-border/70" />}
          {section.map((item) =>
            item.kind === "loading" ? (
              <span key={item.key} data-testid="ai-model-rail-placeholder" className="flex size-9 shrink-0 p-1.5">
                <Skeleton className="size-full rounded-md" />
              </span>
            ) : (
              <RailButton
                key={item.key}
                item={item}
                active={item.key === active}
                tabbable={item.key === tabKey}
                register={register}
                onActivate={pick}
              />
            ),
          )}
        </Fragment>
      ))}
      {bar !== null && (
        <span
          aria-hidden
          data-testid="ai-model-rail-bar"
          style={{ top: bar }}
          className="pointer-events-none absolute right-1 h-5 w-[3px] rounded-full bg-primary motion-safe:transition-[top] motion-safe:duration-200 motion-safe:ease-out"
        />
      )}
    </div>
  );
}
