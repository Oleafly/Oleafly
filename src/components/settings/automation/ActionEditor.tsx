import { type Action, ACTION_LANGUAGES, ACTION_TRIGGERS, type ActionLanguage, type ActionRecord, actionForFile, flatAction, needsApproval, questionsOf, type Step } from "@oleafly/actions";
import { Copy, Play, RotateCcw, Save, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Field } from "@/components/ui/field";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Popover, PopoverClose } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { questionLabel } from "@/features/actions/ActionDialogs";
import { refreshKnown } from "@/features/actions/current-values";
import { ACTION_ICONS, ActionIcon } from "@/features/actions/icons";
import { projectLanguage } from "@/features/actions/language";
import { type ActionDraft, closeActionEditor, leaveActionEditor, useAutomationSettings } from "@/features/actions/open-settings";
import { packName, packOf } from "@/features/actions/packs";
import { runAction } from "@/features/actions/runner";
import { useRunStore } from "@/features/actions/runs";
import { RunButton, RunStatus, RunSteps } from "@/features/actions/run-view";
import { deleteAction, findAction, restoreAction, sameHome, saveAction, useActionStore } from "@/features/actions/store";
import { currentSystem } from "@/features/actions/system";
import { describeError } from "@/lib/app-error";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { ActionKeysField } from "./ActionKeysField";
import { LANGUAGE_NAMES, triggerAbout, triggerLabel } from "./labels";
import { RecipeField } from "./RecipeField";
import { type EditedStep, edited, emptyStep, SmallSelect, StepCards } from "./StepCards";

const CARD = "rounded-xl border bg-card/60 p-4";
const SLASH_EXAMPLE = "count";
const NEW_GROUP = "\u0000new";
const PROJECT = "\u0000project";
const MINE = "\u0000mine";

const newId = () => `action-${Date.now().toString(36)}-${Math.floor(Math.random() * 36 ** 4).toString(36)}`;

function blank({ name = "", steps, group = "" }: Partial<Action>): Action {
  const language = projectLanguage();
  return { id: newId(), name, icon: "play", group, languages: language ? [language] : "any", steps: steps ?? [emptyStep("program")], labels: {}, keys: "", slash: "", pinned: false, confirm: false, runs: "manual" };
}

/** A step nobody filled in is left out when the action is saved. */
function isEmpty(step: Step): boolean {
  if (step.kind === "program") return !step.command.trim() && !Object.keys(step.other ?? {}).length;
  return (step.kind === "action" && !step.action) || (step.kind === "snippet" && !step.snippet);
}

function IconPicker({ value, onChange }: Readonly<{ value: string; onChange: (icon: string) => void }>) {
  const { t } = useTranslation(["automation"]);
  return (
    <Popover
      ariaLabel={t(($) => $.automation.editor.changeIcon)}
      className="grid w-auto min-w-0 grid-cols-6 gap-1 p-2"
      triggerClassName="flex size-9 shrink-0 items-center justify-center rounded-md border bg-background hover:bg-accent focus-visible:border-focus focus-visible:bg-focus focus-visible:text-focus-foreground"
      trigger={<ActionIcon name={value} />}
    >
      {Object.keys(ACTION_ICONS).map((name, index) => (
        <PopoverClose asChild key={name}>
          <button type="button" aria-label={t(($) => $.automation.editor.iconNumber, { number: index + 1 })} aria-pressed={name === value} onClick={() => onChange(name)} className={cn("flex size-8 items-center justify-center rounded-md hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground", name === value && "bg-primary/15 text-primary")}>
            <ActionIcon name={name} />
          </button>
        </PopoverClose>
      ))}
    </Popover>
  );
}

function LanguageChips({ value, onChange }: Readonly<{ value: Action["languages"]; onChange: (languages: Action["languages"]) => void }>) {
  const { t } = useTranslation(["automation"]);
  const toggle = (language: ActionLanguage) => {
    if (value === "any") {
      onChange([language]);
      return;
    }
    const next = ACTION_LANGUAGES.filter((entry) => (entry === language ? !value.includes(entry) : value.includes(entry)));
    onChange(next.length === 0 || next.length === ACTION_LANGUAGES.length ? "any" : next);
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5">
      <Chip pressed={value === "any"} onClick={() => onChange("any")}>{t(($) => $.automation.editor.everyProject)}</Chip>
      {ACTION_LANGUAGES.map((language) => (
        <Chip key={language} pressed={value !== "any" && value.includes(language)} onClick={() => toggle(language)}>{LANGUAGE_NAMES[language]}</Chip>
      ))}
    </div>
  );
}

function GroupField({ id, value, shared, canShare, onChange }: Readonly<{ id: string; value: string; shared: boolean; canShare: boolean; onChange: (change: { group: string; shared: boolean }) => void }>) {
  const { t } = useTranslation(["automation"]);
  const records = useActionStore((state) => state.records);
  const [adding, setAdding] = useState(false);
  const groups = [...new Set([...records.filter((record) => record.source === "mine").map((record) => record.group), value])].filter((group) => group && !packOf(group));
  if (adding) {
    return (
      <Input
        id={id}
        autoFocus
        maxLength={60}
        placeholder={t(($) => $.automation.editor.newGroupName)}
        onBlur={(event) => {
          const group = event.target.value.trim();
          if (group) onChange({ group, shared: false });
          setAdding(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    );
  }
  return (
    <Select
      value={shared ? PROJECT : value || MINE}
      onValueChange={(next) => {
        if (next === NEW_GROUP) setAdding(true);
        else onChange({ group: next === PROJECT || next === MINE ? "" : next, shared: next === PROJECT });
      }}
    >
      <SelectTrigger id={id} className="w-full" aria-label={t(($) => $.automation.editor.group)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MINE}>{t(($) => $.automation.groups.mine)}</SelectItem>
        {groups.map((group) => <SelectItem key={group} value={group}>{group}</SelectItem>)}
        {canShare ? <SelectItem value={PROJECT}>{t(($) => $.automation.editor.inProject)}</SelectItem> : null}
        <SelectItem value={NEW_GROUP}>{t(($) => $.automation.editor.newGroup)}</SelectItem>
      </SelectContent>
    </Select>
  );
}

async function bringBack(record: ActionRecord): Promise<void> {
  if (record.source === "pack") await restoreAction(record.id);
  if (record.source !== "pack" || record.changed) await saveAction(record, { target: record.source === "project" ? "project" : "mine" });
}

function LastRun({ actionId }: Readonly<{ actionId: string }>) {
  const { t } = useTranslation(["automation"]);
  const run = useRunStore((state) => state.runs.find((entry) => entry.actionId === actionId));
  const place = useRef<HTMLDivElement>(null);
  const first = useRef(run?.id);
  useEffect(() => {
    if (run && run.id !== first.current) place.current?.scrollIntoView({ block: "nearest" });
  }, [run]);
  if (!run) return null;
  return (
    <div ref={place} data-testid="action-last-run" className={cn("space-y-2", CARD)}>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{t(($) => $.automation.editor.lastRun)}</h3>
        <span className="text-xs"><RunStatus run={run} /></span>
        <span className="ml-auto"><RunButton run={run} /></span>
      </div>
      <RunSteps key={run.id} run={run} />
    </div>
  );
}

export function ActionEditor({ from }: Readonly<{ from: ActionDraft }>) {
  const { t } = useTranslation(["automation", "common"]);
  const { record } = from;
  const projectId = useFilesStore((state) => state.projectId);
  const [action, setAction] = useState<Action>(() => (record ? { ...record } : blank(from.start)));
  const [steps, setSteps] = useState<EditedStep[]>(() => action.steps.map(edited));
  const [shared, setShared] = useState(record?.source === "project");
  const [asText, setAsText] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const recipeProblems = useRef(0);
  const nameField = useRef<HTMLInputElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const plain = useMemo<Step[]>(() => steps.map((entry) => entry.step), [steps]);
  const current = useMemo<Action>(() => ({ ...action, steps: plain }), [action, plain]);
  const [initial] = useState(() => JSON.stringify(current));
  const dirty = JSON.stringify(current) !== initial || shared !== (record?.source === "project");
  const leaving = useAutomationSettings((state) => state.leaving);
  useEffect(() => useAutomationSettings.setState({ unsaved: dirty }), [dirty]);
  const pack = record?.source === "pack" ? packOf(record.group) : null;
  useEffect(() => {
    void refreshKnown();
    if (!record) nameField.current?.focus();
  }, [record]);

  // Actions that this one runs ask with their own labels.
  const questions = questionsOf(plain, currentSystem());
  const asks = useMemo(() => {
    const { steps: all } = flatAction(current, findAction);
    return { something: questionsOf(all, currentSystem()).length > 0, approval: needsApproval(all) };
  }, [current]);
  const update = (patch: Partial<Action>) => setAction((previous) => ({ ...previous, ...patch }));
  const name = action.name.trim() || t(($) => $.automation.menu.create);

  /** The action as it is saved, or as it stands here when anything was changed. */
  const runNow = () => {
    if (record && !dirty) void runAction(record);
    else void runAction({ ...current, name, source: "mine" }, { draft: true });
  };
  const hasTextProblems = () => {
    if (!asText || recipeProblems.current === 0) return false;
    setProblem(t(($) => $.automation.editor.fixText));
    return true;
  };
  const save = async () => {
    if (saving) return;
    if (!action.name.trim()) {
      setProblem(t(($) => $.automation.editor.nameMissing));
      nameField.current?.focus();
      return;
    }
    if (hasTextProblems()) return;
    const whole = plain.filter((step) => !isEmpty(step));
    if (whole.some((step) => step.kind === "action" && !sameHome(step.action, shared))) {
      setProblem(t(($) => $.automation.editor.otherHome));
      return;
    }
    setSaving(true);
    try {
      await saveAction({ ...current, name: action.name.trim(), steps: whole, slash: action.slash.trim() }, { target: shared ? "project" : "mine", seen: true });
      toast.success(t(($) => $.automation.editor.saved, { name: action.name.trim() }));
      closeActionEditor();
    } catch (error) {
      setProblem(describeError(error));
      setSaving(false);
    }
  };
  const duplicate = async () => {
    const copy: Action = { ...actionForFile({ ...current, source: "mine", changed: false }), id: newId(), name: t(($) => $.automation.editor.copyName, { name }), keys: "", slash: "", pinned: false, runs: "manual", group: pack || shared ? "" : action.group };
    try {
      await saveAction(copy, { seen: true });
      toast.success(t(($) => $.automation.editor.saved, { name: copy.name }));
      closeActionEditor();
    } catch (error) {
      setProblem(describeError(error));
    }
  };
  const remove = async (target: ActionRecord) => {
    setConfirming(false);
    try {
      await deleteAction(target.id);
      toast.success(t(($) => $.automation.editor.deleted, { name: target.name }), {
        label: t(($) => $.automation.editor.undo),
        onClick: () => void bringBack(target).catch((error: unknown) => toast.error(describeError(error))),
      });
      closeActionEditor();
    } catch (error) {
      setProblem(describeError(error));
    }
  };
  const restore = async () => {
    if (!record) return;
    try {
      await restoreAction(record.id);
      closeActionEditor();
    } catch (error) {
      setProblem(describeError(error));
    }
  };
  const latestSave = useRef(save);
  latestSave.current = save;
  // The save keys work from any field inside.
  useEffect(() => {
    const element = editor.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      void latestSave.current();
    };
    element?.addEventListener("keydown", onKeyDown);
    return () => element?.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div ref={editor} className="space-y-4 text-sm" data-testid="action-editor">
      <div className="flex flex-wrap items-center gap-2">
        <Breadcrumb aria-label={t(($) => $.automation.settings.actionsTab)} className="min-w-0 flex-1">
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <button type="button" onClick={() => leaveActionEditor()}>{t(($) => $.automation.settings.actionsTab)}</button>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage>{name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        {record ? (
          <>
            {record.changed ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => void restore()}>
                <RotateCcw aria-hidden />
                {t(($) => $.automation.editor.restore)}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" size="sm" onClick={() => void duplicate()}>
              <Copy aria-hidden />
              {t(($) => $.automation.editor.duplicate)}
            </Button>
            <Button type="button" variant="ghost" size="sm" danger onClick={() => setConfirming(true)}>
              <Trash2 aria-hidden />
              {t(($) => $.common.actions.delete)}
            </Button>
          </>
        ) : null}
        {projectId ? (
          <Button type="button" variant="outline" size="sm" onClick={runNow}>
            <Play aria-hidden />
            {t(($) => $.automation.editor.runNow)}
          </Button>
        ) : null}
        <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
          <Save aria-hidden />
          {t(($) => $.common.actions.save)}
        </Button>
      </div>
      {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}

      <div className={cn("grid gap-4 md:grid-cols-2", CARD)}>
        <Field id="action-name" label={t(($) => $.automation.editor.name)}>
          <div className="flex gap-2">
            <IconPicker value={action.icon} onChange={(icon) => update({ icon })} />
            <Input ref={nameField} id="action-name" maxLength={120} value={action.name} placeholder={t(($) => $.automation.editor.nameHint)} onChange={(event) => { setProblem(null); update({ name: event.target.value }); }} />
          </div>
        </Field>
        <Field id="action-keys" label={t(($) => $.automation.settings.shortcut)}>
          {shared ? <p className="flex min-h-9 items-center text-xs text-muted-foreground">{t(($) => $.automation.editor.sharedKeys)}</p> : <ActionKeysField id="action-keys" self={action.id} value={action.keys} onChange={(keys) => update({ keys })} />}
        </Field>
        <Field id="action-group" label={t(($) => $.automation.editor.group)}>
          {pack ? (
            <p className="flex min-h-9 items-center text-xs text-muted-foreground">{packName(pack)}</p>
          ) : (
            <GroupField id="action-group" value={action.group} shared={shared} canShare={projectId !== null} onChange={(next) => { update({ group: next.group }); setShared(next.shared); }} />
          )}
        </Field>
        <Field label={t(($) => $.automation.editor.showsIn)}>
          <LanguageChips value={action.languages} onChange={(languages) => update({ languages })} />
        </Field>
      </div>

      <div className={cn("space-y-3", CARD)}>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium">{t(($) => $.automation.settings.steps)}</h3>
          <span className="text-xs text-muted-foreground">{t(($) => $.automation.editor.stepsAbout)}</span>
          <label htmlFor="action-as-text" className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            {t(($) => $.automation.editor.asText)}
            <Switch id="action-as-text" checked={asText} onCheckedChange={(on) => (on || !hasTextProblems()) && setAsText(on)} />
          </label>
        </div>
        {asText ? (
          <RecipeField
            steps={plain}
            scope={{ shared, language: action.languages === "any" ? projectLanguage() : action.languages[0] }}
            onChange={(next, problems) => {
              recipeProblems.current = problems;
              setProblem(null);
              setSteps(next.map(edited));
            }}
          />
        ) : (
          <StepCards steps={steps} self={action.id} shared={shared} onChange={setSteps} />
        )}
        {questions.length > 0 ? (
          <div className="space-y-2 border-t pt-3">
            <h3 className="text-sm font-medium">{t(($) => $.automation.editor.questions)}</h3>
            {questions.map((question) => (
              <div key={question.number} className="flex items-center gap-2 text-xs">
                <span className="w-48 shrink-0 truncate text-muted-foreground">{question.kind === "choice" ? question.options.join(", ") : question.kind === "text" ? t(($) => $.automation.editor.startsAs, { value: question.fallback || "…" }) : questionLabel(question, {}, t)}</span>
                <Input
                  aria-label={t(($) => $.automation.editor.questionLabel, { number: question.number })}
                  className="h-8 text-xs"
                  maxLength={120}
                  placeholder={questionLabel(question, {}, t)}
                  value={action.labels[question.number] ?? ""}
                  onChange={(event) => update({ labels: { ...action.labels, [question.number]: event.target.value } })}
                />
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {shared ? (
        <p className="px-1 text-xs text-muted-foreground">{t(($) => $.automation.editor.sharedAbout)}</p>
      ) : (
        <div className="grid gap-2">
          <SettingsRow
            label={t(($) => $.automation.editor.runs)}
            description={asks.something && action.runs !== "manual" ? t(($) => $.automation.editor.asksFirst) : triggerAbout(action.runs)}
            control={<SmallSelect label={t(($) => $.automation.editor.runs)} className="w-60" value={action.runs} options={ACTION_TRIGGERS.map((id) => ({ id, label: triggerLabel(id) }))} onChange={(runs) => update({ runs })} />}
          />
          <SettingsToggleRow label={t(($) => $.automation.settings.pin)} description={t(($) => $.automation.editor.pinAbout)} checked={action.pinned} onChange={(pinned) => update({ pinned })} />
          {asks.approval ? <SettingsToggleRow label={t(($) => $.automation.editor.confirm)} description={t(($) => $.automation.editor.confirmAbout)} checked={action.confirm} onChange={(confirm) => update({ confirm })} /> : null}
          <SettingsRow
            label={t(($) => $.automation.editor.slash)}
            description={t(($) => $.automation.editor.slashAbout)}
            control={<Input {...LITERAL_INPUT} aria-label={t(($) => $.automation.editor.slash)} className="h-8 w-60 font-mono text-xs" maxLength={40} placeholder={SLASH_EXAMPLE} value={action.slash} onChange={(event) => update({ slash: event.target.value.replace(/[^A-Za-z0-9-]/gu, "") })} />}
          />
        </div>
      )}
      <LastRun actionId={action.id} />
      <ConfirmationDialog
        open={confirming && record !== null}
        title={t(($) => $.automation.editor.deleteTitle, { name })}
        description={t(($) => $.automation.editor.deleteAbout)}
        confirmLabel={t(($) => $.common.actions.delete)}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => record && void remove(record)}
      />
      <ConfirmationDialog
        open={leaving !== null}
        title={t(($) => $.automation.editor.leaveTitle)}
        description={t(($) => $.automation.editor.leaveAbout, { name })}
        confirmLabel={t(($) => $.automation.editor.discard)}
        destructive
        onCancel={() => useAutomationSettings.setState({ leaving: null })}
        onConfirm={() => leaving?.()}
      />
    </div>
  );
}
