import { ACTION_LANGUAGES, type ActionLanguage, type ActionRecord, isCommandStep } from "@oleafly/actions";
import { Box, Clock, Folder, FolderDown, Layers, type LucideIcon, Package, Pin, Play, Plus, RotateCcw, User } from "lucide-react";
import { type ReactNode, useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyArt } from "@/components/ui/empty-art";
import { KbdShortcut } from "@/components/ui/kbd";
import { SearchField } from "@/components/ui/search-field";
import { SectionHeading } from "@/components/ui/section-heading";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SELECTED_BORDER } from "@/components/ui/selected-border";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { ActionIcon } from "@/features/actions/icons";
import { fitsLanguage, useProjectLanguage } from "@/features/actions/language";
import { groupRecords, matchesWords, searchText } from "@/features/actions/library-view";
import { editActionRecord, newAction, useAutomationSettings } from "@/features/actions/open-settings";
import { packOf } from "@/features/actions/packs";
import { fileProblem, runAction } from "@/features/actions/runner";
import { APPROVALS_FILE, groupKey, PROJECT_FILE, restoreAction, saveAction, setAskAlways, setGroupEnabled, STATE_FILE, useActionStore } from "@/features/actions/store";
import { stepSummary } from "@/features/actions/step-text";
import { describeError } from "@/lib/app-error";
import { formatList, formatNumber } from "@/lib/intl";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { LANGUAGE_NAMES, triggerLabel } from "./labels";

const EVERY = "every";

const report = (work: Promise<unknown>) => void work.catch((error: unknown) => toast.error(describeError(error)));

function GroupRow({ icon: Icon, name, count, active, onSelect, children }: Readonly<{ icon: LucideIcon; name: string; count: number; active: boolean; onSelect: () => void; children?: ReactNode }>) {
  return (
    <div className={cn("relative flex h-10 items-center rounded-lg border bg-card transition-colors hover:bg-muted/55", active && cn(SELECTED_BORDER, "bg-primary/15 hover:bg-primary/15"))}>
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={onSelect}
        className={cn("flex h-full min-w-0 flex-1 items-center gap-2.5 whitespace-nowrap rounded-[inherit] px-2.5 text-left text-sm", active && "font-medium")}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{name}</span>
        <span className="ml-auto font-mono text-xs text-muted-foreground">{formatNumber(count)}</span>
      </button>
      <span className="mr-2.5 flex w-9 shrink-0 justify-end">{children}</span>
    </div>
  );
}

function Problems() {
  const { t } = useTranslation(["automation"]);
  const files = useActionStore((state) => state.files);
  const project = useActionStore((state) => state.projectFile);
  const shown = [...files.filter((file) => file.name !== STATE_FILE && file.name !== APPROVALS_FILE), ...(project ? [project] : [])].flatMap((file) =>
    file.problems.map((problem) => ({ file: file.name, text: fileProblem(problem) })),
  );
  if (shown.length === 0) return null;
  return (
    <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 p-3 text-xs">
      <p className="font-medium">{t(($) => $.automation.settings.problems)}</p>
      <ul className="space-y-0.5 text-muted-foreground">
        {shown.map(({ file, text }) => (
          <li key={`${file}:${text}`}>
            <code className="font-mono text-foreground">{file}</code> {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ActionTableRow({ record, off, onEdit }: Readonly<{ record: ActionRecord; off: boolean; onEdit: () => void }>) {
  const { t } = useTranslation(["automation"]);
  // What it runs says more than the saving and compiling around it.
  const commands = record.steps.filter(isCommandStep);
  const steps = (commands.length > 0 ? commands : record.steps).map(stepSummary);
  return (
    <TableRow className={cn("group", off && "[&>td]:opacity-60")}>
      <TableCell className="max-w-0">
        <button
          type="button"
          aria-label={t(($) => $.automation.menu.edit, { name: record.name })}
          onClick={onEdit}
          className="-mx-1 flex max-w-full items-center gap-2 rounded-sm px-1 text-left hover:bg-primary/10 focus-visible:bg-focus focus-visible:text-focus-foreground"
        >
          <ActionIcon name={record.icon} className="text-muted-foreground" />
          <span className="truncate">{record.name}</span>
          {record.changed ? (
            <Badge variant="muted" size="sm">
              {t(($) => $.automation.settings.changed)}
            </Badge>
          ) : null}
          {record.runs === "manual" ? null : (
            <Tooltip label={triggerLabel(record.runs)}>
              <Clock aria-label={triggerLabel(record.runs)} className="size-3.5 shrink-0 text-muted-foreground" />
            </Tooltip>
          )}
        </button>
      </TableCell>
      <TableCell className="max-w-0">
        <Tooltip label={<span className="whitespace-pre-line">{steps.join("\n")}</span>} wide className="max-w-full">
          <span className="block truncate text-xs text-muted-foreground">{formatList(steps, { type: "unit" })}</span>
        </Tooltip>
      </TableCell>
      <TableCell className="max-w-0">{record.keys ? <KbdShortcut keys={record.keys} size="sm" className="gap-0.5" /> : null}</TableCell>
      <TableCell>
        <span className="flex justify-end gap-0.5">
          {record.changed ? (
            <TooltipIconButton
              label={t(($) => $.automation.settings.restore, { name: record.name })}
              tone="muted"
              className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
              onClick={() => report(restoreAction(record.id))}
            >
              <RotateCcw className="size-4" />
            </TooltipIconButton>
          ) : null}
          {record.source === "project" ? null : (
            <TooltipIconButton
              label={record.pinned ? t(($) => $.automation.settings.unpin) : t(($) => $.automation.settings.pin)}
              aria-pressed={record.pinned}
              className={cn(record.pinned ? "text-primary" : "text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100")}
              onClick={() => report(saveAction({ ...record, pinned: !record.pinned }))}
            >
              <Pin className={cn("size-4", record.pinned && "fill-current")} />
            </TooltipIconButton>
          )}
          <TooltipIconButton label={t(($) => $.automation.settings.run, { name: record.name })} tone="muted" onClick={() => void runAction(record)}>
            <Play className="size-4" />
          </TooltipIconButton>
        </span>
      </TableCell>
    </TableRow>
  );
}

const iconOf = (key: string, source: ActionRecord["source"]): LucideIcon => {
  if (source === "project") return Box;
  if (packOf(key)) return Package;
  return key === "" ? User : Folder;
};

export function ActionLibrary() {
  const { t } = useTranslation(["automation"]);
  const current = useProjectLanguage();
  const projectId = useFilesStore((state) => state.projectId);
  const records = useActionStore((state) => state.records);
  const state = useActionStore((store) => store.state);
  const projectFile = useActionStore((store) => store.projectFile);
  const [group, setGroup] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState<ActionLanguage | typeof EVERY>(current ?? EVERY);
  const search = useDeferredValue(query);
  const pool = useMemo(() => (language === EVERY ? records : records.filter((record) => fitsLanguage(record, language))), [language, records]);
  const groups = useMemo(() => groupRecords(pool), [pool]);
  const rows = useMemo(
    () => groups.filter((entry) => group === null || entry.key === group).flatMap((entry) => entry.records).filter((record) => !search.trim() || matchesWords(searchText(record), search)),
    [group, groups, search],
  );
  const off = new Set(state.offGroups);
  const own = groups.filter(({ key, records: [first] }) => first.source !== "project" && !packOf(key));
  const packs = groups.filter(({ key }) => packOf(key));
  const shared = groups.filter(({ records: [first] }) => first.source === "project");
  const row = (entry: (typeof groups)[number]) => (
    <GroupRow key={entry.key} icon={iconOf(entry.key, entry.records[0].source)} name={entry.name} count={entry.records.length} active={group === entry.key} onSelect={() => setGroup(entry.key)}>
      <Switch aria-label={t(($) => $.automation.settings.useGroup, { name: entry.name })} checked={!off.has(entry.key)} onCheckedChange={(on) => report(setGroupEnabled(entry.key, on))} />
    </GroupRow>
  );
  const startNew = () => {
    const chosen = own.find(({ key }) => key === group)?.key ?? "";
    newAction(chosen ? { group: chosen } : {});
  };
  return (
    <div className="space-y-4 text-sm" data-testid="actions-settings">
      <Problems />
      <section aria-label={t(($) => $.automation.settings.library)} className="@container space-y-3 overflow-hidden rounded-xl border bg-card/60 p-3">
        <div className="flex flex-col gap-4 @3xl:flex-row">
          <nav aria-label={t(($) => $.automation.settings.groups)} className="flex flex-col gap-1.5 @3xl:w-72 @3xl:shrink-0">
            <GroupRow icon={Layers} name={t(($) => $.automation.settings.all)} count={pool.length} active={group === null} onSelect={() => setGroup(null)} />
            {own.length > 0 ? (
              <>
                <SectionHeading as="h4" className="mt-2 px-2.5">{t(($) => $.automation.settings.yours)}</SectionHeading>
                {own.map(row)}
              </>
            ) : null}
            {packs.length > 0 ? (
              <>
                <SectionHeading as="h4" className="mt-2 px-2.5">{t(($) => $.automation.settings.packs)}</SectionHeading>
                {packs.map(row)}
              </>
            ) : null}
            {shared.length > 0 ? (
              <>
                <SectionHeading as="h4" className="mt-2 px-2.5">{t(($) => $.automation.settings.shared)}</SectionHeading>
                {shared.map(row)}
              </>
            ) : null}
            <Button type="button" variant="ghost" onClick={() => useAutomationSettings.setState({ importing: true })} className="mt-2 h-10 justify-start gap-2.5 rounded-lg border border-dashed border-input px-2.5 text-muted-foreground">
              <FolderDown aria-hidden />
              {t(($) => $.automation.settings.import)}
            </Button>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <SearchField value={query} onChange={setQuery} label={t(($) => $.automation.settings.search)} placeholder={t(($) => $.automation.settings.search)} clearOnEscape variant="large" className="min-w-40 flex-1" />
              <Select value={language} onValueChange={(value) => setLanguage(value as typeof language)}>
                <SelectTrigger aria-label={t(($) => $.automation.settings.language)} className="h-[2.375rem] w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY}>{t(($) => $.automation.settings.everyLanguage)}</SelectItem>
                  {ACTION_LANGUAGES.map((entry) => <SelectItem key={entry} value={entry}>{LANGUAGE_NAMES[entry]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button type="button" className="h-[2.375rem] px-3" onClick={startNew}>
                <Plus aria-hidden />
                {t(($) => $.automation.menu.create)}
              </Button>
            </div>
            {/* As tall as the groups beside it. The basis keeps the rows themselves from stretching it. */}
            <Table className={cn("table-fixed", rows.length === 0 && "h-full")} containerClassName="min-h-[28rem] grow basis-0 rounded-md border bg-card">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[32%]">{t(($) => $.automation.settings.name)}</TableHead>
                  <TableHead>{t(($) => $.automation.settings.steps)}</TableHead>
                  <TableHead className="w-32">{t(($) => $.automation.settings.shortcut)}</TableHead>
                  <TableHead className="w-24">
                    <span className="sr-only">{t(($) => $.automation.settings.options)}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((record) => <ActionTableRow key={record.id} record={record} off={off.has(groupKey(record))} onEdit={() => editActionRecord(record)} />)}
                {rows.length === 0 ? (
                  <TableRow className="border-0 hover:bg-transparent">
                    <TableCell colSpan={4} className="align-middle">
                      <div className="flex flex-col items-center gap-3 text-center text-muted-foreground">
                        <EmptyArt name="actions" className="max-w-[10rem]" />
                        <p>{query ? t(($) => $.automation.menu.empty) : t(($) => $.automation.settings.none)}</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
            <p className="px-1 text-right text-xs text-muted-foreground">{t(($) => $.automation.settings.shown, { shown: formatNumber(rows.length), total: formatNumber(records.length) })}</p>
          </div>
        </div>
      </section>
      <SettingsRow
        label={t(($) => $.automation.settings.ask)}
        description={t(($) => $.automation.settings.askAbout)}
        control={
          <SegmentedControl
            size="sm"
            ariaLabel={t(($) => $.automation.settings.ask)}
            value={state.askAlways ? "always" : "changed"}
            onValueChange={(value) => report(setAskAlways(value === "always"))}
            options={[
              { value: "changed", label: t(($) => $.automation.settings.askChanged) },
              { value: "always", label: t(($) => $.automation.settings.askAlways) },
            ]}
          />
        }
      />
      {projectId ? <p className="px-1 text-xs text-muted-foreground">{projectFile ? t(($) => $.automation.settings.projectHas, { file: PROJECT_FILE }) : t(($) => $.automation.settings.projectHint, { file: PROJECT_FILE })}</p> : null}
    </div>
  );
}
