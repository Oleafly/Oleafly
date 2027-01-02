import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpenCheck, CopyMinus, FileDiff, KeyRound, ListChecks, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  cleanBibtexLibrary,
  type CleanAction,
  type CleanLibraryOutcome,
} from "@/lib/tauri";
import { declaredBibliographyFiles } from "@/lib/citation/bibliography-choices";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useFilesStore } from "@/store/files";
import { describeError } from "@/lib/app-error";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ToolPane, ToolPreviewSurface, ToolSplitView, ToolStatus } from "@/components/tools/ToolWorkspace";
import { i18n } from "@/i18n";
import { Spinner } from "@/components/ui/spinner";
import { SectionHeading } from "@/components/ui/section-heading";

function ActionRow({ action }: { action: CleanAction }) {
  const text = (() => {
    switch (action.kind) {
      case "renamed-key":
        return i18n.t(($) => $.references.cleanLibrary.actionRenamed, {
          old: action.old,
          new: action.new,
        });
      case "removed-duplicate":
        return i18n.t(($) => $.references.cleanLibrary.actionDuplicate, {
          removed: action.removed,
          kept: action.kept,
          by: action.by,
        });
      default:
        return action.field
          ? i18n.t(($) => $.references.cleanLibrary.actionField, {
              key: action.key || i18n.t(($) => $.references.cleanLibrary.library),
              field: action.field,
            })
          : action.key ?? "";
    }
  })();
  const tone =
    action.kind === "removed-duplicate"
      ? "text-amber-700 dark:text-amber-300"
      : action.kind === "renamed-key"
        ? "text-blue-700 dark:text-blue-300"
        : "text-muted-foreground";
  return (
    <li className={cn("text-xs leading-relaxed", tone)} data-testid={`clean-action-${action.kind}`}>
      {text}
    </li>
  );
}

function DiffView({ outcome }: { outcome: CleanLibraryOutcome }) {
  const before = outcome.original.split("\n", 501);
  const after = outcome.cleaned.split("\n", 501);
  const truncated = before.length > 500 || after.length > 500;
  before.length = Math.min(before.length, 500);
  after.length = Math.min(after.length, 500);
  const afterSet = new Map<string, number>();
  for (const line of after) afterSet.set(line, (afterSet.get(line) ?? 0) + 1);
  const beforeSet = new Map<string, number>();
  for (const line of before) beforeSet.set(line, (beforeSet.get(line) ?? 0) + 1);
  const rows: { kind: "same" | "add" | "del"; line: string }[] = [];
  for (const line of before) {
    const count = afterSet.get(line) ?? 0;
    if (count > 0) {
      afterSet.set(line, count - 1);
      rows.push({ kind: "same", line });
    } else {
      rows.push({ kind: "del", line });
    }
  }
  for (const line of after) {
    const count = beforeSet.get(line) ?? 0;
    if (count > 0) {
      beforeSet.set(line, count - 1);
    } else {
      rows.push({ kind: "add", line });
    }
  }
  return (
    <div
      data-testid="clean-library-diff"
      data-select-all-scope
      className="min-h-0 flex-1 select-text overflow-auto p-4 font-mono text-[0.6875rem] leading-5"
    >
      {truncated ? <p className="mb-2 text-muted-foreground">{i18n.t(($) => $.references.cleanLibrary.truncated)}</p> : null}
      {rows.map((row, index) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: static diff rows have no identity
          key={index}
          className={cn(
            "whitespace-pre-wrap",
            row.kind === "add" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            row.kind === "del" && "bg-red-500/10 text-red-700 dark:text-red-300 line-through",
            row.kind === "same" && "text-muted-foreground",
          )}
        >
          {row.kind === "add" ? "+ " : row.kind === "del" ? "- " : "  "}
          {row.line || " "}
        </div>
      ))}
    </div>
  );
}

const STEPS = [
  { id: "keys", icon: KeyRound },
  { id: "duplicates", icon: CopyMinus },
  { id: "checks", icon: ListChecks },
] as const;

function stepText(id: (typeof STEPS)[number]["id"]): string {
  if (id === "keys") return i18n.t(($) => $.references.cleanLibrary.stepKeys);
  if (id === "duplicates") return i18n.t(($) => $.references.cleanLibrary.stepDuplicates);
  return i18n.t(($) => $.references.cleanLibrary.stepChecks);
}

export function CleanLibraryDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(["references"]);
  const projectId = useFilesStore((s) => s.projectId);
  const file = useFilesStore(() => (open ? resolveEffectiveMainDoc().mainDoc : ""));
  const content = useFilesStore((s) => s.files[file]?.content ?? "");
  const tree = useFilesStore((s) => s.tree);
  const engineProfile = useFilesStore((s) => s.engine.capabilities.formatting_profile);
  const [bibPath, setBibPath] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CleanLibraryOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const bibFiles = useMemo(
    () => tree.filter((entry) => !entry.is_dir && entry.path.endsWith(".bib")).map((entry) => entry.path),
    [tree],
  );

  const target =
    bibPath && bibFiles.includes(bibPath)
      ? bibPath
      : (declaredBibliographyFiles(engineProfile, [{ file, content }], bibFiles)[0] ?? bibFiles[0] ?? null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a preview belongs to this open project and library
  useEffect(() => {
    requestId.current += 1;
    setOutcome(null);
    setError(null);
    setBusy(false);
  }, [projectId, target, open]);

  const run = async (apply: boolean) => {
    if (!projectId || !target || busy || (apply && !outcome)) return;
    const request = ++requestId.current;
    setBusy(true);
    setError(null);
    if (!apply) setOutcome(null);
    try {
      const store = useFilesStore.getState();
      if (!apply) {
        await store.flushForQuit();
        if (request !== requestId.current || useFilesStore.getState().projectId !== projectId) return;
      }
      const result = apply
        ? await store.runExternalProjectMutation(projectId, async (generation) => {
            const result = await cleanBibtexLibrary(projectId, target, true, outcome?.previewToken, generation);
            if (!result.projectState) throw new Error(t(($) => $.references.cleanLibrary.reloadFailed));
            return { ...result, projectState: result.projectState };
          })
        : await cleanBibtexLibrary(projectId, target, false);
      if (request !== requestId.current || useFilesStore.getState().projectId !== projectId) return;
      setOutcome(result);
      if (apply) {
        toast.success(
          result.backupPath
            ? t(($) => $.references.cleanLibrary.cleanedWithBackup, {
                kept: result.entriesAfter,
                total: result.entriesBefore,
                path: result.backupPath,
              })
            : t(($) => $.references.cleanLibrary.cleaned, {
                kept: result.entriesAfter,
                total: result.entriesBefore,
              }),
        );
        onClose();
      }
    } catch (e) {
      if (request === requestId.current) {
        setOutcome(null);
        setError(describeError(e));
        void logError("clean library", e);
      }
    } finally {
      if (request === requestId.current) setBusy(false);
    }
  };

  const footerStatus = () => {
    if (error) return <ToolStatus state="error">{t(($) => $.references.cleanLibrary.statusAttention)}</ToolStatus>;
    if (busy) return <ToolStatus state="busy">{t(($) => $.references.cleanLibrary.statusWorking)}</ToolStatus>;
    if (outcome) return <ToolStatus state="ready">{t(($) => $.references.cleanLibrary.statusPreviewReady)}</ToolStatus>;
    return null;
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <DialogContent data-testid="clean-library-dialog" closeDisabled={busy} className="flex h-[min(44rem,85dvh)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <div className="flex items-center gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted"><BookOpenCheck aria-hidden className="size-4" /></div>
            <div className="space-y-1">
              <DialogTitle className="text-sm leading-tight">{t(($) => $.references.cleanLibrary.title)}</DialogTitle>
              <DialogDescription className="text-xs">{t(($) => $.references.cleanLibrary.description)}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <ToolSplitView storageId="clean-library-review">
          <ToolPane title={t(($) => $.references.cleanLibrary.library)} badge={outcome ? t(($) => $.references.cleanLibrary.entryCount, { count: outcome.entriesBefore }) : undefined}
            footer={<p className="text-xs leading-relaxed text-muted-foreground">{t(($) => $.references.cleanLibrary.footer)}</p>}
          >
            <div className="space-y-5 p-5">
              {bibFiles.length === 0 ? <p className="text-sm text-muted-foreground">{t(($) => $.references.cleanLibrary.noBib)}</p> : <>
                {bibFiles.length > 1 && <div className="flex flex-wrap gap-1.5">{bibFiles.map((path) => (
                  <button key={path} type="button" disabled={busy} aria-pressed={path === target} onClick={() => setBibPath(path)} className={cn("max-w-full truncate rounded-full border px-3 py-1.5 font-mono text-xs transition-colors focus-visible:border-focus", path === target ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-accent")}>{path}</button>
                ))}</div>}
                <p className="select-text break-all font-mono text-xs text-muted-foreground" data-testid="clean-library-target">{target}</p>
                {outcome ? <div className="space-y-4">
                  <p className="text-sm">{t(($) => $.references.cleanLibrary.entriesKept, { kept: outcome.entriesAfter, total: outcome.entriesBefore })}</p>
                  <div className="space-y-2">
                    <SectionHeading>{t(($) => $.references.cleanLibrary.changes)}</SectionHeading>
                    <ul className="space-y-3" data-testid="clean-library-actions">
                      {outcome.actions.map((action, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: static preview rows
                        <ActionRow key={index} action={action} />
                      ))}
                      {outcome.changedFiles.length === 0 && <li className="text-xs text-muted-foreground">{t(($) => $.references.cleanLibrary.noChanges)}</li>}
                    </ul>
                  </div>
                  <p className="break-words text-xs leading-relaxed text-muted-foreground">{t(($) => $.references.cleanLibrary.filesToUpdate, { files: outcome.changedFiles.join(", ") || t(($) => $.references.cleanLibrary.none) })}</p>
                </div> : <div className="space-y-3">
                  <SectionHeading>{t(($) => $.references.cleanLibrary.whatHeading)}</SectionHeading>
                  <ul className="space-y-3" data-testid="clean-library-steps">
                    {STEPS.map(({ id, icon: Icon }) => (
                      <li key={id} className="flex items-start gap-3 text-sm leading-relaxed">
                        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted"><Icon aria-hidden className="size-3.5 text-muted-foreground" /></span>
                        <span>{stepText(id)}</span>
                      </li>
                    ))}
                  </ul>
                </div>}
              </>}
              {error && <p role="alert" className="select-text text-sm text-destructive">{error}</p>}
            </div>
          </ToolPane>
          <ToolPane title={t(($) => $.references.cleanLibrary.preview)} badge={outcome ? t(($) => $.references.cleanLibrary.changes) : undefined}>
            <ToolPreviewSurface className={outcome ? "min-h-0 p-0 md:p-0" : "items-center justify-center"}>
              {outcome ? <DiffView outcome={outcome} /> : <div className="max-w-xs space-y-2 text-center">
                <FileDiff aria-hidden className="mx-auto mb-4 size-8 text-muted-foreground/60" />
                <p className="text-sm font-medium">{t(($) => $.references.cleanLibrary.reviewTitle)}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{t(($) => $.references.cleanLibrary.reviewBody)}</p>
              </div>}
            </ToolPreviewSurface>
          </ToolPane>
        </ToolSplitView>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
          {footerStatus()}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant={outcome ? "secondary" : "default"} data-testid="clean-library-dry-run" disabled={busy || !target} onClick={() => void run(false)}>
              {busy && !outcome && <Spinner size="sm" />}
              {outcome ? t(($) => $.references.cleanLibrary.refreshPreview) : t(($) => $.references.cleanLibrary.previewChanges)}
            </Button>
            {outcome && <Button type="button" size="sm" data-testid="clean-library-apply" disabled={busy || outcome.changedFiles.length === 0} onClick={() => void run(true)}><Sparkles aria-hidden className="size-3.5" /> {t(($) => $.references.cleanLibrary.apply)}</Button>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
