import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, ImageOff } from "lucide-react";
import type { FileEntry } from "@oleafly/backend-port";
import { isImeEnter } from "@/components/ai/composer/ime";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyArt } from "@/components/ui/empty-art";
import { EmptyState } from "@/components/ui/empty";
import { Highlighted } from "@/components/ui/highlighted";
import { SearchField } from "@/components/ui/search-field";
import { Spinner } from "@/components/ui/spinner";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { figureDirectory } from "@/components/editor/figure-import";
import { resolveVisualAssetUrl } from "@/components/editor/wysiwyg/asset-url";
import { INSERTABLE_IMAGE_EXTENSIONS, isInsertableImagePath } from "@/lib/image-mime";
import { logError } from "@/lib/log";
import { pickOpenPath } from "@/lib/native-file-dialog";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";

export function projectImagePaths(tree: readonly FileEntry[]): string[] {
  return tree
    .filter((entry) => !entry.is_dir && isInsertableImagePath(entry.path))
    .map((entry) => entry.path)
    .sort((left, right) => left.localeCompare(right));
}

export function useAssetUrl(path: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setUrl(null);
    resolveVisualAssetUrl(path).then(
      (value) => {
        if (active) setUrl(typeof value === "string" ? value : null);
      },
      () => {
        if (active) setUrl(null);
      },
    );
    return () => {
      active = false;
    };
  }, [path]);
  return url;
}

function queryWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/u).filter(Boolean);
}

function imageMatches(path: string, words: readonly string[]): boolean {
  const text = path.toLowerCase();
  return words.every((word) => text.includes(word));
}

function wordRanges(text: string, words: readonly string[]): [number, number][] {
  const lower = text.toLowerCase();
  return words.flatMap((word): [number, number][] => {
    const at = lower.indexOf(word);
    return at < 0 ? [] : [[at, at + word.length]];
  });
}

function Thumbnail({ path }: Readonly<{ path: string }>) {
  const { t } = useTranslation(["common", "editor"]);
  const url = useAssetUrl(path);
  return (
    <span className="flex h-28 w-full items-center justify-center overflow-hidden rounded bg-muted/40">
      {url ? (
        <img src={url} alt={t(($) => $.editor.figureDialog.thumbnailAlt, { path })} className="max-h-full max-w-full object-contain" />
      ) : (
        <ImageOff className="size-5 text-muted-foreground" aria-label={t(($) => $.editor.figureDialog.noPreview)} />
      )}
    </span>
  );
}

function ImageTile({
  path,
  words,
  position,
  numbered,
  testId,
  onChoose,
}: Readonly<{
  path: string;
  words: readonly string[];
  position: number;
  numbered: boolean;
  testId: string;
  onChoose: (path: string) => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const folder = slash < 0 ? "" : path.slice(0, slash);
  return (
    <button
      type="button"
      aria-pressed={position >= 0}
      data-testid={`${testId}-image`}
      data-path={path}
      onClick={() => onChoose(path)}
      className={cn(
        "relative flex w-full min-w-0 flex-col gap-1 rounded-md border p-2 text-left transition-colors hover:bg-accent",
        position >= 0 ? cn(SELECTED_BORDER, "bg-primary/5") : "border-border",
      )}
    >
      <Thumbnail path={path} />
      <span className="line-clamp-2 text-xs font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
        <Highlighted text={name} ranges={wordRanges(name, words)} />
      </span>
      <span className="truncate text-[0.6875rem] text-muted-foreground">
        {folder ? <Highlighted text={folder} ranges={wordRanges(folder, words)} /> : t(($) => $.editor.figureDialog.projectFolder)}
      </span>
      {numbered && position >= 0 ? <Badge size="count">{position + 1}</Badge> : null}
    </button>
  );
}

function ImageGrid({
  images,
  words,
  selected,
  numbered,
  testId,
  onChoose,
}: Readonly<{
  images: string[];
  words: readonly string[];
  selected: readonly string[];
  numbered: boolean;
  testId: string;
  onChoose: (path: string) => void;
}>) {
  return (
    <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2 overflow-y-auto pr-1">
      {images.map((path) => (
        <ImageTile
          key={path}
          path={path}
          words={words}
          position={selected.indexOf(path)}
          numbered={numbered}
          testId={testId}
          onChoose={onChoose}
        />
      ))}
    </div>
  );
}

function NoMatches({ query, onClear }: Readonly<{ query: string; onClear: () => void }>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <EmptyState
      className="min-h-0 flex-1 rounded-md border border-dashed border-border p-6"
      icon={<EmptyArt name="noMatches" />}
      title={t(($) => $.editor.figureDialog.noMatchTitle, { query: query.trim() })}
      description={t(($) => $.editor.figureDialog.noMatchDescription)}
    >
      <Button type="button" variant="secondary" size="sm" onClick={onClear}>
        {t(($) => $.editor.figureDialog.clearSearch)}
      </Button>
    </EmptyState>
  );
}

async function pickImageSources(filterName: string, multiple: boolean): Promise<string[]> {
  const picked = await pickOpenPath({
    multiple,
    filters: [{ name: filterName, extensions: INSERTABLE_IMAGE_EXTENSIONS }],
  });
  const sources = Array.isArray(picked) ? picked : [picked];
  return sources.filter((source): source is string => typeof source === "string" && source !== "");
}

export function ProjectImagePicker({
  selected,
  multiple,
  testId,
  className,
  onChoose,
  onImported,
}: Readonly<{
  selected: readonly string[];
  multiple: boolean;
  testId: string;
  className?: string;
  onChoose: (path: string) => void;
  onImported: (paths: string[]) => void;
}>) {
  const { t } = useTranslation(["common", "editor"]);
  const tree = useFilesStore((state) => state.tree);
  const projectId = useFilesStore((state) => state.projectId);
  const importPaths = useFilesStore((state) => state.importPaths);
  const images = useMemo(() => projectImagePaths(tree), [tree]);
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const words = useMemo(() => queryWords(query), [query]);
  const shown = useMemo(() => images.filter((path) => imageMatches(path, words)), [images, words]);

  const importFromDisk = async () => {
    if (importing || !projectId) return;
    setImporting(true);
    setError(null);
    try {
      const sources = await pickImageSources(t(($) => $.editor.figureDialog.imageFilter), multiple);
      if (sources.length === 0) return;
      const state = useFilesStore.getState();
      const before = new Set(state.tree.map((entry) => entry.path));
      await importPaths(figureDirectory(state.tree, state.mainDoc), sources);
      const added = projectImagePaths(useFilesStore.getState().tree).filter((path) => !before.has(path));
      if (added.length > 0) {
        setQuery("");
        onImported(added);
      } else setError(t(($) => $.editor.figureDialog.importFailed));
    } catch (error_) {
      void logError("import figure", error_);
      setError(t(($) => $.editor.figureDialog.importFailed));
    } finally {
      setImporting(false);
    }
  };

  const chooseFirst = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || isImeEnter(event) || shown.length === 0) return;
    event.preventDefault();
    onChoose(shown[0]);
  };

  let list = (
    <ImageGrid images={shown} words={words} selected={selected} numbered={multiple} testId={testId} onChoose={onChoose} />
  );
  if (images.length === 0) {
    list = (
      <p className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
        {t(($) => $.editor.figureDialog.noProjectImages)}
      </p>
    );
  } else if (shown.length === 0) {
    list = <NoMatches query={query} onClear={() => setQuery("")} />;
  }

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t(($) => $.editor.figureDialog.projectImages)}
          {images.length > 0 ? (
            <Badge variant="countTint" size="sm" className="normal-case tracking-normal" data-testid={`${testId}-count`}>
              {query.trim() ? t(($) => $.editor.figureDialog.searchCount, { shown: shown.length, total: images.length }) : images.length}
            </Badge>
          ) : null}
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={importing || !projectId}
          data-testid={`${testId}-import`}
          onClick={() => void importFromDisk()}
        >
          {importing ? <Spinner size="sm" /> : <FolderOpen aria-hidden className="size-3.5" />}
          {importing ? t(($) => $.editor.figureDialog.importing) : t(($) => $.editor.figureDialog.import)}
        </Button>
      </div>
      {images.length > 0 ? (
        <SearchField
          value={query}
          onChange={setQuery}
          label={t(($) => $.editor.figureDialog.searchLabel)}
          placeholder={t(($) => $.editor.figureDialog.searchPlaceholder)}
          clearLabel={t(($) => $.editor.figureDialog.clearSearch)}
          clearOnEscape
          initialFocus
          variant="large"
          onKeyDown={chooseFirst}
          aria-controls={listId}
          className="mb-2"
        />
      ) : null}
      <div id={listId} className="flex min-h-0 flex-1 flex-col">
        {list}
      </div>
      {error && (
        <p role="alert" className="mt-2 select-text text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
