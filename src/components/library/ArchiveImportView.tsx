import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ImportItems,
  SelectAllToggle,
  runSummary,
  type ImportItem,
  type ImportRowProgress,
} from "@/components/library/ImportItems";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ProjectArchive } from "@/features/project-import";
import { logError } from "@/lib/log";
import { importOverleafProjectCmd } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

const PREFIX = "archive";

export function ArchiveImportView({
  archive,
  onOpenProject,
  onDone,
}: Readonly<{
  archive: ProjectArchive;
  onOpenProject: (projectId: string) => void;
  onDone: () => void;
}>) {
  const { t } = useTranslation(["library"]);
  const items = useMemo<ImportItem[]>(
    () => archive.projects.map((project) => ({ id: project.folder, name: project.name, details: project.folder, importedAs: null })),
    [archive],
  );
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const [selected, setSelected] = useState<string[]>(ids);
  const [progress, setProgress] = useState<Record<string, ImportRowProgress>>({});
  const [run, setRun] = useState<string[] | null>(null);
  const importing = Object.values(progress).some((row) => row.phase === "queued" || row.phase === "importing");

  const mark = (folder: string, row: ImportRowProgress) => setProgress((current) => ({ ...current, [folder]: row }));
  const importFolder = async (folder: string) => {
    mark(folder, { phase: "importing" });
    try {
      mark(folder, { phase: "done", projectId: await importOverleafProjectCmd(archive.path, undefined, folder) });
    } catch (error) {
      void logError("import a project from an archive", error);
      mark(folder, { phase: "failed", error: String(error) });
    }
  };
  const importFolders = async (folders: readonly string[]) => {
    for (const folder of folders) await importFolder(folder);
    await useFilesStore.getState().refreshProjects();
  };
  const start = () => {
    const chosen = ids.filter((id) => selected.includes(id));
    setRun(chosen);
    setProgress(Object.fromEntries(chosen.map((id) => [id, { phase: "queued" } as const])));
    void importFolders(chosen);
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
    onRetry: (id: string) => void importFolders([id]),
  });

  if (run) {
    return (
      <div data-testid="archive-import-run" className="flex min-h-0 flex-1 flex-col gap-3">
        <p data-testid="archive-run-summary" className="flex items-center gap-2 text-sm font-medium text-foreground">
          {importing ? <Spinner size="sm" /> : null}
          {runSummary(t, importing, run.map((id) => progress[id]))}
        </p>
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
