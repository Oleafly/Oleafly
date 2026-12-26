import { useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { RotateCw, Search } from "lucide-react";
import { ImportItems, SelectAllToggle, importOutcome, runSummary, type ImportItem } from "@/components/library/ImportItems";
import { LayoutToggle } from "@/components/library/LayoutToggle";
import { OverleafBrandIcon } from "@/components/settings/IntegrationBrandIcons";
import { ManageSignInsDialog } from "@/components/settings/browser-sign-in/ManageSignInsDialog";
import { SignInOptions } from "@/components/settings/browser-sign-in/SignInOptions";
import { OverleafServerField } from "@/components/library/overleaf/OverleafServerField";
import { OverleafSignOutQuestion } from "@/components/library/overleaf/OverleafSignOutQuestion";
import { OverleafInvitations, OverleafLinkCard } from "@/components/library/overleaf/OverleafJoin";
import { Button } from "@/components/ui/button";
import { Input, SEARCH_INPUT } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { describeError } from "@/lib/app-error";
import { isOverleafError, looksLikeOverleafLink, type OverleafProject } from "@/lib/overleaf";
import { importAndRefresh, openLiveAndRefresh } from "@/lib/overleaf-open";
import { projectModifiedLabel } from "@/lib/project-format";
import { cn, isLinux } from "@/lib/utils";
import { accountsOf, useOverleafImportStore, type OverleafPhase } from "@/store/overleaf-import";
import { useSettingsStore } from "@/store/settings";

type Filter = "all" | "owned" | "shared";
type LibraryTranslate = ReturnType<typeof useTranslation<["library"]>>["t"];

const FILTERS: readonly Filter[] = ["all", "owned", "shared"];
const MAX_NAMED_CARDS = 60;
const TEXT_LINK = "h-auto px-1 text-xs";

function withViewTransition(update: () => void): void {
  const view = document as Document & {
    startViewTransition?: (callback: () => void) => { finished: Promise<void> };
  };
  const reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  if (isLinux || typeof view.startViewTransition !== "function" || reduced) {
    update();
    return;
  }
  const root = document.documentElement;
  root.dataset.overleafImportTransition = "true";
  const clear = () => {
    delete root.dataset.overleafImportTransition;
  };
  view.startViewTransition(() => flushSync(update)).finished.then(clear, clear);
}

function editedLabel(project: OverleafProject): string | undefined {
  const time = project.lastUpdated ? Date.parse(project.lastUpdated) : Number.NaN;
  return Number.isNaN(time) ? undefined : projectModifiedLabel(time / 1000);
}

function filterLabel(t: LibraryTranslate, filter: Filter): string {
  const labels: Record<Filter, string> = {
    all: t(($) => $.library.import.overleaf.filter.all),
    owned: t(($) => $.library.import.overleaf.filter.owned),
    shared: t(($) => $.library.import.overleaf.filter.shared),
  };
  return labels[filter];
}

function ownerLabel(t: LibraryTranslate, project: OverleafProject): string | null {
  if (project.owned) return t(($) => $.library.import.overleaf.ownedByYou);
  if (project.ownerName) return t(($) => $.library.import.overleaf.owner, { name: project.ownerName });
  return null;
}

function overleafItem(t: LibraryTranslate, project: OverleafProject): ImportItem {
  const date = editedLabel(project);
  return {
    id: project.id,
    name: project.name,
    details: [ownerLabel(t, project), date].filter(Boolean).join(" · "),
    date,
    tag: project.archived ? t(($) => $.library.import.overleaf.archived) : undefined,
    importedAs: project.importedAs,
  };
}

function matches(project: OverleafProject, filter: Filter, needle: string): boolean {
  if (filter === "owned" && !project.owned) return false;
  if (filter === "shared" && project.owned) return false;
  if (!needle) return true;
  return `${project.name} ${project.ownerName ?? ""}`.toLocaleLowerCase().includes(needle);
}

function retryImport(id: string): void {
  void importAndRefresh([id]);
}

export function OverleafImportView({
  onOpenProject,
  onDone,
}: Readonly<{ onOpenProject: (projectId: string) => void; onDone: () => void }>) {
  const { t } = useTranslation(["settings"]);
  const phase = useOverleafImportStore((state) => state.phase);
  const open = useOverleafImportStore((state) => state.open);
  const running = useOverleafImportStore((state) => state.run !== null);
  const accounts = useOverleafImportStore((state) => accountsOf(state.status));
  const [managing, setManaging] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    void open();
    return () => useOverleafImportStore.getState().finishRun();
  }, [open]);

  useEffect(() => {
    if (accounts) setAdding(false);
  }, [accounts]);

  const stopAdding = () => {
    setAdding(false);
    void open();
  };

  return (
    <>
      <ImportPhase
        phase={phase}
        running={running}
        adding={adding}
        onStopAdding={stopAdding}
        onManageSignIns={() => setManaging(true)}
        onOpenProject={onOpenProject}
        onDone={onDone}
      />
      <ManageSignInsDialog
        open={managing}
        onOpenChange={setManaging}
        addLabel={t(($) => $.settings.integrations.overleaf.addAccount)}
        onAdd={() => {
          setManaging(false);
          setAdding(true);
        }}
        onSwitched={() => {
          if (useOverleafImportStore.getState().phase === "idle") void open();
        }}
      />
      <OverleafSignOutQuestion />
    </>
  );
}

function ImportPhase({
  phase,
  running,
  adding,
  onStopAdding,
  onManageSignIns,
  onOpenProject,
  onDone,
}: Readonly<{
  phase: OverleafPhase;
  running: boolean;
  adding: boolean;
  onStopAdding: () => void;
  onManageSignIns: () => void;
  onOpenProject: (projectId: string) => void;
  onDone: () => void;
}>) {
  if (adding || phase === "signed-out" || phase === "signing-in") {
    return <SignInPanel onCancel={adding ? onStopAdding : undefined} />;
  }
  if (phase === "idle" || phase === "checking" || phase === "loading") {
    return <LoadingState loading={phase === "loading"} />;
  }
  if (phase === "error") return <ErrorState />;
  if (running) return <ImportRun onOpenProject={onOpenProject} onDone={onDone} />;
  return <ProjectPicker onOpenProject={onOpenProject} onManageSignIns={onManageSignIns} />;
}

function LoadingState({ loading }: Readonly<{ loading: boolean }>) {
  const { t } = useTranslation(["library"]);
  return (
    <output data-testid="overleaf-import-loading" className="flex flex-1 items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
      <Spinner />
      {loading ? t(($) => $.library.import.overleaf.loading) : t(($) => $.library.import.overleaf.checking)}
    </output>
  );
}

function ErrorState() {
  const { t } = useTranslation(["library"]);
  const error = useOverleafImportStore((state) => state.error);
  const open = useOverleafImportStore((state) => state.open);
  const unrecognized = isOverleafError(error, "unrecognized");
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-lg border bg-card px-6 py-8 text-center">
      <p role="alert" className="max-w-md select-text text-sm text-destructive">
        {unrecognized ? describeError(error) : t(($) => $.library.import.overleaf.loadFailed)}
      </p>
      {!unrecognized && error ? (
        <p className="max-w-md select-text text-xs text-muted-foreground">{describeError(error)}</p>
      ) : null}
      <Button type="button" variant="outline" size="sm" onClick={() => void open()}>
        <RotateCw aria-hidden className="size-3.5" />
        {t(($) => $.library.import.tryAgain)}
      </Button>
      <OverleafServerField onChanged={() => void open()} />
    </div>
  );
}

function ProjectPicker({
  onOpenProject,
  onManageSignIns,
}: Readonly<{ onOpenProject: (projectId: string) => void; onManageSignIns: () => void }>) {
  const projects = useOverleafImportStore((state) => state.projects);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const link = looksLikeOverleafLink(query) ? query.trim() : null;
  const visible = useMemo(() => {
    const needle = link ? "" : query.trim().toLocaleLowerCase();
    return projects.filter((project) => matches(project, filter, needle));
  }, [projects, query, filter, link]);

  return (
    <div data-testid="overleaf-import-view" className="flex min-h-0 flex-1 flex-col gap-3">
      <PickerToolbar query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} total={projects.length} />
      <SelectionBar
        visibleIds={visible.filter((project) => !project.importedAs).map((project) => project.id)}
        onManageSignIns={onManageSignIns}
      />
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1">
        {link ? <OverleafLinkCard key={link} link={link} onOpenProject={onOpenProject} /> : null}
        <OverleafInvitations onOpenProject={onOpenProject} />
        <ProjectArea projects={projects} visible={visible} onOpenProject={onOpenProject} />
      </div>
      <PickerFooter />
    </div>
  );
}

function PickerToolbar({
  query,
  onQuery,
  filter,
  onFilter,
  total,
}: Readonly<{
  query: string;
  onQuery: (query: string) => void;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  total: number;
}>) {
  const { t } = useTranslation(["library"]);
  const layout = useOverleafImportStore((state) => state.layout);
  const setLayout = useOverleafImportStore((state) => state.setLayout);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          {...SEARCH_INPUT}
          data-testid="overleaf-search"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          aria-label={t(($) => $.library.import.overleaf.searchLabel)}
          placeholder={t(($) => $.library.import.overleaf.searchPlaceholder, { count: total })}
          className="h-8 pl-8"
        />
      </div>
      <fieldset aria-label={t(($) => $.library.import.overleaf.filterLabel)} className="flex items-center rounded-lg border p-0.5">
        {FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            data-testid={`overleaf-filter-${value}`}
            onClick={() => onFilter(value)}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground",
              filter === value ? "bg-accent text-foreground" : "hover:text-foreground",
            )}
          >
            {filterLabel(t, value)}
          </button>
        ))}
      </fieldset>
      <LayoutToggle value={layout} onChange={setLayout} tone="primary" className="border p-0.5" />
    </div>
  );
}

function SelectionBar({
  visibleIds,
  onManageSignIns,
}: Readonly<{ visibleIds: string[]; onManageSignIns: () => void }>) {
  const { t } = useTranslation(["library"]);
  const { t: shared } = useTranslation(["settings"]);
  const selected = useOverleafImportStore((state) => state.selected);
  const importing = useOverleafImportStore((state) => state.importing);
  const email = useOverleafImportStore((state) => state.status?.email ?? null);
  const userId = useOverleafImportStore((state) => state.status?.userId ?? null);
  const accounts = useOverleafImportStore((state) => state.status?.accounts) ?? [];
  const chooseAccount = useOverleafImportStore((state) => state.chooseAccount);
  const setSelected = useOverleafImportStore((state) => state.setSelected);
  const signOut = useOverleafImportStore((state) => state.signOut);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <SelectAllToggle
        ids={visibleIds}
        selected={selected}
        disabled={importing}
        testId="overleaf-select-all"
        onChange={setSelected}
      />
      <span className="flex items-center gap-2">
        {accounts.length > 1 ? (
          <Select value={userId ?? undefined} onValueChange={(value) => void chooseAccount(value)} disabled={importing}>
            <SelectTrigger
              className="h-7 w-[220px] text-xs"
              data-testid="overleaf-account-picker"
              aria-label={t(($) => $.library.import.overleaf.accountPick)}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((account) => (
                <SelectItem key={account.userId} value={account.userId} className="text-xs">
                  {account.email ?? account.userId}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="truncate">
            {email
              ? t(($) => $.library.import.overleaf.signedInAs, { email })
              : t(($) => $.library.import.overleaf.signedIn)}
          </span>
        )}
        <Button
          type="button"
          variant="link"
          size="xs"
          data-testid="overleaf-switch-account"
          disabled={importing}
          onClick={onManageSignIns}
          className={TEXT_LINK}
        >
          {accounts.length > 1
            ? shared(($) => $.settings.integrations.signIns.title)
            : t(($) => $.library.import.overleaf.switchAccount)}
        </Button>
        <Button
          type="button"
          variant="link"
          size="xs"
          data-testid="overleaf-sign-out"
          disabled={importing}
          onClick={() => void signOut()}
          className={TEXT_LINK}
        >
          {t(($) => $.library.import.overleaf.signOut)}
        </Button>
      </span>
    </div>
  );
}

function ProjectArea({
  projects,
  visible,
  onOpenProject,
}: Readonly<{
  projects: OverleafProject[];
  visible: OverleafProject[];
  onOpenProject: (projectId: string) => void;
}>) {
  const { t } = useTranslation(["library"]);
  const layout = useOverleafImportStore((state) => state.layout);
  const selected = useOverleafImportStore((state) => state.selected);
  const progress = useOverleafImportStore((state) => state.progress);
  const importing = useOverleafImportStore((state) => state.importing);
  const toggle = useOverleafImportStore((state) => state.toggle);
  const live = useSettingsStore((state) => state.overleafLive);
  const openLive = useCallback((id: string) => void openLiveAndRefresh(id, onOpenProject), [onOpenProject]);
  const items = useMemo(() => visible.map((project) => overleafItem(t, project)), [visible, t]);

  if (projects.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">{t(($) => $.library.import.overleaf.empty)}</p>;
  }
  if (visible.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">{t(($) => $.library.import.overleaf.noMatches)}</p>;
  }
  const chosen = new Set(selected);
  const nameable = selected.length <= MAX_NAMED_CARDS;
  const itemProps = (item: ImportItem) => ({
    testIdPrefix: "overleaf",
    mode: "pick" as const,
    checked: chosen.has(item.id),
    named: nameable && chosen.has(item.id),
    progress: progress[item.id],
    busy: importing,
    onToggle: item.importedAs ? undefined : toggle,
    onOpen: onOpenProject,
    onRetry: retryImport,
    onOpenLive: live && !importing ? openLive : undefined,
  });
  return <ImportItems layout={layout} items={items} itemProps={itemProps} />;
}

function PickerFooter() {
  const { t } = useTranslation(["library"]);
  const selected = useOverleafImportStore((state) => state.selected);
  const progress = useOverleafImportStore((state) => state.progress);
  const importing = useOverleafImportStore((state) => state.importing);
  const outcome = importOutcome(t, Object.values(progress));
  const summary =
    outcome.length > 0 ? outcome.join(" ") : t(($) => $.library.import.overleaf.selected, { count: selected.length });

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
      <div className="min-w-0 space-y-0.5 text-xs text-muted-foreground">
        <p data-testid="overleaf-selection-summary" className="font-medium text-foreground">
          {summary}
        </p>
        <p>{t(($) => $.library.import.overleaf.notCarried)}</p>
      </div>
      <Button
        type="button"
        data-testid="overleaf-import-selected"
        disabled={selected.length === 0 || importing}
        onClick={() =>
          withViewTransition(() => {
            void importAndRefresh(useOverleafImportStore.getState().startRun());
          })
        }
      >
        {importing ? <Spinner size="sm" /> : null}
        {t(($) => $.library.import.overleaf.import, { count: selected.length })}
      </Button>
    </div>
  );
}

function SignInPanel({ onCancel }: Readonly<{ onCancel?: () => void }>) {
  const { t } = useTranslation(["library"]);
  const { t: shared } = useTranslation(["common", "settings"]);
  const server = useOverleafImportStore((state) => state.server);
  const open = useOverleafImportStore((state) => state.open);
  const signing = useOverleafImportStore((state) => state.phase === "signing-in");
  const expired = useOverleafImportStore((state) => isOverleafError(state.error, "session_expired"));
  const signedOutHint = expired
    ? t(($) => $.library.import.overleaf.expired)
    : t(($) => $.library.import.overleaf.signInChoose);

  return (
    <div data-testid="overleaf-sign-in-panel" className="flex min-h-0 flex-1 overflow-y-auto">
      <div className="m-auto w-full max-w-2xl space-y-4 p-1">
        <div className="flex items-center gap-3">
          <OverleafBrandIcon className="size-8 shrink-0 text-[#47A141]" />
          <div className="min-w-0">
            <h3 className="text-base font-semibold">
              {onCancel
                ? shared(($) => $.settings.integrations.overleaf.addAccount)
                : t(($) => $.library.import.overleaf.signInWindowTitle)}
            </h3>
            <p className="text-xs text-muted-foreground">
              {onCancel ? shared(($) => $.settings.integrations.overleaf.addAccountHint) : signedOutHint}
            </p>
          </div>
        </div>
        <SignInOptions server={server} onSignedIn={() => void open()} />
        {onCancel ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{shared(($) => $.settings.integrations.overleaf.addAccountKept)}</span>
            <Button type="button" variant="outline" size="sm" disabled={signing} onClick={onCancel}>
              {shared(($) => $.common.actions.cancel)}
            </Button>
          </div>
        ) : (
          <OverleafServerField disabled={signing} onChanged={() => void open()} />
        )}
      </div>
    </div>
  );
}

function ImportRun({
  onOpenProject,
  onDone,
}: Readonly<{ onOpenProject: (projectId: string) => void; onDone: () => void }>) {
  const { t } = useTranslation(["library"]);
  const layout = useOverleafImportStore((state) => state.layout);
  const run = useOverleafImportStore((state) => state.run);
  const projects = useOverleafImportStore((state) => state.projects);
  const progress = useOverleafImportStore((state) => state.progress);
  const importing = useOverleafImportStore((state) => state.importing);
  const finishRun = useOverleafImportStore((state) => state.finishRun);
  const items = useMemo(() => {
    const byId = new Map(projects.map((project) => [project.id, project]));
    return (run ?? []).flatMap((id) => {
      const project = byId.get(id);
      return project ? [overleafItem(t, project)] : [];
    });
  }, [projects, run, t]);
  const named = items.length <= MAX_NAMED_CARDS;
  const itemProps = (item: ImportItem) => ({
    testIdPrefix: "overleaf",
    mode: "run" as const,
    checked: true,
    named,
    progress: progress[item.id],
    busy: importing,
    onOpen: onOpenProject,
    onRetry: retryImport,
  });

  return (
    <div data-testid="overleaf-import-run" className="flex min-h-0 flex-1 flex-col gap-3">
      <p data-testid="overleaf-run-summary" className="flex items-center gap-2 text-sm font-medium text-foreground">
        {importing ? <Spinner size="sm" /> : null}
        {runSummary(t, importing, items.map((item) => progress[item.id]))}
      </p>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <ImportItems layout={layout} items={items} itemProps={itemProps} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p className="min-w-0 text-xs text-muted-foreground">{t(($) => $.library.import.overleaf.notCarried)}</p>
        <Button
          type="button"
          data-testid="overleaf-import-done"
          disabled={importing}
          onClick={() => {
            finishRun();
            onDone();
          }}
        >
          {t(($) => $.library.import.overleaf.done)}
        </Button>
      </div>
    </div>
  );
}
