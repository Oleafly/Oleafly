import { invoke } from "@tauri-apps/api/core";
import { getEditorView } from "@/components/editor/cm/controller";
import { i18n } from "@/i18n";
import { releaseBootSplash } from "@/lib/boot-telemetry";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { logError } from "@/lib/log";
import { REOPENS, type ReloadRestore, takeReloadRestore, type WindowLocation } from "@/lib/reload-restore";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";

const CARET_SAMPLE_MS = 5_000;
const MAX_REOPENED_TABS = 20;

function caretLine(): number | null {
  const view = getEditorView();
  return view ? view.state.doc.lineAt(view.state.selection.main.head).number : null;
}

function locationOf(state: {
  projectId: string | null;
  activePath: string | null;
  openTabs: readonly string[];
}): WindowLocation | null {
  return state.projectId
    ? { projectId: state.projectId, path: state.activePath, openTabs: [...state.openTabs], line: caretLine() }
    : null;
}

function sameTabs(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((path, index) => path === right[index]);
}

function sameLocation(left: WindowLocation | null, right: WindowLocation | null): boolean {
  if (!left || !right) return left === right;
  return (
    left.projectId === right.projectId &&
    left.path === right.path &&
    left.line === right.line &&
    sameTabs(left.openTabs, right.openTabs)
  );
}

function noteLocation(location: WindowLocation | null): void {
  invoke("web_process_note_location", { location }).catch((error: unknown) => {
    void logError("remember where the window is", error);
  });
}

function reloadNotice(reason: ReloadRestore["reason"]): string | null {
  if (reason === "unresponsive") return i18n.t(($) => $.shell.stuckWindow.reloaded);
  if (reason === "unresponsive_again") return i18n.t(($) => $.shell.stuckWindow.reloadedAgain);
  if (reason === "crashed_again") return i18n.t(($) => $.shell.stuckWindow.crashedAgain);
  return null;
}

async function reopenTabs(location: WindowLocation): Promise<void> {
  for (const path of location.openTabs.slice(0, MAX_REOPENED_TABS)) {
    const current = useFilesStore.getState();
    if (current.projectId !== location.projectId) return;
    if (current.openTabs.includes(path)) continue;
    await current.openFile(path).catch((error: unknown) => {
      void logError("reopen a tab after the window was reloaded", error);
    });
  }
}

async function reopen(location: WindowLocation): Promise<void> {
  await useFilesStore.getState().openProject(location.projectId);
  await reopenTabs(location);
  const opened = useFilesStore.getState();
  if (!location.path || opened.projectId !== location.projectId) return;
  if (location.line) {
    const { openProjectLocation } = await import("@/lib/open-location");
    await openProjectLocation({ path: location.path, line: location.line });
  } else if (opened.activePath !== location.path) {
    await opened.openFile(location.path);
  }
}

async function reopenAfterReload(): Promise<void> {
  const restore = await takeReloadRestore();
  if (!restore) return;
  const location = restore.location;
  const notice = reloadNotice(restore.reason);
  if (notice) {
    const action =
      restore.reason === "crashed_again" && location
        ? {
            label: i18n.t(($) => $.library.projects.openProject),
            onClick: () => {
              void reopen(location).catch((error: unknown) => {
                void logError("reopen the project after the window crashed", error);
              });
            },
          }
        : undefined;
    toast.info(notice, action, true);
  }
  if (!location || !REOPENS.has(restore.reason)) return;
  try {
    await reopen(location);
  } finally {
    releaseBootSplash("reload");
  }
}

export async function startStuckWindowRestore(): Promise<() => void> {
  await reopenAfterReload().catch((error: unknown) => {
    void logError("reopen the project after the window was reloaded", error);
  });
  let noted = locationOf(useFilesStore.getState());
  noteLocation(noted);
  const renote = () => {
    if (E2E_HOOKS && "__E2E_RELOAD_PENDING__" in globalThis) return;
    const next = locationOf(useFilesStore.getState());
    if (sameLocation(next, noted)) return;
    noted = next;
    noteLocation(next);
  };
  const unsubscribe = useFilesStore.subscribe(renote);
  const sampler = setInterval(renote, CARET_SAMPLE_MS);
  return () => {
    unsubscribe();
    clearInterval(sampler);
  };
}
