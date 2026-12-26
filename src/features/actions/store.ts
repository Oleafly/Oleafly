import { create } from "zustand";
import type { Action, ActionProblem, ActionRecord } from "@oleafly/actions";
import { isRecord } from "@/lib/is-record";
import { readJson, writeJson } from "@/lib/local-storage";
import { logError } from "@/lib/log";
import { followStorage } from "@/lib/storage-sync";

/** Actions a project shares, in its own folder. */
export const PROJECT_FILE = "oleafly-actions.json";
export const STATE_FILE = "_state.json";
export const APPROVALS_FILE = "_approvals.json";
export const MY_FILE = "my-actions.json";
export const PROJECT_GROUP = "project:";
const USES_KEY = "oleafly.actions.uses";

export interface ActionState {
  /** Groups that show nowhere. Packs by id, your own groups by name. */
  offGroups: string[];
  /** Pack actions the user removed. */
  offActions: string[];
  /** Asks before every run instead of only when commands are new or changed. */
  askAlways: boolean;
}

export interface ActionFile {
  name: string;
  modifiedMs: number;
  text: string | null;
  actions: Action[];
  problems: ActionProblem[];
  /** The text could not be used, so nothing may write over it. */
  broken: boolean;
}

export interface ActionStore {
  status: "idle" | "loading" | "ready";
  records: readonly ActionRecord[];
  byId: ReadonlyMap<string, ActionRecord>;
  files: readonly ActionFile[];
  state: ActionState;
  /** What the user agreed to run, by approval key. */
  approvals: Readonly<Record<string, string>>;
  projectId: string | null;
  projectFile: ActionFile | null;
  useCounts: Readonly<Record<string, number>>;
}

export const EMPTY_STATE: ActionState = { offGroups: [], offActions: [], askAlways: false };

function readUses(): Record<string, number> {
  return readJson(USES_KEY, {}, (value) =>
    isRecord(value)
      ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => Number.isInteger(entry[1]) && (entry[1] as number) > 0))
      : {},
  );
}

export const useActionStore = create<ActionStore>(() => ({
  status: "idle",
  records: [],
  byId: new Map(),
  files: [],
  state: EMPTY_STATE,
  approvals: {},
  projectId: null,
  projectFile: null,
  useCounts: readUses(),
}));

followStorage([USES_KEY], () => useActionStore.setState({ useCounts: readUses() }));

const engine = () => import("./store-engine");
let loading: Promise<void> | null = null;

export function loadActions(): Promise<void> {
  if (useActionStore.getState().status === "idle") useActionStore.setState({ status: "loading" });
  loading ??= engine()
    .then((module) => module.load())
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function actionsReady(): Promise<void> {
  return useActionStore.getState().status === "ready" ? Promise.resolve() : loadActions();
}

/** Loads in the background, for places that only show what is there. */
export function startLoadingActions(): void {
  loadActions().catch((error: unknown) => void logError("load actions", error));
}

/** A shared action travels with its project, so it can only run actions that travel with it. Yours can only run yours. */
export const sameHome = (id: string, shared: boolean): boolean => id.startsWith(PROJECT_GROUP) === shared;

/** What a group's switch turns off. */
export const groupKey = (record: Pick<ActionRecord, "group" | "source">): string => (record.source === "project" ? PROJECT_GROUP : record.group);

export const findAction = (id: string): ActionRecord | undefined => useActionStore.getState().byId.get(id);

export function recordActionUse(id: string): void {
  const useCounts = { ...useActionStore.getState().useCounts, [id]: (useActionStore.getState().useCounts[id] ?? 0) + 1 };
  writeJson(USES_KEY, useCounts);
  useActionStore.setState({ useCounts });
}

export interface SaveOptions {
  target?: "mine" | "project";
  /** The user had the commands in front of them, so they need no second look. */
  seen?: boolean;
}

export const saveAction = (action: Action, options: SaveOptions = {}): Promise<void> => engine().then((module) => module.saveAction(action, options));
export const saveActions = (actions: readonly Action[]): Promise<void> => engine().then((module) => module.saveActions(actions));
export const deleteAction = (id: string): Promise<void> => engine().then((module) => module.deleteAction(id));
export const restoreAction = (id: string): Promise<void> => engine().then((module) => module.restoreAction(id));
export const setGroupEnabled = (group: string, enabled: boolean): Promise<void> => engine().then((module) => module.setGroupEnabled(group, enabled));
export const setAskAlways = (askAlways: boolean): Promise<void> => engine().then((module) => module.setAskAlways(askAlways));
/** `agreed` is the fingerprint of the commands the user saw, which the file may no longer hold. */
export const approveAction = (id: string, agreed: string): Promise<void> => engine().then((module) => module.approveAction(id, agreed));

export interface ActionFileText {
  name: string;
  text: string;
}

/** Files for a settings export. What the user agreed to run stays on this computer. */
export function actionSettingsFiles(): ActionFileText[] {
  const { files } = useActionStore.getState();
  return files.flatMap((file) => (file.text === null || file.name === APPROVALS_FILE ? [] : [{ name: file.name, text: file.text }]));
}

export const importActionSettingsFiles = (files: readonly ActionFileText[]): Promise<void> => engine().then((module) => module.importActionSettingsFiles(files));
