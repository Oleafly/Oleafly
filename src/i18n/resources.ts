import type { ResourceKey } from "i18next";
import { compareCodePoints, type SupportedLocale } from "@oleafly/i18n-contract";
import ai from "./locales/en/ai.json" with { type: "json" };
import catalog from "./locales/en/catalog.json" with { type: "json" };
import common from "./locales/en/common.json" with { type: "json" };
import core from "./locales/en/core.json" with { type: "json" };
import diagram from "./locales/en/diagram.json" with { type: "json" };
import editor from "./locales/en/editor.json" with { type: "json" };
import errors from "./locales/en/errors.json" with { type: "json" };
import intelligence from "./locales/en/intelligence.json" with { type: "json" };
import library from "./locales/en/library.json" with { type: "json" };
import native from "./locales/en/native.json" with { type: "json" };
import onboarding from "./locales/en/onboarding.json" with { type: "json" };
import preflight from "./locales/en/preflight.json" with { type: "json" };
import preview from "./locales/en/preview.json" with { type: "json" };
import references from "./locales/en/references.json" with { type: "json" };
import researchTools from "./locales/en/researchTools.json" with { type: "json" };
import settings from "./locales/en/settings.json" with { type: "json" };
import shell from "./locales/en/shell.json" with { type: "json" };
import symbols from "./locales/en/symbols.json" with { type: "json" };
import templates from "./locales/en/templates.json" with { type: "json" };
import usage from "./locales/en/usage.json" with { type: "json" };
import workspace from "./locales/en/workspace.json" with { type: "json" };

export type Catalog = { [key: string]: ResourceKey };

type CatalogGlob = Record<string, () => Promise<Catalog>>;

function lazyCatalogGlob(): CatalogGlob {
  try {
    return import.meta.glob<Catalog>(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
  } catch {
    return {};
  }
}

const lazyCatalogs = lazyCatalogGlob();

function namespaceOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1, -".json".length);
}

export const englishResources: Record<string, Catalog> = {
  ai,
  catalog,
  common,
  core,
  diagram,
  editor,
  errors,
  intelligence,
  library,
  native,
  onboarding,
  preflight,
  preview,
  references,
  researchTools,
  settings,
  shell,
  symbols,
  templates,
  usage,
  workspace,
};

const lazyEnglishCatalogs: Readonly<Record<string, () => Promise<Catalog>>> = {
  annotations: () => import("./locales/en/annotations.json").then((module) => module.default),
  automation: () => import("./locales/en/automation.json").then((module) => module.default),
  cloud: () => import("./locales/en/cloud.json").then((module) => module.default),
  collab: () => import("./locales/en/collab.json").then((module) => module.default),
  notes: () => import("./locales/en/notes.json").then((module) => module.default),
  settingsFile: () => import("./locales/en/settingsFile.json").then((module) => module.default),
  worklog: () => import("./locales/en/worklog.json").then((module) => module.default),
};

export const LAZY_NAMESPACES: readonly string[] = Object.keys(lazyEnglishCatalogs).sort(compareCodePoints);

export const NAMESPACES: readonly string[] = [...Object.keys(englishResources), ...LAZY_NAMESPACES].sort(
  compareCodePoints,
);

export function loadEnglishCatalog(namespace: string): Promise<Catalog> | null {
  return Object.hasOwn(lazyEnglishCatalogs, namespace) ? lazyEnglishCatalogs[namespace]() : null;
}

export async function loadLocaleResources(locale: SupportedLocale): Promise<Record<string, Catalog>> {
  if (locale === "en") return englishResources;
  const prefix = `./locales/${locale}/`;
  const entries = await Promise.all(
    Object.entries(lazyCatalogs)
      .filter(([path]) => path.startsWith(prefix) && !LAZY_NAMESPACES.includes(namespaceOf(path)))
      .map(async ([path, load]) => [namespaceOf(path), await load()] as const),
  );
  return Object.fromEntries(entries);
}

export async function loadLocaleCatalog(locale: SupportedLocale, namespace: string): Promise<Catalog | null> {
  const path = `./locales/${locale}/${namespace}.json`;
  if (locale === "en" || !LAZY_NAMESPACES.includes(namespace) || !Object.hasOwn(lazyCatalogs, path)) return null;
  return lazyCatalogs[path]();
}
