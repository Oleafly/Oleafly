import { ChevronRight, Search, Star } from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckBadge } from "@/components/ui/check-badge";
import { DELEGATED_TOOLTIP_ATTRIBUTE, useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { SEARCH_INPUT } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Listbox, ListboxHeading, ListboxOption } from "@/components/ui/listbox";
import { TONES } from "@/components/ui/tones";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { modelCapabilityChips, modelMatchesQuery } from "@/lib/ai-model-state";
import { ariaKeyShortcuts, keyText } from "@/lib/keyboard";
import type { ModelMetadata, ModelTrust } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { ModelCapabilityChips, ModelTrustBadge, UnavailableBadge } from "./model-badges";

const JUMP_SLOTS = 9;
const PICKER_ROW = "h-[2.875rem]";
const ROW_REM = 2.875;
const ROW_GAP_REM = 0.125;
const LIST_PADDING_REM = 0.75;
const HEADING_REM = 2;

export const PICKER_LIST = "space-y-0.5 px-1.5 py-1.5";

export function pickerListRem(rows: number, headings = 0): number {
  const items = rows + headings;
  if (items === 0) return 0;
  return LIST_PADDING_REM + rows * ROW_REM + headings * HEADING_REM + (items - 1) * ROW_GAP_REM;
}

export interface ModelListItem {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly trust?: ModelTrust;
  readonly blockedReason?: string;
  readonly metadata?: ModelMetadata;
  readonly testId?: string;
  readonly favorite?: boolean;
  readonly fresh?: boolean;
  readonly unavailable?: boolean;
}

interface ModelListFold {
  readonly open: boolean;
  readonly label: string;
  readonly detail: string;
  readonly testId?: string;
}

export interface ModelListGroup {
  readonly id: string;
  readonly heading?: string;
  readonly logo?: ReactNode;
  readonly subtitle?: string;
  readonly fold?: ModelListFold;
  readonly models: readonly ModelListItem[];
}

export interface ModelListPick {
  readonly groupId: string;
  readonly modelId: string;
}

interface ModelListRow extends ModelListPick {
  readonly key: string;
  readonly fold: boolean;
  readonly blocked: boolean;
}

function rowKey(groupId: string, modelId: string): string {
  return JSON.stringify([groupId, modelId]);
}

function foldKey(groupId: string): string {
  return JSON.stringify([groupId]);
}

function shownModels(group: ModelListGroup): readonly ModelListItem[] {
  return group.fold && !group.fold.open ? [] : group.models;
}

export function filterModelGroups<G extends ModelListGroup>(groups: readonly G[], query: string): G[] {
  if (!query.trim()) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      models: group.models.filter((model) =>
        modelMatchesQuery(query, [group.heading, model.name, model.id, model.description]),
      ),
    }))
    .filter((group) => group.models.length > 0);
}

export interface ModelListNav {
  readonly listId: string;
  readonly rows: readonly ModelListRow[];
  readonly active: string | null;
  readonly activeId: string | undefined;
  readonly current: string | null;
  readonly slots: ReadonlyMap<string, number>;
  readonly optionId: (key: string) => string;
  readonly highlight: (key: string) => void;
  readonly choose: (key: string) => void;
  readonly slotPick: (slot: number) => ModelListPick | null;
  readonly onKeyDown: (event: KeyboardEvent) => boolean;
}

export function useModelListNav({
  groups,
  current,
  onChoose,
  onToggleFold,
  startAtTop = false,
}: Readonly<{
  groups: readonly ModelListGroup[];
  current: ModelListPick | null;
  onChoose: (pick: ModelListPick) => void;
  onToggleFold?: (groupId: string) => void;
  startAtTop?: boolean;
}>): ModelListNav {
  const listId = useId();
  const rows = useMemo<ModelListRow[]>(
    () =>
      groups.flatMap((group) => [
        ...(group.fold ? [{ key: foldKey(group.id), groupId: group.id, modelId: "", fold: true, blocked: false }] : []),
        ...shownModels(group).map((model) => ({
          key: rowKey(group.id, model.id),
          groupId: group.id,
          modelId: model.id,
          fold: false,
          blocked: model.trust === "blocked",
        })),
      ]),
    [groups],
  );
  const slots = useMemo(() => {
    const numbered = new Map<string, number>();
    for (const row of rows) {
      if (numbered.size === JUMP_SLOTS) break;
      if (!row.fold && !row.blocked) numbered.set(row.key, numbered.size + 1);
    }
    return numbered;
  }, [rows]);
  const currentKey = current ? rowKey(current.groupId, current.modelId) : null;
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(0);
  const fallback =
    (startAtTop ? undefined : rows.find((row) => row.key === currentKey)) ??
    rows.find((row) => !row.fold && !row.blocked) ??
    rows.find((row) => !row.blocked) ??
    null;
  const active = rows.some((row) => row.key === highlighted) ? highlighted : (fallback?.key ?? null);
  const positions = useMemo(() => new Map(rows.map((row, position) => [row.key, position])), [rows]);
  const index = active === null ? -1 : (positions.get(active) ?? -1);
  const optionId = useCallback((key: string) => `${listId}-${positions.get(key) ?? -1}`, [listId, positions]);
  const latest = useRef({ rows, onChoose, onToggleFold });
  useLayoutEffect(() => {
    latest.current = { rows, onChoose, onToggleFold };
  });
  const choose = useCallback((key: string) => {
    const now = latest.current;
    const row = now.rows.find((candidate) => candidate.key === key);
    if (!row || row.blocked) return;
    if (row.fold) now.onToggleFold?.(row.groupId);
    else now.onChoose({ groupId: row.groupId, modelId: row.modelId });
  }, []);
  const slotPick = (slot: number): ModelListPick | null => {
    const row = rows.find((candidate) => slots.get(candidate.key) === slot);
    return row ? { groupId: row.groupId, modelId: row.modelId } : null;
  };
  const move = (step: number) => {
    if (rows.length === 0) return;
    let next = index === -1 && step < 0 ? rows.length : index;
    for (let tries = 0; tries < rows.length; tries++) {
      next = (next + step + rows.length) % rows.length;
      if (!rows[next].blocked) break;
    }
    setHighlighted(rows[next].key);
    setRevealed((count) => count + 1);
  };
  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (isImeEnter(event)) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (event.key === "Enter" && active) {
      event.preventDefault();
      choose(active);
      return true;
    }
    return false;
  };
  const reveal = useRef({ revealed: -1, list: "" });
  useLayoutEffect(() => {
    if (!active) return;
    const id = `${listId}-${index}`;
    if (reveal.current.revealed === revealed && reveal.current.list === listId) return;
    reveal.current = { revealed, list: listId };
    document.getElementById(id)?.scrollIntoView?.({ block: "nearest" });
  }, [active, index, listId, revealed]);
  return {
    listId,
    rows,
    active,
    activeId: active ? `${listId}-${index}` : undefined,
    current: currentKey,
    slots,
    optionId,
    highlight: setHighlighted,
    choose,
    slotPick,
    onKeyDown,
  };
}

function markCutName(event: PointerEvent<HTMLDivElement>) {
  if (!(event.target instanceof Element)) return;
  const name = event.target.closest<HTMLElement>("[data-model-name]");
  if (!name) return;
  if (name.scrollWidth > name.clientWidth) name.setAttribute(DELEGATED_TOOLTIP_ATTRIBUTE, name.textContent ?? "");
  else name.removeAttribute(DELEGATED_TOOLTIP_ATTRIBUTE);
}

interface RowProps {
  readonly group: ModelListGroup;
  readonly model: ModelListItem;
  readonly nav: ModelListNav;
}

function DetailedRow({ group, model, nav }: RowProps) {
  const key = rowKey(group.id, model.id);
  const blocked = model.trust === "blocked";
  const details = Boolean(model.trust) || modelCapabilityChips(model.metadata).length > 0;
  return (
    <ListboxOption
      id={nav.optionId(key)}
      selected={key === nav.active}
      aria-disabled={blocked || undefined}
      data-testid={model.testId ?? `ai-model-option-${group.id}-${model.id}`}
      onHighlight={() => nav.highlight(key)}
      onChoose={() => nav.choose(key)}
      className={cn("items-start px-2 py-2 text-xs", blocked && "cursor-not-allowed opacity-60")}
    >
      {group.logo && <span className="mt-px flex shrink-0 [&_svg]:size-3.5">{group.logo}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span data-model-name className="min-w-0 truncate">
            {model.name}
          </span>
          {model.unavailable && (
            <>
              {" "}
              <UnavailableBadge delegated />
            </>
          )}
        </span>
        {model.description && (
          <span className="min-w-0 truncate text-[0.6875rem] text-muted-foreground">{model.description}</span>
        )}
        {details && (
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <ModelTrustBadge trust={model.trust} reason={model.blockedReason} />
            <ModelCapabilityChips metadata={model.metadata} delegated />
          </span>
        )}
      </span>
      {key === nav.current && <CheckBadge className="mt-px" />}
    </ListboxOption>
  );
}

interface PickerRowProps {
  readonly group: ModelListGroup;
  readonly model: ModelListItem;
  readonly rowKey: string;
  readonly optionId: string;
  readonly active: boolean;
  readonly current: boolean;
  readonly slot: number | undefined;
  readonly highlight: (key: string) => void;
  readonly choose: (key: string) => void;
  readonly onToggleFavorite?: (pick: ModelListPick, favorite: boolean) => void;
  readonly quietStars: boolean;
}

const PickerRow = memo(function PickerRow({
  group,
  model,
  rowKey: key,
  optionId,
  active,
  current,
  slot,
  highlight,
  choose,
  onToggleFavorite,
  quietStars,
}: PickerRowProps) {
  const { t } = useTranslation(["common", "ai"]);
  const blocked = model.trust === "blocked";
  const keys = slot === undefined ? undefined : `Mod-${slot}`;
  const hint = keys === undefined ? undefined : keyText(keys);
  const reason = blocked ? (model.blockedReason ?? t(($) => $.ai.models.blocked)) : undefined;
  const gone = model.unavailable ? t(($) => $.ai.models.unavailableNote) : undefined;
  const note = [
    current ? t(($) => $.ai.models.current) : null,
    gone,
    model.fresh ? t(($) => $.ai.models.newModel) : null,
    reason,
    model.description,
  ]
    .filter((part): part is string => Boolean(part))
    .join(". ");
  const starred = model.favorite === true;
  const star = onToggleFavorite && model.favorite !== undefined;
  const starLabel = starred ? t(($) => $.ai.models.removeFavorite) : t(($) => $.ai.models.addFavorite);
  const testId = model.testId ?? `ai-model-option-${group.id}-${model.id}`;
  return (
    <div role="none" data-active={active || undefined} className="group/row relative">
      <ListboxOption
        id={optionId}
        selected={active}
        aria-label={
          group.subtitle ? t(($) => $.ai.models.optionName, { model: model.name, provider: group.subtitle }) : model.name
        }
        aria-describedby={note ? `${optionId}-note` : undefined}
        aria-disabled={blocked || undefined}
        aria-keyshortcuts={ariaKeyShortcuts(keys)}
        data-tooltip={reason ?? gone ?? model.description}
        data-testid={testId}
        onHighlight={() => highlight(key)}
        onChoose={() => choose(key)}
        className={cn(PICKER_ROW, "gap-1.5 px-2 py-1", blocked && "cursor-not-allowed opacity-64 hover:bg-transparent")}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span data-model-name className="min-w-0 truncate text-sm leading-snug">
              {model.name}
            </span>
            {current && <CheckBadge />}
            {model.fresh && (
              <Badge aria-hidden variant="primaryGhost" size="sm" className="rounded-sm uppercase tracking-wide">
                {t(($) => $.common.state.new)}
              </Badge>
            )}
            {model.unavailable && <UnavailableBadge quiet delegated />}
          </span>
          {group.subtitle && (
            <span aria-hidden className="flex min-w-0 items-center gap-1 text-xs leading-snug text-muted-foreground">
              {group.logo && <span className="flex shrink-0 [&_svg]:size-3">{group.logo}</span>}
              <span className="truncate">{group.subtitle}</span>
            </span>
          )}
        </span>
        {star && <span aria-hidden className="size-6 shrink-0" />}
        {hint && <Kbd aria-hidden>{hint}</Kbd>}
        {note && (
          <span id={`${optionId}-note`} className="sr-only">
            {note}
          </span>
        )}
      </ListboxOption>
      {star && (
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={starLabel}
            data-tooltip={starLabel}
            data-favorite={starred || undefined}
            data-testid={`${testId}-favorite`}
            disabled={blocked}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onToggleFavorite({ groupId: group.id, modelId: model.id }, !starred)}
            className={cn(
              "pointer-events-auto size-6 px-0 text-muted-foreground hover:text-foreground focus-visible:opacity-100",
              starred && TONES.amber.icon,
              starred && "[&_svg]:fill-current",
              (!starred || quietStars) && "opacity-0 group-hover/row:opacity-100 group-data-[active]/row:opacity-100",
            )}
          >
            <Star aria-hidden />
          </Button>
          {hint && (
            <Kbd aria-hidden className="invisible">
              {hint}
            </Kbd>
          )}
        </span>
      )}
    </div>
  );
});

function FoldRow({ group, fold, nav }: Readonly<{ group: ModelListGroup; fold: ModelListFold; nav: ModelListNav }>) {
  const key = foldKey(group.id);
  return (
    <ListboxOption
      id={nav.optionId(key)}
      selected={key === nav.active}
      aria-expanded={fold.open}
      data-testid={fold.testId}
      onHighlight={() => nav.highlight(key)}
      onChoose={() => nav.choose(key)}
      className={cn(PICKER_ROW, "gap-1.5 px-2 py-1")}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm leading-snug">{fold.label}</span>
        <span className="truncate text-xs leading-snug text-muted-foreground">{fold.detail}</span>
      </span>
      <ChevronRight
        aria-hidden
        className={cn(
          "size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-200",
          fold.open && "rotate-90",
        )}
      />
    </ListboxOption>
  );
}

export function ModelList({
  nav,
  groups,
  label,
  emptyTitle,
  emptyHint,
  scrollRef,
  className,
  layout = "detailed",
  onToggleFavorite,
  quietStars = false,
}: Readonly<{
  nav: ModelListNav;
  groups: readonly ModelListGroup[];
  label: string;
  emptyTitle?: string;
  emptyHint?: string;
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  layout?: "detailed" | "picker";
  onToggleFavorite?: (pick: ModelListPick, favorite: boolean) => void;
  quietStars?: boolean;
}>) {
  const ownRef = useRef<HTMLDivElement | null>(null);
  const listRef = scrollRef ?? ownRef;
  const tooltip = useDelegatedTooltips(listRef);
  return (
    <>
      <Listbox
        ref={listRef}
        id={nav.listId}
        aria-label={label}
        onPointerOverCapture={markCutName}
        className={cn("rounded-none border-0 bg-transparent p-1 shadow-none", className)}
      >
        {nav.rows.length === 0 && emptyTitle && (
          <div className="px-4 py-8 text-center">
            <p className="text-xs font-medium">{emptyTitle}</p>
            {emptyHint && <p className="mt-1 text-[0.6875rem] text-muted-foreground">{emptyHint}</p>}
          </div>
        )}
        {groups.map((group, groupIndex) => (
          <Fragment key={group.id}>
            {group.heading && <ListboxHeading separated={groupIndex > 0}>{group.heading}</ListboxHeading>}
            {group.fold && <FoldRow group={group} fold={group.fold} nav={nav} />}
            {shownModels(group).map((model) => {
              if (layout !== "picker") return <DetailedRow key={model.id} group={group} model={model} nav={nav} />;
              const key = rowKey(group.id, model.id);
              return (
                <PickerRow
                  key={model.id}
                  group={group}
                  model={model}
                  rowKey={key}
                  optionId={nav.optionId(key)}
                  active={key === nav.active}
                  current={key === nav.current}
                  slot={nav.slots.get(key)}
                  highlight={nav.highlight}
                  choose={nav.choose}
                  onToggleFavorite={onToggleFavorite}
                  quietStars={quietStars}
                />
              );
            })}
          </Fragment>
        ))}
      </Listbox>
      {tooltip}
    </>
  );
}

interface SearchListGroup {
  readonly id: string;
  readonly name: string;
  readonly models: readonly ModelListItem[];
}

export function ModelSearchList({
  groups,
  current,
  onPick,
}: Readonly<{
  groups: readonly SearchListGroup[];
  current: ModelListPick | null;
  onPick: (pick: ModelListPick) => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useScrollTopOnChange(query);
  const listGroups = useMemo(
    () =>
      filterModelGroups<ModelListGroup>(
        groups.map((group) => ({
          id: group.id,
          heading: group.name,
          logo: <ProviderLogo providerId={group.id} size={14} />,
          models: group.models,
        })),
        query,
      ),
    [groups, query],
  );
  const nav = useModelListNav({ groups: listGroups, current, onChoose: onPick });
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <>
      <div className="flex h-10 items-center gap-2 border-b px-3">
        <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          role="combobox"
          aria-label={t(($) => $.ai.models.searchLabel)}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={nav.listId}
          aria-activedescendant={nav.activeId}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            nav.onKeyDown(event);
          }}
          {...SEARCH_INPUT}
          placeholder={t(($) => $.ai.models.searchPlaceholder)}
          className="min-w-0 flex-1 bg-transparent text-xs placeholder:text-muted-foreground placeholder-shown:text-ellipsis"
        />
      </div>
      <ModelList
        nav={nav}
        groups={listGroups}
        label={t(($) => $.ai.models.ariaLabel)}
        emptyTitle={t(($) => $.ai.models.emptyTitle)}
        emptyHint={t(($) => $.ai.models.emptyHint)}
        scrollRef={listRef}
        className="max-h-[min(50vh,20rem)] p-1.5"
      />
    </>
  );
}
