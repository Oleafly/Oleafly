import { memo } from "react";
import { useTranslation } from "react-i18next";
import { Book, BOOK_COLOR_OPTIONS } from "@/components/library/Book";
import { LINK_BUTTON } from "@/components/library/overleaf/OverleafServerField";
import { Badge } from "@/components/ui/badge";
import { CheckBadge } from "@/components/ui/check-badge";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { describeError } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import type { OverleafRowProgress as ImportRowProgress } from "@/store/overleaf-import";

export type { ImportRowProgress };

type LibraryTranslate = ReturnType<typeof useTranslation<["library"]>>["t"];

export interface ImportItem {
  id: string;
  name: string;
  details?: string;
  date?: string;
  tag?: string;
  importedAs: string | null;
}

export type ImportItemProps = Readonly<{
  item: ImportItem;
  testIdPrefix: string;
  mode: "pick" | "run";
  checked: boolean;
  named: boolean;
  progress: ImportRowProgress | undefined;
  busy: boolean;
  onToggle?: (id: string) => void;
  onOpen: (projectId: string) => void;
  onRetry?: (id: string) => void;
  onOpenLive?: (id: string) => void;
}>;

export function itemTransitionName(id: string): string {
  return `overleaf-card-${id.replaceAll(/[^A-Za-z0-9_-]/g, "-")}`;
}

function bookColor(id: string): string {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  return BOOK_COLOR_OPTIONS[hash % BOOK_COLOR_OPTIONS.length].hex;
}

function importedId(item: ImportItem, progress: ImportRowProgress | undefined): string | null {
  return progress?.phase === "done" ? progress.projectId : item.importedAs;
}

function ImportStatus({
  item,
  testIdPrefix,
  progress,
  onOpen,
  onRetry,
  onOpenLive,
}: Pick<ImportItemProps, "item" | "testIdPrefix" | "progress" | "onOpen" | "onRetry" | "onOpenLive">) {
  const { t } = useTranslation(["library"]);
  const testId = `${testIdPrefix}-status-${item.id}`;
  const named = (label: string) => `${label} ${item.name}`;
  const tryAgain = t(($) => $.library.import.tryAgain);
  const openLabel = t(($) => $.library.import.overleaf.open);
  const openLiveLabel = t(($) => $.library.import.overleaf.openLive);
  if (progress?.phase === "opening") {
    return (
      <span data-testid={testId} className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner size="sm" />
        {t(($) => $.library.import.overleaf.opening)}
      </span>
    );
  }
  if (progress?.phase === "queued") {
    return <span data-testid={testId} className="text-xs text-muted-foreground">{t(($) => $.library.import.overleaf.progress.queued)}</span>;
  }
  if (progress?.phase === "downloading") {
    const percent = progress.total ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : null;
    return (
      <span data-testid={testId} className="flex w-28 flex-col gap-1 text-xs text-muted-foreground">
        {percent === null
          ? t(($) => $.library.import.overleaf.progress.downloadingUnknown)
          : t(($) => $.library.import.overleaf.progress.downloading, { percent })}
        <Progress value={percent ?? 15} className="h-1" />
      </span>
    );
  }
  if (progress?.phase === "importing") {
    return (
      <span data-testid={testId} className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Spinner size="sm" />
        {t(($) => $.library.import.overleaf.progress.importing)}
      </span>
    );
  }
  if (progress?.phase === "failed") {
    return (
      <span data-testid={testId} className="flex items-center gap-1.5 text-xs">
        <Tooltip label={describeError(progress.error)} wide className="min-w-0 max-w-56">
          <span className="block truncate text-destructive">{describeError(progress.error)}</span>
        </Tooltip>
        <button
          type="button"
          aria-label={named(tryAgain)}
          disabled={!progress.opening && !onRetry}
          onClick={() => (progress.opening ? onOpenLive?.(item.id) : onRetry?.(item.id))}
          className={LINK_BUTTON}
        >
          {tryAgain}
        </button>
      </span>
    );
  }
  const imported = importedId(item, progress);
  if (!imported) {
    if (!onOpenLive) return null;
    return (
      <button
        type="button"
        data-testid={`${testIdPrefix}-open-live-${item.id}`}
        aria-label={named(openLiveLabel)}
        onClick={() => onOpenLive(item.id)}
        className={cn(LINK_BUTTON, "text-xs")}
      >
        {openLiveLabel}
      </button>
    );
  }
  return (
    <span data-testid={testId} className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <CheckBadge />
      {t(($) => $.library.import.overleaf.imported)}
      <button type="button" aria-label={named(openLabel)} onClick={() => onOpen(imported)} className={LINK_BUTTON}>
        {openLabel}
      </button>
    </span>
  );
}

const ImportRow = memo(function ImportRow({ item, testIdPrefix, mode, checked, named, progress, busy, onToggle, onOpen, onRetry, onOpenLive }: ImportItemProps) {
  const { t } = useTranslation(["library"]);
  const picking = mode === "pick";
  const text = (
    <>
      <span className="block truncate text-sm font-medium text-foreground">{item.name}</span>
      <span className="block truncate text-xs text-muted-foreground">{item.details}</span>
    </>
  );
  return (
    <li
      data-testid={`${testIdPrefix}-project-${item.id}`}
      style={named ? { viewTransitionName: itemTransitionName(item.id) } : undefined}
      className={cn(
        "flex items-center gap-3 px-3 py-2 transition-colors [contain-intrinsic-size:auto_3rem] [content-visibility:auto]",
        picking && checked && "bg-accent/60",
        picking && !checked && onToggle && !busy && "hover:bg-accent/35",
      )}
    >
      {picking ? (
        <button
          type="button"
          disabled={busy || !onToggle}
          aria-pressed={checked}
          aria-label={t(($) => $.library.import.overleaf.selectProject, { name: item.name })}
          onClick={() => onToggle?.(item.id)}
          className="min-w-0 flex-1 rounded text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          {text}
        </button>
      ) : (
        <div className="min-w-0 flex-1">{text}</div>
      )}
      {item.tag ? <Badge variant="outline" size="sm">{item.tag}</Badge> : null}
      <ImportStatus item={item} testIdPrefix={testIdPrefix} progress={progress} onOpen={onOpen} onRetry={onRetry} onOpenLive={onOpenLive} />
      {picking && checked ? <CheckBadge /> : null}
    </li>
  );
});

const ImportBook = memo(function ImportBook({ item, testIdPrefix, mode, checked, named, progress, busy, onToggle, onOpen, onRetry, onOpenLive }: ImportItemProps) {
  const { t } = useTranslation(["library"]);
  const picking = mode === "pick";
  const imported = importedId(item, progress);
  let onClick: (() => void) | undefined;
  if (picking) onClick = busy || !onToggle ? undefined : () => onToggle(item.id);
  else if (imported) onClick = () => onOpen(imported);
  return (
    <div data-testid={`${testIdPrefix}-project-${item.id}`} className="relative flex flex-col items-center gap-1.5 [contain-intrinsic-size:auto_14rem] [content-visibility:auto]">
      <div className="relative rounded-md" style={named ? { viewTransitionName: itemTransitionName(item.id) } : undefined}>
        <Book
          title={item.name}
          color={bookColor(item.id)}
          date={item.date}
          width={120}
          onClick={onClick}
          openLabel={bookLabel(t, item, picking && Boolean(onToggle), !picking && Boolean(imported))}
          pressed={picking ? checked : undefined}
          dimmed={picking && !checked && busy}
          badge={picking && checked ? <CheckBadge className="size-[1.125rem] shadow-sm [&_svg]:size-2.5" /> : undefined}
        />
      </div>
      <ImportStatus item={item} testIdPrefix={testIdPrefix} progress={progress} onOpen={onOpen} onRetry={onRetry} onOpenLive={onOpenLive} />
    </div>
  );
});

function bookLabel(t: LibraryTranslate, item: ImportItem, selectable: boolean, openable: boolean): string {
  if (selectable) return t(($) => $.library.import.overleaf.selectProject, { name: item.name });
  if (openable) return t(($) => $.library.projects.open, { name: item.name });
  return item.name;
}

export function ImportItems({
  layout,
  items,
  itemProps,
}: Readonly<{
  layout: "grid" | "list";
  items: readonly ImportItem[];
  itemProps: (item: ImportItem) => Omit<ImportItemProps, "item">;
}>) {
  if (layout === "grid") {
    return (
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-5 pb-2">
        {items.map((item) => (
          <ImportBook key={item.id} item={item} {...itemProps(item)} />
        ))}
      </div>
    );
  }
  return (
    <ul className="divide-y overflow-hidden rounded-lg border">
      {items.map((item) => (
        <ImportRow key={item.id} item={item} {...itemProps(item)} />
      ))}
    </ul>
  );
}

export function SelectAllToggle({
  ids,
  selected,
  disabled,
  testId,
  onChange,
}: Readonly<{
  ids: readonly string[];
  selected: readonly string[];
  disabled: boolean;
  testId: string;
  onChange: (selected: string[]) => void;
}>) {
  const { t } = useTranslation(["library"]);
  const chosen = new Set(selected);
  const allChosen = ids.length > 0 && ids.every((id) => chosen.has(id));
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={ids.length === 0 || disabled}
      onClick={() => onChange(allChosen ? selected.filter((id) => !ids.includes(id)) : [...selected, ...ids.filter((id) => !chosen.has(id))])}
      className={cn(LINK_BUTTON, "-ml-1")}
    >
      {allChosen
        ? t(($) => $.library.import.overleaf.clearSelection)
        : t(($) => $.library.import.overleaf.selectAll)}
    </button>
  );
}

export function importOutcome(
  t: LibraryTranslate,
  rows: readonly (ImportRowProgress | undefined)[],
  always = false,
): string[] {
  const doneCount = rows.filter((row) => row?.phase === "done").length;
  const failedCount = rows.filter((row) => row?.phase === "failed").length;
  const outcome: string[] = [];
  if (always || doneCount > 0) outcome.push(t(($) => $.library.import.overleaf.doneSummary, { count: doneCount }));
  if (failedCount > 0) outcome.push(t(($) => $.library.import.overleaf.failedSummary, { count: failedCount }));
  return outcome;
}

export function runSummary(
  t: LibraryTranslate,
  importing: boolean,
  rows: readonly (ImportRowProgress | undefined)[],
): string {
  if (importing) return t(($) => $.library.import.overleaf.importingProjects);
  return importOutcome(t, rows, true).join(" ");
}
