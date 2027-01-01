import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useIndexStore } from "@/store/project-index";
import { latexMainLanguage } from "@/features/latex-document-settings";
import { sourceLanguageForPath } from "@/lib/document-engine";
import { effectiveDictionaryLocale } from "./dictionary-catalog";
import { latexDictionaryLocale } from "./latex-language";
import { spellcheckComment } from "./magic-language";

function sourceText(path: string | null): string | null {
  if (!path) return null;
  return useFilesStore.getState().files[path]?.content ?? useIndexStore.getState().texts[path] ?? null;
}

// The editor asks for its proofreading key on every edit. Reuse the parsed
// preamble while the author is typing in the body.
let previousPreamble = "";
let previousLanguage: string | null = null;

function preambleLanguage(text: string | null): string | null {
  if (!text || !/\\(?:usepackage|RequirePackage|setdefaultlanguage|setmainlanguage)\b/u.test(text)) return null;
  const end = /^[ \t]*\\begin\s*\{document\}/mu.exec(text);
  const preamble = end ? text.slice(0, end.index) : text;
  if (preamble !== previousPreamble) {
    previousLanguage = latexMainLanguage(preamble);
    previousPreamble = preamble;
  }
  return previousLanguage;
}

export function documentDictionaryLocale(preferred = ""): string | null {
  const { activePath, mainDoc } = useFilesStore.getState();
  const active = sourceText(activePath);
  const main = mainDoc === activePath ? null : sourceText(mainDoc);
  const comment = spellcheckComment(active) ?? spellcheckComment(main);
  if (comment || sourceLanguageForPath(activePath) !== "latex") return comment;
  const language = preambleLanguage(active) ?? preambleLanguage(main);
  return language ? latexDictionaryLocale(language, preferred) : null;
}

export function currentDictionaryLocale(): string {
  const preferred = effectiveDictionaryLocale({
    project: useFilesStore.getState().projectDictionaryLocale,
    global: useSettingsStore.getState().dictionaryLocale,
  });
  return documentDictionaryLocale(preferred) ?? preferred;
}
