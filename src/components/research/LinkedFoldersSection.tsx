import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  Folder,
  FolderOpen,
  Link2,
  Lock,
  Pencil,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { FileIcon } from "@/components/files/fileIcon";
import { trimTrailingSeparators } from "@/lib/path-utils";
import { readResearchRootFile, type ResearchRootFileContent } from "@/lib/research-workspace";
import { useFilesStore } from "@/store/files";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { cn } from "@/lib/utils";
import { linkedNodeKey, useLinkedRootsStore } from "./linked-roots-store";
import { Spinner } from "@/components/ui/spinner";
import { LoadingState } from "@/components/ui/empty";

interface OpenPreview {
  rootId: string;
  rootLabel: string;
  rootPath: string;
  relativePath: string;
  content: ResearchRootFileContent | null;
  error: string | null;
}

export function joinPath(root: string, relative: string): string {
  const separator = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return `${trimTrailingSeparators(root)}${separator}${relative.replaceAll("/", separator)}`;
}

export function useLinkedRoots() {
  const projectId = useFilesStore((state) => state.projectId);
  const roots = useLinkedRootsStore((state) => state.roots);
  useEffect(() => {
    const state = useLinkedRootsStore.getState();
    if (state.projectId !== projectId || projectId === null) void state.bindProject(projectId);
  }, [projectId]);
  return projectId ? roots : [];
}

export function LinkedFoldersSection({
  collapsed,
  onCollapsedChange,
}: Readonly<{ collapsed?: boolean; onCollapsedChange?: (collapsed: boolean) => void }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const projectId = useFilesStore((state) => state.projectId);
  const roots = useLinkedRoots();
  const [ownOpen, setOwnOpen] = useState(true);
  const open = collapsed === undefined ? ownOpen : !collapsed;
  const setOpen = (next: boolean) => {
    if (onCollapsedChange) onCollapsedChange(!next);
    else setOwnOpen(next);
  };
  const health = useLinkedRootsStore((state) => state.health);
  const listings = useLinkedRootsStore((state) => state.listings);
  const loading = useLinkedRootsStore((state) => state.loading);
  const errors = useLinkedRootsStore((state) => state.errors);
  const expanded = useLinkedRootsStore((state) => state.expanded);
  const refresh = useLinkedRootsStore((state) => state.refresh);
  const toggle = useLinkedRootsStore((state) => state.toggle);
  const [preview, setPreview] = useState<OpenPreview | null>(null);
  const [copied, setCopied] = useState(false);

  const previewBody = () => {
    if (!preview?.content) {
      return (
        <LoadingState label={t(($) => $.common.state.loading)} />
      );
    }
    if (preview.content.isBinary) {
      return (
        <p className="text-sm text-muted-foreground">
          {t(($) => $.researchTools.linked.binary)}
        </p>
      );
    }
    return (
      <>
        <pre className="whitespace-pre-wrap break-words text-xs">{preview.content.content}</pre>
        {preview.content.truncated ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {t(($) => $.researchTools.linked.previewTruncated)}
          </p>
        ) : null}
      </>
    );
  };

  if (!projectId || roots.length === 0) return null;

  const openFile = async (
    root: { id: string; label: string; canonicalPath: string },
    relativePath: string,
  ) => {
    setCopied(false);
    setPreview({
      rootId: root.id,
      rootLabel: root.label,
      rootPath: root.canonicalPath,
      relativePath,
      content: null,
      error: null,
    });
    try {
      const content = await readResearchRootFile(projectId, root.id, relativePath);
      setPreview((current) => {
        if (!current) return current;
        if (current.rootId !== root.id || current.relativePath !== relativePath) return current;
        return { ...current, content };
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setPreview((current) => {
        if (!current) return current;
        if (current.rootId !== root.id || current.relativePath !== relativePath) return current;
        return { ...current, error: message };
      });
    }
  };

  const renderChildren = (
    root: { id: string; label: string; canonicalPath: string },
    relativePath: string,
    depth: number,
  ) => {
    const key = linkedNodeKey(root.id, relativePath);
    const entries = listings[key];
    if (loading[key]) {
      return (
        <output
          className="flex items-center gap-2 py-1 text-[0.6875rem] text-muted-foreground"
          style={{ paddingLeft: `${depth * 12 + 26}px` }}
        >
          <Spinner size="xs" /> {t(($) => $.common.state.loading)}
        </output>
      );
    }
    if (errors[key]) {
      return (
        <p
          role="alert"
          className="select-text py-1 text-[0.6875rem] text-destructive"
          style={{ paddingLeft: `${depth * 12 + 26}px` }}
        >
          {errors[key]}
        </p>
      );
    }
    if (!entries) return null;
    if (entries.length === 0) {
      return (
        <p
          className="py-1 text-[0.6875rem] text-muted-foreground"
          style={{ paddingLeft: `${depth * 12 + 26}px` }}
        >
          {t(($) => $.researchTools.linked.emptyFolder)}
        </p>
      );
    }
    return entries.map((entry) => {
      const entryKey = linkedNodeKey(root.id, entry.relativePath);
      const open = expanded.includes(entryKey);
      if (entry.isSymlink) {
        return (
          <div
            key={entryKey}
            className="flex items-center gap-1.5 py-1.5 text-sm text-muted-foreground"
            style={{ paddingLeft: `${depth * 12 + 26}px` }}
          >
            <Lock aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{entry.name}</span>
            <span className="ml-auto shrink-0 text-[0.6875rem]">
              {t(($) => $.researchTools.linked.blockedLink)}
            </span>
          </div>
        );
      }
      return (
        <div key={entryKey}>
          <button
            type="button"
            className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-sm text-sidebar-foreground hover:bg-primary/20"
            style={{ paddingLeft: `${depth * 12 + 14}px` }}
            onClick={() =>
              entry.isDirectory
                ? toggle(root.id, entry.relativePath)
                : void openFile(root, entry.relativePath)
            }
          >
            {entry.isDirectory ? (
              <>
                <ChevronRight
                  aria-hidden="true"
                  className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                />
                {open ? (
                  <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                )}
              </>
            ) : (
              <>
                <span className="w-3.5 shrink-0" />
                <FileIcon name={entry.name} className="size-4 shrink-0" />
              </>
            )}
            <span className="truncate">{entry.name}</span>
          </button>
          {entry.isDirectory && open ? renderChildren(root, entry.relativePath, depth + 1) : null}
        </div>
      );
    });
  };

  return (
    <SidebarSection
      id="linked-folders-section"
      title={t(($) => $.researchTools.linked.title)}
      icon={<Link2 aria-hidden="true" className="size-3.5" />}
      count={roots.length}
      open={open}
      onOpenChange={setOpen}
      className={open ? "h-full flex-1" : "shrink-0"}
      contentClassName="min-h-0 flex-1 overflow-auto p-1.5"
      actions={
        <Button
          variant="ghost"
          size="icon"
          className="size-6 text-muted-foreground"
          aria-label={t(($) => $.researchTools.linked.refresh)}
          onClick={() => void refresh()}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      }
    >
      <div>
        {roots.map((root) => {
          const key = linkedNodeKey(root.id, "");
          const open = expanded.includes(key);
          const availability = health[root.id]?.availability ?? "available";
          const writable = root.access === "read_write";
          const AccessIcon = writable ? Pencil : Lock;
          const accessLabel = writable
            ? t(($) => $.researchTools.linked.readWriteTooltip)
            : t(($) => $.researchTools.linked.readOnlyTooltip);
          const accessId = `linked-root-access-${root.id}`;
          return (
            <div key={root.id}>
              <button
                type="button"
                data-linked-root={root.id}
                aria-expanded={open}
                aria-describedby={accessId}
                className="flex w-full items-center gap-1.5 rounded-md py-1.5 pl-2 pr-2 text-left text-sm text-sidebar-foreground hover:bg-primary/20"
                onClick={() => toggle(root.id, "")}
              >
                <ChevronRight
                  aria-hidden="true"
                  className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
                />
                {open ? (
                  <FolderOpen aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <Folder aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{root.label}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {availability !== "available" ? (
                    <span className="text-[0.625rem] text-destructive">
                      {availability === "missing"
                        ? t(($) => $.researchTools.linked.missing)
                        : t(($) => $.researchTools.linked.unreadable)}
                    </span>
                  ) : null}
                  <Tooltip label={accessLabel} wide>
                    <AccessIcon
                      aria-hidden="true"
                      data-access={root.access}
                      className="size-3 text-muted-foreground"
                    />
                  </Tooltip>
                </span>
              </button>
              <span id={accessId} className="sr-only">{accessLabel}</span>
              {open ? renderChildren(root, "", 1) : null}
            </div>
          );
        })}
      </div>

      <Dialog open={preview !== null} onOpenChange={(next) => { if (!next) setPreview(null); }}>
        <DialogContent className="flex max-h-[80vh] max-w-3xl flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle className="truncate">{preview?.relativePath ?? ""}</DialogTitle>
            <DialogDescription>
              {t(($) => $.researchTools.linked.previewDescription, {
                label: preview?.rootLabel ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <div data-select-all-scope className="min-h-0 select-text overflow-auto rounded-md border bg-muted/20 p-3">
            {preview?.error ? (
              <p role="alert" className="text-sm text-destructive">
                {preview.error}
              </p>
            ) : previewBody()}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (!preview) return;
                void navigator.clipboard
                  ?.writeText(joinPath(preview.rootPath, preview.relativePath))
                  .then(() => setCopied(true))
                  .catch(() => {});
              }}
            >
              {copied
                ? t(($) => $.researchTools.linked.pathCopied)
                : t(($) => $.researchTools.linked.copyPath)}
            </Button>
            <Button onClick={() => setPreview(null)}>{t(($) => $.common.actions.close)}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SidebarSection>
  );
}
