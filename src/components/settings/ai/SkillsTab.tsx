import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  CircleArrowDown,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip } from "@/components/ui/tooltip";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { formatBytes } from "@/lib/format-bytes";
import { formatList, formatNumber } from "@/lib/intl";
import { logWarning } from "@/lib/log";
import { pickOpenPath } from "@/lib/native-file-dialog";
import { previewSkillId } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import {
  addSkill,
  createSkill,
  followsSkillNameRules,
  isSkillAvailable,
  mergeToggledSkillRecord,
  removeSkill,
  setSkillEnabled,
  setSkillProjectEnabled,
  skillNameFrom,
  SKILLS_QUERY_KEY,
  skillsQueryKey,
  replaceSkillWithBuiltin,
  updateBuiltinSkill,
  updateSkill,
  upsertSkillRecord,
  useSkills,
  validateSkill,
  type CreateSkillInput,
  type SkillEntry,
  type SkillProjectOverride,
  type SkillToggleScope,
} from "@/lib/skills";
import { groupSkills, matchesSkillSearch, SKILL_PHASE_ORDER, skillGroupKey } from "@/lib/skill-groups";
import { TabCount, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SkillCatalogList, SkillResultMessage, SkillsNoMatch } from "./SkillCatalogList";
import { SkillShareCard } from "./SkillShareCard";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/segmented-control";

type EditorTarget = "create" | SkillEntry | null;

type SkillScope = "device" | "project";

interface EditorForm {
  name: string;
  description: string;
  instructions: string;
}

const EMPTY_FORM: EditorForm = {
  name: "",
  description: "",
  instructions: "",
};

function sourceBadge(source: SkillEntry["source"]): string {
  if (source === "bundled") return i18n.t(($) => $.settings.ai.skills.source.bundled);
  if (source === "catalog") return i18n.t(($) => $.settings.ai.skills.source.catalog);
  return i18n.t(($) => $.settings.ai.skills.source.added);
}

function tierLine(skill: SkillEntry): string {
  if (skill.tier === "vendored") {
    const bits = [skill.author, skill.license].filter((value): value is string => Boolean(value));
    return bits.length > 0
      ? i18n.t(($) => $.settings.ai.skills.tier.credits, {
          credits: formatList(bits, { type: "conjunction", style: "narrow" }),
        })
      : i18n.t(($) => $.settings.ai.skills.tier.vendored);
  }
  if (skill.tier === "native") return i18n.t(($) => $.settings.ai.skills.tier.native);
  if (skill.tier === "shelf")
    return skill.license
      ? i18n.t(($) => $.settings.ai.skills.tier.shelfWithLicense, { license: skill.license })
      : i18n.t(($) => $.settings.ai.skills.tier.shelf);
  return i18n.t(($) => $.settings.ai.skills.tier.user);
}

const PREVIEW_DELAY_MS = 150;

function savedNameHint(typed: string, shown: string, saved: string | null, hasLetters: boolean): string | null {
  if (!typed) return null;
  if (!hasLetters) return i18n.t(($) => $.settings.ai.skills.editor.nameNeedsLatin);
  if (saved === null || shown === saved) return null;
  return i18n.t(($) => $.settings.ai.skills.editor.nameSavedAs, { name: saved });
}

function usePreviewSkillId(name: string): string | null {
  const settled = useDebouncedValue(name, PREVIEW_DELAY_MS, (value) => value === "");
  const [preview, setPreview] = useState<{ name: string; id: string } | null>(null);

  useEffect(() => {
    if (!settled) {
      setPreview(null);
      return;
    }
    let active = true;
    previewSkillId(settled)
      .then((id) => {
        if (active) setPreview({ name: settled, id });
      })
      .catch((error) => {
        void logWarning("preview skill id", error);
      });
    return () => {
      active = false;
    };
  }, [settled]);

  return name && preview?.name === name ? preview.id : null;
}

function SkillEditorDialog({
  target,
  onOpenChange,
  onSubmit,
}: Readonly<{
  target: EditorTarget;
  onOpenChange: (open: boolean) => void;
  onSubmit: (form: EditorForm) => Promise<string | null>;
}>) {
  const { t } = useTranslation(["common", "settings"]);
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editing = target !== null && target !== "create" ? target : null;

  useEffect(() => {
    if (!target) return;
    setForm(
      editing
        ? {
            name: editing.id,
            description: editing.description,
            instructions: editing.instructions,
          }
        : EMPTY_FORM,
    );
    setBusy(false);
    setError("");
  }, [editing, target]);

  const typedName = form.name.trim();
  const nameHasLetters = editing !== null || skillNameFrom(typedName) !== "";
  const previewed = usePreviewSkillId(target === "create" && nameHasLetters ? typedName : "");
  const savedName = editing ? editing.id : previewed;
  const nameHint = savedNameHint(typedName, editing?.name ?? typedName, savedName, nameHasLetters);

  const submit = async () => {
    const next = {
      name: typedName,
      description: form.description.trim(),
      instructions: form.instructions.trim(),
    };
    if (!next.name || !next.description || (editing && !next.instructions)) {
      setError(
        editing
          ? t(($) => $.settings.ai.skills.editor.requiredAll)
          : t(($) => $.settings.ai.skills.editor.requiredBasics),
      );
      return;
    }
    if (!nameHasLetters) {
      setError(t(($) => $.settings.ai.skills.editor.nameNeedsLatin));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const message = await onSubmit(next);
      if (message) {
        setError(message);
        return;
      }
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t(($) => $.settings.ai.skills.editor.editTitle)
              : t(($) => $.settings.ai.skills.editor.createTitle)}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? t(($) => $.settings.ai.skills.editor.editDescription)
              : t(($) => $.settings.ai.skills.editor.createDescription)}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="skill-name" className="text-xs font-medium text-muted-foreground">
              {t(($) => $.common.labels.name)}
            </label>
            <Input
              {...LITERAL_INPUT}
              id="skill-name"
              value={form.name}
              disabled={editing !== null}
              aria-describedby={nameHint ? "skill-name-hint" : undefined}
              onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
              placeholder={t(($) => $.settings.ai.skills.editor.namePlaceholder)}
              className="font-mono"
            />
            {nameHint ? (
              <p id="skill-name-hint" className="text-xs text-muted-foreground">
                {nameHint}
              </p>
            ) : null}
          </div>
          <div className="space-y-1">
            <label
              htmlFor="skill-description"
              className="text-xs font-medium text-muted-foreground"
            >
              {t(($) => $.common.labels.description)}
            </label>
            <Input
              id="skill-description"
              value={form.description}
              onChange={(event) =>
                setForm((current) => ({ ...current, description: event.target.value }))
              }
              placeholder={t(($) => $.settings.ai.skills.editor.descriptionPlaceholder)}
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="skill-instructions"
              className="text-xs font-medium text-muted-foreground"
            >
              {t(($) => $.settings.ai.skills.editor.instructions)}
            </label>
            <Textarea
              id="skill-instructions"
              value={form.instructions}
              onChange={(event) =>
                setForm((current) => ({ ...current, instructions: event.target.value }))
              }
              rows={8}
              placeholder={t(($) => $.settings.ai.skills.editor.instructionsPlaceholder)}
              className="w-full resize-y rounded-md border bg-transparent px-2.5 py-2 text-xs leading-relaxed"
            />
            {!editing && !form.instructions.trim() ? (
              <p className="text-xs text-muted-foreground">
                {t(($) => $.settings.ai.skills.editor.instructionsHint)}
              </p>
            ) : null}
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button disabled={busy} onClick={() => void submit()}>
            {busy ? <Spinner size="sm" /> : null}
            {editing
              ? t(($) => $.common.actions.save)
              : t(($) => $.settings.ai.skills.editor.submitCreate)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type SkillGroup = ReturnType<typeof groupSkills>[number];

function filterSkillGroups(
  groups: SkillGroup[],
  search: string,
  phaseLabels: Record<string, string>,
  groupLabels: Record<string, string>,
): SkillGroup[] {
  if (search.trim().length === 0) return groups;
  return groups
    .map((group) => ({
      ...group,
      skills: group.skills.filter((skill) =>
        matchesSkillSearch(search, [
          skill.name,
          skill.id,
          skill.description,
          skill.author,
          skill.phase,
          skill.phase ? phaseLabels[skill.phase] : null,
          groupLabels[group.key] ?? group.label,
          sourceBadge(skill.source),
        ]),
      ),
    }))
    .filter((group) => group.skills.length > 0);
}

const SKILL_TABS = [...SKILL_PHASE_ORDER, "user", "shelf"] as const;

type SkillTabKey = (typeof SKILL_TABS)[number];

function SkillScopeControl({
  scope,
  onChange,
}: Readonly<{ scope: SkillScope; onChange: (scope: SkillScope) => void }>) {
  const { t } = useTranslation(["settings"]);
  return (
    <div data-testid="skills-scope" className="shrink-0">
      <SegmentedControl<SkillScope>
        ariaLabel={t(($) => $.settings.ai.skills.scope.label)}
        value={scope}
        onValueChange={onChange}
        options={[
          { value: "device", label: t(($) => $.settings.ai.skills.scope.device), testId: "skills-scope-device" },
          { value: "project", label: t(($) => $.settings.ai.skills.scope.project), testId: "skills-scope-project" },
        ]}
      />
    </div>
  );
}

function SkillCard({
  skill,
  busy,
  filesExpanded,
  projectScope,
  phaseLabels,
  onToggle,
  onResetProject,
  onToggleFiles,
  onUpdate,
  onReplace,
  onRename,
  onValidate,
  onEdit,
  onRemove,
}: Readonly<{
  skill: SkillEntry;
  busy: boolean;
  filesExpanded: boolean;
  projectScope: boolean;
  phaseLabels: Record<string, string>;
  onToggle: (skill: SkillEntry, enabled: boolean) => void;
  onResetProject: (skillId: string) => void;
  onToggleFiles: (skillId: string) => void;
  onUpdate: (skill: SkillEntry) => void;
  onReplace: (skill: SkillEntry) => void;
  onRename: (skill: SkillEntry) => void;
  onValidate: (skillId: string) => void;
  onEdit: (skill: SkillEntry) => void;
  onRemove: (skill: SkillEntry) => void;
}>) {
  const { t } = useTranslation(["common", "settings"]);
  const validationMessage =
    skill.validation.status === "invalid" ? skill.validation.message : null;
  const invalid = validationMessage !== null;
  const metaBits = [
    tierLine(skill),
    skill.version ? `v${skill.version}` : null,
    skill.phase ? phaseLabels[skill.phase] ?? skill.phase : null,
  ].filter((value): value is string => Boolean(value));
  const isUserSkill = skill.source === "user";
  const needsRename = isUserSkill && !invalid && !followsSkillNameRules(skill.name, skill.id);
  const projectAvailable = isSkillAvailable(skill);
  const changedForProject = projectScope && projectAvailable !== skill.enabled;
  const renderSkillNotice = (kind: "shadow" | "name", note: string, action: ReactNode) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <p className="min-w-0 grow basis-56 text-xs text-muted-foreground" data-testid={`skill-${kind}-note-${skill.id}`}>
        {note}
      </p>
      <div className="ms-auto shrink-0">{action}</div>
    </div>
  );

  const renderSkillNotices = () =>
    skill.shadowsBundled || needsRename ? (
      <div className="mt-2 space-y-2">
        {skill.shadowsBundled
          ? renderSkillNotice(
              "shadow",
              t(($) => $.settings.ai.skills.shadowNote),
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid={`skill-replace-${skill.id}`}
                disabled={busy}
                onClick={() => onReplace(skill)}
              >
                {t(($) => $.settings.ai.skills.replaceAction)}
              </Button>,
            )
          : null}
        {needsRename
          ? renderSkillNotice(
              "name",
              t(($) => $.settings.ai.skills.nameNote),
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-testid={`skill-rename-${skill.id}`}
                disabled={busy}
                onClick={() => onRename(skill)}
              >
                {t(($) => $.settings.ai.skills.renameAction, { name: skill.id })}
              </Button>,
            )
          : null}
      </div>
    ) : null;

  const renderSkillActions = () => (
    <div className="mt-2 flex items-center justify-end gap-1">
      {skill.updateAvailable ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-testid={`skill-update-${skill.id}`}
          disabled={busy}
          onClick={() => onUpdate(skill)}
        >
          {busy ? <Spinner size="sm" /> : <CircleArrowDown className="size-3.5" />}
          {t(($) => $.settings.ai.skills.updateAction)}
        </Button>
      ) : null}
      {isUserSkill ? (
        <>
          <Tooltip
            label={t(($) => $.settings.ai.skills.validateAria, {
              name: skill.name,
            })}
          >
            <button
              type="button"
              aria-label={t(($) => $.settings.ai.skills.validateAria, {
                name: skill.name,
              })}
              disabled={busy}
              onClick={() => onValidate(skill.id)}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              {busy ? (
                <Spinner size="sm" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
            </button>
          </Tooltip>
          <Tooltip
            label={t(($) => $.settings.ai.skills.editAria, { name: skill.name })}
          >
            <button
              type="button"
              aria-label={t(($) => $.settings.ai.skills.editAria, {
                name: skill.name,
              })}
              disabled={busy}
              onClick={() => onEdit(skill)}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
            >
              <Pencil className="size-3.5" />
            </button>
          </Tooltip>
        </>
      ) : null}
      {skill.removable ? (
        <Tooltip
          label={t(($) => $.settings.ai.skills.removeAria, { name: skill.name })}
        >
          <button
            type="button"
            aria-label={t(($) => $.settings.ai.skills.removeAria, {
              name: skill.name,
            })}
            disabled={busy}
            onClick={() => onRemove(skill)}
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
          >
            <Trash2 className="size-3.5" />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );

  const renderSkillFiles = () => (
    skill.files.length > 0 ? (
      <div className="mt-1.5">
        <button
          type="button"
          data-testid={`skill-files-toggle-${skill.id}`}
          onClick={() => onToggleFiles(skill.id)}
          className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground hover:text-foreground"
        >
          {filesExpanded ? (
            <ChevronDown className="size-3" />
          ) : (
            <ChevronRight className="size-3" />
          )}
          {t(($) => $.settings.ai.skills.fileCount, {
            count: skill.files.length,
          })}
        </button>
        {filesExpanded ? (
          <ul className="mt-1 space-y-0.5 rounded-md border bg-card p-2">
            {skill.files.map((file) => (
              <li
                key={file.path}
                className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground"
              >
                <code className="min-w-0 truncate">{file.path}</code>
                <span className="shrink-0">{formatBytes(file.bytes)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    ) : null
  );

  return (
    <div
      className="rounded-md border bg-card px-3 py-3"
      data-testid={`skill-row-${skill.id}`}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-foreground">{skill.name}</p>
            <Badge variant="muted" size="sm">
              {sourceBadge(skill.source)}
            </Badge>
            {invalid ? (
              <Badge variant="destructive" size="sm">
                {t(($) => $.settings.ai.skills.invalidBadge)}
              </Badge>
            ) : null}
          </div>
          {metaBits.length > 0 ? (
            <p className="mt-0.5 text-[0.6875rem] text-muted-foreground">
              {metaBits.join(" · ")}
            </p>
          ) : null}
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {skill.description || t(($) => $.settings.ai.skills.missingDescription)}
          </p>
          {renderSkillFiles()}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Switch
            data-testid={`skill-toggle-${skill.id}`}
            checked={projectScope ? projectAvailable : skill.enabled}
            disabled={invalid || busy}
            aria-label={
              projectScope
                ? t(($) => $.settings.ai.skills.useInProjectAria, {
                    name: skill.name,
                  })
                : t(($) => $.settings.ai.skills.useInAllProjectsAria, {
                    name: skill.name,
                  })
            }
            onCheckedChange={(enabled) => onToggle(skill, enabled)}
          />
          {changedForProject ? (
            <div
              data-testid={`skill-project-changed-${skill.id}`}
              className="flex items-center gap-1"
            >
              <span className="text-[0.625rem] text-muted-foreground">
                {t(($) => $.settings.ai.skills.changedForProject)}
              </span>
              <button
                type="button"
                data-testid={`skill-project-reset-${skill.id}`}
                disabled={busy}
                aria-label={t(($) => $.settings.ai.skills.resetProjectAria, {
                  name: skill.name,
                })}
                onClick={() => onResetProject(skill.id)}
                className="rounded px-1 text-[0.625rem] font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:bg-focus focus-visible:text-focus-foreground disabled:opacity-50"
              >
                {t(($) => $.settings.ai.skills.resetProject)}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {invalid ? (
        <p
          aria-live="polite"
          className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive"
        >
          {validationMessage}
        </p>
      ) : null}

      {renderSkillNotices()}
      {renderSkillActions()}
    </div>
  );
}

function SkillsLoadState({
  query,
  empty,
}: Readonly<{ query: { isPending: boolean; isError: boolean; error: unknown }; empty: boolean }>) {
  const { t } = useTranslation(["settings"]);
  if (query.isPending) {
    return (
      <div className="flex items-center gap-2 rounded-md border bg-card px-3 py-4 text-xs text-muted-foreground">
        <Spinner size="sm" />
        {t(($) => $.settings.ai.skills.loading)}
      </div>
    );
  }
  if (!query.isError || !empty) return null;
  return (
    <div
      role="alert"
      className="select-text rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive"
    >
      {t(($) => $.settings.ai.skills.loadFailed, { message: describeError(query.error) })}
    </div>
  );
}

function skillTabState({
  groups,
  search,
  tab,
  shelfMatches,
  phaseLabels,
  groupLabels,
}: Readonly<{
  groups: ReturnType<typeof groupSkills>;
  search: string;
  tab: SkillTabKey;
  shelfMatches: number | null;
  phaseLabels: Record<string, string>;
  groupLabels: Record<string, string>;
}>) {
  const searching = search.trim().length > 0;
  const groupSize = (key: SkillTabKey) => groups.find((group) => group.key === key)?.skills.length ?? 0;
  const tabs = SKILL_TABS.filter((key) => key === "user" || key === "shelf" || groupSize(key) > 0);
  const activeTab = tabs.includes(tab) ? tab : tabs[0];
  const tabSkills =
    filterSkillGroups(groups, search, phaseLabels, groupLabels).find((group) => group.key === activeTab)?.skills ?? [];
  const showNoMatch = searching && tabSkills.length === 0 && (activeTab !== "shelf" || shelfMatches === 0);
  return { searching, groupSize, tabs, activeTab, tabSkills, showNoMatch };
}

export function SkillsTab() {
  const { t } = useTranslation(["common", "settings"]);
  const projectId = useFilesStore((s) => s.projectId);
  const queryClient = useQueryClient();
  const query = useSkills(projectId);
  const skills = query.data ?? [];
  const [editor, setEditor] = useState<EditorTarget>(null);
  const [removeTarget, setRemoveTarget] = useState<SkillEntry | null>(null);
  const [updateTarget, setUpdateTarget] = useState<SkillEntry | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<SkillEntry | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<SkillScope>("device");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<SkillTabKey>("research");
  const [shelfMatches, setShelfMatches] = useState<number | null>(null);
  const projectScope = projectId !== null && scope === "project";

  const cacheRecord = (record: SkillEntry) => {
    queryClient.setQueryData<SkillEntry[]>(skillsQueryKey(projectId), (current) => {
      const previous = (current ?? []).find((skill) => skill.id === record.id);
      return upsertSkillRecord(
        current,
        previous
          ? {
              ...record,
              projectEnabled: previous.projectEnabled,
              projectDisabled: previous.projectDisabled,
            }
          : record,
      );
    });
    void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY });
  };

  const cacheToggle = (record: SkillEntry, scope: SkillToggleScope) => {
    queryClient.setQueryData<SkillEntry[]>(skillsQueryKey(projectId), (current) =>
      mergeToggledSkillRecord(current, record, scope),
    );
    void queryClient.invalidateQueries({ queryKey: SKILLS_QUERY_KEY });
  };

  const runRecordMutation = async (
    id: string,
    action: () => Promise<SkillEntry>,
    scope?: SkillToggleScope,
  ): Promise<SkillEntry | null> => {
    setBusyId(id);
    setMessage(null);
    try {
      const record = await action();
      if (scope) cacheToggle(record, scope);
      else cacheRecord(record);
      return record;
    } catch (error) {
      setMessage({ ok: false, text: describeError(error) });
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const renameSkill = async (skill: SkillEntry) => {
    const record = await runRecordMutation(skill.id, () =>
      updateSkill(skill.id, { description: skill.description, instructions: skill.instructions }),
    );
    if (record) {
      setMessage({ ok: true, text: t(($) => $.settings.ai.skills.messages.saved, { name: record.name }) });
    }
  };

  const runSkillValidation = (skillId: string) => {
    void runRecordMutation(skillId, () => validateSkill(skillId));
  };

  const applyProjectScope = (skillId: string, enabled: SkillProjectOverride) => {
    if (!projectId) return;
    void runRecordMutation(
      skillId,
      () => setSkillProjectEnabled(projectId, skillId, enabled),
      "project",
    );
  };

  const toggleSkill = (skill: SkillEntry, enabled: boolean) => {
    if (projectScope) {
      applyProjectScope(skill.id, enabled === skill.enabled ? null : enabled);
      return;
    }
    void runRecordMutation(skill.id, () => setSkillEnabled(skill.id, enabled), "device");
  };

  const addFolder = async () => {
    const selected = await pickOpenPath({
      directory: true,
      multiple: false,
      title: t(($) => $.settings.ai.skills.addFolderDialogTitle),
    });
    if (!selected || Array.isArray(selected)) return;
    const record = await runRecordMutation("add", () => addSkill(selected));
    if (record) {
      setTab(skillGroupKey(record));
      setMessage({
        ok: true,
        text: t(($) => $.settings.ai.skills.messages.added, { name: record.name }),
      });
    }
  };

  const saveEditor = async (form: EditorForm): Promise<string | null> => {
    try {
      let record: SkillEntry;
      if (editor === "create") {
        const input: CreateSkillInput = {
          name: form.name,
          description: form.description,
          ...(form.instructions ? { instructions: form.instructions } : {}),
        };
        record = await createSkill(input);
      } else if (editor) {
        record = await updateSkill(editor.id, {
          description: form.description,
          instructions: form.instructions,
        });
      } else {
        return t(($) => $.settings.ai.skills.messages.editorClosed);
      }
      cacheRecord(record);
      setTab(skillGroupKey(record));
      setMessage({
        ok: true,
        text:
          editor === "create"
            ? t(($) => $.settings.ai.skills.messages.created, { name: record.name })
            : t(($) => $.settings.ai.skills.messages.saved, { name: record.name }),
      });
      return null;
    } catch (error) {
      return describeError(error);
    }
  };

  const removeSelected = async () => {
    const target = removeTarget;
    setRemoveTarget(null);
    if (!target) return;
    setBusyId(target.id);
    setMessage(null);
    try {
      await removeSkill(target.id);
      queryClient.setQueryData<SkillEntry[]>(skillsQueryKey(projectId), (current) =>
        (current ?? []).filter((skill) => skill.id !== target.id),
      );
      setMessage({
        ok: true,
        text: t(($) => $.settings.ai.skills.messages.removed, { name: target.name }),
      });
    } catch (error) {
      setMessage({ ok: false, text: describeError(error) });
    } finally {
      setBusyId(null);
    }
  };

  const confirmUpdate = async () => {
    const target = updateTarget;
    setUpdateTarget(null);
    if (!target) return;
    const record = await runRecordMutation(target.id, () => updateBuiltinSkill(target.id));
    if (record) {
      setMessage({
        ok: true,
        text: t(($) => $.settings.ai.skills.messages.updated, { name: record.name }),
      });
    }
  };

  const confirmReplace = async () => {
    const target = replaceTarget;
    setReplaceTarget(null);
    if (!target) return;
    let backupPath = "";
    const record = await runRecordMutation(target.id, async () => {
      const result = await replaceSkillWithBuiltin(target.id);
      backupPath = result.backupPath;
      return result.record;
    });
    if (record) {
      setMessage({ ok: true, text: t(($) => $.settings.ai.skills.replaced, { path: backupPath }) });
    }
  };

  const toggleFiles = (id: string) => {
    setExpandedFiles((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const groups = groupSkills(skills);
  const phaseLabels: Record<string, string> = {
    research: t(($) => $.settings.ai.skills.phases.research),
    authoring: t(($) => $.settings.ai.skills.phases.authoring),
    figures: t(($) => $.settings.ai.skills.phases.figures),
    review: t(($) => $.settings.ai.skills.phases.review),
    submission: t(($) => $.settings.ai.skills.phases.submission),
    communication: t(($) => $.settings.ai.skills.phases.communication),
    tooling: t(($) => $.settings.ai.skills.phases.tooling),
  };
  const groupLabels: Record<string, string> = {
    ...phaseLabels,
    user: t(($) => $.settings.ai.skills.groups.user),
    shelf: t(($) => $.settings.ai.skills.groups.shelf),
  };
  const { searching, groupSize, tabs, activeTab, tabSkills, showNoMatch } = skillTabState({
    groups,
    search,
    tab,
    shelfMatches,
    phaseLabels,
    groupLabels,
  });

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{t(($) => $.settings.ai.skills.title)}</p>
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            {t(($) => $.settings.ai.skills.description)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => void addFolder()}>
            {busyId === "add" ? (
              <Spinner size="sm" />
            ) : (
              <FolderPlus className="size-3.5" />
            )}
            {t(($) => $.settings.ai.skills.addFolder)}
          </Button>
          <Button type="button" size="sm" onClick={() => setEditor("create")}>
            <Plus className="size-3.5" />
            {t(($) => $.settings.ai.skills.createSkill)}
          </Button>
        </div>
      </div>

      <SkillShareCard />

      <SkillsLoadState query={query} empty={skills.length === 0} />

      {query.isPending ? null : (
        <Tabs value={activeTab} onValueChange={(value) => setTab(value as SkillTabKey)} className="space-y-3">
          <TabsList scrollable aria-label={t(($) => $.settings.ai.skills.title)}>
            {tabs.map((key) => (
              <TabsTrigger key={key} value={key} data-testid={`skills-tab-${key}`} className="gap-1.5">
                {groupLabels[key]}
                <TabCount value={formatNumber(groupSize(key))} />
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                data-testid="skills-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label={t(($) => $.settings.ai.skills.search.ariaLabel)}
                placeholder={t(($) => $.settings.ai.skills.search.placeholder)}
                className="h-8 pl-8 text-xs"
              />
            </div>
            {projectId ? <SkillScopeControl scope={scope} onChange={setScope} /> : null}
          </div>
          <TabsContent value={activeTab} className="mt-0 space-y-2" data-testid={`skills-phase-${activeTab}`}>
            {showNoMatch ? <SkillsNoMatch /> : null}
            {!searching && tabSkills.length === 0 && activeTab !== "shelf" ? (
              <div className="rounded-md border bg-card px-3 py-4 text-xs text-muted-foreground">
                {t(($) => $.settings.ai.skills.empty)}
              </div>
            ) : null}
            {tabSkills.map((skill) => (
              <SkillCard
                key={skill.id}
                skill={skill}
                busy={busyId === skill.id}
                filesExpanded={expandedFiles.has(skill.id)}
                projectScope={projectScope}
                phaseLabels={phaseLabels}
                onToggle={toggleSkill}
                onResetProject={(skillId) => applyProjectScope(skillId, null)}
                onToggleFiles={toggleFiles}
                onUpdate={setUpdateTarget}
                onReplace={setReplaceTarget}
                onRename={(skill) => void renameSkill(skill)}
                onValidate={runSkillValidation}
                onEdit={setEditor}
                onRemove={setRemoveTarget}
              />
            ))}
            {activeTab === "shelf" ? (
              <SkillCatalogList
                search={search}
                hideNoMatch={showNoMatch}
                onMatchCountChange={setShelfMatches}
              />
            ) : null}
          </TabsContent>
        </Tabs>
      )}

      {message ? <SkillResultMessage ok={message.ok} text={message.text} /> : null}

      <SkillEditorDialog
        target={editor}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        onSubmit={saveEditor}
      />

      <ConfirmationDialog
        open={removeTarget !== null}
        title={t(($) => $.settings.ai.skills.removeDialog.title)}
        description={t(($) => $.settings.ai.skills.removeDialog.description, {
          name: removeTarget?.name ?? "",
        })}
        confirmLabel={t(($) => $.common.actions.remove)}
        destructive
        onConfirm={() => void removeSelected()}
        onCancel={() => setRemoveTarget(null)}
      />

      <ConfirmationDialog
        open={replaceTarget !== null}
        title={t(($) => $.settings.ai.skills.replaceTitle, { name: replaceTarget?.name ?? "" })}
        description={t(($) => $.settings.ai.skills.replaceBody)}
        confirmLabel={t(($) => $.settings.ai.skills.replaceAction)}
        onConfirm={() => void confirmReplace()}
        onCancel={() => setReplaceTarget(null)}
      />

      <ConfirmationDialog
        open={updateTarget !== null}
        title={t(($) => $.settings.ai.skills.updateDialog.title)}
        description={t(($) => $.settings.ai.skills.updateDialog.description, {
          name: updateTarget?.name ?? "",
        })}
        confirmLabel={t(($) => $.settings.ai.skills.updateAction)}
        destructive
        onConfirm={() => void confirmUpdate()}
        onCancel={() => setUpdateTarget(null)}
      />
    </div>
  );
}
