import { i18n } from "@/i18n";
import { openProjectLocation } from "@/lib/open-location";
import { activeChatRuns, isWorkspaceScope } from "@/components/ai/chat-run-registry";
import { decodeAppError, describeError } from "@/lib/app-error";
import { holdBootSplash, releaseBootSplash } from "@/lib/boot-telemetry";
import { offerQuickActionOnce } from "@/features/quick-action-offer";
import type { OpenedFolder } from "@/lib/folder-detection";
import { libraryProjects, opensInNotes } from "@/lib/library-projects";
import { logError } from "@/lib/log";
import { usesNativeDockMenu } from "@/lib/native-dock-shortcuts";
import { projectCreated } from "@/lib/project-created";
import {
  beginOpenSession,
  discardOpenRequest,
  openFolderRequest,
  pendingOpenRequests,
  pickOpenFolder,
  prepareOpenRequest,
  setRecentProjects,
  type OpenRequestPreview,
  type PendingOpenRequest,
  type ProjectInfo,
} from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { windowOpenNew, windowTakeLaunch, type WindowLaunch } from "@/lib/tauri-windows";
import { listenHere } from "@/lib/window-events";
import { isMac, isWindows } from "@/lib/utils";
import { useCompileStore } from "@/store/compile";
import { onSaveBlockedSettled, useFilesStore, type SaveBlockedState } from "@/store/files";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { useHomeViewStore } from "@/store/home-view";
import { useOpenFolderStore } from "@/store/open-folder";
import { useOpenFolderFlowStore } from "@/store/open-folder-flow";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";

export type OpenFolderOutcome =
  | "opened"
  | "focused"
  | "declined"
  | "refused"
  | "blocked"
  | "failed"
  | "cancelled";

export const OPEN_REQUEST_EVENT = "open-request";
export const OPEN_FOLDER_MENU_EVENT = "menu://open-folder";
export const OPEN_FOLDER_NEW_WINDOW_MENU_EVENT = "menu://open-folder-new-window";
export const OPEN_RECENT_MENU_EVENT = "menu://open-recent";
const RECENT_MENU_LIMIT = 10;
const PERMISSION_DENIED = "open_folder.permission_denied";
const TOO_BROAD = "open_folder.too_broad";

const handledTokens = new Set<string>();
let draining: Promise<void> | null = null;
let drainAgain = false;
let session: number | null = null;
let sessionStart: Promise<void> | null = null;
let launchTaken: Promise<WindowLaunch | null> | null = null;

interface RunningWork {
  compile: boolean;
  assistant: boolean;
}

export function prepareColdOpen(pending: readonly PendingOpenRequest[]): void {
  const newest = pending.at(-1);
  if (!newest) return;
  holdBootSplash(i18n.t(($) => $.shell.splash.opening, { name: newest.display_name }));
}

function launchName(launch: WindowLaunch): string {
  if (launch.kind === "request") return launch.request.display_name;
  return (
    useFilesStore.getState().projects.find((project) => project.id === launch.projectId)?.name ??
    launch.projectId
  );
}

export function prepareWindowLaunch(): Promise<void> {
  launchTaken ??= windowTakeLaunch().catch((error: unknown) => {
    void logError("read what this window should open", error);
    return null;
  });
  return launchTaken.then((launch) => {
    if (launch) holdBootSplash(i18n.t(($) => $.shell.splash.opening, { name: launchName(launch) }));
  });
}

async function runWindowLaunch(): Promise<void> {
  const launch = await (launchTaken ?? Promise.resolve(null));
  launchTaken = Promise.resolve(null);
  if (!launch) return;
  try {
    if (launch.kind === "request") await openPendingRequest(launch.request);
    else await useFilesStore.getState().openProject(launch.projectId);
  } catch (error) {
    void logError("open what this window was opened for", error);
  } finally {
    releaseBootSplash();
  }
}

export async function openNewWindow(): Promise<void> {
  try {
    await windowOpenNew();
  } catch (error) {
    reportRefusal(error, null);
  }
}

export async function openProjectInNewWindow(projectId: string): Promise<void> {
  if (useFilesStore.getState().projectId === projectId) return;
  const { place, open } = useLibraryLayoutStore.getState();
  open(place);
  try {
    await windowOpenNew({ projectId });
  } catch (error) {
    const name = useFilesStore.getState().projects.find((project) => project.id === projectId)?.name;
    reportRefusal(error, name ?? null);
  }
}

export async function openFolderInNewWindow(): Promise<OpenFolderOutcome> {
  if (useOpenFolderFlowStore.getState().opening) return "cancelled";
  let picked: PendingOpenRequest | null;
  try {
    picked = await pickOpenFolder(null);
  } catch (error) {
    reportRefusal(error, null);
    return "refused";
  }
  if (!picked) return "cancelled";
  try {
    const opened = await windowOpenNew({ request: picked.token, session });
    return opened.focused ? "focused" : "opened";
  } catch (error) {
    reportRefusal(error, picked.display_name);
    return "refused";
  }
}

export async function openPendingRequest(request: PendingOpenRequest): Promise<OpenFolderOutcome> {
  const flow = useOpenFolderFlowStore.getState();
  flow.clearRefusal();
  flow.setOpening(true);
  try {
    const cleared = await clearRunningWork(request);
    if (cleared !== "clear") return cleared;
    let folder: OpenedFolder;
    try {
      folder = await openFolderRequest(request.token, session);
    } catch (error) {
      reportRefusal(error, request.display_name);
      return "refused";
    }
    const known = useFilesStore.getState().projects.some((project) => project.id === folder.project_id);
    if (request.source === "picker" && !known) projectCreated(folder.project_id);
    return await switchToFolder(folder);
  } finally {
    useOpenFolderFlowStore.getState().setOpening(false);
  }
}

export async function openFolderWithPicker(browse: string | null = null): Promise<OpenFolderOutcome> {
  if (useOpenFolderFlowStore.getState().opening) return "cancelled";
  let picked: PendingOpenRequest | null;
  try {
    picked = await pickOpenFolder(browse);
  } catch (error) {
    reportRefusal(error, null);
    return "refused";
  }
  if (!picked) return "cancelled";
  const outcome = await openPendingRequest(picked);
  if (outcome === "opened" || outcome === "focused") void offerQuickActionOnce();
  return outcome;
}

export async function openRecentProject(projectId: string): Promise<void> {
  const files = useFilesStore.getState();
  if (files.projectId === projectId) return;
  if (opensInNotes(files.projects, projectId, useSettingsStore.getState().notes)) {
    await files.openProject(projectId);
    return;
  }
  const name = files.projects.find((project) => project.id === projectId)?.name ?? projectId;
  if (!(await stopRunningWork(name))) return;
  await useFilesStore.getState().openProject(projectId);
}

export function drainOpenRequests(): Promise<void> {
  if (draining) {
    drainAgain = true;
    return draining;
  }
  draining = (async () => {
    try {
      await drainPending();
    } catch (error) {
      void logError("open requested folders", error);
    } finally {
      draining = null;
      releaseBootSplash();
    }
  })();
  return draining;
}

async function drainPending(): Promise<void> {
  drainAgain = false;
  const fresh = (await pendingOpenRequests()).filter((request) => !handledTokens.has(request.token));
  for (const request of fresh) handledTokens.add(request.token);
  await openInOrder(fresh);
  if (drainAgain) await drainPending();
}

const STOPS_A_BATCH: ReadonlySet<OpenFolderOutcome> = new Set(["declined", "blocked", "failed"]);

async function openInOrder(batch: readonly PendingOpenRequest[], from = 0): Promise<void> {
  const request = batch.at(from);
  if (!request) return;
  if (!STOPS_A_BATCH.has(await openPendingRequest(request))) return openInOrder(batch, from + 1);
  await Promise.all(
    batch.slice(from + 1).map((skipped) =>
      discardOpenRequest(skipped.token, session).catch((error) => {
        void logError("drop a folder request", error);
      }),
    ),
  );
}

function startOpenSession(): Promise<void> {
  sessionStart ??= beginOpenSession().then(
    (started) => {
      session = started;
    },
    (error) => {
      sessionStart = null;
      void logError("start taking folder requests", error);
    },
  );
  return sessionStart;
}

export async function startOpenRequestIntake(): Promise<() => void> {
  await startOpenSession();
  const stops = await Promise.all([
    listenHere(OPEN_REQUEST_EVENT, () => void drainOpenRequests()),
    listenHere(OPEN_FOLDER_MENU_EVENT, () => {
      if (!useTourStore.getState().activeTourId) void openFolderWithPicker();
    }),
    listenHere(OPEN_FOLDER_NEW_WINDOW_MENU_EVENT, () => {
      if (!useTourStore.getState().activeTourId) void openFolderInNewWindow();
    }),
    listenHere<unknown>(OPEN_RECENT_MENU_EVENT, (event) => {
      if (typeof event.payload === "string") void openRecentProject(event.payload);
    }),
  ]);
  void runWindowLaunch().then(() => drainOpenRequests());
  return () => {
    for (const stop of stops) stop();
  };
}

export function startRecentProjectsMenuSync(enabled = usesNativeDockMenu()): () => void {
  if (!enabled) return () => {};
  let sent = "";
  const sync = (projects: readonly ProjectInfo[]) => {
    const recent = [...libraryProjects(projects, useSettingsStore.getState().notes)]
      .sort((left, right) => right.updated_at - left.updated_at)
      .slice(0, RECENT_MENU_LIMIT)
      .map(({ id, name }) => ({ id, name }));
    const key = JSON.stringify(recent);
    if (key === sent) return;
    sent = key;
    void setRecentProjects(recent).catch((error) => {
      void logError("update the Open Recent menu", error);
    });
  };
  sync(useFilesStore.getState().projects);
  const stopProjects = useFilesStore.subscribe((state, previous) => {
    if (state.projects !== previous.projects) sync(state.projects);
  });
  const stopNotes = useSettingsStore.subscribe((state, previous) => {
    if (state.notes !== previous.notes) sync(useFilesStore.getState().projects);
  });
  return () => {
    stopProjects();
    stopNotes();
  };
}

async function clearRunningWork(
  request: PendingOpenRequest,
): Promise<"clear" | "declined" | "refused"> {
  if (!runningWork()) return "clear";
  let preview: OpenRequestPreview;
  try {
    preview = await prepareOpenRequest(request.token, session);
  } catch (error) {
    reportRefusal(error, request.display_name);
    return "refused";
  }
  const shown = useFilesStore.getState().projectId;
  if (preview.project_id !== null && preview.project_id === shown) return "clear";
  if (await stopRunningWork(preview.display_name)) return "clear";
  void discardOpenRequest(request.token, session).catch((error) => {
    void logError("decline a folder request", error);
  });
  return "declined";
}

async function switchToFolder(folder: OpenedFolder): Promise<OpenFolderOutcome> {
  const target = folder.project_id;
  if (useFilesStore.getState().projectId === target) {
    presentFolder(folder);
    return "focused";
  }
  await useFilesStore.getState().openProject(target);
  void useFilesStore
    .getState()
    .refreshProjects()
    .catch((error) => void logError("refresh projects after opening a folder", error));
  const files = useFilesStore.getState();
  if (files.projectId === target && !files.saveBlocked) {
    presentFolder(folder);
    return "opened";
  }
  if (files.saveBlocked?.targetProjectId === target) {
    presentOnceOpen(folder, files.saveBlocked);
    return "blocked";
  }
  return "failed";
}

function presentOnceOpen(folder: OpenedFolder, blocked: SaveBlockedState): void {
  const stop = onSaveBlockedSettled((settled, left) => {
    stop();
    if (settled !== blocked || !left) return;
    if (useFilesStore.getState().projectId === folder.project_id) {
      presentFolder(folder);
    }
  });
}

function presentFolder(folder: OpenedFolder): void {
  useOpenFolderStore.getState().present(folder);
  if (!folder.file) return;
  if (folder.line == null) {
    void useFilesStore.getState().openFile(folder.file);
    return;
  }
  const place = { path: folder.file, line: folder.line };
  void openProjectLocation(folder.column == null ? place : { ...place, column: folder.column });
}

function projectRuns(projectId: string) {
  return activeChatRuns().filter((run) => isWorkspaceScope(run.scope) || run.projectId === projectId);
}

function runningWork(): RunningWork | null {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return null;
  const compile = useCompileStore.getState().status === "compiling";
  const assistant = projectRuns(projectId).length > 0;
  return compile || assistant ? { compile, assistant } : null;
}

async function stopRunningWork(name: string): Promise<boolean> {
  const work = runningWork();
  if (!work) return true;
  const stop = await useOpenFolderFlowStore
    .getState()
    .ask({ name, project: useFilesStore.getState().projectName, ...work });
  if (!stop) return false;
  if (work.compile) await useCompileStore.getState().stopCompile();
  const projectId = useFilesStore.getState().projectId;
  if (work.assistant && projectId) for (const run of projectRuns(projectId)) run.controller.abort();
  return true;
}

function permissionHint(): string {
  if (isMac) return i18n.t(($) => $.shell.openFolder.permissionHint.mac);
  if (isWindows) return i18n.t(($) => $.shell.openFolder.permissionHint.windows);
  return i18n.t(($) => $.shell.openFolder.permissionHint.linux);
}

function reportRefusal(error: unknown, requested: string | null): void {
  void logError("open folder", error);
  const app = decodeAppError(error);
  const message = describeError(error);
  const hint = app?.code === PERMISSION_DENIED ? permissionHint() : null;
  const browse = app?.params.browse ?? null;
  const name = app?.code === TOO_BROAD ? null : requested;
  const title = name ? i18n.t(($) => $.shell.openFolder.refusedTitle, { name }) : null;
  if (!useFilesStore.getState().projectId && useHomeViewStore.getState().page === "library") {
    useOpenFolderFlowStore.getState().refuse({ title, message, hint, browse });
    return;
  }
  const reason = hint
    ? i18n.t(($) => $.shell.openFolder.reasonWithHint, { reason: message, hint })
    : message;
  toast.errorUnique(
    `open-folder:${app?.code ?? "failed"}`,
    name ? i18n.t(($) => $.shell.openFolder.refused, { name, reason }) : reason,
    browse
      ? {
          label: i18n.t(($) => $.shell.openFolder.chooseSubfolder),
          onClick: () => void openFolderWithPicker(browse),
        }
      : undefined,
    hint !== null,
  );
}
