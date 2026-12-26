import {
  AtSign,
  BookOpenText,
  Plus,
  TriangleAlert,
} from "lucide-react";
import {
  type KeyboardEvent,
  useDeferredValue,
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { isImeEnter } from "@/components/ai/composer/ime";
import { Listbox } from "@/components/ui/listbox";
import { Popover, PopoverItem } from "@/components/ui/popover";
import { SearchField } from "@/components/ui/search-field";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { currentProjectIntelligence } from "@/lib/project-intelligence/current";
import { citationCompletions } from "@/lib/project-intelligence/selectors";
import type { CitationCompletion } from "@/lib/project-intelligence/types";
import { useCitationStore } from "@/store/citation";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import {
  getWysiwygProjectIntelligenceCurrent,
  isWysiwygActive,
  subscribeWysiwygProjectIntelligence,
} from "@/components/editor/wysiwyg/controller";
import { projectIntelligenceFailureText } from "@/lib/project-intelligence/reason";
import { LoadingState } from "@/components/ui/empty";
import { insertTypstCitation } from "@/components/editor/typst-commands";
import { formattingProfileForPath } from "@/lib/document-engine";
import { ZoteroHintBanner } from "@/components/zotero/ZoteroHintBanner";
import { useFreshZoteroHits, ZoteroHitRow } from "@/components/zotero/fresh-hits";
import { insertCitationKey } from "@/features/cite-insert";
import { insertZoteroCitation } from "@/features/zotero-actions";

const ACTIVE_ROW = "bg-accent text-accent-foreground";

type RowChoice = Readonly<{ id: string; active: boolean; onHover: () => void }>;

function rowProps({ id, active, onHover }: RowChoice) {
  return {
    id,
    role: "option",
    "aria-selected": active,
    onMouseEnter: onHover,
    className: active ? ACTIVE_ROW : undefined,
  };
}

function CitationRow({
  completion,
  choice,
  onInsert,
}: Readonly<{
  completion: CitationCompletion;
  choice: RowChoice;
  onInsert: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <PopoverItem {...rowProps(choice)} onClick={onInsert}>
      <span
        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 py-0.5"
        style={{ contentVisibility: "auto", containIntrinsicSize: "36px" }}
      >
        <span className="truncate font-mono text-xs">
          {completion.key}
        </span>
        {completion.duplicate && (
          <span className="text-[0.5625rem] font-medium text-amber-700 dark:text-amber-300">
            {t(($) => $.editor.citations.duplicate, {
              index: completion.duplicateIndex + 1,
              total: completion.duplicateCount,
            })}
          </span>
        )}
        <span className="col-span-2 truncate text-[0.625rem] text-muted-foreground">
          {t(($) => $.editor.citations.entryLocation, {
            detail: completion.detail,
            file: completion.location.file,
            line: completion.location.range.startLine,
          })}
        </span>
      </span>
    </PopoverItem>
  );
}

export function ProjectCitationPicker({
  variant,
}: Readonly<{
  variant: "bar" | "menu";
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  return (
    <Popover
      ariaLabel={t(($) => $.editor.citations.trigger)}
      open={open}
      onOpenChange={setOpen}
      closeOnClick={false}
      className="w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden p-0"
      triggerClassName={
        variant === "menu"
          ? "w-full justify-start gap-2 px-2 font-normal"
          : undefined
      }
      trigger={
        variant === "bar" ? (
          <AtSign className="size-4" />
        ) : (
          <>
            <AtSign className="size-4" />
            <span className="flex-1 text-left">{t(($) => $.editor.citations.trigger)}</span>
          </>
        )
      }
    >
      <CitationPickerContent query={query} onQueryChange={setQuery} onChosen={() => setOpen(false)} />
    </Popover>
  );
}

function CitationPickerContent({
  query,
  onQueryChange,
  onChosen,
}: Readonly<{
  query: string;
  onQueryChange: (query: string) => void;
  onChosen: () => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const listId = useId();
  const zoteroListId = useId();
  const deferredQuery = useDeferredValue(query);
  const listRef = useScrollTopOnChange(deferredQuery);
  const activePath = useFilesStore((state) => state.activePath);
  const activeContent = useFilesStore((state) =>
    state.activePath
      ? state.files[state.activePath]?.content ?? ""
      : "",
  );
  const formattingProfile = useFilesStore((state) =>
    formattingProfileForPath(state.engine, state.engineLoaded, state.activePath),
  );
  const intelligenceState = useIndexStore(
    (state) => state.intelligenceState,
  );
  const visualIntelligenceCurrent = useSyncExternalStore(
    subscribeWysiwygProjectIntelligence,
    getWysiwygProjectIntelligenceCurrent,
    () => false,
  );
  const visualAnalysisPending =
    isWysiwygActive() && !visualIntelligenceCurrent;

  // biome-ignore lint/correctness/useExhaustiveDependencies: activePath and analysis state are imperative store inputs to currentProjectIntelligence and must invalidate identical-text file switches/new snapshots.
  const current = useMemo(
    () =>
      visualAnalysisPending
        ? null
        : currentProjectIntelligence(activeContent),
    [
      activeContent,
      activePath,
      intelligenceState,
      visualAnalysisPending,
    ],
  );
  const completions = useMemo(
    () =>
      current
        ? citationCompletions(current.snapshot, deferredQuery, 80)
        : [],
    [current, deferredQuery],
  );

  const listedKeys = useMemo(() => completions.map((completion) => completion.key), [completions]);
  const { hits: zoteroHits } = useFreshZoteroHits(deferredQuery, listedKeys, 20);

  const insert = (completion: CitationCompletion) => {
    if (isWysiwygActive() && !getWysiwygProjectIntelligenceCurrent()) return;
    const files = useFilesStore.getState();
    const accepted = currentProjectIntelligence(
      files.activePath
        ? files.files[files.activePath]?.content
        : undefined,
    );
    const known = accepted?.snapshot.bibliography.entries.some(
      (candidate) => candidate.key === completion.key,
    );
    if (!known) return;
    if (formattingProfile === "typst") {
      void insertTypstCitation(completion.key, completion.location.file);
      return;
    }
    insertCitationKey(completion.key);
  };

  let status: "pending" | "error" | "ready";
  if (
    intelligenceState.status === "running" ||
    intelligenceState.status === "not_run" ||
    intelligenceState.stale
  ) {
    status = "pending";
  } else if (
    intelligenceState.status === "error" ||
    intelligenceState.status === "unavailable"
  ) {
    status = "error";
  } else {
    status = current ? "ready" : "pending";
  }

  const choices = [
    ...(status === "ready" ? completions : []).map((completion) => () => insert(completion)),
    ...zoteroHits.map((hit) => () => insertZoteroCitation(hit)),
  ];
  const [chosen, setChosen] = useState({ query: deferredQuery, index: 0 });
  const activeIndex = chosen.query === deferredQuery ? Math.min(chosen.index, choices.length - 1) : 0;
  const rowId = (index: number) => `${listId}-${index}`;
  const choice = (index: number): RowChoice => ({
    id: rowId(index),
    active: index === activeIndex,
    onHover: () => setChosen({ query: deferredQuery, index }),
  });
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeEnter(event) || choices.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setChosen({ query: deferredQuery, index: (activeIndex + step + choices.length) % choices.length });
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      choices[activeIndex]();
      onChosen();
    }
  };
  const projectCount = status === "ready" ? completions.length : 0;

  return (
    <>
      <div className="border-b p-2">
        <SearchField
          value={query}
          onChange={onQueryChange}
          label={t(($) => $.editor.citations.filterLabel)}
          placeholder={t(($) => $.editor.citations.filterPlaceholder)}
          clearOnEscape
          onKeyDown={onKeyDown}
          aria-controls={zoteroHits.length > 0 ? `${listId} ${zoteroListId}` : listId}
          aria-activedescendant={activeIndex >= 0 ? rowId(activeIndex) : undefined}
        />
      </div>

      {intelligenceState.status === "partial" ||
      current?.snapshot.status === "partial" ? (
        <output className="block border-b border-amber-500/20 bg-amber-500/8 px-2.5 py-1.5 text-[0.625rem] text-amber-800 dark:text-amber-200">
          {t(($) => $.editor.citations.partialCatalog)}
        </output>
      ) : null}

      <ZoteroHintBanner className="px-2 pt-2" />

      <div ref={listRef} className="max-h-72 overflow-y-auto p-1">
        {status === "pending" && (
          <LoadingState
            size="compact"
            className="px-2 py-4"
            label={t(($) => $.editor.citations.updatingList)}
          />
        )}
        {status === "error" && (
          <div
            role="alert"
            className="flex select-text items-start gap-2 px-2 py-4 text-xs text-destructive"
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {projectIntelligenceFailureText(intelligenceState) ??
                t(($) => $.editor.citations.unavailable)}
            </span>
          </div>
        )}
        {status === "ready" && completions.length === 0 && zoteroHits.length === 0 && (
          <div className="px-2 py-4 text-center text-xs text-muted-foreground">
            {deferredQuery
              ? t(($) => $.editor.citations.noMatches)
              : t(($) => $.editor.citations.noEntries)}
          </div>
        )}
        <Listbox bare className="overflow-visible" id={listId} aria-label={t(($) => $.editor.citations.listLabel)}>
          {status === "ready" &&
            completions.map((completion, index) => (
              <CitationRow
                key={completion.id}
                completion={completion}
                choice={choice(index)}
                onInsert={() => insert(completion)}
              />
            ))}
        </Listbox>
        {zoteroHits.length > 0 && (
          <div data-testid="citation-picker-zotero">
            <p className="px-2 pb-0.5 pt-1.5 text-[0.625rem] font-medium uppercase tracking-wide text-muted-foreground">
              {t(($) => $.editor.citations.zoteroHeading)}
            </p>
            <Listbox bare className="overflow-visible" id={zoteroListId} aria-label={t(($) => $.editor.citations.zoteroHeading)}>
              {zoteroHits.map((hit, index) => (
                <PopoverItem
                  key={`${hit.library}:${hit.itemKey}`}
                  {...rowProps(choice(projectCount + index))}
                  onClick={() => insertZoteroCitation(hit)}
                >
                  <ZoteroHitRow hit={hit} />
                </PopoverItem>
              ))}
            </Listbox>
          </div>
        )}
      </div>

      <div className="border-t p-1">
        <PopoverItem
          onClick={() => useCitationStore.getState().setOpen(true)}
        >
          {completions.length > 0 ? (
            <Plus className="size-3.5 text-muted-foreground" />
          ) : (
            <BookOpenText className="size-3.5 text-muted-foreground" />
          )}
          <span>{t(($) => $.editor.citations.addNew)}</span>
        </PopoverItem>
      </div>
    </>
  );
}
