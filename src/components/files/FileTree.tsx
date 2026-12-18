import { Trans, useTranslation } from "react-i18next";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  ChevronRight,
  ClipboardCopy,
  CopyMinus,
  CopyPlus,
  FileLock,
  FilePlus,
  FolderLock,
  FolderPlus,
  FolderClosed,
  Import,
  Link,
  Link2,
  Pencil,
  Play,
  RefreshCw,
  SquareArrowOutUpRight,
  SquareTerminal,
  Star,
  Trash2,
} from "lucide-react";
import { DragMark } from "@oleafly/workspace/DragMark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { useInitialFocus } from "@/components/ui/use-initial-focus";
import { ModalShell } from "@/components/ui/modal-shell";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FOLDER_LISTING_LIMIT, useFilesStore } from "@/store/files";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { useRowWindow } from "@/hooks/use-row-window";
import { useOverlayScrollbar } from "@/hooks/use-overlay-scrollbar";
import {
  type ScrollMemory,
  useScrollMemory,
  useScrollMemoryLayout,
} from "@/hooks/use-scroll-memory";
import { useSidebarViewMemory } from "@/hooks/use-sidebar-view-memory";
import { readSidebarView } from "@/store/sidebar-view-state";
import { fileTreePathIsHidden, useSettingsStore } from "@/store/settings";
import { FileBadge, FileIcon, FolderIcon } from "@/components/files/fileIcon";
import {
  GitFolderDot,
  GitStatusBadge,
  gitDecorations,
  type GitDecorations,
} from "@/components/files/gitStatus";
import { useGitStatusStore } from "@/store/git-status";
import { NoMainDocumentHint } from "@/components/open-folder/NoMainDocumentHint";
import { basename } from "@/lib/path-utils";
import { ALL_MAIN_EXTENSIONS, mainDocumentMissing } from "@/lib/main-document";
import { useCompileTarget } from "@/lib/tex-root";
import { chooseMainDocument } from "@/store/main-document";
import { LinkedFoldersSection } from "@/components/research/LinkedFoldersSection";
import { isFileConflictError, takeDroppedPaths } from "@/lib/tauri";
import { FilePathMenuItems } from "@/components/files/FilePathMenuItems";
import { copyReference, runFilePathShortcut } from "@/components/files/file-path-actions";
import { decodeAppError, describeError } from "@/lib/app-error";
import { notifyError, toast } from "@/lib/toast";
import { i18n } from "@/i18n";
import { confirmAction } from "@/store/confirm-dialog";
import { cn } from "@/lib/utils";
import { deleteProjectEntry, projectDeleteQuestion } from "@/lib/project-file-delete";
import { useCollabSettingsLocked, useOverleafLinkedFiles } from "@/lib/collab-live-bridge";
import { formatNumber } from "@/lib/intl";
import { pickOpenPath } from "@/lib/native-file-dialog";
import { carriesFilePaths, carriesFiles } from "@/lib/external-drop-guard";
import { logError } from "@/lib/log";
import { buildPathTree } from "./path-tree";
import { carriesTreePath, TREE_DRAG_TYPE } from "@/lib/tree-drag";
import { linkLanguageFor } from "@/lib/file-links";
import { importDroppedItems, takeDroppedItems, type DroppedItem } from "@/features/dropped-files";
import {
  CollabTreeClashSlot,
  CollabTreePresenceSlot,
  refreshOverleafLinked,
  TreeRowClash,
  TreeRowPeers,
  useTreeClashLabels,
  type PeerMarks,
} from "@/components/collab/CollabSlots";

function openInTerminal(dir: string): void {
  const title = dir ? basename(dir) : useFilesStore.getState().projectName;
  void import("@/lib/terminal-launch")
    .then(({ openTerminalWith, TerminalLaunchError }) =>
      openTerminalWith({ title, cwd: dir }).catch((error: unknown) => {
        if (!(error instanceof TerminalLaunchError)) throw error;
        if (error.reason === "no-project") toast.info(error.message);
        else if (error.reason === "invalid") toast.error(error.message);
      }),
    )
    .catch((error: unknown) => notifyError("open in terminal", error));
}

async function pickImportSources(mode: "file" | "dir"): Promise<string[]> {
  const picked = await pickOpenPath(
    mode === "dir" ? { directory: true } : { multiple: true },
  );
  if (!picked) return [];
  return Array.isArray(picked) ? picked : [picked];
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  unreadable: boolean;
  readOnly: boolean;
  partial: boolean;
  children: TreeNode[];
}

type NewEntryMode = null | "file" | "dir";

interface NewEntryDraft {
  mode: NewEntryMode;
  parent: string;
  value: string;
}

type NewEntryFinalizeReason = "blur" | "enter";

type FlatTreeItem =
  | Readonly<{
      kind: "node";
      key: string;
      node: TreeNode;
      depth: number;
      position: number;
      setSize: number;
    }>
  | Readonly<{ kind: "new"; key: string; parent: string; depth: number }>
  | Readonly<{ kind: "partial"; key: string; parent: string; depth: number }>;

function flattenTree(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  newEntryParent: string | null,
): FlatTreeItem[] {
  const items: FlatTreeItem[] = [];
  if (newEntryParent === "") items.push({ kind: "new", key: "new:", parent: "", depth: 0 });
  const visit = (level: readonly TreeNode[], depth: number) => {
    level.forEach((node, index) => {
      items.push({
        kind: "node",
        key: node.path,
        node,
        depth,
        position: index + 1,
        setSize: level.length,
      });
      if (!node.isDir || !expanded.has(node.path)) return;
      if (newEntryParent === node.path) {
        items.push({ kind: "new", key: `new:${node.path}`, parent: node.path, depth: depth + 1 });
      }
      visit(node.children, depth + 1);
      if (!node.unreadable && node.partial) {
        items.push({ kind: "partial", key: `partial:${node.path}`, parent: node.path, depth: depth + 1 });
      }
    });
  };
  visit(nodes, 0);
  return items;
}

function directoryPaths(nodes: readonly TreeNode[]): Set<string> {
  const paths = new Set<string>();
  const pending = [...nodes];
  while (pending.length) {
    const node = pending.pop();
    if (!node) continue;
    if (node.isDir) paths.add(node.path);
    pending.push(...node.children);
  }
  return paths;
}

function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(0, i) : "";
}

function remapTreePath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;
}

const ROOT = "__root__";
const WHOLE_TREE = { left: 4, top: 4, width: "calc(100% - 8px)", height: "calc(100% - 8px)" };

function movedPath(from: string, toDir: string): string | null {
  const name = from.split("/").pop() ?? from;
  const to = toDir ? `${toDir}/${name}` : name;
  return to === from || toDir === from || toDir.startsWith(`${from}/`) ? null : to;
}

function landingFor(from: string | null, over: string | null): string | null {
  if (over === null || from === null) return over;
  const folder = over === ROOT ? "" : over;
  return movedPath(from, folder) === null ? null : over;
}

function treeBlock(items: readonly FlatTreeItem[], path: string): { start: number; count: number } | null {
  const start = items.findIndex((item) => item.kind === "node" && item.node.path === path);
  if (start < 0) return null;
  const after = items.findIndex((item, index) => index > start && item.depth <= items[start].depth);
  return { start, count: (after < 0 ? items.length : after) - start };
}

function externalDrag(transfer: DataTransfer): boolean {
  return !carriesTreePath(transfer) && (carriesFiles(transfer) || carriesFilePaths(transfer));
}

function dropExternal(
  transfer: DataTransfer,
  destDir: string,
  ctx: Pick<TreeCtx, "onDropFiles" | "onDropPaths">,
): boolean {
  if (!externalDrag(transfer)) return false;
  const items = carriesFiles(transfer) ? takeDroppedItems(transfer) : [];
  if (items.length > 0) ctx.onDropFiles(destDir, items);
  else if (carriesFilePaths(transfer)) ctx.onDropPaths(destDir);
  return true;
}
const EMPTY_EXTENSIONS: string[] = [];
const GIT_REFRESH_AFTER_SAVE_MS = 300;

function conflictBodyKey(
  op: "rename" | "create",
  replacesFolderInPlace: boolean,
): "renameFolderBody" | "renameBody" | "createBody" {
  if (replacesFolderInPlace) return "renameFolderBody";
  return op === "rename" ? "renameBody" : "createBody";
}

interface TreeCtx {
  expanded: Set<string>;
  toggle: (p: string) => void;
  mainDoc: string;
  compileTarget: string | null;
  activePath: string | null;
  selected: string | null;
  onSelect: (path: string, isDir: boolean) => void;
  onOpen: (p: string) => void;
  onDelete: (p: string) => void;
  deleteQuestion: (p: string) => string;
  onSetMain: (p: string) => void;
  mainExtensions: readonly string[];
  onCopy: (p: string, isDir: boolean) => void;
  onImport: (destDir: string, mode: "file" | "dir") => void;
  onDropFiles: (destDir: string, items: DroppedItem[]) => void;
  onDropPaths: (destDir: string) => void;
  onOpenInTerminal: (dir: string) => void;
  renamePath: string | null;
  renameValue: string;
  onStartRename: (path: string, name: string) => void;
  onChangeRename: (v: string) => void;
  onCommitRename: (path: string) => void;
  onCancelRename: () => void;
  newMode: NewEntryMode;
  newParent: string;
  newValue: string;
  onStartNew: (parent: string, mode: "file" | "dir") => void;
  onChangeNew: (v: string) => void;
  onSubmitNew: (
    reason: NewEntryFinalizeReason,
    renderedParent: string,
  ) => void;
  onCancelNew: () => void;
  dragFrom: string | null;
  landing: string | null;
  onDragBegin: (path: string, row: HTMLElement) => void;
  onDragEnd: () => void;
  setDragOver: (p: string | null) => void;
  onMove: (from: string, toDir: string) => void;
  git: GitDecorations;
  peers: PeerMarks;
  clashes: ReadonlyMap<string, string>;
  overleafLinked: ReadonlySet<string>;
  onRefreshLinked: ((path: string) => void) | null;
  focusSibling: (path: string, step: 1 | -1) => void;
}

const NO_PEERS: PeerMarks = new Map();

export function FileTree({
  collapsed: controlledCollapsed,
  onCollapsedChange,
}: Readonly<{
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
}> = {}) {
  const { t } = useTranslation(["common", "workspace"]);
  const projectId = useFilesStore((s) => s.projectId);
  const tree = useFilesStore((s) => s.tree);
  const treeTruncated = useFilesStore((s) => s.treeTruncated);
  const mainDoc = useFilesStore((s) => s.mainDoc);
  const compileTarget = useCompileTarget((target) => (target.overriddenBy === null ? null : target.mainDoc));
  const activePath = useFilesStore((s) => s.activePath);
  const openFile = useFilesStore((s) => s.openFile);
  const createFile = useFilesStore((s) => s.createFile);
  const renameEntry = useFilesStore((s) => s.renameEntry);
  const copyEntry = useFilesStore((s) => s.copyEntry);
  const importPaths = useFilesStore((s) => s.importPaths);
  const openedInPlace = useFilesStore((s) => s.manifestHome !== "library");
  const setMainDoc = useFilesStore((s) => s.setMainDoc);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const hiddenFilePatterns = useSettingsStore((s) => s.hiddenFilePatterns);
  const noMainDocument = useFilesStore(mainDocumentMissing);
  const sharedViewer = useCollabSettingsLocked(projectId);
  const overleafLinkedFiles = useOverleafLinkedFiles(projectId);
  const overleafLinked = useMemo(
    () => new Set(overleafLinkedFiles.map((file) => file.path)),
    [overleafLinkedFiles],
  );
  const mainExtensions = engineLoaded && !sharedViewer ? ALL_MAIN_EXTENSIONS : EMPTY_EXTENSIONS;

  const loading = useFilesStore((s) => s.loading);
  const [peerMarks, setPeerMarks] = useState<PeerMarks>(NO_PEERS);
  const clashLabels = useTreeClashLabels();
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(readSidebarView(projectId, "files")?.expanded),
  );
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const [selected, setSelected] = useState<{ path: string; isDir: boolean } | null>(
    () => readSidebarView(projectId, "files")?.selected ?? null,
  );
  useSidebarViewMemory(projectId, "files", { expanded, selected });
  const [newMode, setNewMode] = useState<NewEntryMode>(null);
  const [newParent, setNewParent] = useState("");
  const [newValue, setNewValue] = useState("");
  const [renamePath, setRenamePath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [dragFrom, setDragFrom] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const interactionRevision = useRef({
    expanded: 0,
    selected: 0,
    draft: 0,
    dragOver: 0,
  });
  const draftIntent = useRef<NewEntryDraft>({
    mode: null,
    parent: "",
    value: "",
  });
  const renameOperationsInFlight = useRef(new Map<number, number>());
  const rootMenu = useAfterMenuClose();
  const [conflict, setConflict] = useState<
    | {
        op: "rename";
        from: string;
        to: string;
        suggestedDestination: string;
      }
    | {
        op: "create";
        to: string;
        isDir: boolean;
        suggestedDestination: string;
      }
    | null
  >(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const closeConflict = () => {
    if (!resolvingConflict) setConflict(null);
  };
  const replacesFolderInPlace =
    conflict?.op === "rename" &&
    openedInPlace &&
    tree.some(
      (entry) => entry.is_dir && entry.path.toLowerCase() === conflict.to.toLowerCase(),
    );

  const nodes = useMemo(
    () =>
      buildPathTree<(typeof tree)[number], TreeNode>(
        tree.filter((entry) => !fileTreePathIsHidden(entry.path, hiddenFilePatterns)),
        (entry) => entry.is_dir,
        (name, path, isDir, entry) => ({
          name,
          path,
          isDir,
          unreadable: entry?.unreadable === true,
          readOnly: entry?.read_only === true,
          partial: entry?.partial === true,
          children: [],
        }),
      ),
    [hiddenFilePatterns, tree],
  );
  const directories = useMemo(() => directoryPaths(nodes), [nodes]);
  const gitProjectId = useGitStatusStore((s) => s.projectId);
  const gitChanges = useGitStatusStore((s) => s.changes);
  const git = useMemo(
    () => gitDecorations(gitProjectId === projectId ? gitChanges : []),
    [gitChanges, gitProjectId, projectId],
  );
  useEffect(() => {
    if (!projectId) return;
    let timer: number | undefined;
    const unsubscribe = useFilesStore.subscribe((state, previous) => {
      if (state.projectId !== projectId || state.files === previous.files) return;
      const saved = Object.keys(state.files).filter(
        (path) => previous.files[path]?.dirty && !state.files[path]?.dirty,
      );
      if (saved.length === 0) return;
      const status = useGitStatusStore.getState();
      const listed = status.projectId === projectId ? status.changes : [];
      const known = (path: string) =>
        listed.some((change) => change.path === path && !change.staged);
      if (saved.every(known)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => void useGitStatusStore.getState().refresh(projectId),
        GIT_REFRESH_AFTER_SAVE_MS,
      );
    });
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [projectId]);
  const collapsed = controlledCollapsed ?? uncontrolledCollapsed;

  const treeScrollRef = useRef<HTMLDivElement>(null);
  useOverlayScrollbar(treeScrollRef);
  const scrollMemory = useScrollMemory({
    scrollRef: treeScrollRef,
    projectId,
    slot: "files",
    ready: !loading,
  });
  const scrollToFlatIndex = useRef<(index: number) => void>(() => {});
  const pendingTreeFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const path = pendingTreeFocus.current;
    if (!path) return;
    const element = Array.from(
      treeScrollRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
    ).find((row) => row.dataset.path === path);
    if (!element) return;
    pendingTreeFocus.current = null;
    element.focus();
  });
  const previousProjectId = useRef(projectId);
  const projectSession = useRef(0);
  useEffect(() => {
    if (previousProjectId.current !== projectId) {
      previousProjectId.current = projectId;
      projectSession.current += 1;
      const remembered = readSidebarView(projectId, "files");
      setExpanded(new Set(remembered?.expanded));
      setSelected(remembered?.selected ?? null);
      setNewMode(null);
      setNewParent("");
      setNewValue("");
      draftIntent.current = { mode: null, parent: "", value: "" };
      setRenamePath(null);
      setRenameValue("");
      setDragFrom(null);
      setDragOver(null);
      setConflict(null);
      setResolvingConflict(false);
      return;
    }
    if (loading) return;

    const validPaths = new Set<string>();
    const visit = (entries: readonly TreeNode[]) => {
      for (const entry of entries) {
        validPaths.add(entry.path);
        visit(entry.children);
      }
    };
    visit(nodes);

    setExpanded((current) => {
      const kept = [...current].filter((path) => directories.has(path));
      return kept.length === current.size ? current : new Set(kept);
    });
    setSelected((current) =>
      current && validPaths.has(current.path) ? current : null,
    );
    setRenamePath((current) =>
      current && validPaths.has(current) ? current : null,
    );
    setDragOver((current) =>
      current === ROOT || (current && directories.has(current)) ? current : null,
    );
    setNewMode((current) =>
      current && newParent && !directories.has(newParent) ? null : current,
    );
    if (newParent && !directories.has(newParent)) {
      setNewParent("");
      setNewValue("");
    }
    setConflict((current) => {
      if (!current) return null;
      if (current.op === "rename") {
        return validPaths.has(current.from) ? current : null;
      }
      const parent = parentOf(current.to);
      return !parent || directories.has(parent) ? current : null;
    });
  }, [directories, loading, newParent, nodes, projectId]);

  const interactionPaths = () => ({
    expanded,
    selected,
    draft: { mode: newMode, parent: newParent, value: newValue },
    dragOver,
  });
  const currentInteractionRevision = () => ({ ...interactionRevision.current });
  const markInteraction = (kind: keyof typeof interactionRevision.current) => {
    interactionRevision.current[kind] += 1;
  };
  const currentProjectOperation = (token: {
    projectId: string | null;
    session: number;
  }) =>
    token.session === projectSession.current &&
    useFilesStore.getState().projectId === token.projectId;
  const trackRenameOperation = (session: number, delta: 1 | -1) => {
    const count = (renameOperationsInFlight.current.get(session) ?? 0) + delta;
    if (count > 0) renameOperationsInFlight.current.set(session, count);
    else renameOperationsInFlight.current.delete(session);
  };

  const restoreRemappedInteractionPaths = (
    from: string,
    to: string,
    previous: ReturnType<typeof interactionPaths>,
    startedAt: ReturnType<typeof currentInteractionRevision>,
  ) => {
    const changed = (kind: keyof typeof interactionRevision.current) =>
      interactionRevision.current[kind] !== startedAt[kind];
    const sourceDraft = changed("draft") ? draftIntent.current : previous.draft;
    const remappedDraft = {
      ...sourceDraft,
      parent: remapTreePath(sourceDraft.parent, from, to),
    };
    setExpanded((current) => {
      const next = new Set(
        [...(changed("expanded") ? current : previous.expanded)].map((path) =>
          remapTreePath(path, from, to),
        ),
      );
      if (remappedDraft.mode && remappedDraft.parent) {
        next.add(remappedDraft.parent);
      }
      return next;
    });
    setSelected((current) => {
      const value = changed("selected") ? current : previous.selected;
      return value
        ? {
            ...value,
            path: remapTreePath(value.path, from, to),
          }
        : null;
    });
    draftIntent.current = remappedDraft;
    setNewMode(remappedDraft.mode);
    setNewParent(remappedDraft.parent);
    setNewValue(remappedDraft.value);
    setDragOver((current) => {
      const value = changed("dragOver") ? current : previous.dragOver;
      return value && value !== ROOT ? remapTreePath(value, from, to) : value;
    });
  };

  const expand = (p: string) => {
    markInteraction("expanded");
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(p);
      return next;
    });
  };

  const toggle = (path: string) => {
    markInteraction("expanded");
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });
  };

  const select = (path: string, isDir: boolean) => {
    markInteraction("selected");
    setSelected({ path, isDir });
  };

  const updateDragOver = (path: string | null) => {
    markInteraction("dragOver");
    setDragOver(path);
  };
  const endDrag = () => {
    setDragFrom(null);
    updateDragOver(null);
  };
  const beginDrag = (path: string, row: HTMLElement) => {
    setDragFrom(path);
    row.addEventListener("dragend", endDrag, { once: true });
  };
  const landing = landingFor(dragFrom, dragOver);

  const renameOrPrompt = async (from: string, to: string, action: "rename" | "move") => {
    const previousInteractionPaths = interactionPaths();
    const startedAt = currentInteractionRevision();
    const operation = { projectId, session: projectSession.current };
    trackRenameOperation(operation.session, 1);
    try {
      const destination = await renameEntry(from, to);
      if (!currentProjectOperation(operation)) return null;
      restoreRemappedInteractionPaths(
        from,
        destination,
        previousInteractionPaths,
        startedAt,
      );
      return destination;
    } catch (error) {
      if (!currentProjectOperation(operation)) return null;
      if (isFileConflictError(error)) {
        setConflict({ op: "rename", from, to, suggestedDestination: error.suggestedDestination });
      } else {
        const fallback = action === "rename"
          ? i18n.t(($) => $.workspace.files.renameFailed, { path: from })
          : i18n.t(($) => $.workspace.files.moveFailed, { path: from });
        notifyError(`${action} file`, error, decodeAppError(error) ? undefined : fallback);
      }
      return null;
    } finally {
      trackRenameOperation(operation.session, -1);
    }
  };

  const resolveConflict = async (strategy: "keep_both" | "replace") => {
    const pending = conflict;
    if (!pending) return;
    const operation = { projectId, session: projectSession.current };
    setResolvingConflict(true);
    try {
      if (pending.op === "create") {
        await createFile(pending.to, pending.isDir, strategy);
        if (!currentProjectOperation(operation)) return;
        setConflict(null);
      } else {
        const previousInteractionPaths = interactionPaths();
        const startedAt = currentInteractionRevision();
        trackRenameOperation(operation.session, 1);
        let destination: string;
        try {
          destination = await renameEntry(pending.from, pending.to, strategy);
        } finally {
          trackRenameOperation(operation.session, -1);
        }
        if (!currentProjectOperation(operation)) return;
        setConflict(null);
        restoreRemappedInteractionPaths(
          pending.from,
          destination,
          previousInteractionPaths,
          startedAt,
        );
        const parent = parentOf(destination);
        if (parent) expand(parent);
      }
    } catch (error) {
      if (!currentProjectOperation(operation)) return;
      if (isFileConflictError(error)) {
        setConflict({
          ...pending,
          suggestedDestination: error.suggestedDestination,
        });
      } else {
        notifyError(
          "resolve file conflict",
          error,
          decodeAppError(error) ? undefined : i18n.t(($) => $.workspace.files.conflict.unchanged),
        );
      }
    } finally {
      if (currentProjectOperation(operation)) setResolvingConflict(false);
    }
  };

  const commitRename = async (oldPath: string) => {
    const newName = renameValue.trim();
    setRenamePath(null);
    setRenameValue("");
    if (!newName) return;
    const dir = parentOf(oldPath);
    const to = dir ? `${dir}/${newName}` : newName;
    if (to === oldPath) return;
    const destination = await renameOrPrompt(oldPath, to, "rename");
    if (!destination) return;
  };

  const startNew = (parent: string, mode: "file" | "dir") => {
    if (parent) expand(parent);
    markInteraction("draft");
    draftIntent.current = { mode, parent, value: "" };
    setNewParent(parent);
    setNewValue("");
    setNewMode(mode);
  };

  const changeNewValue = (value: string) => {
    markInteraction("draft");
    draftIntent.current = { ...draftIntent.current, value };
    setNewValue(value);
  };

  const clearNewDraft = () => {
    markInteraction("draft");
    draftIntent.current = { mode: null, parent: "", value: "" };
    setNewMode(null);
    setNewParent("");
    setNewValue("");
  };

  const targetDir = () => {
    if (!selected) return "";
    return selected.isDir ? selected.path : parentOf(selected.path);
  };

  const submitNew = async (
    reason: NewEntryFinalizeReason,
    renderedParent: string,
  ) => {
    if (
      reason === "blur" &&
      ((renameOperationsInFlight.current.get(projectSession.current) ?? 0) > 0 ||
        renderedParent !== draftIntent.current.parent)
    ) {
      return;
    }
    const { mode, parent, value } = draftIntent.current;
    const name = value.trim();
    clearNewDraft();
    if (!name || !mode) return;
    const path = parent ? `${parent}/${name}` : name;
    const operation = { projectId, session: projectSession.current };
    try {
      await createFile(path, mode === "dir");
      if (!currentProjectOperation(operation)) return;
      if (mode === "dir") expand(path);
    } catch (e) {
      if (!currentProjectOperation(operation)) return;
      if (isFileConflictError(e)) {
        setConflict({
          op: "create",
          to: path,
          isDir: mode === "dir",
          suggestedDestination: e.suggestedDestination,
        });
      } else {
        notifyError(
          "create file",
          e,
          decodeAppError(e) ? undefined : i18n.t(($) => $.workspace.files.createFailed, { path }),
        );
      }
    }
  };

  const cancelNew = () => {
    clearNewDraft();
  };

  const move = async (from: string, toDir: string) => {
    const to = movedPath(from, toDir);
    if (to === null) return;
    const destination = await renameOrPrompt(from, to, "move");
    if (destination) {
      if (toDir) expand(toDir);
    }
  };

  const importInto = async (destDir: string, mode: "file" | "dir") => {
    const operation = { projectId, session: projectSession.current };
    const sources = await pickImportSources(mode);
    if (sources.length === 0 || !currentProjectOperation(operation)) return;
    await importPaths(destDir, sources);
    if (!currentProjectOperation(operation)) return;
    if (destDir) expand(destDir);
  };

  const importDropped = async (destDir: string, items: DroppedItem[]) => {
    const operation = { projectId, session: projectSession.current };
    const written = await importDroppedItems(destDir, items);
    if (written.length === 0 || !currentProjectOperation(operation)) return;
    if (destDir) expand(destDir);
  };

  const importDroppedPaths = async (destDir: string) => {
    const operation = { projectId, session: projectSession.current };
    const sources = await takeDroppedPaths().catch((error: unknown) => {
      void logError("read dropped paths", error);
      return [];
    });
    if (sources.length === 0 || !currentProjectOperation(operation)) return;
    await importPaths(destDir, sources);
    if (!currentProjectOperation(operation)) return;
    if (destDir) expand(destDir);
  };

  const onRootDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    const external = externalDrag(e.dataTransfer);
    if (!external && !carriesTreePath(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = external ? "copy" : "move";
    updateDragOver(ROOT);
  };

  const flatItems = useMemo(
    () => flattenTree(nodes, expanded, newMode ? newParent : null),
    [expanded, newMode, newParent, nodes],
  );
  const flatIndex = useMemo(() => {
    const index = new Map<string, number>();
    flatItems.forEach((item, position) => {
      if (item.kind === "node") index.set(item.node.path, position);
    });
    return index;
  }, [flatItems]);
  const [menuNode, setMenuNode] = useState<TreeNode | null>(null);
  const menuNodeFor = (target: EventTarget | null): TreeNode | null => {
    if (!(target instanceof Element)) return null;
    const path = target.closest<HTMLElement>('[role="treeitem"]')?.dataset.path;
    if (path === undefined) return null;
    const item = flatItems[flatIndex.get(path) ?? -1];
    return item?.kind === "node" ? item.node : null;
  };
  const focusTreePath = (path: string) => {
    const element = Array.from(
      treeScrollRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
    ).find((row) => row.dataset.path === path);
    if (element) {
      pendingTreeFocus.current = null;
      element.focus();
    } else {
      pendingTreeFocus.current = path;
    }
  };

  const ctx: TreeCtx = {
    expanded,
    toggle,
    mainDoc,
    compileTarget: compileTarget === mainDoc ? null : compileTarget,
    activePath,
    selected: selected?.path ?? null,
    onSelect: select,
    onOpen: (path) => {
      useSettingsStore.getState().revealEditor();
      return openFile(path);
    },
    onDelete: (path) => {
      void deleteProjectEntry(path);
    },
    deleteQuestion: (path) => projectDeleteQuestion(path, openedInPlace),
    onSetMain: (path) => {
      const change = noMainDocument ? chooseMainDocument(path) : setMainDoc(path);
      void change.catch((error: unknown) => {
        if (useFilesStore.getState().mainDoc === path) return;
        toast.error(
          decodeAppError(error)
            ? describeError(error)
            : i18n.t(($) => $.workspace.files.setMainFailed, { path }),
        );
      });
    },
    mainExtensions,
    onCopy: copyEntry,
    onImport: (destDir, mode) => void importInto(destDir, mode),
    onDropFiles: (destDir, items) => void importDropped(destDir, items),
    onDropPaths: (destDir) => void importDroppedPaths(destDir),
    onOpenInTerminal: openInTerminal,
    renamePath,
    renameValue,
    onStartRename: (p, name) => {
      setRenamePath(p);
      setRenameValue(name);
    },
    onChangeRename: setRenameValue,
    onCommitRename: commitRename,
    onCancelRename: () => {
      setRenamePath(null);
      setRenameValue("");
    },
    newMode,
    newParent,
    newValue,
    onStartNew: startNew,
    onChangeNew: changeNewValue,
    onSubmitNew: submitNew,
    onCancelNew: cancelNew,
    dragFrom,
    landing,
    onDragBegin: beginDrag,
    onDragEnd: endDrag,
    setDragOver: updateDragOver,
    onMove: move,
    git,
    peers: peerMarks,
    clashes: clashLabels,
    overleafLinked,
    onRefreshLinked:
      projectId && !sharedViewer ? (path) => refreshOverleafLinked(projectId, path) : null,
    focusSibling: (path, step) => {
      const start = flatIndex.get(path);
      if (start === undefined) return;
      for (let index = start + step; index >= 0 && index < flatItems.length; index += step) {
        const item = flatItems[index];
        if (item.kind !== "node") continue;
        scrollToFlatIndex.current(index);
        focusTreePath(item.node.path);
        return;
      }
    },
  };

  const sourceActions = (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        title={t(
          expanded.size > 0
            ? ($) => $.workspace.files.collapseAll
            : ($) => $.workspace.files.expandAll,
        )}
        aria-label={t(
          expanded.size > 0
            ? ($) => $.workspace.files.collapseAll
            : ($) => $.workspace.files.expandAll,
        )}
        disabled={directories.size === 0}
        onClick={() => {
          markInteraction("expanded");
          setExpanded(expanded.size > 0 ? new Set() : new Set(directories));
        }}
      >
        {expanded.size > 0 ? (
          <CopyMinus aria-hidden className="size-3.5" />
        ) : (
          <CopyPlus aria-hidden className="size-3.5" />
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        title={t(($) => $.workspace.files.newFileTitle)}
        aria-label={t(($) => $.workspace.files.newFileAriaLabel)}
        onClick={() => startNew(targetDir(), "file")}
      >
        <FilePlus className="size-3.5" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-7"
        title={t(($) => $.workspace.files.newFolderTitle)}
        aria-label={t(($) => $.workspace.files.newFolderAriaLabel)}
        onClick={() => startNew(targetDir(), "dir")}
      >
        <FolderPlus className="size-3.5" />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            title={t(($) => $.workspace.files.importTitle)}
            aria-label={t(($) => $.workspace.files.importAriaLabel)}
          >
            <Import className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => ctx.onImport(targetDir(), "file")}>
            <FilePlus className="size-4 text-muted-foreground" /> {t(($) => $.workspace.files.importFiles)}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => ctx.onImport(targetDir(), "dir")}>
            <FolderPlus className="size-4 text-muted-foreground" /> {t(($) => $.workspace.files.importFolder)}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  return (
    <>
      <CollabTreePresenceSlot onChange={setPeerMarks} />
      <CollabTreeClashSlot />
      <SidebarSection
        id="source-tree"
        title={t(($) => $.workspace.files.title)}
        icon={<FolderClosed aria-hidden className="size-3.5 shrink-0" />}
        open={!collapsed}
        onOpenChange={(open) => {
          const next = !open;
          setUncontrolledCollapsed(next);
          onCollapsedChange?.(next);
        }}
        className={collapsed ? "shrink-0" : "h-full flex-1"}
        contentClassName="flex min-h-0 flex-1 flex-col pb-0"
        actions={sourceActions}
      >
        {noMainDocument && <NoMainDocumentHint />}
        <div className="relative flex min-h-0 flex-1 flex-col">
        <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={treeScrollRef}
            data-keep-scroll
            onContextMenuCapture={(event) => setMenuNode(menuNodeFor(event.target))}
            role="tree"
            aria-label={t(($) => $.workspace.files.treeAriaLabel)}
            className="isolate flex-1 overflow-auto p-1.5"
            onDragEnter={onRootDragOver}
            onDragOver={onRootDragOver}
            onDrop={(e) => {
              e.preventDefault();
              endDrag();
              if (dropExternal(e.dataTransfer, "", ctx)) return;
              const from = carriesTreePath(e.dataTransfer) ? e.dataTransfer.getData(TREE_DRAG_TYPE) : "";
              if (from) void move(from, "");
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                updateDragOver(null);
              }
            }}
          >
            <FlatTreeRows
              items={flatItems}
              ctx={ctx}
              scrollRef={treeScrollRef}
              scrollToIndexRef={scrollToFlatIndex}
              scrollMemory={scrollMemory}
            />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-52" onCloseAutoFocus={rootMenu.onCloseAutoFocus}>
          {menuNode ? (
            <>
              <TreeRowKindMenuItems
                node={menuNode}
                ctx={ctx}
                readOnlyLink={menuNode.readOnly && !menuNode.isDir}
                afterClose={rootMenu.afterClose}
              />
              {menuNode.readOnly && !menuNode.isDir ? (
                <>
                  <ContextMenuSeparator />
                  <FilePathMenuItems path={menuNode.path} icons />
                </>
              ) : (
                <TreeRowEditMenuItems node={menuNode} ctx={ctx} afterClose={rootMenu.afterClose} />
              )}
            </>
          ) : (
            <>
              <ContextMenuItem onClick={() => rootMenu.afterClose(() => ctx.onStartNew("", "file"))}>
                <FilePlus className="mr-2 size-4" /> {t(($) => $.workspace.files.newFile)}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => rootMenu.afterClose(() => ctx.onStartNew("", "dir"))}>
                <FolderPlus className="mr-2 size-4" /> {t(($) => $.workspace.files.newFolder)}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => ctx.onImport("", "file")}>
                <Import className="mr-2 size-4" /> {t(($) => $.workspace.files.importFiles)}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => ctx.onImport("", "dir")}>
                <Import className="mr-2 size-4" /> {t(($) => $.workspace.files.importFolder)}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => rootMenu.afterClose(() => ctx.onOpenInTerminal(""))}>
                <SquareTerminal className="mr-2 size-4" /> {t(($) => $.workspace.terminal.openInTerminal)}
              </ContextMenuItem>
              <FilePathMenuItems path="" icons />
            </>
          )}
        </ContextMenuContent>
        </ContextMenu>
        {landing === ROOT && <DragMark kind="landing" rect={WHOLE_TREE} data-tree-landing="" />}
        </div>

        {treeTruncated && (
          <p role="note" className="shrink-0 px-3 py-2 text-[0.6875rem] leading-snug text-muted-foreground">
            {t(($) => $.workspace.files.listingStopped, {
              limit: formatNumber(FOLDER_LISTING_LIMIT),
            })}
          </p>
        )}

        <LinkedFoldersSection />
      </SidebarSection>

      {conflict && (
        <ModalShell
          open
          onClose={closeConflict}
          closeLabel={t(($) => $.workspace.files.conflict.cancelAriaLabel)}
          layer="nested"
          width="md"
          role="alertdialog"
          label={t(($) => $.workspace.files.conflict.dialogAriaLabel)}
          className="p-5"
        >
          <h2 className="text-sm font-semibold">{t(($) => $.workspace.files.conflict.title)}</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            <Trans
              ns="workspace"
              i18nKey={($) =>
                $.workspace.files.conflict[conflictBodyKey(conflict.op, replacesFolderInPlace)]
              }
              values={{
                destination: conflict.to,
                suggestion: conflict.suggestedDestination,
              }}
              components={{
                destination: <span className="font-medium text-foreground" />,
                suggestion: <span className="font-medium text-foreground" />,
              }}
            />
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={closeConflict}
              disabled={resolvingConflict}
              data-modal-initial-focus
            >
              {t(($) => $.common.actions.cancel)}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void resolveConflict("keep_both")}
              disabled={resolvingConflict}
            >
              {t(($) => $.workspace.files.conflict.keepBoth)}
            </Button>
            {conflict.op === "rename" && !replacesFolderInPlace && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void resolveConflict("replace")}
                disabled={resolvingConflict}
              >
                {t(($) => $.workspace.files.conflict.replace)}
              </Button>
            )}
          </div>
        </ModalShell>
      )}
    </>
  );
}

function useAfterMenuClose() {
  const pendingRef = useRef<(() => void) | null>(null);
  return {
    afterClose: (action: () => void) => {
      pendingRef.current = action;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const action = pendingRef.current;
      pendingRef.current = null;
      action?.();
    },
  };
}

function useFinalizeOnce(
  onSubmit: (reason: NewEntryFinalizeReason) => void,
  onCancel: () => void,
) {
  const finalizedRef = useRef(false);
  return {
    submitOnce: (reason: NewEntryFinalizeReason) => {
      if (finalizedRef.current) return;
      finalizedRef.current = true;
      onSubmit(reason);
    },
    cancelOnce: () => {
      if (finalizedRef.current) return;
      finalizedRef.current = true;
      onCancel();
    },
  };
}

export function NewEntryInput({
  mode,
  value,
  depth,
  parentPath,
  onChange,
  onSubmit,
  onCancel,
}: Readonly<{
  mode: "file" | "dir";
  value: string;
  depth: number;
  parentPath: string;
  onChange: (v: string) => void;
  onSubmit: (reason: NewEntryFinalizeReason) => void;
  onCancel: () => void;
}>) {
  const { t } = useTranslation(["workspace"]);
  const inputRef = useInitialFocus<HTMLInputElement>();
  const inputId = useId();
  const { submitOnce, cancelOnce } = useFinalizeOnce(onSubmit, onCancel);
  const newEntryLabel = () => {
    if (parentPath) {
      return mode === "dir"
        ? t(($) => $.workspace.files.newEntry.folderInFolder, { folder: parentPath })
        : t(($) => $.workspace.files.newEntry.fileInFolder, { folder: parentPath });
    }
    return mode === "dir"
      ? t(($) => $.workspace.files.newEntry.folderInRoot)
      : t(($) => $.workspace.files.newEntry.fileInRoot);
  };
  return (
    <div style={{ paddingLeft: `${depth * 12 + 8}px` }} className="py-0.5">
      <label htmlFor={inputId} className="sr-only">
        {newEntryLabel()}
      </label>
      <Input
        id={inputId}
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => submitOnce("blur")}
        onKeyDown={(e) => {
          if (e.key === "Enter") submitOnce("enter");
          if (e.key === "Escape") cancelOnce();
        }}
        placeholder={
          mode === "dir"
            ? t(($) => $.workspace.files.newEntry.folderPlaceholder)
            : t(($) => $.workspace.files.newEntry.filePlaceholder)
        }
        className="h-7 w-full rounded-md border border-input bg-background dark:bg-field px-2 py-0 text-sm"
      />
    </div>
  );
}

export function RenameEntryInput({
  value,
  depth,
  onChange,
  onSubmit,
  onCancel,
}: Readonly<{
  value: string;
  depth: number;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}>) {
  const { t } = useTranslation(["workspace"]);
  const inputRef = useInitialFocus<HTMLInputElement>();
  const { submitOnce, cancelOnce } = useFinalizeOnce(
    () => onSubmit(),
    onCancel,
  );

  return (
    <div style={{ paddingLeft: `${depth * 12 + 0}px` }} className="py-0.5">
      <Input
        ref={inputRef}
        aria-label={t(($) => $.workspace.files.renameAriaLabel)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => submitOnce("blur")}
        onKeyDown={(e) => {
          if (e.key === "Enter") submitOnce("enter");
          if (e.key === "Escape") cancelOnce();
        }}
        onClick={(e) => e.stopPropagation()}
        className="h-7 w-full rounded-md border border-input bg-background dark:bg-field px-2 py-0 text-sm"
      />
    </div>
  );
}

function treeRowHintKey(
  unreadable: boolean,
  readOnlyLink: boolean,
  partial: boolean,
): "unreadableHint" | "linkedReadOnly" | "partialFolder" | null {
  if (unreadable) return "unreadableHint";
  if (readOnlyLink) return "linkedReadOnly";
  if (partial) return "partialFolder";
  return null;
}

function TreeRowIcon({
  node,
  expanded,
  isMain,
  compiles,
}: Readonly<{ node: TreeNode; expanded: boolean; isMain: boolean; compiles: boolean }>) {
  const { t } = useTranslation(["workspace"]);
  const badges = useSettingsStore((state) => state.fileMarkers === "badges");
  if (node.unreadable) {
    return (
      <>
        <span aria-hidden className="w-3.5 shrink-0" />
        {node.isDir ? (
          <FolderLock className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <FileLock className="size-4 shrink-0 text-muted-foreground" />
        )}
      </>
    );
  }
  if (node.isDir) {
    return (
      <>
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-90"
          )}
        />
        <FolderIcon open={expanded} className="size-4 shrink-0" />
      </>
    );
  }
  return (
    <>
      <span className="flex w-3.5 shrink-0 items-center justify-center">
        {isMain && <Star className="size-3 shrink-0 fill-foreground text-foreground" />}
        {compiles && !isMain && (
          <Tooltip label={t(($) => $.workspace.files.compileTarget)}>
            <button
              type="button"
              data-testid="compile-target-marker"
              aria-label={t(($) => $.workspace.files.compileTarget)}
              onClick={(event) => {
                event.stopPropagation();
                void import("@/lib/compile-preview").then(({ recompileWithPreview }) => recompileWithPreview());
              }}
              className="flex size-3.5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-sidebar-accent-foreground/10 hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
            >
              <Play aria-hidden className="size-3 fill-current" />
            </button>
          </Tooltip>
        )}
      </span>
      {badges ? (
        <FileBadge name={node.path} />
      ) : (
        <FileIcon name={node.path} className="size-4 shrink-0" />
      )}
    </>
  );
}

function TreeRowKindMenuItems({
  node,
  ctx,
  readOnlyLink,
  afterClose,
}: Readonly<{
  node: TreeNode;
  ctx: TreeCtx;
  readOnlyLink: boolean;
  afterClose: (action: () => void) => void;
}>) {
  const { t } = useTranslation(["common", "workspace"]);
  if (node.unreadable) return null;
  const refreshLinked = ctx.overleafLinked.has(node.path) ? ctx.onRefreshLinked : null;
  if (node.isDir) {
    return (
      <>
        <ContextMenuItem onClick={() => afterClose(() => ctx.onStartNew(node.path, "file"))}>
          <FilePlus className="mr-2 size-4" /> {t(($) => $.workspace.files.newFile)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => afterClose(() => ctx.onStartNew(node.path, "dir"))}>
          <FolderPlus className="mr-2 size-4" /> {t(($) => $.workspace.files.newFolder)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => ctx.onImport(node.path, "file")}>
          <Import className="mr-2 size-4" /> {t(($) => $.workspace.files.importFiles)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => ctx.onImport(node.path, "dir")}>
          <Import className="mr-2 size-4" /> {t(($) => $.workspace.files.importFolder)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => afterClose(() => ctx.onOpenInTerminal(node.path))}>
          <SquareTerminal className="mr-2 size-4" /> {t(($) => $.workspace.terminal.openInTerminal)}
        </ContextMenuItem>
      </>
    );
  }
  return (
    <>
      <ContextMenuItem onClick={() => ctx.onOpen(node.path)}>
        <SquareArrowOutUpRight className="mr-2 size-4" /> {t(($) => $.common.actions.open)}
      </ContextMenuItem>
      {refreshLinked ? (
        <ContextMenuItem onClick={() => refreshLinked(node.path)}>
          <RefreshCw className="mr-2 size-4" /> {i18n.t(($) => $.collab.overleafLinked.refresh)}
        </ContextMenuItem>
      ) : null}
      {!readOnlyLink && (
        <ContextMenuItem
          disabled={!ctx.mainExtensions.some((extension) =>
            node.path.toLowerCase().endsWith(`.${extension.toLowerCase()}`),
          )}
          onClick={() => ctx.onSetMain(node.path)}
        >
          <Star className="mr-2 size-4" /> {t(($) => $.workspace.files.setMain)}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={linkLanguageFor(ctx.activePath) === null}
        onClick={() => void import("@/features/file-links").then((links) => links.insertFileLink(node.path))}
      >
        <Link className="mr-2 size-4" /> {t(($) => $.workspace.files.insertLink)}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => copyReference(node.path, "link")}>
        <ClipboardCopy className="mr-2 size-4" /> {t(($) => $.workspace.files.copyLink)}
      </ContextMenuItem>
    </>
  );
}

function TreeRowEditMenuItems({
  node,
  ctx,
  afterClose,
}: Readonly<{ node: TreeNode; ctx: TreeCtx; afterClose: (action: () => void) => void }>) {
  const { t } = useTranslation(["common", "workspace"]);
  return (
    <>
      {!node.unreadable && <ContextMenuSeparator />}
      <ContextMenuItem onClick={() => afterClose(() => ctx.onStartRename(node.path, node.name))}>
        <Pencil className="mr-2 size-4" /> {t(($) => $.common.actions.rename)}
      </ContextMenuItem>
      {!node.unreadable && (
        <ContextMenuItem onClick={() => ctx.onCopy(node.path, node.isDir)}>
          <CopyPlus className="mr-2 size-4" /> {t(($) => $.workspace.files.makeCopy)}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <FilePathMenuItems path={node.path} icons />
      <ContextMenuSeparator />
      <ContextMenuItem
        className="text-destructive focus:text-destructive"
        onClick={() => {
          void confirmAction({
            message: ctx.deleteQuestion(node.path),
            confirmLabel: t(($) => $.common.actions.delete),
            destructive: true,
          }).then((confirmed) => {
            if (confirmed) ctx.onDelete(node.path);
          });
        }}
      >
        <Trash2 className="mr-2 size-4" /> {t(($) => $.common.actions.delete)}
      </ContextMenuItem>
    </>
  );
}

function TreeRowGitMark({ node, git }: Readonly<{ node: TreeNode; git: GitDecorations }>) {
  const meta = (node.isDir ? git.folders : git.files).get(node.path);
  if (!meta) return null;
  return node.isDir ? <GitFolderDot meta={meta} /> : <GitStatusBadge meta={meta} />;
}

function treeRowClass(active: boolean, selected: boolean): string {
  return cn(
    "group flex cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent focus-visible:bg-focus focus-visible:text-focus-foreground",
    active && "bg-sidebar-accent",
    selected && !active && "bg-sidebar-accent/60",
  );
}

function TreeRowLink({ readOnly, overleaf }: Readonly<{ readOnly: boolean; overleaf: boolean }>) {
  if (!readOnly && !overleaf) return null;
  return (
    <Link2
      aria-hidden
      data-testid={overleaf ? "tree-overleaf-linked" : undefined}
      className="size-3 shrink-0 text-muted-foreground"
    />
  );
}

function TreeRow({
  node,
  depth,
  position,
  setSize,
  ctx,
}: Readonly<{
  node: TreeNode;
  depth: number;
  position: number;
  setSize: number;
  ctx: TreeCtx;
}>) {
  const { t } = useTranslation(["common", "workspace"]);
  const isActive = ctx.activePath === node.path;
  const isSelected = ctx.selected === node.path;
  const isMain = ctx.mainDoc === node.path;
  const compiles = ctx.compileTarget === node.path;
  const isRenaming = ctx.renamePath === node.path;
  const unreadable = node.unreadable;
  const readOnlyLink = node.readOnly && !node.isDir;
  const expandable = node.isDir && !unreadable;
  const partial = expandable && node.partial;
  const overleafLinked = !node.isDir && ctx.overleafLinked.has(node.path);
  const hintKey = treeRowHintKey(unreadable, readOnlyLink, partial);
  const linkedHint = overleafLinked ? i18n.t(($) => $.collab.overleafLinked.treeHint) : undefined;
  const hint = hintKey ? t(($) => $.workspace.files[hintKey]) : linkedHint;
  const rowRef = useRef<HTMLDivElement>(null);

  const dropDir = node.isDir ? node.path : parentOf(node.path);

  const openRowMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    rowRef.current?.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left,
        clientY: rect.bottom,
      })
    );
  };

  const activate = () => {
    ctx.onSelect(node.path, node.isDir);
    if (unreadable) return;
    node.isDir ? ctx.toggle(node.path) : ctx.onOpen(node.path);
  };

  const onRowKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && runFilePathShortcut(e.nativeEvent, node.path)) return;
    if ((e.key === "Enter" || e.key === " ") && e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate();
    } else if (
      expandable &&
      ((e.key === "ArrowRight" && !ctx.expanded.has(node.path)) ||
        (e.key === "ArrowLeft" && ctx.expanded.has(node.path)))
    ) {
      e.preventDefault();
      ctx.toggle(node.path);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ctx.focusSibling(node.path, e.key === "ArrowDown" ? 1 : -1);
    }
  };

  const onDragStart = (e: ReactDragEvent<HTMLDivElement>) => {
    e.dataTransfer.setData("text/plain", node.path);
    e.dataTransfer.setData(TREE_DRAG_TYPE, node.path);
    e.dataTransfer.effectAllowed = "move";
    ctx.onDragBegin(node.path, e.currentTarget);
  };
  const onDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    const external = externalDrag(e.dataTransfer);
    if (!external && !carriesTreePath(e.dataTransfer)) return;
    if (unreadable && node.isDir) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = external ? "copy" : "move";
    ctx.setDragOver(dropDir || ROOT);
  };
  const onDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    ctx.onDragEnd();
    if (dropExternal(e.dataTransfer, dropDir, ctx)) return;
    const from = carriesTreePath(e.dataTransfer) ? e.dataTransfer.getData(TREE_DRAG_TYPE) : "";
    if (from) ctx.onMove(from, dropDir);
  };

  const content = (
    <div
      ref={rowRef}
      role="treeitem"
      data-path={node.path}
      data-main-document={String(isMain)}
      tabIndex={0}
      draggable={!isRenaming && !readOnlyLink}
      aria-expanded={expandable ? ctx.expanded.has(node.path) : undefined}
      aria-level={depth + 1}
      aria-posinset={position}
      aria-setsize={setSize}
      aria-selected={isActive || isSelected}
      aria-disabled={unreadable ? true : undefined}
      title={hint}
      className={treeRowClass(isActive, isSelected)}
      style={{ paddingLeft: `${depth * 12 + 8}px` }}
      onClick={activate}
      onKeyDown={onRowKeyDown}
      onDragStart={onDragStart}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <TreeRowIcon node={node} expanded={ctx.expanded.has(node.path)} isMain={isMain} compiles={compiles} />
      <span
        className={cn("truncate", unreadable && "text-muted-foreground")}
      >
        {node.name}
      </span>
      <TreeRowLink readOnly={readOnlyLink} overleaf={overleafLinked} />
      <span className="ml-auto flex shrink-0 items-center gap-1">
        <TreeRowClash label={ctx.clashes.get(node.path)} />
        <TreeRowPeers marks={node.isDir ? undefined : ctx.peers.get(node.path)} />
        {unreadable && (
          <span className="text-[0.6875rem] text-muted-foreground">
            {t(($) => $.workspace.files.unreadable)}
          </span>
        )}
        <button
          type="button"
          aria-label={t(($) => $.workspace.files.moreActions, { name: node.name })}
          onClick={openRowMenu}
          className="flex size-5 shrink-0 items-center justify-center rounded text-transparent hover:bg-sidebar-accent-foreground/10 group-hover:text-inherit group-focus-within:text-inherit focus-visible:text-focus-foreground focus-visible:bg-focus"
        >
          <span aria-hidden className="ofl-row-more-icon" />
        </button>
        <TreeRowGitMark node={node} git={ctx.git} />
      </span>
    </div>
  );

  return (
    <div data-row-window-item className="h-8">
      {isRenaming ? (
        <RenameEntryInput
          value={ctx.renameValue}
          depth={depth}
          onChange={ctx.onChangeRename}
          onSubmit={() => ctx.onCommitRename(node.path)}
          onCancel={ctx.onCancelRename}
        />
      ) : (
        content
      )}
    </div>
  );
}

function FlatTreeRows({
  items,
  ctx,
  scrollRef,
  scrollToIndexRef,
  scrollMemory,
}: Readonly<{
  items: readonly FlatTreeItem[];
  ctx: TreeCtx;
  scrollRef: RefObject<HTMLDivElement | null>;
  scrollToIndexRef: MutableRefObject<(index: number) => void>;
  scrollMemory: ScrollMemory;
}>) {
  const { t } = useTranslation(["workspace"]);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = useRowWindow({ count: items.length, scrollRef, listRef });
  useScrollMemoryLayout(scrollMemory);
  scrollToIndexRef.current = rows.scrollToIndex;
  const around = (path: string | null) => {
    const block = path === null ? null : treeBlock(items, path);
    return block && { left: 0, top: block.start * rows.rowHeight, width: "100%", height: block.count * rows.rowHeight };
  };
  const origin = around(ctx.dragFrom);
  const landing = around(ctx.landing);
  return (
    <div
      ref={listRef}
      role="none"
      className="relative"
      style={{ paddingTop: rows.paddingTop, paddingBottom: rows.paddingBottom }}
    >
      {items.slice(rows.start, rows.end).map((item) => {
        if (item.kind === "node") {
          return (
            <TreeRow
              key={item.key}
              node={item.node}
              depth={item.depth}
              position={item.position}
              setSize={item.setSize}
              ctx={ctx}
            />
          );
        }
        if (item.kind === "new") {
          return ctx.newMode ? (
            <div key={item.key} className="h-8">
              <NewEntryInput
                mode={ctx.newMode}
                value={ctx.newValue}
                depth={item.depth}
                parentPath={item.parent}
                onChange={ctx.onChangeNew}
                onSubmit={(reason) => ctx.onSubmitNew(reason, item.parent)}
                onCancel={ctx.onCancelNew}
              />
            </div>
          ) : null;
        }
        return (
          <p
            key={item.key}
            role="note"
            className="flex h-8 items-center truncate pr-2 text-[0.6875rem] leading-snug text-muted-foreground"
            style={{ paddingLeft: `${item.depth * 12 + 8}px` }}
          >
            {t(($) => $.workspace.files.partialFolder)}
          </p>
        );
      })}
      {origin && <DragMark kind="origin" rect={origin} data-tree-origin={ctx.dragFrom ?? undefined} />}
      {landing && <DragMark kind="landing" rect={landing} data-tree-landing={ctx.landing ?? undefined} />}
    </div>
  );
}
