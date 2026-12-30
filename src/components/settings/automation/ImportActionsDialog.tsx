import { type Action, ACTION_LANGUAGES, type ImportedCompiler, type ImportedItem, importTexmaker, importTexstudio, importTexstudioMacro, importWorkshop, parseActionFile, programNamed, type Step } from "@oleafly/actions";
import { ArrowRight, Check, FileUp, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CompilerOptionNotes } from "@/components/settings/CompilerOptionNotes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileDropZone } from "@/components/ui/file-drop-zone";
import { KbdShortcut } from "@/components/ui/kbd";
import { Tooltip } from "@/components/ui/tooltip";
import { lookForProgram, refreshKnown, useKnownPrograms } from "@/features/actions/current-values";
import { STEP_ICONS } from "@/features/actions/icons";
import { pickActionImportFile } from "@/features/actions/ipc";
import { bindingOf, keysToImport } from "@/features/actions/key-bindings";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { saveActions, useActionStore } from "@/features/actions/store";
import { stepSummary } from "@/features/actions/step-text";
import { keysKeptBy, snippetKeysToImport, snippetWithKeys } from "@/features/snippets/key-bindings";
import { snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { addOption } from "@/lib/compiler-option-suggestions";
import { formatList } from "@/lib/intl";
import { keyText } from "@/lib/keyboard";
import { type CheckedCompilerOptions, checkCompilerOptions, type CompilerOptionUse } from "@/lib/tauri";
import { COMPILER_NAMES } from "@/lib/tex-compilers";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useCompilerOptionsStore } from "@/store/compiler-options";
import { useEngineStore } from "@/store/engine";

interface CheckedCompiler extends ImportedCompiler {
  check: CheckedCompilerOptions;
}

type Item = Exclude<ImportedItem, ImportedCompiler> | CheckedCompiler;

interface Source {
  id: string;
  name: string;
  where: string;
  items: Item[];
}

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const NAMES = { texmaker: "Texmaker", texstudio: "TeXstudio", vscode: "LaTeX Workshop" } as const;

function parseJsonObject(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const NOT_WORTH_SAYING: ReadonlySet<CompilerOptionUse> = new Set(["already_on", "set_by_oleafly", "other_task", "not_an_option"]);

async function checkedItems(items: readonly ImportedItem[]): Promise<Item[]> {
  const lines = items.flatMap((item) => (item.kind === "compiler" ? [[item.name, item.options]] : []));
  const checks = lines.length > 0 ? await checkCompilerOptions(Object.fromEntries(lines), false) : null;
  return items.flatMap((item): Item[] => {
    if (item.kind !== "compiler") return [item];
    const options = checks?.[item.name].options.filter(({ use }) => !NOT_WORTH_SAYING.has(use)) ?? [];
    return checks && options.length > 0 ? [{ ...item, check: { ...checks[item.name], options } }] : [];
  });
}

const optionsToPass = ({ check }: CheckedCompiler) => check.options.filter(({ use }) => use === "added" || use === "unknown").map(({ text }) => text);
const canImport = (item: Item) => (item.kind === "compiler" ? optionsToPass(item).length > 0 : item.kind !== "skipped");

async function addCompilerOptions(compilers: readonly CheckedCompiler[]): Promise<void> {
  if (compilers.length === 0) return;
  const { load, save } = useCompilerOptionsStore.getState();
  await load();
  const { lines } = useCompilerOptionsStore.getState();
  await save(Object.fromEntries(compilers.map((item) => [item.name, optionsToPass(item).reduce((line, option) => addOption(line, option), lines[item.name] ?? "")])));
}

const newId = (index: number) => `import-${Date.now().toString(36)}-${index.toString(36)}`;

function actionsFrom(items: readonly Item[], group: string): Action[] {
  const taken = new Set<string>();
  return items.flatMap((item, index): Action[] => {
    if (item.kind !== "action") return [];
    const keys = keysToImport(item.keys ?? "", taken);
    return [{ id: newId(index), name: item.name, icon: "terminal", group, languages: ["latex"], steps: item.steps, labels: {}, keys, slash: "", pinned: false, confirm: false, runs: "manual" }];
  });
}

function snippetFileFrom(items: readonly Item[]): string | null {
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

async function bringOver(source: Source, chosen: readonly Item[]): Promise<string> {
  const compilers = chosen.filter((item) => item.kind === "compiler");
  await addCompilerOptions(compilers);
  const group = i18n.t(($) => $.automation.import.from, { name: source.name });
  const actions = actionsFrom(chosen, group);
  if (actions.length > 0) await saveActions(actions);
  const file = snippetFileFrom(chosen);
  const saved = file ? await useSnippetStore.getState().importVsCodeFile(`${source.name}.json`, file) : null;
  const snippets = saved?.records.length ?? 0;
  return formatList([
    ...(actions.length > 0 ? [i18n.t(($) => $.automation.import.countActions, { count: actions.length })] : []),
    ...(snippets > 0 ? [i18n.t(($) => $.automation.import.countSnippets, { count: snippets })] : []),
    ...(compilers.length > 0 ? [i18n.t(($) => $.automation.import.countCompilers, { count: compilers.length })] : []),
  ]);
}

const FIELD = /\\([\\$}])|\$\{\d+:\$\{TM_SELECTED_TEXT(?::([^}]*))?\}\}|\$\{\d+(?::([^}]*))?(?:@\w+)?\}|\$\d+/gu;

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

function ImportedKeys({ keys }: Readonly<{ keys: string }>) {
  const { t } = useTranslation(["automation"]);
  const binding = keys ? bindingOf(keys) : null;
  if (!binding) return null;
  const snippet = snippetWithKeys(binding);
  const owner = keysKeptBy(binding) ?? (snippet ? snippetName(snippet) : null);
  if (owner === null) return <KbdShortcut keys={keys} size="sm" className="gap-0.5" />;
  return <span className="text-xs text-muted-foreground">{t(($) => $.automation.import.keysTaken, { keys: keyText(keys), action: owner })}</span>;
}

function CompilerChanges({ item }: Readonly<{ item: CheckedCompiler }>) {
  const options = optionsToPass(item).join(" ");
  return (
    <div className="min-w-0 space-y-1.5">
      {options ? <code dir="ltr" className="block whitespace-pre-wrap break-all font-mono text-[0.71875rem]">{options}</code> : null}
      <CompilerOptionNotes compiler={item.name} check={item.check} />
    </div>
  );
}

function kindLabel(kind: Exclude<Item["kind"], "skipped">): string {
  if (kind === "compiler") return i18n.t(($) => $.automation.import.compiler);
  return kind === "action" ? i18n.t(($) => $.automation.import.action) : i18n.t(($) => $.automation.import.snippet);
}

function Outcome({ item }: Readonly<{ item: Item }>) {
  const { t } = useTranslation(["automation"]);
  switch (item.kind) {
    case "action":
      return <Converted steps={item.steps} />;
    case "snippet":
      return <code className="max-h-24 overflow-hidden whitespace-pre-wrap break-all font-mono text-[0.71875rem]">{readableBody(item.body).slice(0, 400)}</code>;
    case "compiler":
      return <CompilerChanges item={item} />;
    case "skipped":
      return <span className="text-xs text-muted-foreground">{t(($) => $.automation.import.cannot)}</span>;
  }
}

function ItemRow({ item, id, checked, onChange }: Readonly<{ item: Item; id: string; checked: boolean; onChange: (checked: boolean) => void }>) {
  const skipped = item.kind === "skipped";
  return (
    <label htmlFor={id} className={cn("grid cursor-pointer grid-cols-[1.25rem_8.5rem_minmax(0,1fr)_1rem_minmax(0,1.2fr)] items-start gap-2 px-3 py-2.5", !checked && "opacity-60")}>
      <Checkbox id={id} disabled={!canImport(item)} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <span className="min-w-0">
        <span className="block truncate text-sm">{item.kind === "compiler" ? COMPILER_NAMES[item.name] : item.name}</span>
        {skipped ? null : (
          <span className="mt-0.5 flex flex-wrap items-center gap-1">
            <Badge variant={item.kind === "action" ? "primaryGhost" : "muted"} size="sm">{kindLabel(item.kind)}</Badge>
            {item.kind === "action" && item.keys ? <KbdShortcut keys={item.keys} size="sm" className="gap-0.5" /> : null}
            {item.kind === "snippet" ? <ImportedKeys keys={item.keys} /> : null}
          </span>
        )}
      </span>
      <code className="max-h-24 overflow-hidden whitespace-pre-wrap break-all font-mono text-[0.71875rem] text-muted-foreground">{item.original.slice(0, 400)}</code>
      <ArrowRight aria-hidden className="mt-0.5 size-3.5 text-muted-foreground" />
      <Outcome item={item} />
    </label>
  );
}

const hasUserCommands = (text: string) => text.split("\n").some((line) => /^Tools\\(?:Commands|User%20Order)/u.test(line.trimStart()));

async function sourceFromFile(name: string, text: string): Promise<Source | string> {
  const bare = name.toLowerCase();
  const found = async (read: ImportedItem[], label: string): Promise<Source | string> => {
    const items = await checkedItems(read);
    return items.length > 0 ? { id: `file:${name}`, name: label, where: name, items } : i18n.t(($) => $.automation.import.nothing, { file: name });
  };
  if (bare.endsWith(".txsmacro")) return found(importTexstudioMacro(text), NAMES.texstudio);
  if (bare.endsWith(".ini")) return bare.includes("texstudio") || hasUserCommands(text) ? found(importTexstudio(text, []), NAMES.texstudio) : found(importTexmaker(text), NAMES.texmaker);
  return i18n.t(($) => $.automation.import.unknownFile, { file: name });
}

export function ImportActionsDialog() {
  const { t } = useTranslation(["automation", "settings"]);
  const open = useAutomationSettings((state) => state.importing);
  const [sources, setSources] = useState<Source[]>([]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setSources([]);
    setOff(new Set());
    setProblem(null);
    setChosenId(null);
    void refreshKnown();
    void useEngineStore.getState().loadDistributions();
  }, [open]);
  const source = sources.find((entry) => entry.id === chosenId) ?? sources[0];
  const keyOf = (index: number) => `${source?.id}:${index}`;
  const chosen = useMemo(() => (source ? source.items.filter((item, index) => canImport(item) && !off.has(`${source.id}:${index}`)) : []), [off, source]);
  const close = () => useAutomationSettings.setState({ importing: false });

  const addSource = (read: Source) => {
    setSources((current) => [read, ...current.filter((entry) => entry.id !== read.id)]);
    setChosenId(read.id);
  };

  const importActionJson = async (name: string, text: string) => {
    const { actions } = parseActionFile(text);
    if (actions.length === 0) {
      setProblem(t(($) => $.automation.import.nothing, { file: name }));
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
  };

  const pickFile = async () => {
    setProblem(null);
    const label = t(($) => $.automation.import.title);
    const picked = await pickActionImportFile(label, label);
    if (!picked) return;
    if (picked.kind === "actions") {
      await importActionJson(picked.name, picked.text);
      return;
    }
    if (picked.kind === "vscode") {
      const items = await checkedItems(importWorkshop(parseJsonObject(picked.text)));
      if (items.length === 0) {
        setProblem(t(($) => $.automation.import.nothing, { file: picked.name }));
        return;
      }
      addSource({ id: `file:${picked.name}`, name: NAMES.vscode, where: picked.name, items });
      return;
    }
    const read = await sourceFromFile(picked.name, picked.text);
    if (typeof read === "string") {
      setProblem(read);
      return;
    }
    addSource(read);
  };

  const readFile = async (file: File | null) => {
    if (!file) return;
    setProblem(null);
    if (file.size > MAX_FILE_BYTES) {
      setProblem(t(($) => $.automation.import.tooLarge, { file: file.name }));
      return;
    }
    const text = await file.text();
    if (file.name.toLowerCase().endsWith(".json")) {
      await importActionJson(file.name, text);
      return;
    }
    const read = await sourceFromFile(file.name, text);
    if (typeof read === "string") {
      setProblem(read);
      return;
    }
    addSource(read);
  };

  const importChosen = async () => {
    if (!source) return;
    setBusy(true);
    setProblem(null);
    try {
      toast.success(t(($) => $.automation.import.importedItems, { items: await bringOver(source, chosen) }));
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
          {source ? (
            <div className="divide-y rounded-lg border">
              {source.items.map((item, index) => {
                const key = keyOf(index);
                return (
                  <ItemRow
                    key={key}
                    id={`import-${key}`}
                    item={item}
                    checked={canImport(item) && !off.has(key)}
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
          <div>
            <Button type="button" variant="outline" size="sm" data-testid="action-import-pick" onClick={() => void pickFile().catch((error: unknown) => setProblem(describeError(error)))}>
              <FolderOpen aria-hidden className="size-4" />
              {t(($) => $.settings.shortcuts.vscode.chooseFile)}
            </Button>
          </div>
          {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
        </div>
        {source ? (
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs text-muted-foreground">
              <p>{t(($) => $.automation.import.note)}</p>
              {chosen.some(({ kind }) => kind === "compiler") ? <p>{t(($) => $.automation.import.compilerNote)}</p> : null}
            </div>
            <Button size="sm" className="shrink-0" disabled={chosen.length === 0 || busy} onClick={() => void importChosen()}>
              {t(($) => $.automation.import.confirm, { count: chosen.length })}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
