import { type Action, ACTION_LANGUAGES, type ImportedItem, importTexmaker, importTexstudio, importTexstudioMacro, importWorkshop, parseActionFile, programNamed, type Step } from "@oleafly/actions";
import { parseJsonc } from "@oleafly/snippets";
import { ArrowRight, Check, FileUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileDropZone } from "@/components/ui/file-drop-zone";
import { KbdShortcut } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { lookForProgram, refreshKnown, useKnownPrograms } from "@/features/actions/current-values";
import { STEP_ICONS } from "@/features/actions/icons";
import { actionImportSources } from "@/features/actions/ipc";
import { bindingOf, keysToImport } from "@/features/actions/key-bindings";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { saveActions, useActionStore } from "@/features/actions/store";
import { stepSummary } from "@/features/actions/step-text";
import { keysKeptBy, snippetKeysToImport, snippetWithKeys } from "@/features/snippets/key-bindings";
import { snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { keyText } from "@/lib/keyboard";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

interface Source {
  id: string;
  name: string;
  where: string;
  items: ImportedItem[];
}

type Found = { state: "looking" } | { state: "done"; sources: Source[]; error: string | null };

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const NAMES = { texmaker: "Texmaker", texstudio: "TeXstudio", vscode: "LaTeX Workshop" } as const;

function settingsOf(text: string): unknown {
  const parsed = parseJsonc(text);
  return "value" in parsed ? parsed.value : null;
}

async function findSources(): Promise<Source[]> {
  const files = await actionImportSources();
  return files
    .map(({ id, path, text, macros }) => ({
      id,
      name: NAMES[id],
      where: path,
      items: id === "texmaker" ? importTexmaker(text) : id === "texstudio" ? importTexstudio(text, macros) : importWorkshop(settingsOf(text)),
    }))
    .filter((source) => source.items.length > 0);
}

const newId = (index: number) => `import-${Date.now().toString(36)}-${index.toString(36)}`;

function actionsFrom(items: readonly ImportedItem[], group: string): Action[] {
  const taken = new Set<string>();
  return items.flatMap((item, index): Action[] => {
    if (item.kind !== "action") return [];
    const keys = keysToImport(item.keys ?? "", taken);
    return [{ id: newId(index), name: item.name, icon: "terminal", group, languages: ["latex"], steps: item.steps, labels: {}, keys, slash: "", pinned: false, confirm: false, runs: "manual" }];
  });
}

/** One collection in VS Code's format, which the snippet library reads. */
function snippetFileFrom(items: readonly ImportedItem[]): string | null {
  const names = new Map<string, number>();
  const taken = new Set<string>();
  const entries = items.flatMap((item) => {
    if (item.kind !== "snippet") return [];
    const count = (names.get(item.name) ?? 0) + 1;
    names.set(item.name, count);
    const name = count === 1 ? item.name : `${item.name} ${count}`;
    const keys = snippetKeysToImport(item.keys, taken);
    return [[name, { ...(item.trigger ? { prefix: item.trigger } : {}), ...(keys ? { keys } : {}), body: item.body.split("\n"), scope: "latex" }] as const];
  });
  return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries), null, 2) : null;
}

async function bringOver(source: Source, chosen: readonly ImportedItem[]): Promise<{ actions: number; snippets: number }> {
  const group = i18n.t(($) => $.automation.import.from, { name: source.name });
  const actions = actionsFrom(chosen, group);
  if (actions.length > 0) await saveActions(actions);
  const file = snippetFileFrom(chosen);
  const saved = file ? await useSnippetStore.getState().importVsCodeFile(`${source.name}.json`, file) : null;
  return { actions: actions.length, snippets: saved?.records.length ?? 0 };
}

const FIELD = /\\([\\$}])|\$\{\d+:\$\{TM_SELECTED_TEXT(?::([^}]*))?\}\}|\$\{\d+(?::([^}]*))?(?:@\w+)?\}|\$\d+/gu;

/** A snippet as it goes into the document, without the escapes its file needs. */
export function readableBody(body: string): string {
  return body.replace(FIELD, (_all, escaped?: string, selected?: string, text?: string) => escaped ?? (selected || text || "…"));
}

function Missing({ command }: Readonly<{ command: string }>) {
  const { t } = useTranslation(["automation"]);
  const program = programNamed(command);
  const missing = useKnownPrograms((state) => program !== null && state.programs[program] === null);
  useEffect(() => {
    if (program) lookForProgram(program);
  }, [program]);
  return missing ? <Badge variant="warning" size="sm">{t(($) => $.automation.import.missing)}</Badge> : null;
}

function Converted({ steps }: Readonly<{ steps: readonly Step[] }>) {
  return (
    <ul className="space-y-1">
      {steps.map((step, index) => {
        const Icon = STEP_ICONS[step.kind];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: converted steps never move
          <li key={index} className="flex items-start gap-1.5 text-xs">
            <Icon aria-hidden className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
            <span className={cn("min-w-0 break-words", step.kind === "program" && "font-mono text-[0.71875rem] leading-relaxed")}>{stepSummary(step)}</span>
            {step.kind === "program" ? <Missing command={step.command} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The shortcut a macro keeps, or why it can't. */
function ImportedKeys({ keys }: Readonly<{ keys: string }>) {
  const { t } = useTranslation(["automation"]);
  const binding = keys ? bindingOf(keys) : null;
  if (!binding) return null;
  const snippet = snippetWithKeys(binding);
  const owner = keysKeptBy(binding) ?? (snippet ? snippetName(snippet) : null);
  if (owner === null) return <KbdShortcut keys={keys} size="sm" className="gap-0.5" />;
  return <span className="text-xs text-muted-foreground">{t(($) => $.automation.import.keysTaken, { keys: keyText(keys), action: owner })}</span>;
}

function ItemRow({ item, id, checked, onChange }: Readonly<{ item: ImportedItem; id: string; checked: boolean; onChange: (checked: boolean) => void }>) {
  const { t } = useTranslation(["automation"]);
  const skipped = item.kind === "skipped";
  return (
    <label htmlFor={id} className={cn("grid cursor-pointer grid-cols-[1.25rem_8.5rem_minmax(0,1fr)_1rem_minmax(0,1.2fr)] items-start gap-2 px-3 py-2.5", !checked && "opacity-60")}>
      <Checkbox id={id} disabled={skipped} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <span className="min-w-0">
        <span className="block truncate text-sm">{item.name}</span>
        {skipped ? null : (
          <span className="mt-0.5 flex flex-wrap items-center gap-1">
            <Badge variant={item.kind === "action" ? "primaryGhost" : "muted"} size="sm">{item.kind === "action" ? t(($) => $.automation.import.action) : t(($) => $.automation.import.snippet)}</Badge>
            {item.kind === "action" && item.keys ? <KbdShortcut keys={item.keys} size="sm" className="gap-0.5" /> : null}
            {item.kind === "snippet" ? <ImportedKeys keys={item.keys} /> : null}
          </span>
        )}
      </span>
      <code className="max-h-24 overflow-hidden whitespace-pre-wrap break-all font-mono text-[0.71875rem] text-muted-foreground">{item.original.slice(0, 400)}</code>
      <ArrowRight aria-hidden className="mt-0.5 size-3.5 text-muted-foreground" />
      {item.kind === "action" ? <Converted steps={item.steps} /> : item.kind === "snippet" ? <code className="max-h-24 overflow-hidden whitespace-pre-wrap break-all font-mono text-[0.71875rem]">{readableBody(item.body).slice(0, 400)}</code> : <span className="text-xs text-muted-foreground">{t(($) => $.automation.import.cannot)}</span>}
    </label>
  );
}

/** Both editors write a `[texmaker]` section. Only TeXstudio has these keys in it. */
const hasUserCommands = (text: string) => text.split("\n").some((line) => /^Tools\\(?:Commands|User%20Order)/u.test(line.trimStart()));

function sourceFromFile(name: string, text: string): Source | string {
  const bare = name.toLowerCase();
  const found = (items: ImportedItem[], label: string): Source | string => (items.length > 0 ? { id: `file:${name}`, name: label, where: name, items } : i18n.t(($) => $.automation.import.nothing, { file: name }));
  if (bare.endsWith(".txsmacro")) return found(importTexstudioMacro(text), NAMES.texstudio);
  if (bare.endsWith(".ini")) return bare.includes("texstudio") || hasUserCommands(text) ? found(importTexstudio(text, []), NAMES.texstudio) : found(importTexmaker(text), NAMES.texmaker);
  return i18n.t(($) => $.automation.import.unknownFile, { file: name });
}

export function ImportActionsDialog() {
  const { t } = useTranslation(["automation"]);
  const open = useAutomationSettings((state) => state.importing);
  const [found, setFound] = useState<Found>({ state: "looking" });
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setFound({ state: "looking" });
    setOff(new Set());
    setProblem(null);
    setChosenId(null);
    let current = true;
    void refreshKnown();
    findSources().then(
      (sources) => current && setFound({ state: "done", sources, error: null }),
      (error: unknown) => current && setFound({ state: "done", sources: [], error: describeError(error) }),
    );
    return () => {
      current = false;
    };
  }, [open]);
  const sources = found.state === "done" ? found.sources : [];
  const source = sources.find((entry) => entry.id === chosenId) ?? sources[0];
  const keyOf = (index: number) => `${source?.id}:${index}`;
  const chosen = useMemo(() => (source ? source.items.filter((item, index) => item.kind !== "skipped" && !off.has(`${source.id}:${index}`)) : []), [off, source]);
  const close = () => useAutomationSettings.setState({ importing: false });

  const readFile = async (file: File | null) => {
    if (!file) return;
    setProblem(null);
    if (file.size > MAX_FILE_BYTES) {
      setProblem(t(($) => $.automation.import.tooLarge, { file: file.name }));
      return;
    }
    const text = await file.text();
    if (file.name.toLowerCase().endsWith(".json")) {
      const { actions } = parseActionFile(text);
      if (actions.length === 0) {
        setProblem(t(($) => $.automation.import.nothing, { file: file.name }));
        return;
      }
      const known = useActionStore.getState().byId;
      const taken = new Set<string>();
      const languages = new Set<string>(ACTION_LANGUAGES);
      const ids = new Map(actions.map((action, index) => [action.id, known.has(action.id) ? newId(index) : action.id]));
      const fresh = actions.map((action) => ({ ...action, id: ids.get(action.id) ?? action.id, steps: action.steps.map((step) => (step.kind === "action" ? { ...step, action: ids.get(step.action) ?? step.action } : step)), keys: keysToImport(action.keys, taken), runs: "manual" as const, languages: action.languages === "any" ? action.languages : action.languages.filter((entry) => languages.has(entry)) }));
      await saveActions(fresh);
      toast.success(t(($) => $.automation.import.done, { count: fresh.length }));
      close();
      return;
    }
    const read = sourceFromFile(file.name, text);
    if (typeof read === "string") {
      setProblem(read);
      return;
    }
    setFound((current) => ({ state: "done", error: null, sources: [read, ...(current.state === "done" ? current.sources.filter((entry) => entry.id !== read.id) : [])] }));
    setChosenId(read.id);
  };
  const importChosen = async () => {
    if (!source) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await bringOver(source, chosen);
      toast.success(t(($) => $.automation.import.imported, { actions: t(($) => $.automation.import.countActions, { count: made.actions }), snippets: t(($) => $.automation.import.countSnippets, { count: made.snippets }) }));
      close();
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent overlayClassName="z-[120]" className="z-[121] flex max-h-[86vh] max-w-3xl flex-col overflow-hidden" data-testid="action-import">
        <DialogHeader>
          <DialogTitle>{t(($) => $.automation.import.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.automation.import.about)}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          {found.state === "looking" ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner size="sm" />
              {t(($) => $.automation.import.looking)}
            </p>
          ) : null}
          {sources.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-3">
              {sources.map((entry) => {
                const active = entry.id === source?.id;
                return (
                  <button key={entry.id} type="button" aria-pressed={active} onClick={() => setChosenId(entry.id)} className={cn("min-w-0 rounded-lg border bg-card p-3 text-left hover:bg-accent focus-visible:border-focus", active && "border-primary bg-primary/10 hover:bg-primary/10")}>
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {entry.name}
                      {active ? <Check aria-hidden className="ml-auto size-4 text-primary" /> : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{t(($) => $.automation.import.items, { count: entry.items.length })}</span>
                    <Tooltip label={entry.where} wide className="max-w-full">
                      <span className="block truncate font-mono text-[0.6875rem] text-muted-foreground">{entry.where}</span>
                    </Tooltip>
                  </button>
                );
              })}
            </div>
          ) : null}
          {found.state === "done" && sources.length === 0 ? <p className="text-xs text-muted-foreground">{found.error ?? t(($) => $.automation.import.noneFound)}</p> : null}
          {source ? (
            <div className="divide-y rounded-lg border">
              {source.items.map((item, index) => {
                const key = keyOf(index);
                return (
                  <ItemRow
                    key={key}
                    id={`import-${key}`}
                    item={item}
                    checked={item.kind !== "skipped" && !off.has(key)}
                    onChange={(checked) => {
                      const next = new Set(off);
                      if (checked) next.delete(key);
                      else next.add(key);
                      setOff(next);
                    }}
                  />
                );
              })}
            </div>
          ) : null}
          <FileDropZone
            className={cn("w-full", source ? "flex-row py-4 text-left" : "py-8")}
            accept=".json,.ini,.txsMacro"
            title={t(($) => $.automation.import.dropTitle)}
            hint={t(($) => $.automation.import.dropHint)}
            inputLabel={t(($) => $.automation.import.dropTitle)}
            inputTestId="action-import-file"
            icon={<FileUp aria-hidden className="size-5" />}
            onFile={(file) => void readFile(file).catch((error: unknown) => setProblem(describeError(error)))}
          />
          {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
        </div>
        {source ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{t(($) => $.automation.import.note)}</p>
            <Button size="sm" className="shrink-0" disabled={chosen.length === 0 || busy} onClick={() => void importChosen()}>
              {t(($) => $.automation.import.confirm, { count: chosen.length })}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
