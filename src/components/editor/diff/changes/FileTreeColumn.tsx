import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { FileIcon, FolderIcon } from "@/components/files/fileIcon";
import { GitStatusGlyph } from "@/components/files/git-status-glyph";
import { buildPathTree, type PathNode } from "@/components/files/path-tree";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { TreeRow } from "@/components/ui/tree-row";
import type { TurnChange } from "@/lib/agent-turns";
import { formatNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";

export interface DiffTreeNode extends PathNode<DiffTreeNode> {
  file: TurnChange | null;
}

export interface DiffTreeRow {
  node: DiffTreeNode;
  depth: number;
}

function compact(node: DiffTreeNode): DiffTreeNode {
  let current = node;
  let name = node.name;
  while (current.isDir && current.children.length === 1 && current.children[0].isDir) {
    current = current.children[0];
    name = `${name}/${current.name}`;
  }
  return { ...current, name, children: current.children.map(compact) };
}

export function diffTree(files: readonly TurnChange[]): DiffTreeNode[] {
  return buildPathTree<TurnChange, DiffTreeNode>(
    files,
    () => false,
    (name, path, isDir, file) => ({ name, path, isDir, file, children: [] }),
    "listed",
  ).map(compact);
}

export function treeRows(nodes: readonly DiffTreeNode[], closed: ReadonlySet<string>, depth = 0): DiffTreeRow[] {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(node.isDir && !closed.has(node.path) ? treeRows(node.children, closed, depth + 1) : []),
  ]);
}

function leftOut(node: DiffTreeNode, muted: ReadonlySet<string>): boolean {
  if (!node.isDir) return muted.has(node.path);
  return node.children.length > 0 && node.children.every((child) => leftOut(child, muted));
}

function folderPaths(nodes: readonly DiffTreeNode[]): string[] {
  return nodes.flatMap((node) => (node.isDir ? [node.path, ...folderPaths(node.children)] : []));
}

export function FileTreeColumn({
  files,
  label,
  selected,
  muted,
  onReveal,
}: Readonly<{
  files: readonly TurnChange[];
  label: string;
  selected: string | null;
  muted?: ReadonlySet<string>;
  onReveal: (path: string) => void;
}>) {
  const { t } = useTranslation(["annotations", "workspace"]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const tooltips = useDelegatedTooltips(listRef);
  const nodes = useMemo(() => diffTree(files), [files]);
  const folders = useMemo(() => folderPaths(nodes), [nodes]);
  const rows = useMemo(() => treeRows(nodes, closed), [closed, nodes]);
  const allClosed = folders.length > 0 && folders.every((path) => closed.has(path));
  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const foldAll = allClosed ? t(($) => $.workspace.files.expandAll) : t(($) => $.workspace.files.collapseAll);
  return (
    <aside aria-label={label} className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-7 shrink-0 items-center gap-2 px-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{t(($) => $.annotations.diff.treeTitle)}</span>
        <span className="ml-auto tabular-nums">{formatNumber(files.length)}</span>
        {folders.length > 0 ? (
          <TooltipIconButton
            label={foldAll}
            className="size-6 [&_svg]:size-3.5"
            onClick={() => setClosed(allClosed ? new Set() : new Set(folders))}
          >
            {allClosed ? <ChevronsUpDown aria-hidden /> : <ChevronsDownUp aria-hidden />}
          </TooltipIconButton>
        ) : null}
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-2">
        {rows.map(({ node, depth }) => {
          const open = !closed.has(node.path);
          const dim = muted ? leftOut(node, muted) : false;
          return (
            <TreeRow
              key={`${node.isDir ? "d" : "f"}:${node.path}`}
              depth={depth}
              expanded={node.isDir ? open : undefined}
              onToggle={() => toggle(node.path)}
              toggleLabel={
                open
                  ? t(($) => $.annotations.diff.collapseFile, { path: node.path })
                  : t(($) => $.annotations.diff.expandFile, { path: node.path })
              }
              active={!node.isDir && node.path === selected}
              onSelect={() => (node.isDir ? toggle(node.path) : onReveal(node.path))}
              tooltip={node.path}
              label={
                <span
                  data-muted={dim ? "true" : undefined}
                  className={cn("flex min-w-0 items-center gap-1.5", dim && "text-muted-foreground")}
                >
                  {node.isDir ? (
                    <FolderIcon open={open} className={cn("size-4 shrink-0", dim && "opacity-50")} />
                  ) : (
                    <FileIcon name={node.path} className={cn("size-4 shrink-0", dim && "opacity-50")} />
                  )}
                  <span className="truncate">{node.name}</span>
                </span>
              }
              trailing={node.file ? <GitStatusGlyph change={node.file.change} className="size-3.5" /> : null}
            />
          );
        })}
      </div>
      {tooltips}
    </aside>
  );
}
