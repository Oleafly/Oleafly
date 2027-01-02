import { isEditorMutationLocked, registerEditorMutationOwner } from "@/lib/editor-mutation-lease";
import { functionKeyTextInput } from "@/lib/function-key-text";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { minimalReplacement } from "@oleafly/editor/minimal-replacement";
import { Lock } from "lucide-react";
import { gitShow, readFileContent } from "@/lib/tauri";
import { useCollabEditorGate } from "@/lib/collab-live-bridge";
import { isReadOnlyProjectPath } from "@/lib/project-paths";
import { useDiffStore, activeDiff, diffKey, type DiffSide, type OpenDiff } from "@/store/diff";
import { useFilesStore } from "@/store/files";
import { projectFolderIsReadOnly, useProjectFolderReadOnly } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";
import { DiffLoading } from "./DiffLoading";
import { WorkspaceBanner } from "@/components/ui/workspace-banner";
import { i18n } from "@/i18n";
import { goChunk } from "./chunk-navigation";
import { DiffToolbar } from "./diff-toolbar";
import { type DiffLook, mountDiff, type MountedDiff } from "./merge-views";
import { diffSides } from "./sides";
import { attachSplitResizer } from "./split-resizer";
import { GIT_CHANGED_EVENT } from "@/lib/source-control-events";

const BINARY_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svgz", "pdf", "zip", "gz",
  "tar", "tgz", "7z", "rar", "woff", "woff2", "ttf", "otf", "eot", "mp4", "mov",
  "avi", "mkv", "mp3", "wav", "flac", "exe", "dll", "so", "dylib", "o", "a",
  "class", "jar", "bin", "dat", "wasm",
]);

function isBinaryPath(p: string): boolean {
  return BINARY_EXTS.has(p.split(".").pop()?.toLowerCase() ?? "");
}

function hasNullByte(s: string): boolean {
  return s.includes("\u0000");
}

type CollabGate = ReturnType<typeof useCollabEditorGate.getState>;
type SharedLock = "shared" | "viewer" | null;

function sharedLock(gate: CollabGate, projectId: string | null): SharedLock {
  if (projectId === null || gate.projectId !== projectId) return null;
  return gate.viewer ? "viewer" : "shared";
}

function diffFileReadOnly(projectId: string, path: string): boolean {
  const { manifestHome, tree } = useFilesStore.getState();
  return (
    projectFolderIsReadOnly(projectId) ||
    sharedLock(useCollabEditorGate.getState(), projectId) !== null ||
    isReadOnlyProjectPath(path, manifestHome, tree)
  );
}

const SHARED_NOTE = {
  shared: "sharedReadOnly",
  viewer: "viewerReadOnly",
} as const satisfies Record<NonNullable<SharedLock>, string>;

const DIFF_SIDE_HEADING = {
  working: "workingHeading",
  staged: "stagedHeading",
  disk: "diskHeading",
} as const satisfies Record<DiffSide, string>;

export function DiffView({ entry }: Readonly<{ entry?: string }>) {
  const diff = useDiffStore((s) => (entry === undefined ? activeDiff(s) : (s.diffs.find((d) => diffKey(d) === entry) ?? null)));
  if (!diff) return null;
  return <GitDiffView diff={diff} />;
}

function GitDiffView({ diff }: Readonly<{ diff: OpenDiff }>) {
  const { t } = useTranslation(["common", "editor"]);
  const mode = useDiffStore((s) => s.mode);
  const setMode = useDiffStore((s) => s.setMode);
  const wrap = useSettingsStore((s) => s.editorLineWrap);
  const projectId = useFilesStore((s) => s.projectId);
  const folderReadOnly = useProjectFolderReadOnly(projectId);
  const shared = useCollabEditorGate((gate) => sharedLock(gate, projectId));
  const pathReadOnly = useFilesStore((s) => isReadOnlyProjectPath(diff.path, s.manifestHome, s.tree));
  const diffReadOnly = folderReadOnly || shared !== null || pathReadOnly;
  const diffReadOnlyRef = useRef(diffReadOnly);
  const refreshEditabilityRef = useRef<(() => void) | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const navViewRef = useRef<EditorView | null>(null);
  const mountedRef = useRef<MountedDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const lookRef = useRef<DiffLook>({ wrap, collapse: !showUnchanged });
  lookRef.current = { wrap, collapse: !showUnchanged };
  const baselineRef = useRef<string | null>(null);
  const diffRef = useRef(diff);
  diffRef.current = diff;

  useEffect(() => {
    const onChanged = () => {
      const current = diffRef.current;
      if (current.side === "disk") return;
      if (current.side === "staged") {
        setReloadKey((k) => k + 1);
        return;
      }
      const activeProject = useFilesStore.getState().projectId;
      if (!activeProject) return;
      const baseline = baselineRef.current;
      void gitShow(activeProject, "INDEX", current.path)
        .then((next) => {
          const still = diffRef.current;
          if (still.path !== current.path || still.side !== current.side) return;
          if (baselineRef.current !== baseline || next === baseline) return;
          setReloadKey((k) => k + 1);
        })
        .catch(() => setReloadKey((k) => k + 1));
    };
    window.addEventListener(GIT_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(GIT_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    if (diffReadOnlyRef.current === diffReadOnly) return;
    diffReadOnlyRef.current = diffReadOnly;
    refreshEditabilityRef.current?.();
  }, [diffReadOnly]);

  useEffect(() => {
    mountedRef.current?.reconfigure({ wrap, collapse: !showUnchanged });
  }, [showUnchanged, wrap]);

  useEffect(() => {
    void reloadKey;
    if (!projectId) return;
    const { path, side } = diff;
    let cancelled = false;
    let mounted: MountedDiff | null = null;
    let detachResizer: () => void = () => {};
    setLoading(true);
    setError(null);
    setNotice(null);
    baselineRef.current = null;
    const { oldRev, newRev, editable } = diffSides(side);

    let synchronizing = false;
    let shownText: string | null = null;
    const newerText = () => {
      const files = useFilesStore.getState();
      const text = editable && files.projectId === projectId ? files.files[path]?.content : undefined;
      return text === shownText ? undefined : text;
    };
    const showText = (text: string) => {
      const view = navViewRef.current;
      if (!view) return;
      shownText = text;
      const shown = view.state.doc.toString();
      if (shown === text) return;
      synchronizing = true;
      try {
        view.dispatch({ filter: false, changes: minimalReplacement(shown, text) });
      } finally {
        synchronizing = false;
      }
    };
    const follow = () => {
      const text = newerText();
      if (mounted && text !== undefined) showText(text);
    };
    const unfollow = useFilesStore.subscribe(follow);
    const editability = new Compartment();
    const editabilityExtensions = (locked: boolean) => {
      const writable = editable && !locked && !diffFileReadOnly(projectId, path);
      return [EditorState.readOnly.of(!writable), EditorView.editable.of(writable)];
    };
    refreshEditabilityRef.current = () => navViewRef.current?.dispatch({
      effects: editability.reconfigure(editabilityExtensions(isEditorMutationLocked(projectId))),
    });
    const onEdit = EditorView.updateListener.of((update) => {
      if (update.docChanged && !synchronizing && useFilesStore.getState().projectId === projectId) {
        shownText = update.state.doc.toString();
        useFilesStore.getState().setContent(path, shownText);
        follow();
      }
    });
    const unregisterMutationOwner = registerEditorMutationOwner({
      projectId: () => projectId,
      setLocked: (locked) => navViewRef.current?.dispatch({
        effects: editability.reconfigure(editabilityExtensions(locked)),
      }),
      reconcile: async () => {
        if (!editable || cancelled) return;
        const files = useFilesStore.getState();
        if (!files.tree.some((entry) => entry.path === path && !entry.is_dir)) {
          useDiffStore.getState().closeDiff(diffKey({ path, side }));
          return;
        }
        const content = files.files[path]?.content ?? await readFileContent(projectId, path).catch((error) => {
          mounted?.destroy();
          mounted = null;
          mountedRef.current = null;
          navViewRef.current = null;
          if (hostRef.current) hostRef.current.innerHTML = "";
          setError(i18n.t(($) => $.editor.diff.reloadFailed));
          throw error;
        });
        if (cancelled || useFilesStore.getState().projectId !== projectId) return;
        showText(content);
      },
    });

    const build = async () => {
      try {
        const oldText =
          oldRev === "DISK"
            ? await readFileContent(projectId, path)
            : await gitShow(projectId, oldRev, path);
        baselineRef.current = oldText;
        const newText =
          newRev === "WORKTREE"
            ? useFilesStore.getState().files[path]?.content ?? await readFileContent(projectId, path).catch(() => "")
            : await gitShow(projectId, "INDEX", path);
        if (cancelled) return;

        if (isBinaryPath(path) || hasNullByte(oldText) || hasNullByte(newText)) {
          setNotice(i18n.t(($) => $.editor.diff.binaryNotice));
          setLoading(false);
          return;
        }
        const MAX = 2_000_000;
        if (oldText.length > MAX || newText.length > MAX) {
          setNotice(i18n.t(($) => $.editor.diff.tooLarge));
          setLoading(false);
          return;
        }

        const deletedNumbers = mode === "unified" ? (await import("./deleted-line-numbers")).deletedLineNumbers : [];
        const host = hostRef.current;
        if (cancelled || !host) return;
        host.innerHTML = "";

        const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
        mounted = mountDiff(host, {
          ...lookRef.current,
          path,
          oldText,
          newText,
          mode,
          oldExtensions: readOnly,
          newExtensions: [
            editability.of(editabilityExtensions(isEditorMutationLocked(projectId))),
            EditorState.transactionFilter.of((transaction) =>
              transaction.docChanged &&
              (isEditorMutationLocked(projectId) || diffFileReadOnly(projectId, path) || newerText() !== undefined)
                ? []
                : transaction),
            ...(editable ? [onEdit, functionKeyTextInput] : readOnly),
            deletedNumbers,
          ],
        });
        navViewRef.current = mounted.nav;
        mountedRef.current = mounted;
        shownText = newText;
        follow();
        if (mode === "split") detachResizer = attachSplitResizer(host);
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(String(e));
          setLoading(false);
        }
      }
    };
    void build();

    return () => {
      cancelled = true;
      refreshEditabilityRef.current = null;
      unfollow();
      unregisterMutationOwner();
      detachResizer();
      detachResizer = () => {};
      mounted?.destroy();
      mountedRef.current = null;
      navViewRef.current = null;
      if (hostRef.current) hostRef.current.innerHTML = "";
    };
  }, [diff, mode, projectId, reloadKey]);

  const sharedNote = shared !== null && diffSides(diff.side).editable ? SHARED_NOTE[shared] : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DiffToolbar
        heading={t(($) => $.editor.diff[DIFF_SIDE_HEADING[diff.side]])}
        mode={mode}
        onMode={setMode}
        showUnchanged={showUnchanged}
        onShowUnchanged={setShowUnchanged}
        onStep={(direction) => goChunk(navViewRef.current, direction)}
      />

      {sharedNote && (
        <WorkspaceBanner tone="primary">
          <Lock aria-hidden className="size-3.5 shrink-0 text-primary" />
          <p className="min-w-0 flex-1">{t(($) => $.editor.diff[sharedNote])}</p>
        </WorkspaceBanner>
      )}

      <div className="relative min-h-0 flex-1 overflow-auto">
        <div ref={hostRef} className="h-full select-text" />
        {loading && <DiffLoading overlay />}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-destructive">
            {error}
          </div>
        )}
        {notice && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">
            {notice}
          </div>
        )}
      </div>
    </div>
  );
}
