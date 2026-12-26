import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useIndexStore } from "@/store/project-index";
import { effectiveDictionaryLocale } from "./dictionary-catalog";
import { spellcheckComment } from "./magic-language";

function sourceText(path: string | null): string | null {
  if (!path) return null;
  return useFilesStore.getState().files[path]?.content ?? useIndexStore.getState().texts[path] ?? null;
}

export function documentDictionaryLocale(): string | null {
  const { activePath, mainDoc } = useFilesStore.getState();
  return spellcheckComment(sourceText(activePath)) ?? (mainDoc === activePath ? null : spellcheckComment(sourceText(mainDoc)));
}

export function currentDictionaryLocale(): string {
  const named = documentDictionaryLocale();
  if (named) return named;
  return effectiveDictionaryLocale({
    project: useFilesStore.getState().projectDictionaryLocale,
    global: useSettingsStore.getState().dictionaryLocale,
  });
}
