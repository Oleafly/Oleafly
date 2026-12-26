import { EmptyArt } from "@/components/ui/empty-art";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { pressedKey } from "@oleafly/editor/pressed-key";
import { getEditorView } from "@/components/editor/cm/controller";
import { LeafLogo } from "@/components/layout/LeafLogo";
import {
  type AppContext,
  type CommandChoice,
  commandGroup,
  commandHint,
  commandKeys,
  commandKeywords,
  commandLabel,
  commandsFor,
} from "@oleafly/registry";
import { useSettingsStore } from "@/store/settings";
import { useFilesStore } from "@/store/files";
import { useCommandPaletteStore } from "@/store/command-palette";
import { useTheme } from "@/lib/theme";
import { commandAliasSearchText } from "@/lib/command-search";
import { matchesShortcut, shortcutKey, useShortcutStore } from "@/store/shortcuts";
import { useTourStore } from "@/store/tours";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { logError } from "@/lib/log";
import { useModalLayer } from "@/components/ui/use-modal-accessibility";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { COMMAND_GROUP, COMMAND_ITEM, CommandDialogShell } from "@/components/ui/command-dialog";
import { CommandFooter, CommandRowContent } from "@/components/ui/command-row";
import {
  firstRows,
  grouped,
  MATCH_LIMIT,
  PAGE_LIMIT,
  roomLeft,
  type PaletteAction,
  type PaletteEntry,
  type PalettePageId,
  type Scored,
  scored,
  scoredByWords,
  scoredCommands,
  SEARCH_LIMIT,
} from "@/components/layout/palette-entry";
import { documentChoices } from "@/contributions/quick-commands";
import { useProjectLanguage } from "@/features/actions/language";
import { useRunStore } from "@/features/actions/runs";
import { useActionStore } from "@/features/actions/store";
import { useSnippetStore } from "@/features/snippets/store";
import { loadNamespace } from "@/i18n";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { recordingShortcut } from "@/lib/native-dock-shortcuts";
import { FROSTED, cn } from "@/lib/utils";

interface Page {
  id: string;
  title: string;
  choices: readonly CommandChoice[];
  /** Shows a list that stays live instead of the choices. */
  live: PalettePageId | null;
}

const CHOICE_PREFIX = "choice:";
const DOCUMENT_PREFIX = "document:";
const ROOT_DOCUMENTS = 5;
/** More than fit in the list. The others follow without holding up what is typed. */
const FIRST_ROWS = 20;
const ROW = cn(COMMAND_ITEM, "[contain-intrinsic-size:auto_2.5rem] [content-visibility:auto]");
const MONOCHROME = ["currentColor"] as const;
const PAGES: readonly string[] = ["actions", "snippets", "runs", "files"] satisfies readonly PalettePageId[];

const isPage = (page: string | undefined): page is PalettePageId => page !== undefined && PAGES.includes(page);

function entriesFor(ctx: AppContext, fallbackGroup: string): PaletteEntry[] {
  return commandsFor("palette", ctx).map((command) => {
    const label = commandLabel(command, ctx);
    return {
      kind: "command",
      command,
      label,
      search: `${label} ${commandKeywords(command, ctx)} ${commandAliasSearchText(command.slash)}`,
      group: commandGroup(command, ctx) ?? fallbackGroup,
      keys: commandKeys(command, ctx) || undefined,
      hint: commandHint(command, ctx) || undefined,
      icon: command.icon?.(ctx),
      alias: command.slash?.[0] ? `/${command.slash[0]}` : undefined,
      primary: command.choices || command.page ? "open" : undefined,
    };
  });
}

function documentEntries(ctx: AppContext, group: string): PaletteEntry[] {
  return documentChoices(ctx).map((choice) => ({
    kind: "document",
    command: { id: `${DOCUMENT_PREFIX}${choice.id}`, run: choice.run },
    label: choice.label,
    search: choice.label,
    group,
    icon: choice.icon,
    primary: "open",
  }));
}

function ranked<T>(items: readonly T[], query: string, text: (item: T) => string): T[] {
  return scored(items, query, text).map(({ item }) => item);
}

type Source = typeof import("@/features/actions/palette-source");
const NO_ENTRIES: readonly PaletteEntry[] = [];

/** Actions, snippets, runs and files of the open project. Their code loads with the first look at the palette. */
function useProjectEntries(open: boolean, projectId: string | null) {
  const [source, setSource] = useState<Source | null>(null);
  const active = open && projectId !== null;
  useEffect(() => {
    if (!active || projectId === null) return;
    let current = true;
    void Promise.all([import("@/features/actions/palette-source"), loadNamespace("automation")]).then(
      ([module]) => {
        if (!current) return;
        setSource(module);
        module.preparePalette(projectId);
      },
      (error: unknown) => void logError("load the palette's lists", error),
    );
    void useSnippetStore.getState().load();
    return () => {
      current = false;
    };
  }, [active, projectId]);
  const shown = active ? source : null;
  const records = useActionStore((state) => state.records);
  const state = useActionStore((store) => store.state);
  const useCounts = useActionStore((store) => store.useCounts);
  const library = useSnippetStore((store) => store.library);
  const snippetFiles = useSnippetStore((store) => store.files);
  const runs = useRunStore((store) => store.runs);
  const tree = useFilesStore((store) => store.tree);
  const activePath = useFilesStore((store) => store.activePath);
  const language = useProjectLanguage();
  const actions = useMemo(() => shown?.actionEntries({ records, state, useCounts }, language, runs) ?? NO_ENTRIES, [language, records, runs, shown, state, useCounts]);
  const snippets = useMemo(() => shown?.snippetEntries({ library, files: snippetFiles }, activePath) ?? NO_ENTRIES, [activePath, library, shown, snippetFiles]);
  const ran = useMemo(() => shown?.runEntries(runs, projectId) ?? NO_ENTRIES, [projectId, runs, shown]);
  const files = useMemo(() => shown?.fileEntries(tree) ?? NO_ENTRIES, [shown, tree]);
  const pages = useMemo((): Record<PalettePageId, readonly PaletteEntry[]> => ({ actions, snippets, runs: ran, files }), [actions, files, ran, snippets]);
  return { source: shown, pages };
}

/** Off macOS, Ctrl+K opens the palette and is also the key that Emacs mode cuts to the end of the line with. */
function emacsKillsLine(event: KeyboardEvent): boolean {
  if (pressedKey(event) !== "k" || !event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
  if (useSettingsStore.getState().editorKeymap !== "emacs") return false;
  return getEditorView()?.contentDOM.contains(document.activeElement) ?? false;
}

function usePaletteShortcuts({
  open,
  page,
  actionsOpen,
  setOpen,
  setActionsOpen,
  back,
}: Readonly<{
  open: boolean;
  page: Page | null;
  actionsOpen: boolean;
  setOpen: (open: boolean) => void;
  setActionsOpen: (open: boolean) => void;
  back: () => void;
}>) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (useTourStore.getState().activeTourId || recordingShortcut()) return;
      if (matchesShortcut(event, useShortcutStore.getState().bindings.commandPalette)) {
        if (!open && emacsKillsLine(event)) return;
        event.preventDefault();
        event.stopPropagation();
        if (open) setActionsOpen(!actionsOpen);
        else setOpen(true);
        return;
      }
      if (!open || event.key !== "Escape" || event.isComposing) return;
      if (!actionsOpen && !page) return;
      event.preventDefault();
      event.stopPropagation();
      if (actionsOpen) setActionsOpen(false);
      else back();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [actionsOpen, back, open, page, setActionsOpen, setOpen]);
}

/** The palette's field has the focus before any effect runs, so what had it is noted as the palette opens. */
function useReturnFocus(open: boolean) {
  const opener = useRef<Element | null>(null);
  useEffect(
    () =>
      useSettingsStore.subscribe((state, before) => {
        if (state.paletteOpen && !before.paletteOpen) opener.current = document.activeElement;
      }),
    [],
  );
  useEffect(() => {
    if (open || !opener.current) return;
    const back = opener.current;
    opener.current = null;
    // The palette leaves the page after this effect. By then a command may have moved the focus on purpose.
    const timer = setTimeout(() => {
      if (document.activeElement === document.body && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);
}

function ActionPanel({ actions, onDone, close }: Readonly<{ actions: readonly PaletteAction[]; onDone: () => void; close: () => void }>) {
  const { t } = useTranslation(["shell"]);
  const [query, setQuery] = useState("");
  const shown = query.trim() ? ranked(actions, query, (action) => action.label) : actions;
  return (
    <Command
      label={t(($) => $.shell.commandPalette.actions)}
      shouldFilter={false}
      data-testid="command-palette-actions"
      className={cn("absolute bottom-12 right-2 z-10 w-72 overflow-hidden rounded-xl border shadow-2xl", FROSTED)}
    >
      <Command.List className="max-h-64 overflow-auto p-1.5">
        {shown.map((action) => (
          <Command.Item
            key={action.id}
            value={action.id}
            onSelect={() => {
              if (action.closes) close();
              action.run();
              onDone();
            }}
            className={COMMAND_ITEM}
          >
            {action.label}
          </Command.Item>
        ))}
      </Command.List>
      <Command.Input
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder={t(($) => $.shell.commandPalette.searchActions)}
        className="h-10 w-full border-t border-border/60 bg-transparent px-3 text-sm placeholder:text-muted-foreground"
      />
    </Command>
  );
}

type Section = [heading: string, prefix: string, entries: readonly PaletteEntry[]];

interface Labels {
  run: string;
  open: string;
  insert: string;
  choose: string;
  addFavorite: string;
  removeFavorite: string;
  copyName: string;
  changeShortcut: string;
}

function firstValueOf(page: Page | null, choices: readonly CommandChoice[], sections: readonly Section[]): string {
  if (page && !page.live) return choices[0] ? `${CHOICE_PREFIX}${choices[0].id}` : "";
  const [, prefix, list] = sections[0] ?? [];
  return prefix && list?.[0] ? `${prefix}${list[0].command.id}` : "";
}

function primaryLabel(labels: Labels, choosing: boolean, entry: PaletteEntry | null): string | undefined {
  if (choosing) return labels.choose;
  return entry ? labels[entry.primary ?? "run"] : undefined;
}

function entryActions(
  entry: PaletteEntry,
  labels: Labels,
  favorite: boolean,
  run: (entry: PaletteEntry) => void,
  close: () => void,
): PaletteAction[] {
  const primary = { id: "run", label: primaryLabel(labels, false, entry) ?? labels.run, run: () => run(entry) };
  // Runs and typed commands come and go, so there is nothing to keep.
  const kept = entry.kind !== "run" && entry.kind !== "once";
  return [
    primary,
    ...(entry.actions?.() ?? []),
    ...(kept
      ? [
          {
            id: "favorite",
            label: favorite ? labels.removeFavorite : labels.addFavorite,
            run: () => useCommandPaletteStore.getState().toggleFavorite(entry.command.id),
          },
        ]
      : []),
    ...(entry.kind === "command" || entry.kind === "document"
      ? [{ id: "copy", label: labels.copyName, run: () => void navigator.clipboard?.writeText(entry.label) }]
      : []),
    ...(entry.kind === "command"
      ? [
          {
            id: "shortcut",
            label: labels.changeShortcut,
            run: () => {
              close();
              useSettingsStore.getState().openSettingsAt("shortcuts");
            },
          },
        ]
      : []),
  ];
}

function ChoiceRows({
  title,
  choices,
  onDone,
}: Readonly<{ title: string; choices: readonly CommandChoice[]; onDone: () => void }>) {
  return (
    <Command.Group heading={title} className={COMMAND_GROUP}>
      {choices.map((choice) => (
        <Command.Item
          key={choice.id}
          value={`${CHOICE_PREFIX}${choice.id}`}
          onSelect={() => {
            choice.run();
            onDone();
          }}
          className={COMMAND_ITEM}
        >
          <CommandRowContent icon={choice.icon} title={choice.label} current={choice.current} />
        </Command.Item>
      ))}
    </Command.Group>
  );
}

const EntryRow = memo(function EntryRow({
  entry,
  prefix,
  showGroup,
  favorite,
  onRun,
}: Readonly<{ entry: PaletteEntry; prefix: string; showGroup: boolean; favorite: boolean; onRun: (entry: PaletteEntry) => void }>) {
  const alias = entry.keys ? undefined : entry.alias;
  return (
    <Command.Item
      value={`${prefix}${entry.command.id}`}
      onSelect={() => onRun(entry)}
      aria-keyshortcuts={ariaKeyShortcuts(entry.keys)}
      className={ROW}
    >
      <CommandRowContent
        icon={entry.icon}
        title={entry.label}
        subtitle={showGroup ? entry.group : undefined}
        keys={entry.keys}
        alias={alias}
        hint={entry.keys || alias ? undefined : entry.hint}
        favorite={favorite}
        opensPage={entry.command.choices !== undefined || entry.command.page !== undefined}
      />
    </Command.Item>
  );
});

function SectionRows({
  sections,
  searching,
  favorites,
  onRun,
}: Readonly<{ sections: readonly Section[]; searching: boolean; favorites: readonly string[]; onRun: (entry: PaletteEntry) => void }>) {
  return sections.map(([heading, prefix, list]) => (
    <Command.Group key={`${prefix}${heading}`} heading={heading} className={COMMAND_GROUP}>
      {list.map((entry) => (
        <EntryRow
          key={entry.command.id}
          entry={entry}
          prefix={prefix}
          showGroup={(searching && (entry.kind === "command" || entry.kind === "document")) || prefix === "fav:" || prefix === "recent:"}
          favorite={favorites.includes(entry.command.id)}
          onRun={onRun}
        />
      ))}
    </Command.Group>
  ));
}

export function CommandPalette() {
  const open = useSettingsStore((s) => s.paletteOpen);
  useModalLayer(open);
  useReturnFocus(open);
  const setPaletteOpen = useSettingsStore((s) => s.setPaletteOpen);
  const latexTools = useSettingsStore((s) => s.latexTools);
  const favorites = useCommandPaletteStore((s) => s.favorites);
  const recent = useCommandPaletteStore((s) => s.recent);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const listRef = useScrollTopOnChange(`${page?.id ?? ""}:${query}`);
  const [selectedValue, setSelectedValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const projectId = useFilesStore((s) => s.projectId);
  const projectKind = useFilesStore((s) => s.projectKind);
  const engine = useFilesStore((s) => s.engine);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const activePath = useFilesStore((s) => s.activePath);
  const { theme } = useTheme();
  const { t } = useTranslation(["common", "shell"]);

  const close = useCallback(() => setPaletteOpen(false), [setPaletteOpen]);
  const back = useCallback(() => {
    setPage(null);
    setQuery("");
    inputRef.current?.focus();
  }, []);
  const toggleActions = useCallback((next: boolean) => {
    setActionsOpen(next);
    if (!next) requestAnimationFrame(() => inputRef.current?.focus());
  }, []);
  usePaletteShortcuts({ open, page, actionsOpen, setOpen: setPaletteOpen, setActionsOpen: toggleActions, back });

  useEffect(() => {
    if (open) return;
    setQuery("");
    setPage(null);
    setActionsOpen(false);
  }, [open]);

  useEffect(() => {
    if (!E2E_HOOKS || !open) return;
    const setE2eQuery = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return;
      setQuery(event.detail);
    };
    window.addEventListener("oleafly:e2e-command-query", setE2eQuery);
    return () => window.removeEventListener("oleafly:e2e-command-query", setE2eQuery);
  }, [open]);

  const ctx = useMemo<AppContext>(
    () => ({
      projectId,
      projectKind,
      theme,
      documentEngineId: engine.id,
      documentEngineLoaded: engineLoaded,
      activeDocumentPath: activePath,
      latexToolsEnabled: latexTools,
    }),
    [activePath, engine.id, engineLoaded, latexTools, projectId, projectKind, theme],
  );

  const fallbackGroup = t(($) => $.shell.commandGroups.commands);
  const documentsGroup = t(($) => $.shell.omnibar.groups.documents);
  const entries = useMemo(() => (open ? entriesFor(ctx, fallbackGroup) : []), [ctx, fallbackGroup, open]);
  const documents = useMemo(() => (open ? documentEntries(ctx, documentsGroup) : []), [ctx, documentsGroup, open]);
  const { source, pages } = useProjectEntries(open, projectId);
  const live = page?.live ? pages[page.live] : null;
  const once = useMemo(() => (live === null || page?.live === "actions" ? (source?.onceEntries(query) ?? NO_ENTRIES) : NO_ENTRIES), [live, page?.live, query, source]);
  const byId = useMemo(
    () => new Map([...entries, ...documents, ...Object.values(pages).flat(), ...once].map((entry) => [entry.command.id, entry])),
    [documents, entries, once, pages],
  );

  const sections = useMemo((): Section[] => {
    const typed = query.trim();
    const command = typed.startsWith(">");
    const search = command ? typed.slice(1).trim() : typed;
    const onceSections = grouped(once).map(([heading, list]): Section => [heading, "cmd:", list]);
    if (live) {
      const shown = search ? scoredByWords(live, search, PAGE_LIMIT).map(({ item }) => item) : live.slice(0, PAGE_LIMIT);
      return [...grouped(shown).map(([heading, list]): Section => [heading, "cmd:", list]), ...onceSections];
    }
    if (typed) {
      if (command) return [...onceSections, ...grouped(scoredByWords(pages.actions, search, SEARCH_LIMIT).map(({ item }) => item)).map(([heading, list]): Section => [heading, "cmd:", list])];
      const pool = ctx.projectId ? [...entries, ...documents] : [...documents, ...entries];
      const found: Scored<PaletteEntry>[] = [
        ...scoredCommands(pool, search),
        ...[pages.actions, pages.snippets, pages.files].flatMap((list) => scoredByWords(list, search, SEARCH_LIMIT)),
      ]
        .sort((left, right) => right.score - left.score)
        .slice(0, MATCH_LIMIT);
      return [...grouped(found.map(({ item }) => item)).map(([heading, list]): Section => [heading, "cmd:", list]), ...onceSections];
    }
    const pinned = favorites.flatMap((id) => byId.get(id) ?? []);
    const used = recent.filter((id) => !favorites.includes(id)).flatMap((id) => byId.get(id) ?? []);
    const head: Section[] = [];
    if (pinned.length) head.push([t(($) => $.shell.commandPalette.favorites), "fav:", pinned]);
    if (used.length) head.push([t(($) => $.shell.commandPalette.recent), "recent:", used]);
    const shownDocuments = ctx.projectId ? [] : documents.filter((entry) => !favorites.includes(entry.command.id) && !recent.includes(entry.command.id));
    if (shownDocuments.length) head.push([documentsGroup, "doc:", shownDocuments.slice(0, ROOT_DOCUMENTS)]);
    return [...head, ...grouped(entries).map(([heading, list]): Section => [heading, "cmd:", list])];
  }, [byId, ctx.projectId, documents, documentsGroup, entries, favorites, live, once, pages, query, recent, t]);

  const choices = useMemo(() => {
    if (!page) return [];
    const search = query.trim();
    return search ? ranked(page.choices, search, (choice) => `${choice.label} ${choice.keywords ?? ""}`) : [...page.choices];
  }, [page, query]);

  const settled = useDeferredValue(open);
  const shownSections: readonly Section[] = settled || page || query ? sections : firstRows(sections, FIRST_ROWS);
  const room = roomLeft(sections, shownSections);

  const firstValue = firstValueOf(page, choices, sections);
  useEffect(() => {
    setSelectedValue(firstValue);
  }, [firstValue]);

  const choosing = page !== null && page.live === null;
  const selectedEntry = choosing ? null : byId.get(selectedValue.slice(selectedValue.indexOf(":") + 1)) ?? null;

  const runEntry = useCallback((entry: PaletteEntry) => {
    // Files, snippets and actions belong to one project or have a list of their own.
    if (entry.kind === "command" || entry.kind === "document") useCommandPaletteStore.getState().noteRun(entry.command.id);
    const list = entry.command.choices?.(ctx);
    const next = entry.command.page;
    if (list || isPage(next)) {
      setPage({ id: entry.command.id, title: entry.label, choices: list ?? [], live: isPage(next) ? next : null });
      setQuery("");
      // A click on the row takes the focus along.
      inputRef.current?.focus();
      return;
    }
    entry.command.run(ctx);
    close();
  }, [close, ctx]);

  const labels: Labels = {
    run: t(($) => $.shell.commandPalette.run),
    open: t(($) => $.common.actions.open),
    insert: t(($) => $.shell.commandPalette.insert),
    choose: t(($) => $.shell.commandPalette.choose),
    addFavorite: t(($) => $.shell.commandPalette.addFavorite),
    removeFavorite: t(($) => $.shell.commandPalette.removeFavorite),
    copyName: t(($) => $.shell.commandPalette.copyName),
    changeShortcut: t(($) => $.shell.commandPalette.changeShortcut),
  };
  const actions = selectedEntry
    ? entryActions(selectedEntry, labels, favorites.includes(selectedEntry.command.id), runEntry, close)
    : [];
  const primary = primaryLabel(labels, choosing, selectedEntry);
  const preview = selectedEntry?.preview?.();

  const leading = page ? (
    <button
      type="button"
      aria-label={t(($) => $.shell.commandPalette.back)}
      onClick={back}
      className="flex shrink-0 items-center gap-1.5 rounded-md bg-foreground/[0.06] px-2 py-1 text-xs font-medium text-foreground hover:bg-foreground/10"
    >
      <ArrowLeft aria-hidden className="size-3.5" />
      {page.title}
    </button>
  ) : undefined;

  return (
    <CommandDialogShell
      open={open}
      onOpenChange={setPaletteOpen}
      label={t(($) => $.shell.commandPalette.label)}
      shouldFilter={false}
      value={selectedValue}
      onValueChange={setSelectedValue}
      query={query}
      onQueryChange={setQuery}
      inputRef={inputRef}
      onInputKeyDown={(event) => {
        if (page && event.key === "Backspace" && query === "") {
          event.preventDefault();
          back();
        }
      }}
      placeholder={page ? t(($) => $.shell.commandPalette.searchChoices) : t(($) => $.shell.commandPalette.placeholder)}
      leading={leading}
      listRef={listRef}
      footer={
        <CommandFooter
          context={
            <>
              <LeafLogo colours={MONOCHROME} className="size-4 shrink-0" />
              <span className="truncate">{page ? page.title : projectId ? t(($) => $.shell.commandPalette.runOnceHint) : "Oleafly"}</span>
            </>
          }
          primary={primary}
          actions={selectedEntry ? { label: t(($) => $.shell.commandPalette.actions), keys: shortcutKey("commandPalette") } : undefined}
        />
      }
      aside={
        preview ? (
          <aside data-testid="command-palette-preview" aria-label={selectedEntry?.label} className="hidden max-h-[min(60vh,26rem)] w-72 shrink-0 overflow-auto border-l border-border/60 p-3 text-xs sm:block">
            {preview}
          </aside>
        ) : undefined
      }
      overlay={actionsOpen && selectedEntry ? <ActionPanel actions={actions} onDone={() => toggleActions(false)} close={close} /> : null}
    >
      <Command.Empty className="flex flex-col items-center gap-3 py-6 text-center text-sm text-muted-foreground">
        <EmptyArt name={page?.live === "actions" || page?.live === "runs" ? "actions" : page?.live === "snippets" ? "snippets" : "commands"} className="max-w-[10rem]" />
        {t(($) => $.shell.commandPalette.empty)}
      </Command.Empty>

      {choosing ? (
        <ChoiceRows title={page.title} choices={choices} onDone={close} />
      ) : (
        <>
          <SectionRows sections={shownSections} searching={query.trim() !== ""} favorites={favorites} onRun={runEntry} />
          {room > 0 ? <div aria-hidden style={{ height: `${room}rem` }} /> : null}
        </>
      )}
    </CommandDialogShell>
  );
}
