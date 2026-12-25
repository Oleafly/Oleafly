import type { SlashCommand } from "@oleafly/editor";
import { logError } from "@/lib/log";
import { fitsLanguage, projectLanguage } from "./language";
import { groupKey, useActionStore } from "./store";

/** Actions with a word of their own in the editor's slash menu. */
export function slashActions(): SlashCommand[] {
  const { records, state } = useActionStore.getState();
  const language = projectLanguage();
  return records
    .filter((record) => record.slash && record.source !== "project" && !state.offGroups.includes(groupKey(record)) && fitsLanguage(record, language))
    .map((record) => ({
      word: record.slash,
      name: record.name,
      run: () =>
        void import("./runner")
          .then((runner) => runner.runAction(record))
          .catch((error: unknown) => void logError("run an action from the slash menu", error)),
    }));
}
