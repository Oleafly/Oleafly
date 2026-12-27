import { StreamLanguage } from "@codemirror/language";
import { javascript } from "@codemirror/legacy-modes/mode/javascript";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { python } from "@codemirror/legacy-modes/mode/python";
import { r } from "@codemirror/legacy-modes/mode/r";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import type { EditorView } from "@codemirror/view";
import {
  ACTION_SYSTEMS, type ActionSystem, APP_COMMANDS, commandLine, commandOn, type CommandStep, convertLegacy, isCommandStep, looksLegacy, programNamed, programStep, type ProgramStep, SCRIPT_LANGUAGES,
  scriptFromCommand, type ScriptLanguage, shellNeed, showArgv, type Step, STEP_FOLDERS, STEP_INPUTS, STEP_KINDS, STEP_OUTPUTS, type StepKind, valueAsCode,
} from "@oleafly/actions";
import { ArrowDown, ArrowUp, Check, Copy, GripVertical, MoreHorizontal, Plus, ShieldAlert, Trash2, TriangleAlert, WandSparkles } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuItemText, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { currentValues, lookForProgram, useKnownPrograms } from "@/features/actions/current-values";
import { STEP_ICONS } from "@/features/actions/icons";
import { commandProblem } from "@/features/actions/runner";
import { sameHome, useActionStore } from "@/features/actions/store";
import { appCommandLabel, inputLabel, outputLabel, scriptName } from "@/features/actions/step-text";
import { currentSystem } from "@/features/actions/system";
import { snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { cn } from "@/lib/utils";
import { CommandField, InsertMenu } from "./CommandField";
import { folderLabel, kindAbout, kindLabel } from "./labels";

/** A step while it is edited, with an identity that survives moving. */
export interface EditedStep {
  key: string;
  step: Step;
}

/** Changes with every compile that moves a page, a label or an index entry. */
const AUX_FILE = `\${BUILD_FOLDER}/\${BUILD_NAME}.aux`;
const FILE_EXAMPLE = "diff.tex";

let nextKey = 0;
export const edited = (step: Step): EditedStep => ({ key: `step-${nextKey++}`, step });

const MODES: Readonly<Record<ScriptLanguage, ReturnType<typeof StreamLanguage.define>>> = {
  python: StreamLanguage.define(python), shell: StreamLanguage.define(shell), powershell: StreamLanguage.define(powerShell), node: StreamLanguage.define(javascript), r: StreamLanguage.define(r),
};
const SYSTEM_NAMES: Readonly<Record<ActionSystem, string>> = { windows: "Windows", macos: "macOS", linux: "Linux" };

export function emptyStep(kind: StepKind): Step {
  switch (kind) {
    case "program":
      return programStep("");
    case "script":
      return { kind, language: "python", code: "", args: "", folder: "project", input: "none", output: "log", keepGoing: false };
    case "app":
      return { kind, command: "recompile" };
    case "snippet":
      return { kind, snippet: "" };
    case "action":
      return { kind, action: "" };
    case "assistant":
      return { kind, prompt: "" };
  }
}

export function SmallSelect<T extends string>({ label, value, options, onChange, className, id }: Readonly<{ label: string; value: T; options: readonly { id: T; label: string }[]; onChange: (value: T) => void; className?: string; id?: string }>) {
  return (
    <Select value={value} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger id={id} aria-label={label} className={cn("h-8 w-full text-xs", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function AddStep({ onAdd }: Readonly<{ onAdd: (step: Step) => void }>) {
  const { t } = useTranslation(["automation"]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" data-testid="add-step" className="mt-2 h-10 w-full justify-start gap-2.5 rounded-lg border border-dashed border-input px-3 text-muted-foreground">
          <Plus aria-hidden />
          {t(($) => $.automation.editor.addStep)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        {STEP_KINDS.map((kind) => {
          const Icon = STEP_ICONS[kind];
          return (
            <DropdownMenuItem key={kind} onSelect={() => onAdd(emptyStep(kind))} className="items-start">
              <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <DropdownMenuItemText label={kindLabel(kind)} detail={kindAbout(kind)} />
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StepTarget({ step, self, shared, onChange }: Readonly<{ step: Step; self: string; shared: boolean; onChange: (step: Step) => void }>) {
  const { t } = useTranslation(["automation"]);
  const records = useActionStore((state) => state.records);
  const snippets = useSnippetStore((state) => state.library.records);
  const actionOptions = useMemo(
    () => records.filter((record) => record.id !== self && sameHome(record.id, shared)).map((record) => ({ id: record.id, label: record.name })),
    [records, self, shared],
  );
  const snippetOptions = useMemo(
    () => snippets.filter((record) => record.regex === null).map((record) => ({ id: record.id, label: record.trigger ? `${snippetName(record)}  ${record.trigger}` : snippetName(record) })),
    [snippets],
  );
  const wide = "h-9 text-sm";
  switch (step.kind) {
    case "app":
      return <SmallSelect className={wide} label={kindLabel("app")} value={step.command} options={APP_COMMANDS.map((id) => ({ id, label: appCommandLabel(id) }))} onChange={(command) => onChange({ ...step, command })} />;
    case "action":
      return <SmallSelect className={wide} label={kindLabel("action")} value={step.action} options={actionOptions} onChange={(action) => onChange({ ...step, action })} />;
    case "snippet":
      return <SmallSelect className={wide} label={t(($) => $.automation.kinds.snippet.label)} value={step.snippet} options={snippetOptions} onChange={(snippet) => onChange({ ...step, snippet })} />;
    default:
      return null;
  }
}

function Hint({ children, action, onAction }: Readonly<{ children: ReactNode; action: string; onAction: () => void }>) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs">
      <WandSparkles aria-hidden className="size-3.5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">{children}</span>
      <Button type="button" size="sm" variant="secondary" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

/** Says how a command reads now, and helps with one written for a shell or another editor. */
export function CommandHelp({ step, onConvert }: Readonly<{ step: ProgramStep; onConvert: (steps: Step[]) => void }>) {
  const { t } = useTranslation(["automation"]);
  const command = commandOn(step, currentSystem());
  const program = programNamed(command);
  const programs = useKnownPrograms((state) => state.programs);
  useKnownPrograms((state) => state.folders);
  useEffect(() => {
    if (!program) return;
    const timer = setTimeout(() => lookForProgram(program), 300);
    return () => clearTimeout(timer);
  }, [program]);
  if (!command.trim()) return null;
  if (looksLegacy(command)) {
    const next = convertLegacy(command);
    return (
      <Hint action={t(($) => $.automation.editor.convert)} onAction={() => onConvert(next)}>
        {t(($) => $.automation.editor.legacy, { count: next.length })}
      </Hint>
    );
  }
  const need = shellNeed(command);
  if (need?.kind === "file") {
    return (
      <Hint action={t(($) => $.automation.editor.saveToFile, { file: need.file })} onAction={() => onConvert([{ ...step, command: need.command, output: "file", outputFile: need.file }])}>
        {t(($) => $.automation.editor.redirect)}
      </Hint>
    );
  }
  if (need?.kind === "steps") {
    return (
      <Hint action={t(($) => $.automation.editor.split, { count: need.commands.length })} onAction={() => onConvert(need.commands.map((each) => ({ ...step, command: each })))}>
        {t(($) => $.automation.editor.chained)}
      </Hint>
    );
  }
  if (need) {
    return (
      <Hint
        action={t(($) => $.automation.editor.makeScript)}
        onAction={() => onConvert([scriptFromCommand({ ...step, command }, currentSystem() === "windows" ? "powershell" : "shell")])}
      >
        {t(($) => $.automation.editor.shell)}
      </Hint>
    );
  }
  const values = currentValues(step.folder);
  const line = values ? commandLine(command, values) : null;
  const known = program !== null && Object.hasOwn(programs, program) ? programs[program] : undefined;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <div className="flex min-w-0 items-start gap-2">
        {known ? (
          <Tooltip label={known}>
            <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          </Tooltip>
        ) : null}
        {known === null ? <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" /> : null}
        <span className="min-w-0 break-all">
          {known === null ? <span className="mr-1.5 break-normal text-amber-700 dark:text-amber-400">{t(($) => $.automation.editor.notFound, { program })}</span> : null}
          {line?.ok ? <span className="font-mono text-[0.71875rem]">{showArgv(line.argv)}</span> : line && line.problem !== "empty" ? <span className="text-destructive">{commandProblem(line.problem, line.detail)}</span> : null}
        </span>
      </div>
      {valueAsCode(command) ? (
        <p className="flex items-start gap-2">
          <ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          {t(($) => $.automation.editor.valueAsCode)}
        </p>
      ) : null}
    </div>
  );
}

function OtherSystems({ step, onChange }: Readonly<{ step: ProgramStep; onChange: (step: Step) => void }>) {
  const { t } = useTranslation(["automation"]);
  if (!step.other) return null;
  const { other } = step;
  return (
    <div className="space-y-1.5">
      {ACTION_SYSTEMS.map((system) => (
        <div key={system} className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="w-14 shrink-0">{SYSTEM_NAMES[system]}</span>
          <CommandField
            className="flex-1"
            label={t(($) => $.automation.editor.commandOn, { system: SYSTEM_NAMES[system] })}
            placeholder={t(($) => $.automation.editor.sameCommand)}
            value={other[system] ?? ""}
            onChange={(command) => {
              const { [system]: _old, ...rest } = other;
              onChange({ ...step, other: command.trim() ? { ...rest, [system]: command } : rest });
            }}
          />
        </div>
      ))}
    </div>
  );
}

function StepOptions({ step, first, last, onChange, onMove, onCopy, onDelete }: Readonly<{ step: Step; first: boolean; last: boolean; onChange: (step: Step) => void; onMove: (by: -1 | 1) => void; onCopy: () => void; onDelete: () => void }>) {
  const { t } = useTranslation(["automation"]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <TooltipIconButton type="button" label={t(($) => $.automation.editor.stepOptions)} tone="muted" className="size-9">
          <MoreHorizontal />
        </TooltipIconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {isCommandStep(step) ? (
          <>
            <DropdownMenuLabel>{t(($) => $.automation.editor.runsIn)}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={step.folder} onValueChange={(folder) => onChange({ ...step, folder: folder as CommandStep["folder"] })}>
              {STEP_FOLDERS.map((folder) => <DropdownMenuRadioItem key={folder} value={folder}>{folderLabel(folder)}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={step.keepGoing} onCheckedChange={(on) => onChange({ ...step, keepGoing: on === true })}>
              {t(($) => $.automation.editor.keepGoing)}
            </DropdownMenuCheckboxItem>
          </>
        ) : null}
        {step.kind === "program" ? (
          <>
            <DropdownMenuCheckboxItem checked={step.detached} onCheckedChange={(on) => onChange({ ...step, detached: on === true })}>
              {t(($) => $.automation.editor.detached)}
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={step.other !== undefined}
              onCheckedChange={(on) => {
                const { other: _other, ...rest } = step;
                onChange(on === true ? { ...rest, other: {} } : rest);
              }}
            >
              {t(($) => $.automation.editor.perSystem)}
            </DropdownMenuCheckboxItem>
          </>
        ) : null}
        <DropdownMenuCheckboxItem
          checked={step.onlyIf !== undefined}
          onCheckedChange={(on) => {
            const { onlyIf: _onlyIf, ...rest } = step;
            onChange(on === true ? ({ ...rest, onlyIf: AUX_FILE } as Step) : (rest as Step));
          }}
        >
          {t(($) => $.automation.editor.onlyIf)}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={first} onSelect={() => onMove(-1)}>
          <ArrowUp aria-hidden className="size-4 text-muted-foreground" />
          {t(($) => $.automation.editor.moveUp)}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={last} onSelect={() => onMove(1)}>
          <ArrowDown aria-hidden className="size-4 text-muted-foreground" />
          {t(($) => $.automation.editor.moveDown)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onCopy}>
          <Copy aria-hidden className="size-4 text-muted-foreground" />
          {t(($) => $.automation.editor.duplicate)}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onDelete} className="text-destructive">
          <Trash2 aria-hidden className="size-4" />
          {t(($) => $.automation.editor.deleteStep)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CommandOptions({ step, onChange }: Readonly<{ step: CommandStep; onChange: (step: Step) => void }>) {
  const { t } = useTranslation(["automation"]);
  const outputs = STEP_OUTPUTS.filter((output) => step.kind === "program" || output !== "terminal");
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {step.kind === "script" ? (
        <SmallSelect className="w-36" label={t(($) => $.automation.editor.scriptLanguage)} value={step.language} options={SCRIPT_LANGUAGES.map((id) => ({ id, label: scriptName(id) }))} onChange={(language) => onChange({ ...step, language })} />
      ) : null}
      <span>{t(($) => $.automation.editor.reads)}</span>
      <SmallSelect className="w-40" label={t(($) => $.automation.editor.reads)} value={step.input} options={STEP_INPUTS.map((id) => ({ id, label: inputLabel(id) }))} onChange={(input) => onChange({ ...step, input })} />
      <span>{t(($) => $.automation.editor.output)}</span>
      <SmallSelect className="w-48" label={t(($) => $.automation.editor.output)} value={step.output} options={outputs.map((id) => ({ id, label: outputLabel(id) }))} onChange={(output) => onChange({ ...step, output })} />
      {step.output === "file" ? (
        <Input {...LITERAL_INPUT} aria-label={t(($) => $.automation.editor.fileName)} className="h-8 w-44 font-mono text-xs" placeholder={FILE_EXAMPLE} value={step.outputFile ?? ""} onChange={(event) => onChange({ ...step, outputFile: event.target.value })} />
      ) : null}
      {step.folder === "project" ? null : <span>{folderLabel(step.folder)}</span>}
      {step.keepGoing ? <span>{t(($) => $.automation.editor.keepsGoing)}</span> : null}
      {step.kind === "program" && step.detached ? <span>{t(($) => $.automation.editor.doesNotWait)}</span> : null}
    </div>
  );
}

function StepBody({ step, index, self, shared, autoFocus, onChange, onConvert, onView }: Readonly<{ step: Step; index: number; self: string; shared: boolean; autoFocus: boolean; onChange: (step: Step) => void; onConvert: (steps: Step[]) => void; onView: (view: EditorView | null) => void }>) {
  const { t } = useTranslation(["automation"]);
  return (
    <div className="min-w-0 flex-1 space-y-2">
      {step.kind === "program" ? (
        <>
          <CommandField autoFocus={autoFocus} value={step.command} label={t(($) => $.automation.editor.commandOf, { step: index + 1 })} placeholder={t(($) => $.automation.editor.commandHint)} onChange={(command) => onChange({ ...step, command })} onView={onView} />
          <CommandHelp step={step} onConvert={onConvert} />
          <OtherSystems step={step} onChange={onChange} />
        </>
      ) : null}
      {step.kind === "assistant" ? (
        <CommandField autoFocus={autoFocus} value={step.prompt} label={t(($) => $.automation.editor.promptOf, { step: index + 1 })} placeholder={t(($) => $.automation.editor.promptHint)} onChange={(prompt) => onChange({ ...step, prompt })} onView={onView} />
      ) : null}
      {step.kind === "script" ? (
        <>
          <CommandField autoFocus={autoFocus} multiline chips={false} language={MODES[step.language]} value={step.code} label={t(($) => $.automation.editor.scriptOf, { step: index + 1 })} onChange={(code) => onChange({ ...step, code })} className="[&_.cm-content]:min-h-24 [&_.cm-content]:font-mono" />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">{t(($) => $.automation.editor.arguments)}</span>
            <CommandField className="flex-1" value={step.args} label={t(($) => $.automation.editor.arguments)} placeholder={t(($) => $.automation.editor.argumentsHint)} onChange={(args) => onChange({ ...step, args })} onView={onView} />
          </div>
        </>
      ) : null}
      <StepTarget step={step} self={self} shared={shared} onChange={onChange} />
      {step.onlyIf === undefined ? null : (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0">{t(($) => $.automation.editor.onlyIf)}</span>
          <CommandField className="flex-1" label={t(($) => $.automation.editor.onlyIf)} placeholder={AUX_FILE} value={step.onlyIf} onChange={(onlyIf) => onChange({ ...step, onlyIf })} />
        </div>
      )}
      {isCommandStep(step) ? <CommandOptions step={step} onChange={onChange} /> : null}
    </div>
  );
}

export function StepCards({ steps, self, shared, onChange }: Readonly<{ steps: readonly EditedStep[]; self: string; shared: boolean; onChange: (steps: EditedStep[]) => void }>) {
  const views = useRef(new Map<string, EditorView>());
  const [dragging, setDragging] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= steps.length || from === to) return;
    const next = [...steps];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  const add = (step: Step) => {
    const entry = edited(step);
    setAdded(entry.key);
    onChange([...steps, entry]);
  };
  const over = (event: DragEvent, index: number) => {
    if (!dragging) return;
    event.preventDefault();
    move(steps.findIndex((entry) => entry.key === dragging), index);
  };
  return (
    <div>
      <ol className="space-y-2">
        {steps.map(({ key, step }, index) => {
          const Icon = STEP_ICONS[step.kind];
          const replace = (by: readonly EditedStep[]) => onChange(steps.flatMap((entry) => (entry.key === key ? by : [entry])));
          const inserts = step.kind === "program" || step.kind === "assistant" || step.kind === "script";
          return (
            <li key={key} data-testid="action-step" onDragOver={(event) => over(event, index)} className={cn("rounded-lg border bg-card p-3 transition-shadow", dragging === key && "border-primary shadow-lg")}>
              <div className="flex items-start gap-2">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging is a shortcut for Move up and Move down in the step's menu */}
                <span
                  draggable
                  onDragStart={(event) => {
                    setDragging(key);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", "");
                  }}
                  onDragEnd={() => setDragging(null)}
                  className="flex h-9 w-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground/60 hover:text-foreground"
                >
                  <GripVertical aria-hidden className="size-4" />
                </span>
                <span className="flex h-9 w-4 shrink-0 items-center justify-center text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                <Tooltip label={kindLabel(step.kind)}>
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-foreground/[0.06] text-foreground/80">
                    <Icon aria-label={kindLabel(step.kind)} className="size-4" />
                  </span>
                </Tooltip>
                <StepBody
                  step={step}
                  index={index}
                  self={self}
                  shared={shared}
                  autoFocus={added === key}
                  onChange={(next) => replace([{ key, step: next }])}
                  onConvert={(next) => replace(next.map(edited))}
                  onView={(view) => (view ? views.current.set(key, view) : views.current.delete(key))}
                />
                {inserts ? (
                  <span className="flex h-9 items-center">
                    <InsertMenu view={() => views.current.get(key) ?? null} />
                  </span>
                ) : null}
                <StepOptions
                  step={step}
                  first={index === 0}
                  last={index === steps.length - 1}
                  onChange={(next) => replace([{ key, step: next }])}
                  onMove={(by) => move(index, index + by)}
                  onCopy={() => replace([{ key, step }, edited(step)])}
                  onDelete={() => replace([])}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <AddStep onAdd={add} />
    </div>
  );
}
