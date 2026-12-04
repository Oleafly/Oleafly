import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import {
  DEFAULT_LOCALE,
  isLocalePreference,
  isSupportedLocale,
  LOCALE_INFO,
  resolvePreference,
  SUPPORTED_LOCALES,
  type LocalePreference,
  type SupportedLocale,
} from "@oleafly/i18n-contract";
import {
  englishResources,
  LAZY_NAMESPACES,
  loadEnglishCatalog,
  loadLocaleCatalog,
  loadLocaleResources,
  NAMESPACES,
  type Catalog,
} from "./resources";
import { createEmitter } from "@/lib/emitter";
import { setKeyNames } from "@/lib/keyboard";

export const LOCALE_STORAGE_KEY = "oleafly.locale";
export const LOCALE_CHANGED_EVENT = "i18n:locale-changed";

export type MissingKeyMode = "throw" | "warn" | "log";

export const i18n = createInstance();
i18n.use(initReactI18next);

let current: SupportedLocale = DEFAULT_LOCALE;
i18n.on("languageChanged", (language: string) => {
  if (isSupportedLocale(language)) current = language;
  applyKeyNames();
});
let target: SupportedLocale = DEFAULT_LOCALE;
const requestedNamespaces = new Set<string>();
const localeApplied = createEmitter<[locale: SupportedLocale]>();
const warned = new Set<string>();

export function currentLocale(): SupportedLocale {
  return current;
}

export const onLocaleApplied = localeApplied.subscribe;

export function readCachedPreference(): LocalePreference {
  try {
    const raw = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocalePreference(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

export function cachePreference(preference: LocalePreference): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, preference);
  } catch {
    return;
  }
}

function applyKeyNames(): void {
  setKeyNames({
    ctrl: i18n.t(($) => $.shell.keys.ctrl),
    shift: i18n.t(($) => $.shell.keys.shift),
    alt: i18n.t(($) => $.shell.keys.alt),
    win: i18n.t(($) => $.shell.keys.win),
    super: i18n.t(($) => $.shell.keys.super),
    enter: i18n.t(($) => $.shell.keys.enter),
    escape: i18n.t(($) => $.shell.keys.escape),
    space: i18n.t(($) => $.shell.keys.space),
    tab: i18n.t(($) => $.shell.keys.tab),
    backspace: i18n.t(($) => $.shell.keys.backspace),
    delete: i18n.t(($) => $.shell.keys.delete),
    insert: i18n.t(($) => $.shell.keys.insert),
    home: i18n.t(($) => $.shell.keys.home),
    end: i18n.t(($) => $.shell.keys.end),
    pageUp: i18n.t(($) => $.shell.keys.pageUp),
    pageDown: i18n.t(($) => $.shell.keys.pageDown),
    click: i18n.t(($) => $.shell.keys.click),
  });
}

function setDocumentLocale(locale: SupportedLocale): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document.documentElement.dir = LOCALE_INFO[locale].dir;
}

function missingKeyHandler(mode: MissingKeyMode) {
  return (languages: readonly string[], namespace: string, key: string) => {
    const id = `${namespace}:${key}`;
    if (mode === "throw") throw new Error(`missing translation ${id} for ${languages.join(",")}`);
    if (warned.has(id)) return;
    warned.add(id);
    if (mode === "warn") console.warn(`[i18n] missing translation ${id}`);
  };
}

export interface InitializeOptions {
  preference: LocalePreference;
  systemLocale: () => Promise<string | null>;
  missingKeyMode: MissingKeyMode;
}

function initOptions(
  locale: SupportedLocale,
  resources: Record<string, Record<string, Catalog>>,
  mode: MissingKeyMode,
) {
  return {
    lng: locale,
    fallbackLng: "en",
    supportedLngs: [...SUPPORTED_LOCALES],
    load: "currentOnly" as const,
    ns: [...NAMESPACES],
    defaultNS: "common",
    resources,
    enableSelector: "strict" as const,
    interpolation: { escapeValue: false },
    returnNull: false,
    returnEmptyString: false,
    saveMissing: true,
    missingKeyHandler: missingKeyHandler(mode),
  };
}

export async function initializeI18n(options: InitializeOptions): Promise<SupportedLocale> {
  const systemTag = options.preference === "system" ? await options.systemLocale() : null;
  const locale = resolvePreference(options.preference, systemTag);
  target = locale;
  const resources: Record<string, Record<string, Catalog>> = { en: englishResources };
  if (locale !== "en") resources[locale] = await loadLocaleResources(locale);
  await i18n.init(initOptions(locale, resources, options.missingKeyMode));
  current = locale;
  setDocumentLocale(locale);
  return locale;
}

const buildMode = (import.meta as { env?: { MODE?: string } }).env?.MODE;

if (buildMode === "test" || buildMode === undefined) {
  void i18n.init(initOptions(DEFAULT_LOCALE, { en: englishResources }, "throw"));
  setDocumentLocale(DEFAULT_LOCALE);
}

function translatedCatalog(locale: SupportedLocale, namespace: string): Promise<Catalog | null> | null {
  return locale === "en" || i18n.hasResourceBundle(locale, namespace) ? null : loadLocaleCatalog(locale, namespace);
}

function addCatalog(locale: SupportedLocale, namespace: string, catalog: Catalog | null): void {
  if (catalog) i18n.addResourceBundle(locale, namespace, catalog, true, true);
}

export async function applyLocale(locale: SupportedLocale): Promise<void> {
  target = locale;
  if (!i18n.hasResourceBundle(locale, "common")) {
    const resources = await loadLocaleResources(locale);
    for (const [namespace, catalog] of Object.entries(resources)) {
      i18n.addResourceBundle(locale, namespace, catalog, true, true);
    }
  }
  await Promise.all(
    [...requestedNamespaces].map(async (namespace) =>
      addCatalog(locale, namespace, await translatedCatalog(locale, namespace)),
    ),
  );
  await i18n.changeLanguage(locale);
  current = locale;
  setDocumentLocale(locale);
  localeApplied.emit(locale);
}

export async function loadNamespace(namespace: string): Promise<void> {
  if (!LAZY_NAMESPACES.includes(namespace)) return;
  requestedNamespaces.add(namespace);
  const locale = target;
  const [english, translated] = await Promise.all([
    i18n.hasResourceBundle("en", namespace) ? null : loadEnglishCatalog(namespace),
    translatedCatalog(locale, namespace),
  ]);
  addCatalog(locale, namespace, translated);
  addCatalog("en", namespace, english);
}
