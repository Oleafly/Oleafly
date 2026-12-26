import {
  type Action,
  actionForFile,
  type ActionProblem,
  type ActionRecord,
  actionRecords,
  fingerprint,
  flatAction,
  needsApproval,
  parseAction,
  parseActionFile,
  serializeActionFile,
  writtenAction,
} from "@oleafly/actions";
import { i18n, loadNamespace, onLocaleApplied } from "@/i18n";
import { isRecord } from "@/lib/is-record";
import { logError } from "@/lib/log";
import { readFileContent } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { type ActionFileEntry, listActionFiles, writeActionFile } from "./ipc";
import { packActions } from "./packs";
import {
  type ActionFile,
  type ActionFileText,
  type ActionState,
  type ActionStore,
  APPROVALS_FILE,
  EMPTY_STATE,
  MY_FILE,
  PROJECT_FILE,
  PROJECT_GROUP,
  type SaveOptions,
  STATE_FILE,
  useActionStore,
} from "./store";
import { currentSystem } from "./system";

const store = () => useActionStore.getState();
const own = (file: ActionFile) => file.name !== STATE_FILE && file.name !== APPROVALS_FILE;

let watching = false;
let writing: Promise<unknown> = Promise.resolve();

function names(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((entry): entry is string => typeof entry === "string"))] : [];
}

function readState(text: string | null | undefined): ActionState | null {
  if (typeof text !== "string") return null;
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) return null;
    return { offGroups: names(value.offGroups), offActions: names(value.offActions), askAlways: value.askAlways === true };
  } catch {
    return null;
  }
}

/** Anything unreadable counts as not agreed to, so the user is asked again. */
function readApprovals(text: string | null | undefined): Record<string, string> {
  if (typeof text !== "string") return {};
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

const breaksFile = (problem: ActionProblem) => problem.code === "json" || problem.code === "not-actions";

function parsed(name: string, text: string, modifiedMs: number): ActionFile {
  const { actions, problems } = parseActionFile(text);
  return { name, text, modifiedMs, actions, problems, broken: problems.length > 0 };
}

/** It is there and may hold anything, so nothing may write over it. */
const unreadable = (name: string, modifiedMs: number): ActionFile => ({ name, text: null, modifiedMs, actions: [], problems: [{ code: "json" }], broken: true });

function readEntry(entry: ActionFileEntry): ActionFile {
  const known = store().files.find((file) => file.name === entry.name);
  if (known && known.text === entry.text && known.modifiedMs === entry.modifiedMs) return known;
  if (entry.text === null) return unreadable(entry.name, entry.modifiedMs);
  if (entry.name === STATE_FILE || entry.name === APPROVALS_FILE) {
    return { name: entry.name, text: entry.text, modifiedMs: entry.modifiedMs, actions: [], problems: [], broken: false };
  }
  const file = parsed(entry.name, entry.text, entry.modifiedMs);
  // While someone fixes a typo in the file, the actions that worked stay.
  return file.problems.some(breaksFile) && known ? { ...file, actions: known.actions } : file;
}

function recordsOf(files: readonly ActionFile[], state: ActionState, project: ActionFile | null): ActionRecord[] {
  const seen = new Set<string>();
  const mine = files.filter(own).flatMap((file) =>
    file.actions.filter((action) => {
      if (seen.has(action.id)) return false;
      seen.add(action.id);
      return true;
    }),
  );
  const removed = new Set(state.offActions);
  return actionRecords({ packs: packActions(), mine, project: project?.actions ?? [] }).filter((record) => record.source !== "pack" || !removed.has(record.id));
}

function publish(patch: Partial<Pick<ActionStore, "files" | "state" | "approvals" | "projectFile" | "projectId">>): void {
  const { files, state, projectFile } = { ...store(), ...patch };
  const records = recordsOf(files, state, projectFile);
  useActionStore.setState({ ...patch, status: "ready", records, byId: new Map(records.map((record) => [record.id, record])) });
}

async function readProject(): Promise<Pick<ActionStore, "projectId" | "projectFile">> {
  const { projectId, tree } = useFilesStore.getState();
  if (!projectId || !tree.some((entry) => entry.path === PROJECT_FILE)) return { projectId, projectFile: null };
  const text = useFilesStore.getState().files[PROJECT_FILE]?.content ?? (await readFileContent(projectId, PROJECT_FILE).catch(() => null));
  const known = store().projectFile;
  if (known && store().projectId === projectId && known.text === text) return { projectId, projectFile: known };
  return { projectId, projectFile: text === null ? unreadable(PROJECT_FILE, 0) : parsed(PROJECT_FILE, text, 0) };
}

function sameList<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

async function refresh(): Promise<void> {
  const [entries, project] = await Promise.all([listActionFiles(), readProject()]);
  if (project.projectId !== useFilesStore.getState().projectId) return refresh();
  const files = entries.map(readEntry);
  const current = store();
  const unchanged = current.status === "ready" && sameList(files, current.files) && project.projectId === current.projectId && project.projectFile === current.projectFile;
  if (unchanged) return;
  const text = (name: string) => files.find((file) => file.name === name)?.text;
  publish({ files, state: readState(text(STATE_FILE)) ?? (current.status === "ready" ? current.state : EMPTY_STATE), approvals: readApprovals(text(APPROVALS_FILE)), ...project });
}

function watch(): void {
  if (watching) return;
  watching = true;
  window.addEventListener("focus", reload);
  // Starter actions have their names in the language of the app.
  onLocaleApplied(() => publish({}));
  useFilesStore.subscribe((state, previous) => {
    if (state.projectId !== previous.projectId) {
      reload();
      return;
    }
    if (state.tree !== previous.tree && state.tree.some((entry) => entry.path === PROJECT_FILE) !== (store().projectFile !== null)) reload();
    const file = state.files[PROJECT_FILE];
    if (file && file !== previous.files[PROJECT_FILE] && !file.dirty) reload();
  });
}

let loading: Promise<void> | null = null;
let again = false;

/** One read at a time. A request during a read starts one more after it. */
export function load(): Promise<void> {
  if (loading) {
    again = true;
    return loading;
  }
  loading = (async () => {
    await loadNamespace("automation");
    watch();
    do {
      again = false;
      await refresh();
    } while (again);
  })().finally(() => {
    loading = null;
  });
  return loading;
}

function reload(): void {
  load().catch((error: unknown) => void logError("read actions", error));
}

/** Changes run one after another, each on what is on disk by then. */
function queued<T>(change: () => Promise<T>): Promise<T> {
  const run = writing.then(async () => {
    await load();
    return change();
  });
  writing = run.catch(() => undefined);
  return run;
}

async function write(name: string, text: string): Promise<void> {
  try {
    await writeActionFile(name, text);
  } finally {
    await load().catch((error: unknown) => void logError("read actions", error));
  }
}

const brokenError = (file: string) => new Error(i18n.t(($) => $.automation.problems.fileBroken, { file }));

const upsert = (list: readonly Action[], action: Action): Action[] =>
  list.some((entry) => entry.id === action.id) ? list.map((entry) => (entry.id === action.id ? action : entry)) : [...list, action];

const homeOf = (id: string): ActionFile | undefined => store().files.find((file) => own(file) && file.actions.some((action) => action.id === id));

async function writeOwn(file: ActionFile | undefined, change: (actions: readonly Action[]) => Action[]): Promise<void> {
  if (file?.broken) throw brokenError(file.name);
  await write(file?.name ?? MY_FILE, serializeActionFile(change(file?.actions ?? [])));
}

async function writeProject(change: (actions: readonly Action[]) => Action[]): Promise<void> {
  const { projectId } = useFilesStore.getState();
  const file = store().projectFile;
  if (!projectId) throw new Error(i18n.t(($) => $.core.intelligence.noProject));
  if (file?.broken) throw brokenError(PROJECT_FILE);
  await useFilesStore.getState().writeProjectFile(projectId, PROJECT_FILE, serializeActionFile(change(file?.actions ?? [])));
  await load();
}

/** The same order on every computer, whatever its language, so the file only changes where something did. */
const inOrder = (ids: readonly string[]): string[] => [...ids].sort((left, right) => left.localeCompare(right, "en"));

async function writeState(change: (state: ActionState) => ActionState): Promise<void> {
  const state = change(store().state);
  const sorted = { ...state, offGroups: inOrder(state.offGroups), offActions: inOrder(state.offActions) };
  await write(STATE_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Actions with the same id in two projects are two approvals. */
export function approvalKey(id: string): string {
  return id.startsWith(PROJECT_GROUP) ? `${PROJECT_GROUP}${useFilesStore.getState().projectId ?? ""}:${id.slice(PROJECT_GROUP.length)}` : id;
}

async function writeApproval(id: string, agreed: string): Promise<void> {
  const key = approvalKey(id);
  if (store().approvals[key] === agreed) return;
  await write(APPROVALS_FILE, `${JSON.stringify({ ...store().approvals, [key]: agreed }, null, 2)}\n`);
}

const find = (id: string) => store().byId.get(id);

/**
 * Agrees to an action someone just wrote. The editor shows only the names of
 * the actions it runs, so those count only when they were agreed to before.
 */
async function approveWritten(id: string): Promise<void> {
  const record = find(id);
  if (!record) return;
  const { steps, reuses } = flatAction(record, find);
  const unseen = [...reuses].some(([reused, action]) => {
    const flat = flatAction(action, find).steps;
    return needsApproval(flat) && store().approvals[approvalKey(reused)] !== fingerprint(flat, currentSystem());
  });
  if (!unseen) await writeApproval(id, fingerprint(steps, currentSystem()));
}

/** An action that moves to another file must not take the place of one that has its id there. */
function freeId(id: string, taken: (id: string) => boolean): string {
  if (!taken(id)) return id;
  for (let number = 2; ; number += 1) {
    const next = `${id.slice(0, 70)}-${number}`;
    if (!taken(next)) return next;
  }
}

const reusedElsewhere = (id: string): boolean => store().records.some((record) => record.source !== "project" && record.id !== id && record.steps.some((step) => step.kind === "action" && step.action === id));

export function approveAction(id: string, agreed: string): Promise<void> {
  return queued(() => writeApproval(id, agreed));
}

/** Actions that reuse this one still ask again when its commands change. */
export function saveAction(action: Action, { target = "mine", seen = false }: SaveOptions): Promise<void> {
  return queued(async () => {
    const fromProject = action.id.startsWith(PROJECT_GROUP);
    const clean = actionForFile({ ...action, source: "mine", changed: false });
    if (!parseAction(writtenAction(clean))) throw new Error(i18n.t(($) => $.automation.editor.tooLong));
    if (target === "project") {
      const id = fromProject ? clean.id : freeId(clean.id, (other) => find(PROJECT_GROUP + other) !== undefined);
      await writeProject((actions) => upsert(actions, { ...clean, id, keys: "", slash: "", pinned: false, runs: "manual", group: "" }));
      // One that your other actions run stays here for them too.
      if (!fromProject && find(clean.id)?.source === "mine" && !reusedElsewhere(clean.id)) await writeOwn(homeOf(clean.id), (actions) => actions.filter((entry) => entry.id !== clean.id));
      if (seen) await approveWritten(PROJECT_GROUP + id);
      return;
    }
    const id = fromProject ? freeId(clean.id, (other) => find(other) !== undefined) : clean.id;
    await writeOwn(homeOf(id) ?? store().files.find((file) => file.name === MY_FILE), (actions) => upsert(actions, { ...clean, id }));
    if (fromProject) await writeProject((actions) => actions.filter((entry) => entry.id !== clean.id));
    if (seen) await approveWritten(id);
  });
}

/** For imports. These ask before their first run. */
export function saveActions(actions: readonly Action[]): Promise<void> {
  return queued(() => writeOwn(store().files.find((file) => file.name === MY_FILE), (list) => actions.reduce((next, action) => upsert(next, action), [...list])));
}

export function deleteAction(id: string): Promise<void> {
  return queued(async () => {
    const record = store().byId.get(id);
    if (!record) return;
    if (record.source === "project") {
      await writeProject((actions) => actions.filter((action) => PROJECT_GROUP + action.id !== id));
      return;
    }
    const home = homeOf(id);
    if (home) await writeOwn(home, (actions) => actions.filter((action) => action.id !== id));
    if (record.source === "pack") await writeState((state) => ({ ...state, offActions: [...new Set([...state.offActions, id])] }));
  });
}

/** Brings a pack action back to how it came. */
export function restoreAction(id: string): Promise<void> {
  return queued(async () => {
    const home = homeOf(id);
    if (home) await writeOwn(home, (actions) => actions.filter((action) => action.id !== id));
    if (store().state.offActions.includes(id)) await writeState((state) => ({ ...state, offActions: state.offActions.filter((entry) => entry !== id) }));
  });
}

export function setGroupEnabled(group: string, enabled: boolean): Promise<void> {
  return queued(() =>
    writeState((state) => {
      const others = state.offGroups.filter((entry) => entry !== group);
      return { ...state, offGroups: enabled ? others : [...others, group] };
    }),
  );
}

export function setAskAlways(askAlways: boolean): Promise<void> {
  return queued(() => writeState((state) => ({ ...state, askAlways })));
}

/** Files from a settings export. The approvals file never comes from outside. */
export function importActionSettingsFiles(files: readonly ActionFileText[]): Promise<void> {
  return queued(async () => {
    for (const file of files) {
      const current = store().files.find((entry) => entry.name.toLowerCase() === file.name.toLowerCase());
      if (file.name === APPROVALS_FILE || current?.text === file.text) continue;
      await writeActionFile(current?.name ?? file.name, file.text);
    }
    await load();
  });
}
