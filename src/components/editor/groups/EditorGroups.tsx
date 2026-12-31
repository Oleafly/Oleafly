import type { EditorStateCache } from "@oleafly/editor/CodeMirrorEditor";
import { cornerGroup } from "@oleafly/workspace/corners";
import type { Rect } from "@oleafly/workspace/geometry";
import { GroupFrame } from "@oleafly/workspace/GroupFrame";
import { groupsOf } from "@oleafly/workspace/groups";
import type { GroupNode } from "@oleafly/workspace/layout";
import type { TabGroups } from "@oleafly/workspace/tab-groups";
import { type PointerEvent, type ReactNode, Suspense, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { movedItem, type StripDock } from "@/components/layout/strip-reorder";
import { groupMinimum } from "@/components/layout/tab-group-room";
import { isEditorNoteFile } from "@/lib/project-notes";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { editsAsMarkdown, useNoteTabsStore } from "@/store/note-tabs";
import { useSettingsStore } from "@/store/settings";
import { DiffView } from "../diff/DiffView";
import { LinkedFileView } from "@/components/research/LinkedFileView";
import { useLinkedTabsStore } from "@/store/linked-tabs";
import { EditorTabRow, EditorTabStrip } from "../EditorTabStrip";
import { BinaryFileNotice, openFileKind, PersonalNoteTab, ProjectNoteTab, wholeFileView } from "../file-views";
import { focusEditorGroup, reorderEditorGroupTab, resizeEditorGroups } from "./editor-group-engine";
import { PassiveChrome, PassiveStatusLine } from "./PassiveChrome";
import { PassiveFileEditor } from "./PassiveFileEditor";

export {
  dockEditorTab,
  editorTabDock,
  focusEditorGroup,
  reorderEditorGroupTab,
  resizeEditorGroups,
  restoreEditorGroups,
  splitEditorTab,
} from "./editor-group-engine";

function reorderWithin(group: GroupNode, keys: string[]): void {
  const move = movedItem(group.views, keys);
  if (move) reorderEditorGroupTab(move.id, move.to);
}

export interface EditorGroupsProps {
  groups: TabGroups;
  zen: boolean;
  diffFocused: boolean;
  actions: ReactNode;
  dock: () => StripDock | null;
  onRects: (rects: Readonly<Record<string, Rect>>) => void;
}

export function EditorGroups({ groups, zen, diffFocused, actions, dock, onRects }: Readonly<EditorGroupsProps>) {
  const { t } = useTranslation(["editor"]);
  const { root } = groups.layout;
  const left = cornerGroup(root, "left");
  const right = cornerGroup(root, "right");
  return (
    <GroupFrame
      root={root}
      minimum={groupMinimum()}
      resizeLabel={t(($) => $.editor.shell.resizeGroups)}
      onResize={resizeEditorGroups}
      onRects={onRects}
      renderStrip={(group) =>
        zen ? null : (
          <EditorTabRow toggle={group.id === left} actions={group.id === right ? actions : null}>
            <EditorTabStrip
              diffFocused={diffFocused}
              group={group}
              dock={dock}
              onReorder={(keys) => reorderWithin(group, keys)}
            />
          </EditorTabRow>
        )
      }
    />
  );
}

function GroupFile({ projectId, path, cache }: Readonly<{ projectId: string; path: string; cache: EditorStateCache }>) {
  const notesOn = useSettingsStore((s) => s.notes);
  const asMarkdown = useNoteTabsStore((s) => editsAsMarkdown(s, projectId, path));
  const note = useFilesStore(
    (s) => !asMarkdown && isEditorNoteFile(path, s.files[path]?.content, { notes: notesOn, projectKind: s.projectKind }),
  );
  if (note) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ProjectNoteTab projectId={projectId} path={path} shown />
      </div>
    );
  }
  const whole = wholeFileView(projectId, path);
  if (whole) return <div className={cn("min-h-0 flex-1", whole.className)}>{whole.view}</div>;
  if (openFileKind(path).isOpaqueFile) return <BinaryFileNotice path={path} />;
  return (
    <>
      <PassiveChrome path={path} />
      <PassiveFileEditor path={path} cache={cache} />
      <PassiveStatusLine path={path} />
    </>
  );
}

function GroupLinkedFile({ projectId, id }: Readonly<{ projectId: string; id: string }>) {
  const tab = useLinkedTabsStore((state) => state.tabs.find((entry) => entry.id === id && entry.projectId === projectId));
  return tab ? <LinkedFileView tab={tab} /> : null;
}

function GroupTab({ tabKey, cache }: Readonly<{ tabKey: string; cache: EditorStateCache }>) {
  const projectId = useFilesStore((s) => s.projectId);
  const id = tabKey.slice(2);
  if (!projectId) return null;
  if (tabKey.startsWith("d:")) return <DiffView entry={id} />;
  if (tabKey.startsWith("l:")) return <GroupLinkedFile projectId={projectId} id={id} />;
  if (tabKey.startsWith("n:")) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PersonalNoteTab projectId={projectId} noteId={id} shown />
      </div>
    );
  }
  return <GroupFile projectId={projectId} path={id} cache={cache} />;
}

const RELEASES = ["pointerup", "pointercancel", "dragend"];
const GUTTER_CONTROLS = ".cm-railLine, .cm-foldGutter";

const pressedIn = (target: EventTarget, selector: string): boolean =>
  target instanceof Element && target.closest(selector) !== null;

function useGroupFocus(groupId: string) {
  const pressed = useRef(false);
  const active = useRef<{
    press: AbortController;
    timer: ReturnType<typeof setTimeout> | null;
    frame: number | null;
  } | null>(null);

  const cancel = useCallback(() => {
    const current = active.current;
    if (!current) return;
    active.current = null;
    current.press.abort();
    if (current.timer !== null) clearTimeout(current.timer);
    if (current.frame !== null) cancelAnimationFrame(current.frame);
    pressed.current = false;
  }, []);

  useEffect(() => cancel, [cancel]);

  const focusOnRelease = (takesFocus: () => boolean) => {
    cancel();
    const state = {
      press: new AbortController(),
      timer: null as ReturnType<typeof setTimeout> | null,
      frame: null as number | null,
    };
    active.current = state;
    const release = () => {
      state.press.abort();
      if (active.current !== state) return;
      state.timer = setTimeout(() => {
        state.timer = null;
        if (active.current !== state) return;
        state.frame = requestAnimationFrame(() => {
          if (active.current !== state) return;
          active.current = null;
          pressed.current = false;
          if (takesFocus()) focusEditorGroup(groupId);
        });
      });
    };
    pressed.current = true;
    for (const type of RELEASES) window.addEventListener(type, release, { signal: state.press.signal });
  };

  return {
    onPointerDownCapture: ({ target, currentTarget, button, ctrlKey }: PointerEvent<HTMLElement>) => {
      const primary = button === 0 && !ctrlKey;
      if (primary && pressedIn(target, GUTTER_CONTROLS)) focusOnRelease(() => true);
      else if (!pressedIn(target, ".cm-editor") || pressedIn(target, ".cm-gutters")) focusEditorGroup(groupId);
      else if (primary) focusOnRelease(() => currentTarget.contains(document.activeElement));
    },
    onFocusCapture: () => {
      if (!pressed.current) focusEditorGroup(groupId);
    },
  };
}

function GroupLayer({ group, rect, cache }: Readonly<{ group: GroupNode; rect: Rect | undefined; cache: EditorStateCache }>) {
  const groupFocus = useGroupFocus(group.id);
  if (group.active === null) return null;
  return (
    <section
      data-editor-group={group.id}
      style={rect}
      {...groupFocus}
      className={cn(
        "pointer-events-auto absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-background",
        !rect && "hidden",
      )}
    >
      <ErrorBoundary surface="editor" resetKey={group.active}>
        <Suspense fallback={null}>
          <GroupTab key={group.active} tabKey={group.active} cache={cache} />
        </Suspense>
      </ErrorBoundary>
    </section>
  );
}

export interface EditorGroupLayersProps {
  groups: TabGroups;
  rects: Readonly<Record<string, Rect>>;
  cache: EditorStateCache;
}

export function EditorGroupLayers({ groups, rects, cache }: Readonly<EditorGroupLayersProps>) {
  return groupsOf(groups.layout.root).map((group) =>
    group.id === groups.focused ? null : <GroupLayer key={group.id} group={group} rect={rects[group.id]} cache={cache} />,
  );
}
