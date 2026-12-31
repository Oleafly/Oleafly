import type { DictionaryInfo } from "@oleafly/backend-port";
import { listDictionaries } from "@/lib/tauri";
import { createEmitter } from "@/lib/emitter";

export const BUNDLED_DICTIONARY_LOCALES: ReadonlySet<string> = new Set([
  "de_DE",
  "en_AU",
  "en_GB",
  "en_US",
  "fr_FR",
]);

export const DEFAULT_DICTIONARY_LOCALE = "en_US";

export const DEFAULT_REGIONS: Readonly<Record<string, string>> = {
  bg: "bg_BG",
  br: "br_FR",
  ca: "ca_ES",
  cs: "cs_CZ",
  cy: "cy_GB",
  da: "da_DK",
  de: "de_DE",
  el: "el_GR",
  en: "en_US",
  es: "es_ES",
  et: "et_EE",
  eu: "eu_ES",
  fa: "fa_IR",
  fo: "fo_FO",
  fr: "fr_FR",
  fy: "fy_NL",
  ga: "ga_IE",
  gd: "gd_GB",
  gl: "gl_ES",
  he: "he_IL",
  hr: "hr_HR",
  hu: "hu_HU",
  hy: "hy_AM",
  is: "is_IS",
  it: "it_IT",
  ka: "ka_GE",
  ko: "ko_KR",
  lb: "lb_LU",
  lt: "lt_LT",
  lv: "lv_LV",
  mk: "mk_MK",
  mn: "mn_MN",
  nb: "nb_NO",
  ne: "ne_NP",
  nl: "nl_NL",
  nn: "nn_NO",
  no: "nb_NO",
  oc: "oc_FR",
  pl: "pl_PL",
  pt: "pt_PT",
  ro: "ro_RO",
  ru: "ru_RU",
  rw: "rw_RW",
  sk: "sk_SK",
  sl: "sl_SI",
  sr: "sr_RS",
  sv: "sv_SE",
  tk: "tk_TM",
  tr: "tr_TR",
  uk: "uk_UA",
  vi: "vi_VN",
};

const DICTIONARY_LOCALE_SHAPE = /^[a-z]{2,3}(?:_[A-Za-z]{2,4})?$/u;

export interface DictionaryLanguageGroup {
  language: string;
  entries: DictionaryInfo[];
}

export function normalizeDictionaryLocale(value: string): string {
  return value.trim().replace("-", "_");
}

export function isDictionaryLocaleId(value: string): boolean {
  return DICTIONARY_LOCALE_SHAPE.test(normalizeDictionaryLocale(value));
}

export function isBundledDictionary(locale: string): boolean {
  return BUNDLED_DICTIONARY_LOCALES.has(normalizeDictionaryLocale(locale));
}

export function isEnglishDictionaryLocale(locale: string): boolean {
  return (
    normalizeDictionaryLocale(locale).split("_")[0].toLowerCase() === "en"
  );
}

function qualifierOf(locale: string): string | null {
  const [, qualifier] = normalizeDictionaryLocale(locale).split("_");
  return qualifier ?? null;
}

function localizedLanguage(locale: string, uiLocale: string): string | null {
  const language = normalizeDictionaryLocale(locale).split("_")[0];
  try {
    return (
      new Intl.DisplayNames([uiLocale], {
        type: "language",
        fallback: "none",
      }).of(language) ?? null
    );
  } catch {
    return null;
  }
}

function localizedQualifier(locale: string, uiLocale: string): string | null {
  const qualifier = qualifierOf(locale);
  if (!qualifier) return null;
  const type = /^[A-Z]{2}$/u.test(qualifier) ? "region" : "script";
  try {
    return (
      new Intl.DisplayNames([uiLocale], { type, fallback: "none" }).of(
        qualifier,
      ) ?? null
    );
  } catch {
    return null;
  }
}

export function dictionaryLanguageName(
  entry: Pick<DictionaryInfo, "id" | "language">,
  uiLocale: string,
): string {
  return localizedLanguage(entry.id, uiLocale) ?? entry.language;
}

export function dictionaryLabel(
  entry: Pick<DictionaryInfo, "id" | "language" | "region">,
  uiLocale: string,
): string {
  const language = dictionaryLanguageName(entry, uiLocale);
  const qualifier = localizedQualifier(entry.id, uiLocale) ?? entry.region;
  return qualifier ? `${language} (${qualifier})` : language;
}

export function groupDictionariesByLanguage(
  entries: readonly DictionaryInfo[],
  uiLocale: string,
): DictionaryLanguageGroup[] {
  const groups = new Map<string, DictionaryInfo[]>();
  for (const entry of entries) {
    const language = dictionaryLanguageName(entry, uiLocale);
    const bucket = groups.get(language);
    if (bucket) bucket.push(entry);
    else groups.set(language, [entry]);
  }
  const collator = new Intl.Collator(uiLocale);
  return [...groups.entries()]
    .map(([language, bucket]) => ({
      language,
      entries: [...bucket].sort((left, right) =>
        collator.compare(
          dictionaryLabel(left, uiLocale),
          dictionaryLabel(right, uiLocale),
        ),
      ),
    }))
    .sort((left, right) => collator.compare(left.language, right.language));
}

export function matchesDictionaryQuery(
  entry: Pick<DictionaryInfo, "id" | "language" | "region">,
  uiLocale: string,
  query: string,
): boolean {
  const fold = (value: string) => value.toLocaleLowerCase(uiLocale)
    .normalize("NFD").replace(/\p{M}/gu, "").replaceAll("-", "_");
  const needle = fold(query.trim());
  if (!needle) return true;
  const haystack = [
    entry.id,
    entry.language,
    entry.region ?? "",
    dictionaryLabel(entry, uiLocale),
    dictionaryLabel(entry, entry.id.replace("_", "-")),
  ].join(" ");
  return fold(haystack).includes(needle);
}

let catalogPromise: Promise<DictionaryInfo[]> | null = null;

export function loadDictionaryCatalog(): Promise<DictionaryInfo[]> {
  catalogPromise ??= (async () => {
    const entries = await listDictionaries();
    return Array.isArray(entries) ? entries : [];
  })().catch((error) => {
    catalogPromise = null;
    throw error;
  });
  return catalogPromise;
}

const catalogRefreshed = createEmitter<[entries: DictionaryInfo[]]>();

export const subscribeDictionaryCatalog = catalogRefreshed.subscribe;

export async function refreshDictionaryCatalog(): Promise<DictionaryInfo[]> {
  catalogPromise = null;
  const entries = await loadDictionaryCatalog();
  catalogRefreshed.emit(entries);
  return entries;
}

export function effectiveDictionaryLocale(input: {
  project?: string | null;
  global?: string | null;
}): string {
  for (const candidate of [input.project, input.global]) {
    if (!candidate) continue;
    const normalized = normalizeDictionaryLocale(candidate);
    if (isDictionaryLocaleId(normalized)) return normalized;
  }
  return DEFAULT_DICTIONARY_LOCALE;
}
