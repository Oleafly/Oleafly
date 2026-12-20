import { EmptyArt } from "@/components/ui/empty-art";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Command, defaultFilter } from "cmdk";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "lucide-react";
import { LeafLogo } from "@/components/layout/LeafLogo";
import {
  type AppContext,
  type CommandChoice,
  type CommandContribution,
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
import { useModalLayer } from "@/components/ui/use-modal-accessibility";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
import { COMMAND_GROUP, COMMAND_ITEM, CommandDialogShell } from "@/components/ui/command-dialog";
import { CommandFooter, CommandRowContent } from "@/components/ui/command-row";
import { documentChoices } from "@/contributions/quick-commands";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { FROSTED, cn } from "@/lib/utils";

interface Entry {
  command: CommandContribution;
  label: string;
  search: string;
  group: string;
  keys?: string;
  hint?: string;
  icon: ReactNode;
  alias?: string;
  document?: boolean;
}

interface Page {
  id: string;
  title: string;
  choices: readonly CommandChoice[];
}

interface Action {
  id: string;
  label: string;
  run: () => void;
}

const CHOICE_PREFIX = "choice:";
const DOCUMENT_PREFIX = "document:";
const ROOT_DOCUMENTS = 5;
const MONOCHROME = ["currentColor"] as const;

function entriesFor(ctx: AppContext, fallbackGroup: string): Entry[] {
  return commandsFor("palette", ctx).map((command) => {
    const label = commandLabel(command, ctx);
    return {
      command,
      label,
      search: `${label} ${commandKeywords(command, ctx)} ${commandAliasSearchText(command.slash)}`,
      group: commandGroup(command, ctx) ?? fallbackGroup,
      keys: commandKeys(command, ctx) || undefined,
      hint: commandHint(command, ctx) || undefined,
      icon: command.icon?.(ctx),
      alias: command.slash?.[0] ? `/${command.slash[0]}` : undefined,
    };
  });
}

function documentEntries(ctx: AppContext, group: string): Entry[] {
  return documentChoices(ctx).map((choice) => ({
    command: {
      id: `${DOCUMENT_PREFIX}${choice.id}`,
      surfaces: ["palette"],
      label: () => choice.label,
      order: 0,
      run: choice.run,
    },
    label: choice.label,
    search: choice.label,
    group,
    icon: choice.icon,
    document: true,
  }));
}

function ranked<T>(items: readonly T[], query: string, text: (item: T) => string): T[] {
  return items
    .map((item) => ({ item, score: defaultFilter(text(item), query) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ item }) => item);
}

function grouped(entries: readonly Entry[]): [string, Entry[]][] {
  const byGroup = new Map<string, Entry[]>();
  for (const entry of entries) {
    const list = byGroup.get(entry.group);
    if (list) list.push(entry);
    else byGroup.set(entry.group, [entry]);
  }
  return [...byGroup.entries()];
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
      if (useTourStore.getState().activeTourId) return;
      if (matchesShortcut(event, useShortcutStore.getState().bindings.commandPalette)) {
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

function ActionPanel({ actions, onDone }: Readonly<{ actions: readonly Action[]; onDone: () => void }>) {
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

type Section = [heading: string, prefix: string, entries: Entry[]];

interface Labels {
  run: string;
  open: string;
  choose: string;
  addFavorite: string;
  removeFavorite: string;
  copyName: string;
  changeShortcut: string;
}

function firstValueOf(page: Page | null, choices: readonly CommandChoice[], sections: readonly Section[]): string {
  if (page) return choices[0] ? `${CHOICE_PREFIX}${choices[0].id}` : "";
  const [, prefix, list] = sections[0] ?? [];
  return prefix && list?.[0] ? `${prefix}${list[0].command.id}` : "";
}

function primaryLabel(labels: Labels, onPage: boolean, entry: Entry | null): string | undefined {
  if (onPage) return labels.choose;
  if (!entry) return undefined;
  return entry.command.choices || entry.document ? labels.open : labels.run;
}

function entryActions(
  entry: Entry,
  labels: Labels,
  favorite: boolean,
  run: (entry: Entry) => void,
  close: () => void,
): Action[] {
  const actions: Action[] = [
    { id: "run", label: primaryLabel(labels, false, entry) ?? labels.run, run: () => run(entry) },
    {
      id: "favorite",
      label: favorite ? labels.removeFavorite : labels.addFavorite,
      run: () => useCommandPaletteStore.getState().toggleFavorite(entry.command.id),
    },
    { id: "copy", label: labels.copyName, run: () => void navigator.clipboard?.writeText(entry.label) },
    {
      id: "shortcut",
      label: labels.changeShortcut,
      run: () => {
        close();
        useSettingsStore.getState().openSettingsAt("shortcuts");
      },
    },
  ];
  return entry.document ? actions.filter((action) => action.id !== "shortcut") : actions;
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

function EntryRow({
  entry,
  prefix,
  showGroup,
  favorite,
  onRun,
}: Readonly<{ entry: Entry; prefix: string; showGroup: boolean; favorite: boolean; onRun: (entry: Entry) => void }>) {
  const alias = entry.keys ? undefined : entry.alias;
  return (
    <Command.Item
      value={`${prefix}${entry.command.id}`}
      onSelect={() => onRun(entry)}
      aria-keyshortcuts={ariaKeyShortcuts(entry.keys)}
      className={COMMAND_ITEM}
    >
      <CommandRowContent
        icon={entry.icon}
        title={entry.label}
        subtitle={showGroup ? entry.group : undefined}
        keys={entry.keys}
        alias={alias}
        hint={entry.keys || alias ? undefined : entry.hint}
        favorite={favorite}
        opensPage={entry.command.choices !== undefined}
      />
    </Command.Item>
  );
}

function SectionRows({
  sections,
  searching,
  favorites,
  onRun,
}: Readonly<{ sections: readonly Section[]; searching: boolean; favorites: readonly string[]; onRun: (entry: Entry) => void }>) {
  return sections.map(([heading, prefix, list]) => (
    <Command.Group key={`${prefix}${heading}`} heading={heading} className={COMMAND_GROUP}>
      {list.map((entry) => (
        <EntryRow
          key={entry.command.id}
          entry={entry}
          prefix={prefix}
          showGroup={searching || (prefix !== "cmd:" && prefix !== "doc:")}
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
  const byId = useMemo(
    () => new Map([...entries, ...documents].map((entry) => [entry.command.id, entry])),
    [documents, entries],
  );

  const sections = useMemo((): Section[] => {
    const search = query.trim();
    if (search) {
      const pool = ctx.projectId ? [...entries, ...documents] : [...documents, ...entries];
      return grouped(ranked(pool, search, (entry) => entry.search)).map(([heading, list]) => [heading, "cmd:", list]);
    }
    const pinned = favorites.flatMap((id) => byId.get(id) ?? []);
    const used = recent.filter((id) => !favorites.includes(id)).flatMap((id) => byId.get(id) ?? []);
    const head: Section[] = [];
    if (pinned.length) head.push([t(($) => $.shell.commandPalette.favorites), "fav:", pinned]);
    if (used.length) head.push([t(($) => $.shell.commandPalette.recent), "recent:", used]);
    const shownDocuments = ctx.projectId ? [] : documents.filter((entry) => !favorites.includes(entry.command.id) && !recent.includes(entry.command.id));
    if (shownDocuments.length) head.push([documentsGroup, "doc:", shownDocuments.slice(0, ROOT_DOCUMENTS)]);
    return [...head, ...grouped(entries).map(([heading, list]): Section => [heading, "cmd:", list])];
  }, [byId, ctx.projectId, documents, documentsGroup, entries, favorites, query, recent, t]);

  const choices = useMemo(() => {
    if (!page) return [];
    const search = query.trim();
    return search ? ranked(page.choices, search, (choice) => `${choice.label} ${choice.keywords ?? ""}`) : [...page.choices];
  }, [page, query]);

  const firstValue = firstValueOf(page, choices, sections);
  useEffect(() => {
    setSelectedValue(firstValue);
  }, [firstValue]);

  const selectedEntry = page ? null : byId.get(selectedValue.slice(selectedValue.indexOf(":") + 1)) ?? null;

  const runEntry = (entry: Entry) => {
    useCommandPaletteStore.getState().noteRun(entry.command.id);
    const list = entry.command.choices?.(ctx);
    if (list) {
      setPage({ id: entry.command.id, title: entry.label, choices: list });
      setQuery("");
      return;
    }
    entry.command.run(ctx);
    close();
  };

  const labels: Labels = {
    run: t(($) => $.shell.commandPalette.run),
    open: t(($) => $.common.actions.open),
    choose: t(($) => $.shell.commandPalette.choose),
    addFavorite: t(($) => $.shell.commandPalette.addFavorite),
    removeFavorite: t(($) => $.shell.commandPalette.removeFavorite),
    copyName: t(($) => $.shell.commandPalette.copyName),
    changeShortcut: t(($) => $.shell.commandPalette.changeShortcut),
  };
  const actions = selectedEntry
    ? entryActions(selectedEntry, labels, favorites.includes(selectedEntry.command.id), runEntry, close)
    : [];
  const primary = primaryLabel(labels, page !== null, selectedEntry);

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
              <span className="truncate">{page ? page.title : "Oleafly"}</span>
            </>
          }
          primary={primary}
          actions={selectedEntry ? { label: t(($) => $.shell.commandPalette.actions), keys: shortcutKey("commandPalette") } : undefined}
        />
      }
      overlay={actionsOpen && selectedEntry ? <ActionPanel actions={actions} onDone={() => toggleActions(false)} /> : null}
    >
      <Command.Empty className="flex flex-col items-center gap-3 py-6 text-center text-sm text-muted-foreground">
        <EmptyArt name="commands" className="max-w-[10rem]" />
        {t(($) => $.shell.commandPalette.empty)}
      </Command.Empty>

      {page ? (
        <ChoiceRows title={page.title} choices={choices} onDone={close} />
      ) : (
        <SectionRows sections={sections} searching={query.trim() !== ""} favorites={favorites} onRun={runEntry} />
      )}
    </CommandDialogShell>
  );
}
