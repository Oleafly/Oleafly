import type { ActionRecord } from "@oleafly/actions";
import type { SnippetRecord } from "@oleafly/snippets";
import { Command } from "cmdk";
import { Braces, ChevronLeft, ChevronRight, Pencil, Plus, RotateCcw, Settings2, ShieldAlert, Square } from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { COMMAND_GROUP, COMMAND_ITEM } from "@/components/ui/command-dialog";
import { EmptyArt } from "@/components/ui/empty-art";
import { SEARCH_INPUT } from "@/components/ui/input";
import { KbdShortcut } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { insertSnippetAtCursor } from "@/features/snippets/insert-at-cursor";
import { snippetDialectForPath, snippetLanguageForPath } from "@/features/snippets/language";
import { openSnippetSettings } from "@/features/snippets/open-settings";
import { collectionName, snippetFits, snippetName } from "@/features/snippets/records";
import { wrapsFirst } from "@/features/snippets/selection";
import { useSnippetStore } from "@/features/snippets/store";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { shortcutKey } from "@/store/shortcuts";
import { preloadActionDialogs } from "./ActionHosts";
import { ActionIcon } from "./icons";
import { heldText, lowerKeyShield } from "./key-shield";
import { useProjectLanguage } from "./language";
import { groupRecords, matchesWords, searchText, usableActions } from "./library-view";
import { editActionRecord, newAction, openActionSettings } from "./open-settings";
import { prepareRuns, runAction, runAgain, stopRun } from "./runner";
import { lastManualRun, useRunStore } from "./runs";
import { startLoadingActions, useActionStore } from "./store";

const ROW = cn(COMMAND_ITEM, "group h-9 gap-2.5 rounded-md px-2");
const SNIPPETS_BESIDE_ACTIONS = 6;
/** The rest is one more word away. */
const SNIPPETS_SHOWN = 200;

function RestrictedNote({ projectId }: Readonly<{ projectId: string | null }>) {
  const { t } = useTranslation(["automation", "shell"]);
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, projectId));
  const trusting = useFolderAccessStore((state) => state.trusting !== null);
  const grant = useFolderAccessStore((state) => state.grant);
  if (!restricted) return null;
  return (
    <div className="flex items-center gap-2 border-b py-1.5 pl-3.5 pr-1.5 text-xs text-muted-foreground">
      <ShieldAlert aria-hidden className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <span className="min-w-0 flex-1">{t(($) => $.automation.menu.restricted)}</span>
      <Button type="button" variant="ghost" size="sm" disabled={trusting} onClick={() => void grant("folder")}>
        {t(($) => $.shell.openedFolder.trust.trustFolder)}
      </Button>
    </div>
  );
}

function ActionRow({ record, onRun, onStop, onEdit }: Readonly<{ record: ActionRecord; onRun: () => void; onStop: (run: string) => void; onEdit: () => void }>) {
  const { t } = useTranslation(["automation"]);
  const running = useRunStore((state) => state.runs.find((run) => run.actionId === record.id && run.state === "running")?.id);
  return (
    <Command.Item value={`action:${record.id}`} onSelect={running ? () => onStop(running) : onRun} className={ROW}>
      {running ? <Spinner size="sm" className="shrink-0" /> : <ActionIcon name={record.icon} className="text-muted-foreground" />}
      <span className="min-w-0 truncate">{record.name}</span>
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t(($) => $.automation.menu.edit, { name: record.name })}
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
          className="hidden size-6 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground group-data-[selected=true]:flex"
        >
          <Pencil aria-hidden className="size-3.5" />
        </button>
        {running ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Square aria-hidden className="size-3" />
            {t(($) => $.automation.run.stop)}
          </span>
        ) : record.keys ? (
          <KbdShortcut keys={record.keys} size="sm" className="gap-0.5" />
        ) : null}
      </span>
    </Command.Item>
  );
}

function SnippetRow({ record, onInsert }: Readonly<{ record: SnippetRecord; onInsert: () => void }>) {
  return (
    <Command.Item value={`snippet:${record.collection}:${record.id}`} onSelect={onInsert} className={ROW}>
      <Braces aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{snippetName(record)}</span>
      {record.keys ? <KbdShortcut keys={record.keys} size="sm" className="ml-auto shrink-0 gap-0.5" /> : record.trigger ? <code className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{record.trigger}</code> : null}
    </Command.Item>
  );
}

function useFittingSnippets(query: string): readonly SnippetRecord[] {
  const records = useSnippetStore((state) => state.library.records);
  const activePath = useFilesStore((state) => state.activePath);
  useEffect(() => {
    void useSnippetStore.getState().load();
  }, []);
  return useMemo(() => {
    const language = snippetLanguageForPath(activePath);
    const dialect = snippetDialectForPath(activePath);
    return wrapsFirst(records.filter((record) => record.regex === null && record.expand !== "auto" && snippetFits(record, language, dialect) && matchesWords(`${snippetName(record)} ${record.trigger ?? ""}`, query)));
  }, [activePath, query, records]);
}

function byCollection(records: readonly SnippetRecord[]): [string, SnippetRecord[]][] {
  const groups = new Map<string, SnippetRecord[]>();
  for (const record of records) {
    const group = groups.get(record.collection);
    if (group) group.push(record);
    else groups.set(record.collection, [record]);
  }
  return [...groups];
}

/** `close` hides the menu, then does the work with the editor in focus. */
export function ActionsMenu({ close }: Readonly<{ close: (work?: () => void) => void }>) {
  const { t } = useTranslation(["automation"]);
  const language = useProjectLanguage();
  const projectId = useFilesStore((state) => state.projectId);
  const records = useActionStore((state) => state.records);
  const state = useActionStore((store) => store.state);
  const ready = useActionStore((store) => store.status === "ready");
  const snippetFiles = useSnippetStore((store) => store.files);
  const lastRun = useRunStore((store) => lastManualRun(store.runs));
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<"actions" | "snippets">("actions");
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Not deferred: Enter right after typing has to find what was typed.
  const search = query;
  const snippets = useFittingSnippets(search);
  useLayoutEffect(() => {
    // Only now does the search field have the focus. Letters can still come in while the menu is being drawn.
    setQuery(heldText());
    lowerKeyShield();
  }, []);
  useEffect(() => {
    preloadActionDialogs();
    startLoadingActions();
    if (projectId) prepareRuns(projectId).catch(() => {});
  }, [projectId]);
  const usable = useMemo(() => usableActions({ records, state }, language), [language, records, state]);
  const texts = useMemo(() => new Map(usable.map((record) => [record.id, searchText(record)])), [usable]);
  const shown = useMemo(() => (search.trim() ? usable.filter((record) => matchesWords(texts.get(record.id) ?? "", search)) : usable), [search, texts, usable]);
  const groups = useMemo(() => groupRecords(shown), [shown]);
  const onSnippets = page === "snippets";

  const go = (next: typeof page) => {
    setPage(next);
    setQuery("");
    // A click on a row or on the arrow takes the focus along.
    input.current?.focus();
  };
  const edit = (record: ActionRecord) => close(() => editActionRecord(record));
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (onSnippets && !query && (event.key === "Backspace" || event.key === "ArrowLeft")) {
      event.preventDefault();
      go("actions");
    } else if (!onSnippets && !query && event.key === "ArrowRight") {
      event.preventDefault();
      go("snippets");
    } else if (event.key === "F2") {
      const record = usable.find((entry) => value === `action:${entry.id}`);
      if (!record) return;
      event.preventDefault();
      edit(record);
    }
  };
  const insert = (record: SnippetRecord) => close(() => insertSnippetAtCursor(record.id));

  return (
    <Command shouldFilter={false} value={value} onValueChange={setValue} label={t(($) => $.automation.menu.title)}>
      <div className="flex items-center gap-1 border-b px-1.5">
        {onSnippets ? (
          <TooltipIconButton label={t(($) => $.automation.menu.back)} tone="muted" onClick={() => go("actions")}>
            <ChevronLeft className="size-4" />
          </TooltipIconButton>
        ) : null}
        <Command.Input
          ref={input}
          autoFocus
          value={query}
          onValueChange={setQuery}
          {...SEARCH_INPUT}
          onKeyDown={onKeyDown}
          data-testid="actions-menu-search"
          placeholder={onSnippets ? t(($) => $.automation.menu.searchSnippets) : t(($) => $.automation.menu.search)}
          className="h-10 min-w-0 flex-1 bg-transparent px-2 text-sm placeholder:text-muted-foreground"
        />
      </div>
      <RestrictedNote projectId={projectId} />
      <Command.List className="max-h-[min(26rem,60vh)] overflow-y-auto p-1.5">
        {onSnippets ? (
          byCollection(snippets.slice(0, SNIPPETS_SHOWN)).map(([collection, list]) => (
            <Command.Group key={collection} heading={collectionName(collection, snippetFiles)} className={COMMAND_GROUP}>
              {list.map((record) => <SnippetRow key={record.id} record={record} onInsert={() => insert(record)} />)}
            </Command.Group>
          ))
        ) : (
          <>
            {lastRun && !search.trim() && lastRun.state !== "running" ? (
              <Command.Item value="again" onSelect={() => close(() => void runAgain(lastRun))} className={ROW}>
                <RotateCcw aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{t(($) => $.automation.menu.runAgain, { name: lastRun.action.name })}</span>
                <KbdShortcut keys={shortcutKey("runLastAction")} size="sm" className="ml-auto shrink-0 gap-0.5" />
              </Command.Item>
            ) : null}
            {groups.map((group) => (
              <Command.Group key={group.key} heading={group.name} className={COMMAND_GROUP}>
                {group.records.map((record) => <ActionRow key={record.id} record={record} onRun={() => close(() => void runAction(record))} onStop={(run) => close(() => stopRun(run))} onEdit={() => edit(record)} />)}
              </Command.Group>
            ))}
            {search.trim() ? (
              snippets.length > 0 ? (
                <Command.Group heading={t(($) => $.automation.menu.snippets)} className={COMMAND_GROUP}>
                  {snippets.slice(0, SNIPPETS_BESIDE_ACTIONS).map((record) => <SnippetRow key={`${record.collection}:${record.id}`} record={record} onInsert={() => insert(record)} />)}
                </Command.Group>
              ) : null
            ) : snippets.length > 0 ? (
              <Command.Group heading={t(($) => $.automation.menu.snippets)} className={COMMAND_GROUP}>
                <Command.Item value="open-snippets" onSelect={() => go("snippets")} className={ROW}>
                  <Braces aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate">{t(($) => $.automation.menu.insertSnippet)}</span>
                  <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                    {snippets.length}
                    <ChevronRight aria-hidden className="size-4" />
                  </span>
                </Command.Item>
              </Command.Group>
            ) : null}
          </>
        )}
        {ready ? (
          <Command.Empty className="flex flex-col items-center gap-3 px-4 py-6 text-center text-sm text-muted-foreground">
            <EmptyArt name={onSnippets ? "snippets" : "actions"} className="max-w-[10rem]" />
            {onSnippets ? t(($) => $.automation.menu.noSnippets) : t(($) => $.automation.menu.empty)}
          </Command.Empty>
        ) : null}
      </Command.List>
      <div className="flex items-center justify-between gap-1 border-t p-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={() => close(() => newAction({ name: shown.length === 0 && snippets.length === 0 ? query.trim() : "" }))}>
          <Plus aria-hidden />
          {t(($) => $.automation.menu.create)}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => close(() => (onSnippets ? openSnippetSettings() : openActionSettings()))}>
          <Settings2 aria-hidden />
          {t(($) => $.automation.menu.manage)}
        </Button>
      </div>
    </Command>
  );
}
