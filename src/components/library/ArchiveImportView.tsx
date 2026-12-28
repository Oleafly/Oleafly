import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ImportItems,
  SelectAllToggle,
  runSummary,
  type ImportItem,
  type ImportRowProgress,
} from "@/components/library/ImportItems";
import { archiveFolderPath, finishImport, importTarget } from "@/components/library/library-import";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ProjectArchive } from "@/features/project-import";
import { logError } from "@/lib/log";
import { type ArchiveImportStep, importArchiveProjects } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

const PREFIX = "archive";

export function ArchiveImportView({
  archive,
  importing,
  onImporting,
  onOpenProject,
  onDone,
}: Readonly<{
  archive: ProjectArchive;
  importing: boolean;
  onImporting: (importing: boolean) => void;
  onOpenProject: (projectId: string) => void;
  onDone: () => void;
}>) {
  const { t } = useTranslation(["library"]);
  const items = useMemo<ImportItem[]>(
    () =>
      archive.projects.map(({ path, name, folder }) => ({
        id: path,
        name,
        details: archive.arrangement ? archiveFolderPath(archive, folder) : path,
        importedAs: null,
      })),
    [archive],
  );
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const [selected, setSelected] = useState<string[]>(ids);
  const [progress, setProgress] = useState<Record<string, ImportRowProgress>>({});
  const [run, setRun] = useState<string[] | null>(null);

  const running = useRef(false);
  const imported = useRef<Record<string, string>>({});
  const target = useRef<ReturnType<typeof importTarget> | null>(null);
  const [renamed, setRenamed] = useState(0);

  const show = (steps: readonly ArchiveImportStep[]) =>
    setProgress((current) => ({ ...current, ...Object.fromEntries(steps.map(({ path, ...row }) => [path, row])) }));
  const unpack = async (paths: readonly string[]) => {
    setProgress((current) => ({
      ...current,
      ...Object.fromEntries(paths.map((path) => [path, { phase: "queued" } as const])),
    }));
    target.current ??= importTarget(archive);
    let steps: ArchiveImportStep[];
    try {
      steps = await importArchiveProjects(archive.path, paths, (step) => show([step]));
    } catch (error) {
      void logError("import projects from an archive", error);
      steps = paths.map((path) => ({ phase: "failed", path, error: String(error) }));
    }
    for (const step of steps) if (step.phase === "done") imported.current[step.path] = step.projectId;
    setRenamed((count) => steps.reduce((sum, step) => sum + (step.phase === "done" ? step.renamed : 0), count));
    finishImport(archive, target.current, imported.current);
    await useFilesStore
      .getState()
      .refreshProjects()
      .catch((error: unknown) => logError("refresh projects after an import", error));
    show(steps);
  };
  const importProjects = async (paths: readonly string[]) => {
    if (running.current) return;
    running.current = true;
    onImporting(true);
    try {
      await unpack(paths);
    } finally {
      running.current = false;
      onImporting(false);
    }
  };
  const start = () => {
    const chosen = ids.filter((id) => selected.includes(id));
    setRun(chosen);
    void importProjects(chosen);
  };
  const toggle = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  const itemProps = (item: ImportItem) => ({
    testIdPrefix: PREFIX,
    mode: run ? ("run" as const) : ("pick" as const),
    checked: run !== null || selected.includes(item.id),
    named: false,
    progress: progress[item.id],
    busy: importing,
    onToggle: toggle,
    onOpen: onOpenProject,
    onRetry: importing ? undefined : (id: string) => void importProjects([id]),
  });

  if (run) {
    return (
      <div data-testid="archive-import-run" className="flex min-h-0 flex-1 flex-col gap-3">
        <p data-testid="archive-run-summary" className="flex items-center gap-2 text-sm font-medium text-foreground">
          {importing ? <Spinner size="sm" /> : null}
          {runSummary(t, importing, run.map((id) => progress[id]))}
        </p>
        {renamed > 0 ? (
          <p data-testid="archive-renamed" className="text-xs text-muted-foreground">
            {t(($) => $.library.import.renamedFiles, { count: renamed })}
          </p>
        ) : null}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <ImportItems layout="list" items={items.filter((item) => run.includes(item.id))} itemProps={itemProps} />
        </div>
        <div className="flex justify-end border-t pt-3">
          <Button type="button" data-testid="archive-import-done" disabled={importing} onClick={onDone}>
            {t(($) => $.library.import.overleaf.done)}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="archive-import-view" className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="text-xs text-muted-foreground">
        <SelectAllToggle ids={ids} selected={selected} disabled={false} testId="archive-select-all" onChange={setSelected} />
      </div>
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <ImportItems layout="list" items={items} itemProps={itemProps} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <p data-testid="archive-selection-summary" className="min-w-0 text-xs font-medium text-foreground">
          {t(($) => $.library.import.overleaf.selected, { count: selected.length })}
        </p>
        <Button type="button" data-testid="archive-import-selected" disabled={selected.length === 0} onClick={start}>
          {t(($) => $.library.import.overleaf.import, { count: selected.length })}
        </Button>
      </div>
    </div>
  );
}
