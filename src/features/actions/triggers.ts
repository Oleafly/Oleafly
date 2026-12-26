import type { ActionRecord, ActionTrigger } from "@oleafly/actions";
import { compileHooks, compileHooksActive } from "@/lib/compile-hooks";
import { logError } from "@/lib/log";
import { savedByHand } from "@/lib/save-hooks";
import { useFilesStore } from "@/store/files";
import { fitsLanguage, projectLanguage } from "./language";
import { actionsReady, groupKey, useActionStore } from "./store";

function triggered(trigger: ActionTrigger): ActionRecord[] {
  const { records, state } = useActionStore.getState();
  if (!records.some((record) => record.runs === trigger)) return [];
  const language = projectLanguage();
  return records.filter((record) => record.runs === trigger && record.source !== "project" && !state.offGroups.includes(groupKey(record)) && fitsLanguage(record, language));
}

/** Runs them one after another. A failure shows itself and doesn't hold up the next one. */
async function runAll(trigger: ActionTrigger): Promise<void> {
  const records = triggered(trigger);
  if (records.length === 0) return;
  const { runAction } = await import("./runner");
  for (const record of records) {
    await runAction(record, { trigger }).catch((error: unknown) => void logError("run an automatic action", error));
  }
}

const inBackground = (trigger: ActionTrigger) => void runAll(trigger).catch((error: unknown) => void logError("run automatic actions", error));

/** Starts everything that can set off an action in an open project. Returns how to end it. */
export function watchTriggers(projectId: string): () => void {
  let closed = false;
  compileHooks.before = () => (triggered("beforeCompile").length > 0 ? runAll("beforeCompile") : null);
  compileHooks.after = (success) => {
    if (success && compileHooksActive()) inBackground("afterCompile");
  };
  const stopSaves = savedByHand.subscribe(() => inBackground("onSave"));
  void actionsReady()
    .then(() => {
      if (!closed && useFilesStore.getState().projectId === projectId) inBackground("onOpen");
    })
    .catch(() => {});
  return () => {
    closed = true;
    compileHooks.before = null;
    compileHooks.after = null;
    stopSaves();
    void import("./runner").then((runner) => runner.stopProjectRuns(projectId)).catch(() => {});
  };
}
