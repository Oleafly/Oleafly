import type { ActionRecord } from "@oleafly/actions";
import { appModalCoordinator } from "@/components/ui/use-modal-accessibility";
import { logError } from "@/lib/log";
import { projectCovered } from "@/lib/project-covered";
import { terminalOwnsKey } from "@/lib/terminal-shortcut-guard";
import { useFilesStore } from "@/store/files";
import { matchesShortcut, type ShortcutBinding, useShortcutStore } from "@/store/shortcuts";
import { useTourStore } from "@/store/tours";
import { toggleActionsMenu, useActionsMenu } from "./ActionsButton";
import { appKeyOwner, bindingOf } from "./key-bindings";
import { fitsLanguage, projectLanguage } from "./language";
import { groupKey, useActionStore } from "./store";

let bound: { source: readonly ActionRecord[]; keys: { binding: ShortcutBinding; record: ActionRecord }[] } = { source: [], keys: [] };

function boundKeys() {
  const { records } = useActionStore.getState();
  if (bound.source !== records) {
    bound = {
      source: records,
      keys: records.flatMap((record) => {
        const binding = record.keys ? bindingOf(record.keys) : null;
        return binding ? [{ binding, record }] : [];
      }),
    };
  }
  return bound.keys;
}

/** The action these keys start here. Yours win over a pack's when both fit. */
export function actionForKey(event: KeyboardEvent): ActionRecord | null {
  // Keys that the app got later, or that someone wrote into a file, stay with the app. Never both.
  const matching = boundKeys().filter(({ binding }) => matchesShortcut(event, binding) && appKeyOwner(binding) === null);
  if (matching.length === 0) return null;
  const { offGroups } = useActionStore.getState().state;
  const language = projectLanguage();
  const usable = matching.map(({ record }) => record).filter((record) => !offGroups.includes(groupKey(record)) && fitsLanguage(record, language));
  return usable.find((record) => record.source === "mine") ?? usable[0] ?? null;
}

/** The command palette and other searches are on the modal stack without `aria-modal`. */
const dialogOpen = () => appModalCoordinator.size() > 0 || document.querySelector('[aria-modal="true"]') !== null;

const withRunner = (work: (runner: typeof import("./runner")) => unknown) =>
  void import("./runner").then(work).catch((error: unknown) => void logError("run an action from its keys", error));

function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || useTourStore.getState().activeTourId || !useFilesStore.getState().projectId || projectCovered()) return;
  if (terminalOwnsKey(event)) return;
  const { openActions, runLastAction } = useShortcutStore.getState().bindings;
  const take = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  if (matchesShortcut(event, openActions)) {
    if (dialogOpen() && !useActionsMenu.getState().open) return;
    take();
    if (!event.repeat) toggleActionsMenu();
    return;
  }
  const again = matchesShortcut(event, runLastAction);
  const record = again ? null : actionForKey(event);
  if ((!again && !record) || dialogOpen()) return;
  take();
  if (event.repeat) return;
  if (record) withRunner((runner) => runner.runAction(record));
  else withRunner((runner) => runner.runLastAgain());
}

/** Listens before the editor does, so a key you gave an action does what you chose. */
export function listenForActionKeys(): () => void {
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
