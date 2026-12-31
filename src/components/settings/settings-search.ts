import { SHORTCUT_DEFINITIONS } from "@/store/shortcuts";

export const SETTINGS_SEARCH_SECTIONS = [
  "general",
  "appearance",
  "dictionary",
  "snippets",
  "data",
  "ai",
  "research",
  "engine",
  "downloads",
  "integrations",
  "collaboration",
  "shortcuts",
  "experimentation",
  "logs",
  "developer",
  "help",
] as const;

export type SettingsSearchSection = (typeof SETTINGS_SEARCH_SECTIONS)[number];

export type CatalogPath = readonly [namespace: string, ...keys: string[]];

const keywords = (section: SettingsSearchSection): CatalogPath => [
  "shell",
  "settings",
  "search",
  "keywords",
  section,
];

export const SETTINGS_SEARCH_SOURCES: Readonly<Record<SettingsSearchSection, readonly CatalogPath[]>> = {
  general: [
    ["shell", "settings", "general"],
    ["shell", "settings", "tours"],
    ["settings", "language"],
    ["settings", "systemIntegration"],
    ["settings", "shellCommand"],
    ["shell", "pdfViewer"],
    ["settingsFile"],
    keywords("general"),
  ],
  appearance: [["settings", "appearance"], ["notes", "appearance", "notes"], keywords("appearance")],
  dictionary: [["settings", "downloads", "dictionaries"], ["settings", "proofreading"], keywords("dictionary")],
  snippets: [["settings", "snippets"], ["automation", "settings"], ["shell", "actions"], keywords("snippets")],
  data: [["shell", "settings", "data"], ["settings", "checkpoints"], keywords("data")],
  ai: [
    ["settings", "ai"],
    ["settings", "integrations", "desktopApps"],
    ["settings", "mcp", "servers"],
    ["settings", "mcp", "registry"],
    ["settings", "mcp", "import"],
    keywords("ai"),
  ],
  research: [
    ["researchTools", "tasks", "settings"],
    ["researchTools", "compute"],
    ["settings", "research", "background"],
    keywords("research"),
  ],
  engine: [["settings", "engine"], keywords("engine")],
  downloads: [["settings", "downloads"], keywords("downloads")],
  integrations: [
    ["settings", "integrations", "actions"],
    ["settings", "integrations", "alphaxiv"],
    ["settings", "integrations", "overleaf"],
    ["settings", "integrations", "cookies"],
    ["settings", "integrations", "signIns"],
    ["settings", "integrations", "zotero"],
    ["settings", "gitHosting"],
    ["settings", "github"],
    ["settings", "citations"],
    ["settings", "webSearch"],
    ["settings", "mcp", "section"],
    keywords("integrations"),
  ],
  collaboration: [keywords("collaboration")],
  shortcuts: [["settings", "shortcuts"], keywords("shortcuts")],
  experimentation: [["shell", "settings", "experimentation"], keywords("experimentation")],
  logs: [["settings", "logs"], keywords("logs")],
  developer: [["core", "developer"]],
  help: [["shell", "settings", "help"], ["settings", "cite"], keywords("help")],
};

export const SETTINGS_SEARCH_EXCLUDED: readonly CatalogPath[] = [
  ["settings", "reset"],
  ["researchTools", "compute", "form", "errors"],
  ["settings", "research", "mcpServers"],
  ["researchTools", "compute", "brief"],
  ["shell", "settings", "nav"],
  ["shell", "settings", "close"],
  ["shell", "settings", "footer"],
  ["shell", "settings", "sectionsNav"],
  ["shell", "settings", "title"],
  ["shell", "settings", "search"],
];

const NOTES_SHORTCUT_ROWS = SHORTCUT_DEFINITIONS.filter(({ scope }) => scope === "notes").map(({ id }) => `shortcuts.actions.${id}`);

export const SETTINGS_SEARCH_TABS: Readonly<Record<string, string>> = {
  language: "general",
  "settings.general": "general",
  settingsFile: "general",
  shellCommand: "system",
  pdfViewer: "system",
  systemIntegration: "system",
  "appearance.customTheme": "app",
  "appearance.preview": "pdf",
  "appearance.zen": "files",
  "integrations.cookies": "overleaf",
  "integrations.signIns": "overleaf",
  "integrations.desktopApps": "desktop-apps",
  webSearch: "web-search",
  "shortcuts.actions": "application",
  ...Object.fromEntries(NOTES_SHORTCUT_ROWS.map((path) => [path, "notes"])),
  "shortcuts.profiles": "application",
  "shortcuts.editorKeys": "editor",
  "shortcuts.quickCapture": "notes",
  "downloads.fontPacks": "fonts",
  "downloads.typstFonts": "fonts",
  "mcp.servers": "mcp",
  "mcp.section": "oleafly-mcp",
  "engine.defaultEngine": "latex",
  "engine.choices": "latex",
  "engine.compiling": "latex",
  "engine.distributions": "latex",
  "engine.packages": "latex",
  "engine.tagging": "latex",
  "engine.notebook": "quarto",
  github: "git-hosting",
  gitHosting: "git-hosting",
  "ai.agents": "agents",
  "ai.approvals": "providers",
  "ai.budget": "providers",
  "ai.limits": "instructions",
  "ai.models": "providers",
  "settings.data.storage": "local",
  "settings.data.recycleBin": "local",
  "settings.data.danger": "local",
  checkpoints: "local",
};

export type SettingsSearchPlatform = "macos" | "windows" | "linux";

export type SettingsSearchFeature = "notes";

const FEATURE_ROWS: Readonly<Record<string, SettingsSearchFeature>> = {
  "appearance.notes": "notes",
  "appearance.tabs.notes": "notes",
  "shortcuts.quickCapture": "notes",
  ...Object.fromEntries(NOTES_SHORTCUT_ROWS.map((path) => [path, "notes"])),
};

const PLATFORM_ROWS: Readonly<Record<string, SettingsSearchPlatform>> = {
  "systemIntegration.quickAction": "macos",
  "systemIntegration.explorerMenu": "windows",
  "systemIntegration.dolphin": "linux",
  "systemIntegration.nemo": "linux",
  "systemIntegration.nautilus": "linux",
  "systemIntegration.folderOpenWith": "linux",
  "appearance.terminal.optionIsMeta": "macos",
  "integrations.desktopApps.permissions": "macos",
  "integrations.desktopApps.gnome": "linux",
};

const FLOW_PATHS: ReadonlySet<string> = new Set([
  "mcp.import",
  "mcp.registry",
  "shortcuts.vscode",
  "gitHosting.add",
  "integrations.desktopApps.apps.dialog",
]);

const SKIPPED_KEY_WORDS = new Set(["aria", "error", "errors", "failed", "toast", "confirm"]);
const KEPT_PATHS: ReadonlySet<string> = new Set(["appearance.terminal.confirmClose"]);
const NOT_A_ROW_KEY_WORDS = new Set(["dialog", "device", "empty"]);
const ROW_LABEL_KEYS = ["label", "title", "heading", "name"] as const;
const MAX_ROWS_PER_SECTION = 3;

const UNSPACED_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

export type SettingsSearchMatch = "title" | "row" | "keyword" | "text";

const MATCH_RANK: Readonly<Record<SettingsSearchMatch, number>> = { title: 0, row: 1, keyword: 2, text: 3 };

export interface SettingsSearchRowHit {
  label: string;
  path: readonly string[];
}

export interface SettingsSearchRow extends SettingsSearchRowHit {
  labelText: string;
  text: string;
}

export interface SettingsSearchEntry {
  text: string;
  keywords: string;
  rows: SettingsSearchRow[];
}

export type SettingsSearchIndex = ReadonlyMap<SettingsSearchSection, SettingsSearchEntry>;

export type CatalogLookup = (path: CatalogPath) => unknown;

export interface SettingsSearchHit<Id extends string = string> {
  id: Id;
  rows: SettingsSearchRowHit[];
  match?: SettingsSearchMatch;
}

export function normalizeSearchText(value: string, locale?: string): string {
  let lowered: string;
  try {
    lowered = value.toLocaleLowerCase(locale);
  } catch {
    lowered = value.toLowerCase();
  }
  return lowered.normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s+/g, " ").trim();
}

export function cleanCatalogText(value: string): string {
  let text = value.replace(/\{\{[^{}]*\}\}/g, " ");
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<\/?[A-Za-z][\w-]*\s*\/?>/g, "");
  } while (text !== previous);
  return text.replace(/\s+/g, " ").trim();
}

function keyHasWord(key: string, words: ReadonlySet<string>): boolean {
  return key
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[\s_]+/)
    .some((word) => words.has(word));
}

function isSkipped(path: readonly string[]): boolean {
  return !KEPT_PATHS.has(path.join(".")) && keyHasWord(path.at(-1) ?? "", SKIPPED_KEY_WORDS);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTransient(node: Record<string, unknown>, path: readonly string[]): boolean {
  const key = path.at(-1) ?? "";
  return (
    keyHasWord(key, NOT_A_ROW_KEY_WORDS) ||
    typeof node.confirm === "string" ||
    FLOW_PATHS.has(path.join("."))
  );
}

function onOtherPlatform(path: readonly string[], platform: SettingsSearchPlatform): boolean {
  const only = PLATFORM_ROWS[path.join(".")];
  return only !== undefined && only !== platform;
}

function featureOff(path: readonly string[], features: ReadonlySet<SettingsSearchFeature>): boolean {
  const feature = FEATURE_ROWS[path.join(".")];
  return feature !== undefined && !features.has(feature);
}

function rowLabel(node: Record<string, unknown>): string | null {
  for (const key of ROW_LABEL_KEYS) {
    const value = node[key];
    if (typeof value === "string" && !value.includes("{{")) {
      const label = cleanCatalogText(value);
      if (label) return label;
    }
  }
  return null;
}

interface IndexContext {
  locale: string;
  platform: SettingsSearchPlatform;
  features: ReadonlySet<SettingsSearchFeature>;
}

function unavailable(path: readonly string[], context: Omit<IndexContext, "locale">): boolean {
  return onOtherPlatform(path, context.platform) || featureOff(path, context.features);
}

function collectText(
  node: unknown,
  path: readonly string[],
  out: string[],
  context: Omit<IndexContext, "locale">,
): void {
  if (isSkipped(path) || unavailable(path, context)) return;
  if (typeof node === "string") {
    const text = cleanCatalogText(node);
    if (text) out.push(text);
    return;
  }
  if (!isRecord(node)) return;
  for (const [childKey, child] of Object.entries(node)) {
    collectText(child, [...path, childKey], out, context);
  }
}

function collectRows(
  node: unknown,
  path: readonly string[],
  rows: SettingsSearchRow[],
  context: IndexContext,
): void {
  const { locale } = context;
  if (
    !isRecord(node) ||
    isSkipped(path) ||
    unavailable(path, context) ||
    isTransient(node, path)
  ) {
    return;
  }
  const label = rowLabel(node);
  if (label) {
    const parts: string[] = [];
    collectText(node, path, parts, context);
    rows.push({
      label,
      path,
      labelText: normalizeSearchText(label, locale),
      text: normalizeSearchText(parts.join("\n"), locale),
    });
  }
  for (const [childKey, child] of Object.entries(node)) {
    collectRows(child, [...path, childKey], rows, context);
  }
}

export function buildSettingsIndex(
  lookup: CatalogLookup,
  locale: string,
  platform: SettingsSearchPlatform,
  features: ReadonlySet<SettingsSearchFeature> = new Set(),
): SettingsSearchIndex {
  const index = new Map<SettingsSearchSection, SettingsSearchEntry>();
  const context = { locale, platform, features };
  for (const section of SETTINGS_SEARCH_SECTIONS) {
    const parts: string[] = [];
    const rows: SettingsSearchRow[] = [];
    for (const path of SETTINGS_SEARCH_SOURCES[section]) {
      const node = lookup(path);
      const keys = path.length > 1 ? path.slice(1) : path;
      collectText(node, keys, parts, context);
      collectRows(node, keys, rows, context);
    }
    const sectionKeywords = lookup(keywords(section));
    index.set(section, {
      text: normalizeSearchText(parts.join("\n"), locale),
      keywords: typeof sectionKeywords === "string" ? normalizeSearchText(sectionKeywords, locale) : "",
      rows,
    });
  }
  return index;
}

export function settingsTabFor(path: readonly string[]): string | null {
  for (let length = path.length; length > 0; length -= 1) {
    const tab = SETTINGS_SEARCH_TABS[path.slice(0, length).join(".")];
    if (tab !== undefined) return tab;
  }
  return null;
}

export function searchTerms(query: string, locale?: string): string[] {
  return normalizeSearchText(query, locale).split(" ").filter(Boolean);
}

function characterBefore(text: string, index: number): string {
  const code = text.codePointAt(index - 1) ?? 0;
  const pair = code >= 0xdc00 && code <= 0xdfff && index >= 2;
  return text.slice(pair ? index - 2 : index - 1, index);
}

function startsWord(text: string, term: string): boolean {
  const unspacedTerm = UNSPACED_SCRIPT.test(String.fromCodePoint(term.codePointAt(0) ?? 0));
  for (let at = text.indexOf(term); at !== -1; at = text.indexOf(term, at + 1)) {
    if (at === 0 || unspacedTerm) return true;
    const before = characterBefore(text, at);
    if (!WORD_CHARACTER.test(before) || UNSPACED_SCRIPT.test(before)) return true;
  }
  return false;
}

function matchesAll(text: string, terms: readonly string[]): boolean {
  return terms.every((term) => startsWord(text, term));
}

function matchingRows(
  entry: SettingsSearchEntry,
  terms: readonly string[],
): { rows: SettingsSearchRowHit[]; byLabel: boolean } {
  const byLabel: SettingsSearchRowHit[] = [];
  const byText: SettingsSearchRowHit[] = [];
  const seen = new Set<string>();
  for (const { label, path, labelText, text } of entry.rows) {
    if (seen.has(label)) continue;
    if (matchesAll(labelText, terms)) {
      seen.add(label);
      byLabel.push({ label, path });
    } else if (matchesAll(text, terms)) {
      seen.add(label);
      byText.push({ label, path });
    }
  }
  return { rows: [...byLabel, ...byText].slice(0, MAX_ROWS_PER_SECTION), byLabel: byLabel.length > 0 };
}

export function searchSettings<Id extends string>(
  index: SettingsSearchIndex,
  sections: readonly { id: Id; label: string }[],
  query: string,
  locale?: string,
): SettingsSearchHit<Id>[] {
  const terms = searchTerms(query, locale);
  if (terms.length === 0) return sections.map(({ id }) => ({ id, rows: [] }));
  const hits: SettingsSearchHit<Id>[] = [];
  for (const { id, label } of sections) {
    const entry = index.get(id as SettingsSearchSection);
    const title = normalizeSearchText(label, locale);
    if (matchesAll(title, terms)) {
      hits.push({ id, rows: [], match: "title" });
      continue;
    }
    if (!entry || !matchesAll(`${title}\n${entry.text}`, terms)) continue;
    const { rows, byLabel } = matchingRows(entry, terms);
    let match: SettingsSearchMatch = "text";
    if (byLabel) match = "row";
    else if (matchesAll(`${title}\n${entry.keywords}`, terms)) match = "keyword";
    hits.push({ id, rows, match });
  }
  return hits;
}

export function bestSettingsHit<Id extends string>(
  hits: readonly SettingsSearchHit<Id>[],
  current?: Id,
): Id | null {
  const rank = (hit: SettingsSearchHit<Id>) => MATCH_RANK[hit.match ?? "text"];
  let best: SettingsSearchHit<Id> | null = null;
  for (const hit of hits) {
    if (!best || rank(hit) < rank(best)) best = hit;
  }
  if (!best) return null;
  const open = hits.find((hit) => hit.id === current);
  return open && rank(open) === rank(best) ? open.id : best.id;
}

export function matchSettingsSections<Id extends string>(
  index: SettingsSearchIndex,
  sections: readonly { id: Id; label: string }[],
  query: string,
  locale?: string,
): Id[] {
  return searchSettings(index, sections, query, locale).map((hit) => hit.id);
}
