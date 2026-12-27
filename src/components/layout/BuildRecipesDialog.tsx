import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Hammer, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { NAV_HIGHLIGHT, NavItem } from "@/components/ui/nav-item";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/lib/app-error";
import {
  buildOf,
  draftOf,
  freeRecipeName,
  type RecipeDraft,
  runsPrograms,
} from "@/lib/latex-build";
import { applyShellEscape, saveLatexBuild } from "@/lib/latex-compile-actions";
import { logError } from "@/lib/log";
import { cn } from "@/lib/utils";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { useFilesStore } from "@/store/files";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";

const RUN_FIRST_EXAMPLE = "\\PassOptionsToClass{draft}{article}";
const STEPS_EXAMPLE = [
  "pdflatex -interaction=nonstopmode -synctex=1 -output-directory=%OUTDIR% %DOC_EXT%",
  "biber --input-directory=%OUTDIR% --output-directory=%OUTDIR% %DOCFILE%",
  "pdflatex -interaction=nonstopmode -synctex=1 -output-directory=%OUTDIR% %DOC_EXT%",
].join("\n");
const PDF_EXAMPLE = "dist/paper.pdf";
const ARGUMENTS_EXAMPLE = "-latexoption=-file-line-error";
const HELP = "text-[0.6875rem] leading-relaxed text-muted-foreground";

function SwitchRow({
  id,
  label,
  help,
  checked,
  disabled,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}>) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-xs font-medium">
          {label}
        </label>
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
      </div>
      <p className={cn(HELP, "mt-1 pr-12")}>{help}</p>
    </div>
  );
}

function RecipeForm({
  draft,
  systemTex,
  onChange,
  onRemove,
}: Readonly<{
  draft: RecipeDraft;
  systemTex: boolean;
  onChange: (next: RecipeDraft) => void;
  onRemove: () => void;
}>) {
  const { t } = useTranslation(["shell"]);
  const id = useId();
  const allowed = useFilesStore((state) => state.engine.allow_shell_escape);
  const restricted = useFolderAccessStore((state) => folderIsRestricted(state, state.projectId));
  const [asking, setAsking] = useState(false);
  const allow = async (next: boolean) => {
    setAsking(true);
    await applyShellEscape(next);
    setAsking(false);
  };
  const needsPrograms = runsPrograms(draft);
  return (
    <div className="space-y-4" data-testid="recipe-form">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field id={`${id}-name`} label={t(($) => $.shell.compile.recipes.name)}>
            <Input
              id={`${id}-name`}
              value={draft.name}
              maxLength={60}
              onChange={(event) => onChange({ ...draft, name: event.target.value })}
            />
          </Field>
        </div>
        <Button danger type="button" variant="ghost" onClick={onRemove}>
          <Trash2 aria-hidden />
          {t(($) => $.shell.compile.recipes.remove)}
        </Button>
      </div>
      <Field label={t(($) => $.shell.compile.recipes.how)}>
        <SegmentedControl
          ariaLabel={t(($) => $.shell.compile.recipes.how)}
          value={draft.useSteps ? "steps" : "compiler"}
          onValueChange={(value) => onChange({ ...draft, useSteps: value === "steps" })}
          options={[
            { value: "compiler", label: t(($) => $.shell.compile.recipes.compiler) },
            { value: "steps", label: t(($) => $.shell.compile.recipes.ownSteps) },
          ]}
        />
      </Field>
      {draft.useSteps ? (
        <>
          <Field id={`${id}-steps`} label={t(($) => $.shell.compile.recipes.steps)}>
            <Textarea
              {...LITERAL_INPUT}
              id={`${id}-steps`}
              rows={5}
              wrap="off"
              value={draft.steps}
              placeholder={STEPS_EXAMPLE}
              className="font-mono text-xs"
              onChange={(event) => onChange({ ...draft, steps: event.target.value })}
            />
            <p className={HELP}>{t(($) => $.shell.compile.recipes.stepsHelp)}</p>
          </Field>
          <Field id={`${id}-pdf`} label={t(($) => $.shell.compile.recipes.pdf)}>
            <Input
              {...LITERAL_INPUT}
              id={`${id}-pdf`}
              value={draft.pdf}
              placeholder={PDF_EXAMPLE}
              className="font-mono text-xs"
              onChange={(event) => onChange({ ...draft, pdf: event.target.value })}
            />
            <p className={HELP}>{t(($) => $.shell.compile.recipes.pdfHelp)}</p>
          </Field>
        </>
      ) : (
        <>
          <Field id={`${id}-first`} label={t(($) => $.shell.compile.recipes.runFirst)}>
            <Textarea
              {...LITERAL_INPUT}
              id={`${id}-first`}
              rows={3}
              value={draft.runFirst}
              placeholder={RUN_FIRST_EXAMPLE}
              className="font-mono text-xs"
              onChange={(event) => onChange({ ...draft, runFirst: event.target.value })}
            />
            <p className={HELP}>{t(($) => $.shell.compile.recipes.runFirstHelp)}</p>
          </Field>
          <SwitchRow
            id={`${id}-rc`}
            label={t(($) => $.shell.compile.recipes.latexmkrc)}
            help={t(($) => $.shell.compile.recipes.latexmkrcHelp)}
            checked={draft.useLatexmkrc}
            disabled={!systemTex && !draft.useLatexmkrc}
            onChange={(next) => onChange({ ...draft, useLatexmkrc: next })}
          />
          <Field id={`${id}-args`} label={t(($) => $.shell.compile.recipes.arguments)}>
            <Input
              {...LITERAL_INPUT}
              id={`${id}-args`}
              value={draft.arguments}
              disabled={!systemTex && draft.arguments === ""}
              placeholder={ARGUMENTS_EXAMPLE}
              className="font-mono text-xs"
              onChange={(event) => onChange({ ...draft, arguments: event.target.value })}
            />
          </Field>
        </>
      )}
      {!systemTex ? <p className={HELP}>{t(($) => $.shell.compile.recipes.needsSystemTex)}</p> : null}
      {systemTex && needsPrograms ? (
        <SwitchRow
          id={`${id}-allow`}
          label={t(($) => $.shell.compile.recipes.allow)}
          help={t(($) => $.shell.compile.recipes.allowHelp)}
          checked={allowed && !restricted}
          disabled={asking || restricted}
          onChange={(next) => void allow(next)}
        />
      ) : null}
    </div>
  );
}

function BuildRecipesForm({ projectId, onClose }: Readonly<{ projectId: string; onClose: () => void }>) {
  const { t } = useTranslation(["common", "shell"]);
  const titleId = useId();
  const descriptionId = useId();
  const systemTex = useFilesStore((state) => state.engine.id === "latexmk");
  const [initial] = useState(() => {
    const build = useFilesStore.getState().engine.latex_build;
    const drafts = (build?.recipes ?? []).map(draftOf);
    return { drafts, active: drafts.find((draft) => draft.name === build?.active)?.id ?? null };
  });
  const [drafts, setDrafts] = useState<readonly RecipeDraft[]>(initial.drafts);
  const [shown, setShown] = useState<number | null>(initial.active ?? initial.drafts[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = drafts.find((draft) => draft.id === shown) ?? null;

  const add = () => {
    const draft = draftOf({
      name: freeRecipeName(drafts, (number) => t(($) => $.shell.compile.recipes.defaultName, { number })),
    });
    setDrafts([...drafts, draft]);
    setShown(draft.id);
    setError(null);
  };
  const remove = (id: number) => {
    const left = drafts.filter((draft) => draft.id !== id);
    setDrafts(left);
    setShown(left[0]?.id ?? null);
    setError(null);
  };
  const save = async (use: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveLatexBuild(projectId, buildOf(drafts, use ? shown : initial.active), use);
      onClose();
    } catch (reason) {
      void logError("save the build recipes", reason);
      setError(describeError(reason) || t(($) => $.shell.compile.recipes.saveFailed));
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      closeLabel={t(($) => $.common.actions.cancel)}
      labelledBy={titleId}
      describedBy={descriptionId}
      className="flex max-h-[86vh] w-[46rem] max-w-[94vw] flex-col p-5"
      testId="build-recipes-dialog"
    >
      <h2 id={titleId} className="text-sm font-semibold">
        {t(($) => $.shell.compile.recipes.dialogTitle)}
      </h2>
      <p id={descriptionId} className="mt-1 text-xs text-muted-foreground">
        {t(($) => $.shell.compile.recipes.dialogDescription)}
      </p>
      <div className="mt-4 flex min-h-0 flex-1 gap-4">
        <div className="flex w-44 shrink-0 flex-col gap-1 overflow-y-auto border-r pr-3">
          {drafts.map((draft) => (
            <NavItem
              key={draft.id}
              icon={Hammer}
              label={draft.name.trim() || t(($) => $.shell.compile.recipes.name)}
              active={draft.id === shown}
              className={cn("w-full", draft.id === shown && NAV_HIGHLIGHT)}
              labelClassName="min-w-0 truncate"
              onClick={() => setShown(draft.id)}
            />
          ))}
          <Button type="button" variant="ghost" className="justify-start" onClick={add}>
            <Plus aria-hidden />
            {t(($) => $.shell.compile.recipes.add)}
          </Button>
        </div>
        <div className="min-h-[18rem] min-w-0 flex-1 overflow-y-auto pr-1">
          {current ? (
            <RecipeForm
              key={current.id}
              draft={current}
              systemTex={systemTex}
              onChange={(next) => {
                setError(null);
                setDrafts(drafts.map((draft) => (draft.id === next.id ? next : draft)));
              }}
              onRemove={() => remove(current.id)}
            />
          ) : (
            <p className="pt-8 text-center text-xs text-muted-foreground">
              {t(($) => $.shell.compile.recipes.empty)}
            </p>
          )}
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t(($) => $.common.actions.cancel)}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void save(false)}>
          {t(($) => $.shell.compile.recipes.save)}
        </Button>
        {current ? (
          <Button type="button" disabled={busy} onClick={() => void save(true)}>
            {t(($) => $.shell.compile.recipes.saveAndUse)}
          </Button>
        ) : null}
      </div>
    </ModalShell>
  );
}

export function BuildRecipesDialog() {
  const projectId = useBuildRecipesStore((state) => state.projectId);
  const close = useBuildRecipesStore((state) => state.close);
  const openProject = useFilesStore((state) => state.projectId);
  if (!projectId || projectId !== openProject) return null;
  return <BuildRecipesForm key={projectId} projectId={projectId} onClose={close} />;
}
