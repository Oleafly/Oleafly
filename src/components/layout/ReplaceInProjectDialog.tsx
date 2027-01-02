import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getEditorView } from "@/components/editor/cm/controller";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { Spinner } from "@/components/ui/spinner";
import { applyProjectEdits } from "@/lib/index/nav";
import { openProjectLocation } from "@/lib/open-location";
import {
  editsOf,
  MATCH_LIMIT,
  patternProblem,
  planReplace,
  type ReplaceMatch,
  type ReplaceQuery,
  type ReplaceUndo,
  undoOf,
} from "@/lib/project-replace";
import { notifyError, toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useReplaceInProject } from "@/store/replace-in-project";

const SHOWN_PER_FILE = 40;
const SHOWN_FILES = 60;
const NOTHING: readonly ReplaceMatch[] = [];

function currentTexts(indexed: Readonly<Record<string, string>>): Record<string, string> {
  const { files } = useFilesStore.getState();
  const texts: Record<string, string> = { ...indexed };
  for (const [path, file] of Object.entries(files)) if (path in texts) texts[path] = file.content;
  return texts;
}

function MatchRow({ match, replacing, onOpen }: Readonly<{ match: ReplaceMatch; replacing: boolean; onOpen: () => void }>) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-baseline gap-2 rounded px-2 py-0.5 text-left font-mono text-xs hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
    >
      <span className="w-10 shrink-0 text-right text-muted-foreground tabular-nums">{match.line}</span>
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {match.before}
        <mark className={replacing ? "bg-diff-delete-strong/55 text-foreground line-through" : "bg-primary/25 text-foreground"}>
          {match.found}
        </mark>
        {replacing && match.insert ? <mark className="bg-diff-insert-strong/60 text-foreground">{match.insert}</mark> : null}
        {match.after}
      </span>
    </button>
  );
}

function ReplaceForm({ find, onClose }: Readonly<{ find: string; onClose: () => void }>) {
  const { t } = useTranslation(["common", "shell"]);
  const id = useId();
  const [query, setQuery] = useState<ReplaceQuery>({ find, replace: "", matchCase: false, wholeWord: false, regex: false, files: "" });
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const indexed = useIndexStore((state) => state.texts);
  useEffect(() => {
    void useIndexStore.getState().rebuildFromDisk();
  }, []);
  const settled = useDeferredValue(query);
  const problem = patternProblem(settled);
  const plan = useMemo(() => {
    const texts = currentTexts(indexed);
    return { texts, ...(problem || !settled.find ? { matches: NOTHING, limited: false } : planReplace(texts, settled)) };
  }, [indexed, problem, settled]);
  const groups = useMemo(() => {
    const byFile = new Map<string, ReplaceMatch[]>();
    for (const match of plan.matches) byFile.set(match.file, [...(byFile.get(match.file) ?? []), match]);
    return [...byFile];
  }, [plan]);
  const chosen = useMemo(() => plan.matches.filter((match) => !skipped.has(match.file)), [plan, skipped]);
  const chosenFiles = groups.filter(([file]) => !skipped.has(file)).length;
  const fileCount = (count: number) => t(($) => $.shell.replaceInProject.fileCount, { count });
  const update = (patch: Partial<ReplaceQuery>) => setQuery((current) => ({ ...current, ...patch }));
  const toggle = (file: string, on: boolean) =>
    setSkipped((current) => {
      const next = new Set(current);
      if (on) next.delete(file);
      else next.add(file);
      return next;
    });

  const reportUnwritten = (files: readonly string[]) => {
    if (files.length > 0) toast.error(t(($) => $.shell.replaceInProject.failed, { files: files.join(", ") }));
  };
  const undo = async ({ edits, texts }: ReplaceUndo, projectId: string | null) => {
    const sameProject = useFilesStore.getState().projectId === projectId;
    reportUnwritten(sameProject ? (await applyProjectEdits(getEditorView(), edits, texts)).unwritten : Object.keys(texts));
  };
  const replaceAll = async () => {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    try {
      const { projectId } = useFilesStore.getState();
      const result = await applyProjectEdits(getEditorView(), editsOf(chosen), plan.texts);
      reportUnwritten(result.unwritten);
      if (result.editedCount > 0) {
        const before = result.undo ?? undoOf(chosen.filter((match) => !result.unwritten.includes(match.file)), plan.texts);
        toast.success(
          t(($) => $.shell.replaceInProject.done, { count: result.editedCount, files: fileCount(result.editedFiles) }),
          {
            label: t(($) => $.shell.replaceInProject.undo),
            onClick: () => void undo(before, projectId).catch((error: unknown) => notifyError("undo the replacement", error)),
          },
          true,
        );
      }
      onClose();
    } catch (error) {
      notifyError("replace in the project", error);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field id={`${id}-find`} label={t(($) => $.shell.replaceInProject.find)}>
          <Input
            {...LITERAL_INPUT}
            data-modal-initial-focus
            id={`${id}-find`}
            value={query.find}
            className="font-mono text-xs"
            aria-invalid={problem !== null}
            onChange={(event) => update({ find: event.target.value })}
          />
        </Field>
        <Field id={`${id}-replace`} label={t(($) => $.shell.replaceInProject.replace)}>
          <Input
            {...LITERAL_INPUT}
            id={`${id}-replace`}
            value={query.replace}
            className="font-mono text-xs"
            onChange={(event) => update({ replace: event.target.value })}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {(["matchCase", "wholeWord", "regex"] as const).map((option) => (
          <label key={option} htmlFor={`${id}-${option}`} className="flex cursor-pointer items-center gap-2 text-xs">
            <Checkbox
              id={`${id}-${option}`}
              checked={query[option]}
              onCheckedChange={(checked) => update({ [option]: checked === true })}
            />
            {t(($) => $.shell.replaceInProject[option])}
          </label>
        ))}
        <Input
          {...LITERAL_INPUT}
          value={query.files}
          aria-label={t(($) => $.shell.replaceInProject.files)}
          placeholder={t(($) => $.shell.replaceInProject.filesPlaceholder)}
          className="h-8 min-w-40 flex-1 text-xs"
          onChange={(event) => update({ files: event.target.value })}
        />
      </div>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-md border bg-background p-1" data-testid="replace-matches">
        {problem ? (
          <p role="alert" className="p-3 text-xs text-destructive">
            {problem}
          </p>
        ) : null}
        {!problem && groups.length === 0 ? (
          <p className="p-6 text-center text-xs text-muted-foreground">
            {settled.find ? t(($) => $.shell.replaceInProject.none) : t(($) => $.shell.replaceInProject.start)}
          </p>
        ) : null}
        {groups.slice(0, SHOWN_FILES).map(([file, matches]) => (
          <section key={file} className="pb-1">
            <label htmlFor={`${id}-${file}`} className="flex cursor-pointer items-center gap-2 px-2 py-1 text-xs font-medium">
              <Checkbox
                id={`${id}-${file}`}
                checked={!skipped.has(file)}
                onCheckedChange={(checked) => toggle(file, checked === true)}
              />
              <span className="min-w-0 flex-1 truncate">{file}</span>
              <Badge variant="muted" size="sm" className="tabular-nums">
                {matches.length}
              </Badge>
            </label>
            {matches.slice(0, SHOWN_PER_FILE).map((match) => (
              <MatchRow
                key={match.from}
                match={match}
                replacing={query.replace !== ""}
                onOpen={() => {
                  onClose();
                  void openProjectLocation({ path: match.file, range: { from: match.from, to: match.to } });
                }}
              />
            ))}
            {matches.length > SHOWN_PER_FILE ? (
              <p className="px-2 pl-14 text-xs text-muted-foreground">
                {t(($) => $.shell.replaceInProject.more, { count: matches.length - SHOWN_PER_FILE })}
              </p>
            ) : null}
          </section>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {plan.limited ? t(($) => $.shell.replaceInProject.limited, { count: MATCH_LIMIT }) : null}
        </p>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t(($) => $.common.actions.cancel)}
        </Button>
        <Button type="button" disabled={busy || chosen.length === 0} onClick={() => void replaceAll()}>
          {busy ? <Spinner size="xs" /> : null}
          {chosen.length === 0
            ? t(($) => $.shell.replaceInProject.submit)
            : t(($) => $.shell.replaceInProject.submitCount, { count: chosen.length, files: fileCount(chosenFiles) })}
        </Button>
      </div>
    </>
  );
}

export function ReplaceInProjectDialog() {
  const { t } = useTranslation(["shell"]);
  const titleId = useId();
  const request = useReplaceInProject((state) => state.request);
  const close = useReplaceInProject((state) => state.close);
  const projectId = useFilesStore((state) => state.projectId);
  if (!request || request.projectId !== projectId) return null;
  return (
    <ModalShell
      open
      onClose={close}
      closeLabel={t(($) => $.shell.replaceInProject.close)}
      labelledBy={titleId}
      className="flex h-[min(44rem,86vh)] w-[52rem] max-w-[94vw] flex-col p-5"
      testId="replace-in-project"
    >
      <h2 id={titleId} className="text-sm font-semibold">
        {t(($) => $.shell.replaceInProject.title)}
      </h2>
      <ReplaceForm find={request.find} onClose={close} />
    </ModalShell>
  );
}
