import {
  type CSSProperties,
  type KeyboardEvent,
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
import { useAcpModelRefresh } from "@/components/ai/acp/acp-picker-data";
import type { ContractAction, ModelPickerModel, PickerEntry, PickerSource } from "@/components/ai/assistant-contracts";
import { isImeEnter } from "@/components/ai/composer/ime";
import { announce } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/empty";
import { SearchField } from "@/components/ui/search-field";
import { useProviderConfig } from "@/hooks/use-provider-config";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { isUnavailableModel } from "@/lib/ai-model-groups";
import { modelKey } from "@/lib/ai-model-state";
import { keyPlatform } from "@/lib/keyboard";
import { cn } from "@/lib/utils";
import { MODEL_LIST_HEIGHT, MODEL_POPUP_WIDTH, type PickerT } from "./composer-control";
import {
  ModelList,
  type ModelListGroup,
  type ModelListItem,
  type ModelListNav,
  type ModelListPick,
  PICKER_LIST,
  pickerListRem,
  useModelListNav,
} from "./ModelList";
import { customModelKeys, isNewModel, pickerModelClass, pickerOrder, rankModelSearch, type SearchCandidate } from "./picker-rules";
import {
  FAVORITES_ITEM,
  FAVORITES_RAIL_KEY,
  initialRailKey,
  ProviderRail,
  type RailItem,
  railSections,
} from "./ProviderRail";
import { useModelFavorites } from "./use-model-favorites";

const DEFAULT_ROW = "default";
const LOGO = 12;
const SEARCH_REM = 2.375;
const NOTE_REM = 3.125;
const NOTICE_REM = 9.5;
const EMPTY_REM = 7;
const SETUP_NOTICE_REM = 5.25;
const SETUP_NOTICES_MAX_REM = 11;

interface ListTarget {
  readonly entryId: string;
  readonly afterStart: boolean;
}

interface EntryList {
  readonly groups: ModelListGroup[];
  readonly targets: ReadonlyMap<string, ListTarget>;
}

interface SourcedEntry {
  readonly source: PickerSource;
  readonly entry: PickerEntry;
}

interface ShownModel {
  readonly item: ModelListItem;
  readonly legacy: boolean;
}

interface ShownGroup {
  readonly id: string;
  readonly heading?: string;
  readonly subtitle: string;
  readonly models: readonly ShownModel[];
  readonly shown: readonly ShownModel[];
  readonly folded: readonly ShownModel[];
}

interface EntryModels extends SourcedEntry {
  readonly providerId: string | null;
  readonly afterStart: boolean;
  readonly groups: readonly ShownGroup[];
}

interface SearchHit extends SearchCandidate {
  readonly entry: EntryModels;
  readonly group: ShownGroup | null;
  readonly item: ModelListItem;
}

interface ModelFacts {
  readonly favorites: ReadonlySet<string>;
  readonly custom: ReadonlySet<string>;
  readonly now: number;
}

interface SetupNotice {
  readonly key: string;
  readonly logo: ReactNode;
  readonly name: string;
  readonly reason?: string;
  readonly action: ContractAction;
}

function readyEntries(sources: readonly PickerSource[]): SourcedEntry[] {
  return sources.flatMap((source) =>
    source.state === "error"
      ? []
      : source.entries.filter((entry) => entry.readiness === "ready").map((entry) => ({ source, entry })),
  );
}

function entryModels({ source, entry }: SourcedEntry, model: ModelPickerModel, facts: ModelFacts, t: PickerT): EntryModels {
  const providerId = entry.kind === "provider" ? (entry.providerId ?? entry.id) : null;
  const found = source.groupsFor(entry.id);
  if (found === "after-start") return { source, entry, providerId, afterStart: true, groups: [] };
  const groups = found.map((group): ShownGroup => {
    const subtitle = group.heading
      ? t(($) => $.ai.models.groupHeading, { entry: entry.name, group: group.heading })
      : entry.name;
    const listed = new Set(group.models.map((picked) => picked.id));
    const models = group.models.flatMap((picked): ShownModel[] => {
      const favorite = facts.favorites.has(modelKey(entry.id, picked.id));
      const unavailable = isUnavailableModel(picked);
      const kind = unavailable
        ? "current"
        : pickerModelClass(providerId, picked, {
            favorite,
            custom: providerId !== null && facts.custom.has(modelKey(providerId, picked.id)),
            active: model.selectedEntryId === entry.id && model.selectedModelId === picked.id,
            now: facts.now,
            listed,
          });
      if (kind === "excluded") return [];
      const legacy = kind === "legacy";
      return [
        {
          legacy,
          item: {
            id: picked.id,
            name: picked.name,
            description: picked.description,
            trust: picked.trust,
            blockedReason: picked.blockedReason,
            metadata: picked.metadata,
            favorite: unavailable && !favorite ? undefined : favorite,
            fresh: !legacy && isNewModel(picked.metadata, facts.now),
            unavailable,
            testId: picked.testId ?? `ai-model-option-${group.id}-${picked.id}`,
          },
        },
      ];
    });
    const { shown, folded } = pickerOrder(
      models,
      (row) => row.item.favorite === true && row.item.unavailable !== true,
      (row) => row.legacy,
    );
    return { id: JSON.stringify([source.id, entry.id, group.id]), heading: group.heading, subtitle, models, shown, folded };
  });
  return { source, entry, providerId, afterStart: false, groups };
}

function startItem(entry: EntryModels, model: ModelPickerModel): ModelListItem {
  return {
    id: DEFAULT_ROW,
    name: model.selectedEntryId === entry.entry.id ? model.selectedLabel : entry.entry.name,
    testId: `ai-model-option-${entry.entry.id}-${DEFAULT_ROW}`,
  };
}

function startRow(entry: EntryModels, model: ModelPickerModel, targets: Map<string, ListTarget>): ModelListGroup {
  const id = JSON.stringify([entry.source.id, entry.entry.id, ""]);
  targets.set(id, { entryId: entry.entry.id, afterStart: true });
  return { id, logo: entry.entry.logo(LOGO), subtitle: entry.entry.name, models: [startItem(entry, model)] };
}

function shownGroup(entry: EntryModels, group: ShownGroup, models: readonly ShownModel[]): ModelListGroup {
  return { id: group.id, logo: entry.entry.logo(LOGO), subtitle: group.subtitle, models: models.map((row) => row.item) };
}

function entryList(entry: EntryModels, model: ModelPickerModel, open: boolean, t: PickerT): EntryList {
  const targets = new Map<string, ListTarget>();
  if (entry.afterStart) return { groups: [startRow(entry, model, targets)], targets };
  const groups: ModelListGroup[] = [];
  const target = { entryId: entry.entry.id, afterStart: false };
  for (const group of entry.groups) {
    targets.set(group.id, target);
    groups.push({ ...shownGroup(entry, group, group.shown), heading: group.heading });
    if (group.folded.length === 0) continue;
    const id = JSON.stringify([entry.source.id, entry.entry.id, group.id, "legacy"]);
    targets.set(id, target);
    groups.push({
      ...shownGroup(entry, group, group.folded),
      id,
      fold: {
        open,
        label: t(($) => $.ai.models.legacy),
        detail: t(($) => $.ai.models.legacyCount, { count: group.folded.length }),
        testId: `ai-model-legacy-${entry.entry.id}`,
      },
    });
  }
  return { groups, targets };
}

function favoritesList(entries: readonly EntryModels[]): EntryList {
  const groups: ModelListGroup[] = [];
  const targets = new Map<string, ListTarget>();
  for (const entry of entries) {
    for (const group of entry.groups) {
      const favorites = group.models.filter((row) => row.item.favorite === true && row.item.unavailable !== true);
      if (favorites.length === 0) continue;
      targets.set(group.id, { entryId: entry.entry.id, afterStart: false });
      groups.push(shownGroup(entry, group, favorites));
    }
  }
  return { groups, targets };
}

function searchHits(entries: readonly EntryModels[], model: ModelPickerModel): SearchHit[] {
  return entries.flatMap((entry): SearchHit[] => {
    if (entry.afterStart) {
      const item = startItem(entry, model);
      return [{ entry, group: null, item, name: item.name, id: entry.entry.id, about: [entry.entry.name], favorite: false }];
    }
    return entry.groups.flatMap((group) =>
      group.models.map((row) => ({
        entry,
        group,
        item: row.item,
        name: row.item.name,
        id: row.item.id,
        about: [group.heading, entry.providerId, entry.entry.name, row.item.description],
        favorite: row.item.favorite === true,
      })),
    );
  });
}

function searchList(entries: readonly EntryModels[], model: ModelPickerModel, query: string): EntryList {
  const groups: { id: string; logo: ReactNode; subtitle: string; models: ModelListItem[] }[] = [];
  const targets = new Map<string, ListTarget>();
  let previous: SearchHit | null = null;
  for (const hit of rankModelSearch(searchHits(entries, model), query)) {
    const last = groups[groups.length - 1];
    if (last && hit.group !== null && previous?.group === hit.group) {
      last.models.push(hit.item);
    } else {
      const id = JSON.stringify([hit.entry.source.id, hit.entry.entry.id, hit.group?.id ?? "", groups.length]);
      targets.set(id, { entryId: hit.entry.entry.id, afterStart: hit.group === null });
      groups.push({
        id,
        logo: hit.entry.entry.logo(LOGO),
        subtitle: hit.group?.subtitle ?? hit.entry.entry.name,
        models: [hit.item],
      });
    }
    previous = hit;
  }
  return { groups, targets };
}

function currentPick(list: EntryList, model: ModelPickerModel): ModelListPick | null {
  for (const group of list.groups) {
    const target = list.targets.get(group.id);
    if (!target || target.entryId !== model.selectedEntryId) continue;
    if (target.afterStart) return { groupId: group.id, modelId: DEFAULT_ROW };
    if (group.models.some((item) => item.id === model.selectedModelId)) {
      return { groupId: group.id, modelId: model.selectedModelId ?? "" };
    }
  }
  return null;
}

function modelName(list: EntryList, choice: ModelListPick): string {
  const group = list.groups.find((candidate) => candidate.id === choice.groupId);
  return group?.models.find((item) => item.id === choice.modelId)?.name ?? choice.modelId;
}

function slotOf(event: globalThis.KeyboardEvent): number | null {
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? (/^[1-9]$/.test(event.key) ? event.key : null);
  return digit === null ? null : Number(digit);
}

function pressesMod(event: globalThis.KeyboardEvent): boolean {
  if (event.altKey) return false;
  return keyPlatform() === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function setupNotices(items: readonly RailItem[], model: ModelPickerModel, t: PickerT): SetupNotice[] {
  return items.flatMap((item): SetupNotice[] => {
    if (item.kind === "entry") {
      const { entry } = item;
      const action = entry.setup;
      if (entry.readiness !== "setup" || !action) return [];
      return [{ key: item.key, logo: entry.logo(16), name: entry.name, reason: entry.reason, action }];
    }
    if (item.kind !== "setup" || !model.onOpenProviderSettings) return [];
    return [
      {
        key: item.key,
        logo: null,
        name: t(($) => $.ai.models.noProvider),
        action: { label: t(($) => $.ai.models.setUpProvider), run: model.onOpenProviderSettings },
      },
    ];
  });
}

function entryRem(entry: EntryModels, note: string | null): number {
  const noteRem = note ? NOTE_REM : 0;
  if (entry.afterStart) return pickerListRem(1) + noteRem;
  let rows = 0;
  let headings = 0;
  for (const group of entry.groups) {
    if (group.heading) headings += 1;
    rows += group.shown.length + (group.folded.length > 0 ? 1 : 0);
  }
  return (rows === 0 ? EMPTY_REM : pickerListRem(rows, headings)) + noteRem;
}

function noticesRem(notices: number): number {
  return notices > 0 ? Math.min(SETUP_NOTICES_MAX_REM, notices * SETUP_NOTICE_REM) : 0;
}

function tallestTabRem(
  items: readonly RailItem[],
  entries: readonly EntryModels[],
  favorites: number,
  notices: number,
): number {
  const byId = new Map(entries.map((entry) => [entry.entry.id, entry]));
  let tallest = favorites > 0 ? pickerListRem(favorites) : EMPTY_REM + noticesRem(notices);
  for (const item of items) {
    if (item.kind === "favorites" || item.kind === "loading") continue;
    const ready = item.kind === "entry" ? byId.get(item.entry.id) : undefined;
    const rem = ready ? entryRem(ready, ready.source.noteFor?.(ready.entry.id) ?? null) : NOTICE_REM;
    tallest = Math.max(tallest, rem);
  }
  return SEARCH_REM + tallest;
}

function ActionLink({ action, describedBy }: Readonly<{ action: ContractAction; describedBy?: string }>) {
  return (
    <Button
      type="button"
      variant="link"
      size="xs"
      disabled={action.disabled}
      aria-describedby={describedBy}
      data-testid={action.testId}
      onClick={action.run}
      className="h-auto px-0"
    >
      {action.label}
    </Button>
  );
}

function ActionButton({
  action,
  variant = "default",
}: Readonly<{ action: ContractAction; variant?: "default" | "outline" }>) {
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      disabled={action.disabled}
      data-testid={action.testId}
      onClick={action.run}
    >
      {action.label}
    </Button>
  );
}

function SetupNotices({ notices }: Readonly<{ notices: readonly SetupNotice[] }>) {
  const id = useId();
  if (notices.length === 0) return null;
  return (
    <ul
      data-testid="ai-model-setup-notices"
      className="max-h-44 shrink-0 space-y-2 overflow-y-auto overscroll-contain border-t border-border/70 p-2"
    >
      {notices.map((notice, index) => {
        const nameId = `${id}-${index}-name`;
        const reasonId = `${id}-${index}-reason`;
        return (
          <li key={notice.key} className="flex min-w-0 items-start gap-2">
            {notice.logo && (
              <span aria-hidden className="mt-px flex shrink-0 [&_svg]:size-4">
                {notice.logo}
              </span>
            )}
            <div className="min-w-0 flex-1 text-xs">
              <p id={nameId} className="truncate font-medium">
                {notice.name}
              </p>
              {notice.reason && (
                <p id={reasonId} className="line-clamp-3 leading-snug text-muted-foreground">
                  {notice.reason}
                </p>
              )}
              <ActionLink action={notice.action} describedBy={notice.reason ? `${nameId} ${reasonId}` : nameId} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function needsOwnTab(item: RailItem | undefined, selected: EntryModels | undefined, row: ShownModel | undefined): boolean {
  if (item?.kind !== "entry") return false;
  if (item.entry.readiness !== "ready") return true;
  if (selected === undefined || selected.afterStart) return false;
  return !row || row.item.trust === "blocked" || row.item.unavailable === true;
}

function landingKey(
  items: readonly RailItem[],
  model: ModelPickerModel,
  hasFavorites: boolean,
  selected: { readonly entry: EntryModels | undefined; readonly row: ShownModel | undefined },
): string | null {
  const ownTab = initialRailKey(items, model);
  const item = items.find((candidate) => candidate.kind === "entry" && candidate.entry.id === model.selectedEntryId);
  const shownInFavorites = selected.row === undefined || selected.row.item.favorite === true;
  return hasFavorites && shownInFavorites && !needsOwnTab(item, selected.entry, selected.row) ? FAVORITES_RAIL_KEY : ownTab;
}

function activeRailKey(items: readonly RailItem[], chosen: string | null, landing: string | null): string | null {
  return chosen !== null && items.some((item) => item.key === chosen && item.kind !== "loading") ? chosen : landing;
}

function modelsBody({
  t,
  nav,
  list,
  listRef,
  shownEntry,
  onFavorites,
  searching,
  notices,
  retry,
  onToggleFavorite,
}: Readonly<{
  t: PickerT;
  nav: ModelListNav;
  list: EntryList;
  listRef: RefObject<HTMLDivElement | null>;
  shownEntry: EntryModels | undefined;
  onFavorites: boolean;
  searching: boolean;
  notices: readonly SetupNotice[];
  retry: ContractAction | null;
  onToggleFavorite: (choice: ModelListPick, favorite: boolean) => void;
}>): ReactNode {
  const note = shownEntry && !searching ? (shownEntry.source.noteFor?.(shownEntry.entry.id) ?? null) : null;
  const favoritesTab = onFavorites && !searching;
  let emptyHint: string | undefined;
  if (favoritesTab) emptyHint = t(($) => $.ai.models.noFavoritesHint);
  else if (searching) emptyHint = t(($) => $.ai.models.emptyHint);
  return (
    <>
      <ModelList
        nav={nav}
        groups={list.groups}
        label={t(($) => $.ai.models.ariaLabel)}
        emptyTitle={favoritesTab ? t(($) => $.ai.models.noFavorites) : t(($) => $.ai.models.emptyTitle)}
        emptyHint={emptyHint}
        scrollRef={listRef}
        layout="picker"
        onToggleFavorite={onToggleFavorite}
        quietStars={favoritesTab}
        className={cn("min-h-0 flex-1 overscroll-contain [scrollbar-gutter:stable]", PICKER_LIST)}
      />
      {note && (
        <div className="flex shrink-0 items-baseline gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
          <p data-testid="ai-model-note">{note}</p>
          {retry && <ActionLink action={retry} />}
        </div>
      )}
      {favoritesTab && list.groups.length === 0 && <SetupNotices notices={notices} />}
    </>
  );
}

function railBody(active: RailItem | null, openSettings: ModelPickerModel["onOpenProviderSettings"], t: PickerT): ReactNode {
  if (active?.kind === "entry") {
    const setup = active.entry.setup;
    return (
      <EmptyState size="compact" title={active.entry.name} description={active.entry.reason} className="flex-1 p-4">
        {setup && <ActionButton action={setup} />}
      </EmptyState>
    );
  }
  if (active?.kind === "error") {
    return (
      <ErrorState size="compact" message={t(($) => $.ai.models.agentsFailed)} className="p-3">
        {active.retry && <ActionButton action={active.retry} variant="outline" />}
      </ErrorState>
    );
  }
  if (active?.kind !== "setup") return null;
  return (
    <EmptyState size="compact" description={t(($) => $.ai.models.noProvider)} className="flex-1 p-4">
      {openSettings && (
        <ActionButton
          action={{ label: t(($) => $.ai.models.setUpProvider), run: openSettings, testId: "ai-model-set-up-provider" }}
        />
      )}
    </EmptyState>
  );
}

export default function ModelPickerPopup({ model, onClose }: Readonly<{ model: ModelPickerModel; onClose: () => void }>) {
  const { t } = useTranslation(["common", "ai"]);
  const { config } = useProviderConfig();
  const favorites = useModelFavorites(config?.ai_model_favorites);
  const custom = useMemo(() => customModelKeys(config?.ai_provider_models), [config?.ai_provider_models]);
  const [now] = useState(() => Date.now());
  const sections = useMemo(() => [[FAVORITES_ITEM], ...railSections(model.sources)], [model.sources]);
  const items = useMemo(() => sections.flat(), [sections]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [heightRem, setHeightRem] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const entries = useMemo(
    () =>
      readyEntries(model.sources).map((entry) =>
        entryModels(entry, model, { favorites: favorites.keys, custom, now }, t),
      ),
    [model, favorites.keys, custom, now, t],
  );
  const favoriteRows = useMemo(() => favoritesList(entries), [entries]);
  const notices = useMemo(() => setupNotices(items, model, t), [items, model, t]);
  const favoriteCount = favoriteRows.groups.reduce((count, group) => count + group.models.length, 0);
  const estimate = useMemo(
    () => tallestTabRem(items, entries, favoriteCount, notices.length),
    [items, entries, favoriteCount, notices.length],
  );
  const settled = config !== null && model.sources.every((source) => source.state !== "loading");
  if (settled && heightRem === null) setHeightRem(estimate);
  const selected = entries.find((entry) => entry.entry.id === model.selectedEntryId);
  const selectedRow = selected?.groups
    .flatMap((group) => group.models)
    .find((row) => row.item.id === model.selectedModelId);
  const landing = landingKey(items, model, favoriteRows.groups.length > 0, { entry: selected, row: selectedRow });
  if (chosen === null && landing !== null && config !== null) setChosen(landing);
  const activeKey = activeRailKey(items, chosen, landing);
  const active: RailItem | null = items.find((item) => item.key === activeKey) ?? null;
  const searching = query.trim() !== "";
  const onFavorites = active?.kind === "favorites";
  const shownEntry = active?.kind === "entry" ? entries.find((entry) => entry.entry.id === active.entry.id) : undefined;
  const showsModels = searching || onFavorites || shownEntry !== undefined;
  const retry = useAcpModelRefresh(shownEntry?.entry.kind === "agent" && !searching ? (shownEntry.entry.agentId ?? null) : null);
  const foldOpen = (entryId: string) =>
    folds.get(entryId) ??
    (entryId === model.selectedEntryId && selectedRow?.legacy === true && selectedRow.item.favorite !== true);
  const shownOpen = shownEntry ? foldOpen(shownEntry.entry.id) : false;
  const list = useMemo<EntryList>(() => {
    if (searching) return searchList(entries, model, query);
    if (onFavorites) return favoriteRows;
    if (shownEntry) return entryList(shownEntry, model, shownOpen, t);
    return { groups: [], targets: new Map() };
  }, [entries, favoriteRows, model, onFavorites, query, searching, shownEntry, shownOpen, t]);
  const listRef = useScrollTopOnChange(`${activeKey}|${query}`);
  const pick = (entryId: string, modelId: string | null) => {
    model.onPick(entryId, modelId);
    onClose();
  };
  const nav = useModelListNav({
    groups: list.groups,
    current: currentPick(list, model),
    startAtTop: searching,
    onChoose: (choice) => {
      const target = list.targets.get(choice.groupId);
      if (target) pick(target.entryId, target.afterStart ? null : choice.modelId);
    },
    onToggleFold: (groupId) => {
      const entryId = list.targets.get(groupId)?.entryId;
      if (entryId) setFolds((current) => new Map(current).set(entryId, !foldOpen(entryId)));
    },
  });
  const setFavorite = favorites.set;
  const toggleFavorite = useCallback(
    (choice: ModelListPick, favorite: boolean) => {
      const target = list.targets.get(choice.groupId);
      if (target && !target.afterStart) setFavorite(target.entryId, choice.modelId, favorite);
    },
    [list.targets, setFavorite],
  );
  const tabs = items.filter(
    (item) => item.kind === "favorites" || (item.kind === "entry" && item.entry.readiness !== "unavailable"),
  );
  const show = (key: string) => {
    setChosen(key);
    setQuery("");
  };
  const cycle = (step: number): boolean => {
    if (tabs.length === 0) return false;
    let at = tabs.findIndex((item) => item.key === activeKey);
    if (at === -1) at = step > 0 ? -1 : 0;
    const next = tabs[(at + step + tabs.length) % tabs.length];
    show(next.key);
    searchRef.current?.focus();
    announce(next.kind === "entry" ? next.entry.name : t(($) => $.ai.models.favorites));
    return true;
  };
  const pickSlot = (slot: number): boolean => {
    const choice = nav.slotPick(slot);
    const target = choice ? list.targets.get(choice.groupId) : undefined;
    if (!choice || !target) return false;
    const name = modelName(list, choice);
    pick(target.entryId, target.afterStart ? null : choice.modelId);
    announce(t(($) => $.ai.models.picked, { name }));
    return true;
  };
  const clearQuery = (): boolean => {
    if (query === "") return false;
    setQuery("");
    return true;
  };
  const onPopupKey = (event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || isImeEnter(event)) return;
    if (!(event.target instanceof Node) || !rootRef.current?.contains(event.target)) return;
    let handled = false;
    if (event.key === "Escape") {
      handled = event.target === searchRef.current && clearQuery();
    } else if (!pressesMod(event)) {
      return;
    } else if (event.shiftKey) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") handled = cycle(event.key === "ArrowDown" ? 1 : -1);
    } else {
      const slot = slotOf(event);
      handled = slot !== null && showsModels && pickSlot(slot);
    }
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const popupKeys = useRef(onPopupKey);
  useLayoutEffect(() => {
    popupKeys.current = onPopupKey;
  });

  useEffect(() => {
    searchRef.current?.focus();
    const listener = (event: globalThis.KeyboardEvent) => popupKeys.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const onSearchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (showsModels && nav.onKeyDown(event)) return;
    if (event.key !== "ArrowLeft" || query !== "" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    const rail = railRef.current;
    const target =
      rail?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? rail?.querySelector<HTMLElement>("[data-rail-key]");
    if (!target) return;
    event.preventDefault();
    target.focus();
  };

  let body = showsModels
    ? modelsBody({ t, nav, list, listRef, shownEntry, onFavorites, searching, notices, retry, onToggleFavorite: toggleFavorite })
    : railBody(active, model.onOpenProviderSettings, t);
  const loading = body === null && model.sources.some((source) => source.state === "loading");
  if (loading) body = <LoadingState size="compact" label={t(($) => $.ai.models.loading)} className="p-3" />;
  const height = { "--model-list-height": `${heightRem ?? estimate}rem` } as CSSProperties;

  return (
    <div
      ref={rootRef}
      data-testid="assistant-model-popup"
      className={cn(
        "flex max-h-[var(--radix-popover-content-available-height,calc(100vh-6rem))] flex-col",
        MODEL_POPUP_WIDTH,
      )}
    >
      <div data-testid="ai-model-columns" style={height} className={cn("flex min-h-32 shrink", MODEL_LIST_HEIGHT)}>
        {!searching && (
          <ProviderRail
            sections={sections}
            active={activeKey}
            label={t(($) => $.ai.models.railLabel)}
            onActivate={show}
            onEnterList={() => searchRef.current?.focus()}
            railRef={railRef}
          />
        )}
        <div className={cn("flex min-w-0 flex-1 flex-col bg-muted/40", !searching && "border-l border-border/70")}>
          <div className="shrink-0 px-3 pt-1.5">
            <SearchField
              variant="underline"
              value={query}
              onChange={setQuery}
              label={t(($) => $.ai.models.searchLabel)}
              placeholder={t(($) => $.ai.models.searchPlaceholder)}
              inputRef={searchRef}
              onKeyDown={onSearchKeys}
              aria-controls={nav.listId}
              aria-activedescendant={showsModels && nav.activeId ? nav.activeId : undefined}
            />
          </div>
          <div aria-busy={loading || undefined} className="flex min-h-0 flex-1 flex-col">
            {body}
          </div>
        </div>
      </div>
    </div>
  );
}
