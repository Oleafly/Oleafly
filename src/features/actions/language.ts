import type { ActionLanguage, ActionRecord } from "@oleafly/actions";
import { documentFamily } from "@/lib/main-document";
import { notebookEngineId } from "@/lib/notebook-engines";
import { useFilesStore } from "@/store/files";

type Project = Pick<ReturnType<typeof useFilesStore.getState>, "engine" | "mainDoc">;

export function languageOf({ engine, mainDoc }: Project): ActionLanguage | null {
  const notebook = notebookEngineId(engine);
  if (notebook) return notebook;
  const family = documentFamily(mainDoc);
  if (family) return family;
  const format = engine.source_format;
  return format === "latex" || format === "typst" || format === "markdown" ? format : null;
}

export const useProjectLanguage = (): ActionLanguage | null => useFilesStore(languageOf);
export const projectLanguage = (): ActionLanguage | null => languageOf(useFilesStore.getState());

export const fitsLanguage = (record: Pick<ActionRecord, "languages">, language: ActionLanguage | null): boolean =>
  record.languages === "any" || (language !== null && record.languages.includes(language));
