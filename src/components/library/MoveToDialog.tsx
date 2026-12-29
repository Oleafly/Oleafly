import type { LibraryFolder, LibraryLayout, LibraryPlace } from "@oleafly/backend-port";
import { normalizeText } from "@oleafly/search-query";
import { Command } from "cmdk";
import { FolderPlus } from "lucide-react";
import { type UIEvent, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderMark } from "@/components/library/FolderMark";
import { workspaceTarget } from "@/components/library/library-drag";
import { type FolderInfo, folderKey, itemsOf } from "@/components/library/library-items";
import { movePrompt, moveTo, moveToNewFolder, placeName, placePath } from "@/components/library/library-organize";
import type { WorkspaceInfo } from "@/components/library/WorkspaceSwitcher";
import { WorkspaceShelf } from "@/components/library/WorkspaceShelf";
import { COMMAND_ITEM, COMMAND_ROW, CommandDialogShell } from "@/components/ui/command-dialog";
import { useModalLayer } from "@/components/ui/use-modal-accessibility";
import { canMove, folderHome, foldersWithin, indexLibrary, MAX_NAME_CHARS, movesTo, topOf } from "@/lib/library-layout";
import { cn } from "@/lib/utils";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";

const CREATE_VALUE = "create";
const INDENT_PX = 26;
const FIRST_ROWS = 40;

interface Destination {
  value: string;
  name: string;
  place: LibraryPlace;
  depth: number;
  folder: LibraryFolder | null;
  words: string;
}

function destinationsIn(layout: LibraryLayout, first: string): Destination[] {
  const list: Destination[] = [];
  const index = indexLibrary(layout, []);
  const visit = (place: LibraryPlace, depth: number, above: string) => {
    [...index.folders(place)]
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((folder) => {
        const inside = { workspace: folder.workspace, folder: folder.id };
        const words = `${above}\n${normalizeText(folder.name)}`;
        list.push({ value: folderKey(folder.id), name: folder.name, place: inside, depth, folder, words });
        visit(inside, depth + 1, words);
      });
  };
  const workspaces = [...layout.workspaces].sort((a, b) => Number(b.id === first) - Number(a.id === first));
  for (const { id } of workspaces) {
    const place = topOf(id);
    const name = placeName(layout, place);
    list.push({ value: workspaceTarget(id), name, place, depth: 0, folder: null, words: normalizeText(name) });
    visit(place, 1, "");
  }
  return list;
}

export function MoveToDialog({
  keys,
  workspaces,
  infoOf,
}: Readonly<{
  keys: readonly string[];
  workspaces: readonly WorkspaceInfo[];
  infoOf: (folder: LibraryFolder) => FolderInfo;
}>) {
  const { t } = useTranslation(["library"]);
  useModalLayer(true, true);
  const layout = useLibraryLayoutStore((state) => state.layout);
  const here = useLibraryLayoutStore((state) => state.place);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [drawn, setDrawn] = useState({ words: "", rows: FIRST_ROWS });
  const items = useMemo(() => itemsOf(keys), [keys]);
  const all = useMemo(() => destinationsIn(layout, here.workspace), [layout, here.workspace]);
  const typed = query.trim().slice(0, MAX_NAME_CHARS);
  const words = normalizeText(typed);
  const inside = useMemo(() => foldersWithin(layout, items.folders), [layout, items]);
  const movable = useMemo(() => {
    const moves = movesTo(layout, items);
    return new Set(all.filter(({ place }) => moves(place)).map(({ value }) => value));
  }, [all, layout, items]);
  const matches = words ? all.filter((destination) => destination.words.includes(words)) : all;
  const canCreate =
    words !== "" && canMove(layout, items, here) && !matches.some(({ name }) => normalizeText(name) === words);
  const firstAt = matches.findIndex(({ value }) => movable.has(value));
  const first = matches[firstAt]?.value ?? (canCreate ? CREATE_VALUE : "");
  const rows = matches.slice(0, Math.max(0, firstAt) + (drawn.words === words ? drawn.rows : FIRST_ROWS));
  const drawAhead = ({ target }: UIEvent) => {
    if (!(target instanceof HTMLElement) || rows.length === matches.length) return;
    if (target.scrollTop + 2 * target.clientHeight > target.scrollHeight) setDrawn({ words, rows: rows.length * 2 });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new search selects its first result again
  useEffect(() => {
    setSelected(first);
  }, [first, words]);

  const close = () => useLibraryOrganizeStore.getState().move(null);
  const run = (action: () => void) => () => {
    close();
    action();
  };

  return (
    <CommandDialogShell
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      label={t(($) => $.library.organize.menu.moveTo)}
      shouldFilter={false}
      onScrollCapture={drawAhead}
      loop
      value={selected}
      onValueChange={setSelected}
      query={query}
      onQueryChange={setQuery}
      placeholder={movePrompt(items)}
      className="w-[min(34rem,92vw)]"
    >
      <Command.Empty className="py-6 text-center text-sm text-muted-foreground">
        {t(($) => $.library.organize.move.noMatches)}
      </Command.Empty>
      {rows.map(({ value, name, place, depth, folder }) => {
        const enabled = movable.has(value);
        const isHere = !enabled && !inside.has(place.folder ?? "");
        return (
          <Command.Item
            key={value}
            value={value}
            disabled={!enabled}
            onSelect={run(() => moveTo(items, place))}
            className={cn(COMMAND_ROW, "data-[disabled=true]:opacity-45")}
            style={words ? undefined : { paddingLeft: 10 + depth * INDENT_PX }}
          >
            <span className="flex w-[22px] shrink-0 justify-center">
              {folder ? (
                <FolderMark color={folder.color} projects={infoOf(folder).covers} className="h-[22px] w-[17px]" />
              ) : (
                <WorkspaceShelf projects={workspaces.find(({ id }) => id === place.workspace)?.covers ?? []} />
              )}
            </span>
            <span className={cn("min-w-0 truncate", !folder && "font-medium")}>{name}</span>
            {isHere ? (
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {t(($) => $.library.organize.move.here)}
              </span>
            ) : null}
            {enabled && words && folder ? (
              <span className="ml-auto max-w-[50%] shrink-0 truncate pl-3 text-xs text-muted-foreground">
                {placePath(layout, folderHome(folder))}
              </span>
            ) : null}
          </Command.Item>
        );
      })}
      {canCreate ? (
        <Command.Item
          value={CREATE_VALUE}
          onSelect={run(() => moveToNewFolder(here, items, typed))}
          className={COMMAND_ITEM}
        >
          <span className="flex w-[22px] shrink-0 justify-center">
            <FolderPlus aria-hidden className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 truncate">{t(($) => $.library.organize.move.create, { name: typed })}</span>
        </Command.Item>
      ) : null}
    </CommandDialogShell>
  );
}
