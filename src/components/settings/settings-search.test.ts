import { describe, expect, it } from "vitest";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enAutomation from "@/i18n/locales/en/automation.json" with { type: "json" };
import enNotes from "@/i18n/locales/en/notes.json" with { type: "json" };
import enResearchTools from "@/i18n/locales/en/researchTools.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import enSettingsFile from "@/i18n/locales/en/settingsFile.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { SHORTCUT_DEFINITIONS } from "@/store/shortcuts";
import {
  bestSettingsHit,
  buildSettingsIndex,
  cleanCatalogText,
  matchSettingsSections,
  normalizeSearchText,
  searchSettings,
  SETTINGS_SEARCH_EXCLUDED,
  SETTINGS_SEARCH_SECTIONS,
  SETTINGS_SEARCH_SOURCES,
  SETTINGS_SEARCH_TABS,
  settingsTabFor,
  type CatalogPath,
  type SettingsSearchHit,
  type SettingsSearchIndex,
} from "./settings-search";

const BUNDLES: Record<string, unknown> = {
  core: enCore,
  automation: enAutomation,
  notes: enNotes,
  researchTools: enResearchTools,
  settings: enSettings,
  settingsFile: enSettingsFile,
  shell: enShell,
};

const SETTINGS_CATALOGS: ReadonlySet<string> = new Set(["core", "settings", "settingsFile", "shell"]);

function lookup(path: CatalogPath): unknown {
  const [namespace, ...keys] = path;
  let node: unknown = BUNDLES[namespace];
  for (const key of keys) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

const nav = enShell.settings.nav as Record<string, string>;
const SECTIONS = SETTINGS_SEARCH_SECTIONS.filter((id) => id !== "developer").map((id) => ({
  id,
  label: nav[id] ?? id,
}));
const index = buildSettingsIndex(lookup, "en", "linux");

function rowLabels(entries: SettingsSearchIndex, section?: string): string[] {
  return [...entries]
    .filter(([id]) => section === undefined || id === section)
    .flatMap(([, entry]) => entry.rows.map((row) => row.label));
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((key, position) => key === b[position]);
}

describe("settings search index", () => {
  it("finds a setting by its row label", () => {
    expect(matchSettingsSections(index, SECTIONS, "font size")).toEqual(["appearance"]);
    expect(matchSettingsSections(index, SECTIONS, "zotero")).toEqual(["integrations"]);
  });

  it("finds the Snippets section by its name, its switches and the words people use for it", () => {
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "snippets"))).toBe("snippets");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "fast math"))).toBe("snippets");
    expect(matchSettingsSections(index, SECTIONS, "tab expands a trigger")).toEqual(["snippets"]);
    expect(rowLabels(index, "snippets")).toContain(enSettings.snippets.switches.hint.label);
  });

  it("finds the settings file card in General by its words, not its error messages", () => {
    expect(matchSettingsSections(index, SECTIONS, "export settings")[0]).toBe("general");
    expect(matchSettingsSections(index, SECTIONS, "settings json")).toContain("general");
    expect(rowLabels(index, "general")).toContain("Application Settings");
    expect(matchSettingsSections(index, SECTIONS, "whole number steps")).toEqual([]);
  });

  it("matches the section title and every word of the query", () => {
    expect(matchSettingsSections(index, SECTIONS, "keyboard shortcuts")).toEqual(["shortcuts"]);
    expect(matchSettingsSections(index, SECTIONS, "zotero qqqzzz")).toEqual([]);
  });

  it("returns every section with no rows when the query is blank", () => {
    expect(searchSettings(index, SECTIONS, "   ")).toEqual(SECTIONS.map(({ id }) => ({ id, rows: [] })));
  });

  it("finds the background task settings in Research", () => {
    const research = searchSettings(index, SECTIONS, "sign in").find((hit) => hit.id === "research");
    expect(research?.rows.map((row) => row.path.join("."))).toContain("research.background.atLogin");
    expect(matchSettingsSections(index, SECTIONS, "background helper")).toContain("research");
  });

  it("finds the research section from settings search", () => {
    const tasks = enResearchTools.tasks.settings;
    expect(rowLabels(index, "research")).toContain(tasks.title);
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "research"))).toBe("research");
    for (const query of ["keep awake", "notifications", "keep the computer awake"]) {
      expect(matchSettingsSections(index, SECTIONS, query), query).toEqual(["research"]);
    }
    const [research] = searchSettings(index, SECTIONS, "keep the computer awake");
    expect(research).toEqual({
      id: "research",
      rows: [{ label: tasks.title, path: ["tasks", "settings"] }],
      match: "text",
    });
    expect(matchSettingsSections(index, SECTIONS, "default time budget")).toContain("research");
    expect(matchSettingsSections(index, SECTIONS, "mcp servers tasks")).toContain("research");
  });

  it("finds the Notes appearance rows only while Notes is on", () => {
    const notes = buildSettingsIndex(lookup, "en", "linux", new Set(["notes"]));
    expect(matchSettingsSections(index, SECTIONS, "callout style")).toEqual([]);
    expect(rowLabels(index, "appearance")).not.toContain(enNotes.appearance.notes.callouts.label);
    const [appearance] = searchSettings(notes, SECTIONS, "callout style");
    expect(appearance).toMatchObject({
      id: "appearance",
      rows: [{ label: enNotes.appearance.notes.callouts.label, path: ["appearance", "notes", "callouts"] }],
      match: "row",
    });
    for (const row of [
      enNotes.appearance.notes.typeface.label,
      enNotes.appearance.notes.font.label,
      enNotes.appearance.notes.fontSize.label,
      enNotes.appearance.notes.lineHeight.label,
      enNotes.appearance.notes.paragraphSpacing.label,
      enNotes.appearance.notes.headingFont.label,
      enNotes.appearance.notes.titleSize.label,
      enNotes.appearance.notes.width.label,
      enNotes.appearance.notes.wordCount.label,
      enNotes.appearance.notes.spellcheck.label,
      enNotes.appearance.notes.codeFont.label,
      enNotes.appearance.notes.codeTheme.label,
      enNotes.appearance.notes.accent.label,
    ]) {
      expect(rowLabels(notes, "appearance"), row).toContain(row);
    }
  });

  it("finds the Notes shortcuts only while Notes is on", () => {
    const notes = buildSettingsIndex(lookup, "en", "linux", new Set(["notes"]));
    const label = enSettings.shortcuts.actions.notesGraph.label;
    expect(rowLabels(index, "shortcuts")).not.toContain(label);
    expect(rowLabels(notes, "shortcuts")).toContain(label);
  });

  it("keeps the sample note in the Notes preview out of search", () => {
    const notes = buildSettingsIndex(lookup, "en", "linux", new Set(["notes"]));
    expect(matchSettingsSections(notes, SECTIONS, enNotes.notesPreview.calloutBody)).toEqual([]);
  });

  it("gives each matching row the catalog path it came from", () => {
    const [appearance] = searchSettings(index, SECTIONS, "editor font size");
    expect(appearance.id).toBe("appearance");
    expect(appearance.rows[0]).toEqual({
      label: enSettings.appearance.editor.fontSize.label,
      path: ["appearance", "editor", "fontSize"],
    });
  });

  it.each(["arabic", "persian", "kurdish", "hebrew", "right-to-left"])("finds the right-to-left font by %s", (query) => {
    const [appearance] = searchSettings(index, SECTIONS, query);
    expect(appearance.id).toBe("appearance");
    expect(appearance.rows.map((row) => row.label)).toContain(enSettings.appearance.editor.rtlFont.label);
  });

  it("ignores case, accents and markup", () => {
    expect(normalizeSearchText("  Thème   SOMBRE ")).toBe("theme sombre");
    expect(cleanCatalogText("Open <strong>{{name}}</strong> now")).toBe("Open now");
    expect(cleanCatalogText("Settings > <scr<b>ipt>Shortcuts")).toBe("Settings > Shortcuts");
  });

  it("matches words from their start, so a short query does not match every section", () => {
    const hits = searchSettings(index, SECTIONS, "ai");
    expect(bestSettingsHit(hits)).toBe("ai");
    expect(hits.length).toBeLessThan(SECTIONS.length);
    const rows = hits.flatMap((hit) => hit.rows.map((row) => row.label));
    expect(rows).not.toContain("Theme customization");
    expect(rows).not.toContain("Auto-close math");
  });

  it("opens the section whose title matches, then a row label, then other text", () => {
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "citation"))).toBe("integrations");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "keyboard"))).toBe("shortcuts");
    expect(bestSettingsHit([])).toBeNull();
  });

  it("stays on the open section when it matches as well as the best one", () => {
    const tied: SettingsSearchHit[] = [
      { id: "general", rows: [], match: "keyword" },
      { id: "dictionary", rows: [], match: "keyword" },
      { id: "downloads", rows: [], match: "text" },
    ];
    expect(bestSettingsHit(tied)).toBe("general");
    expect(bestSettingsHit(tied, "dictionary")).toBe("dictionary");
    expect(bestSettingsHit(tied, "downloads")).toBe("general");
  });

  it("still finds text inside words for scripts written without spaces", () => {
    const cjk: SettingsSearchIndex = new Map([
      ["appearance", { text: normalizeSearchText("编辑器字体大小"), keywords: "", rows: [] }],
    ]);
    const sections = [{ id: "appearance" as const, label: "外观" }];
    expect(matchSettingsSections(cjk, sections, "字体")).toEqual(["appearance"]);
    const latin: SettingsSearchIndex = new Map([
      ["appearance", { text: normalizeSearchText("Install and repair"), keywords: "", rows: [] }],
    ]);
    expect(matchSettingsSections(latin, [{ id: "appearance" as const, label: "Look" }], "ai")).toEqual([]);
  });

  it("reads a character outside the Basic Multilingual Plane before a term as one character", () => {
    const sections = [{ id: "appearance" as const, label: "Look" }];
    const entry = (text: string): SettingsSearchIndex =>
      new Map([["appearance", { text: normalizeSearchText(text), keywords: "", rows: [] }]]);
    expect(matchSettingsSections(entry("\u{1D400}ai budget"), sections, "ai")).toEqual([]);
    expect(matchSettingsSections(entry("\u{1F600}ai budget"), sections, "ai")).toEqual(["appearance"]);
    expect(matchSettingsSections(entry("\uDC00ai budget"), sections, "ai")).toEqual(["appearance"]);
    expect(matchSettingsSections(entry("\u{20000}ai budget"), sections, "ai")).toEqual(["appearance"]);
  });

  it("keeps dialog and sign-in titles out of the matching rows", () => {
    const labels = [...index.values()].flatMap((entry) => entry.rows.map((row) => row.label));
    for (const transient of [
      enSettings.proofreading.clear.title,
      enSettings.ai.providers.removeDialog.title,
      enSettings.ai.models.deleteDialog.title,
      enSettings.gitHosting.device.title,
      enSettings.gitHosting.add.title,
      enSettings.mcp.servers.remove.title,
      enSettings.mcp.servers.empty.title,
      enSettings.mcp.import.title,
      enSettings.mcp.import.duplicates.overwrite.label,
      enSettings.mcp.registry.title,
    ]) {
      expect(labels, transient).not.toContain(transient);
    }
    expect(labels).toContain(enSettings.appearance.editor.fontSize.label);
    expect(labels).toContain(enSettings.ai.agents.custom.label);
  });

  it("still finds the section from the words of a flow that is not a row", () => {
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "official mcp registry"))).toBe("ai");
  });

  it("files the assistant's MCP servers under AI and the Oleafly MCP server under Integrations", () => {
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "assistant mcp servers"))).toBe("ai");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "mcp servers"))).toBe("ai");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "oleafly mcp server"))).toBe("integrations");
    expect(rowLabels(index, "ai")).toContain(enSettings.mcp.servers.title);
    expect(rowLabels(index, "integrations")).not.toContain(enSettings.mcp.servers.title);
    expect(rowLabels(index, "integrations")).toContain(enSettings.mcp.section.title);
  });

  it("finds the CLI agent picker, performance, update and MCP rows on the CLI agents tab", () => {
    const agents = enSettings.ai.agents;
    for (const label of [
      agents.picker.title,
      agents.performance.lowerPriority.label,
      agents.updates.automatic.label,
      agents.mcpServers.label,
    ]) {
      expect(rowLabels(index, "ai")).toContain(label);
    }
    for (const query of ["keep oleafly responsive", "agent updates", "show in model picker", "claude code mcp"]) {
      expect(bestSettingsHit(searchSettings(index, SECTIONS, query)), query).toBe("ai");
    }
    expect(settingsTabFor(["ai", "agents", "updates", "automatic"])).toBe("agents");
  });

  it("files the browser sign-in copy under Integrations, with the online LaTeX account", () => {
    expect(rowLabels(index, "integrations")).toContain(enSettings.integrations.cookies.label);
    expect(rowLabels(index, "appearance")).not.toContain(enSettings.integrations.cookies.label);
    expect(settingsTabFor(["integrations", "cookies"])).toBe("overleaf");
  });

  it("files Computer Use under AI Assistant on its own tab", () => {
    expect(rowLabels(index, "ai")).toContain(enSettings.integrations.desktopApps.title);
    expect(rowLabels(index, "ai")).toContain(enSettings.integrations.desktopApps.enable.label);
    expect(rowLabels(index, "ai")).not.toContain(enSettings.integrations.desktopApps.apps.dialog.title);
    expect(rowLabels(index, "integrations")).not.toContain(enSettings.integrations.desktopApps.title);
    for (const query of ["computer use", "desktop apps", "cua"]) {
      expect(bestSettingsHit(searchSettings(index, SECTIONS, query)), query).toBe("ai");
    }
    expect(settingsTabFor(["integrations", "desktopApps", "sites"])).toBe("desktop-apps");
    const permissions = enSettings.integrations.desktopApps.permissions.heading;
    expect(rowLabels(buildSettingsIndex(lookup, "en", "macos"), "ai")).toContain(permissions);
    expect(rowLabels(buildSettingsIndex(lookup, "en", "windows"), "ai")).not.toContain(permissions);
    expect(rowLabels(buildSettingsIndex(lookup, "en", "windows"), "ai")).not.toContain(
      enSettings.integrations.desktopApps.gnome.heading,
    );
  });

  it("indexes only the file manager rows this platform shows", () => {
    const labels = enSettings.systemIntegration;
    const mac = rowLabels(buildSettingsIndex(lookup, "en", "macos"), "general");
    const windows = rowLabels(buildSettingsIndex(lookup, "en", "windows"), "general");
    const linux = rowLabels(index, "general");
    expect(mac).toContain(labels.quickAction.label);
    expect(mac).not.toContain(labels.explorerMenu.label);
    expect(mac).not.toContain(labels.dolphin.label);
    expect(windows).toContain(labels.explorerMenu.label);
    expect(windows).not.toContain(labels.quickAction.label);
    expect(windows).not.toContain(labels.nemo.label);
    expect(linux).toEqual(expect.arrayContaining([labels.dolphin.label, labels.folderOpenWith.label]));
    expect(linux).not.toContain(labels.quickAction.label);
    const macIndex = buildSettingsIndex(lookup, "en", "macos");
    expect(matchSettingsSections(macIndex, SECTIONS, "dolphin")).toEqual([]);
    expect(matchSettingsSections(index, SECTIONS, "dolphin")).toEqual(["general"]);
  });

  it("finds Shift+Enter and the shell picker in Appearance", () => {
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "shift enter"))).toBe("appearance");
    expect(rowLabels(index, "appearance")).toEqual(
      expect.arrayContaining([
        enSettings.appearance.terminal.shell.label,
        enSettings.appearance.terminal.shiftEnter.label,
        enSettings.appearance.terminal.scrollback.label,
        enSettings.appearance.terminal.confirmClose.label,
      ]),
    );
  });

  it("hides the Option-as-Meta row off macOS", () => {
    const label = enSettings.appearance.terminal.optionIsMeta.label;
    const mac = rowLabels(buildSettingsIndex(lookup, "en", "macos"), "appearance");
    const windows = rowLabels(buildSettingsIndex(lookup, "en", "windows"), "appearance");
    expect(mac).toContain(label);
    expect(windows).not.toContain(label);
    expect(rowLabels(index, "appearance")).not.toContain(label);
  });

  it("leaves error and toast text out of the index", () => {
    const failed = enShell.settings.data.storage.error;
    expect(failed).toBeTruthy();
    expect(index.get("data")?.text).not.toContain(normalizeSearchText(failed));
  });
});

describe("settings search sources", () => {
  it("points every source at a catalog subtree that exists", () => {
    for (const section of SETTINGS_SEARCH_SECTIONS) {
      for (const path of SETTINGS_SEARCH_SOURCES[section]) {
        expect(lookup(path), path.join(".")).toBeDefined();
      }
    }
  });

  it("maps or excludes every settings subtree, so moved strings are not lost", () => {
    const listed = [...Object.values(SETTINGS_SEARCH_SOURCES).flat(), ...SETTINGS_SEARCH_EXCLUDED];
    const subtrees: CatalogPath[] = [
      ...Object.keys(enSettings).map((key): CatalogPath => ["settings", key]),
      ...Object.keys(enShell.settings).map((key): CatalogPath => ["shell", "settings", key]),
    ];
    const missing = subtrees.filter((path) => !listed.some((entry) => samePrefix(entry, path)));
    expect(missing.map((path) => path.join("."))).toEqual([]);
  });

  it("maps or excludes every sibling of a subtree it splits", () => {
    const listed = [...Object.values(SETTINGS_SEARCH_SOURCES).flat(), ...SETTINGS_SEARCH_EXCLUDED];
    const covered = (path: CatalogPath) =>
      listed.some((entry) => samePrefix(entry, path) || samePrefix(path, entry));
    const missing = new Set<string>();
    for (const entry of listed) {
      if (!SETTINGS_CATALOGS.has(entry[0])) continue;
      for (let length = entry[0] === "shell" ? 3 : 2; length < entry.length; length += 1) {
        const parent = entry.slice(0, length) as unknown as CatalogPath;
        const node = lookup(parent);
        if (typeof node !== "object" || node === null) continue;
        for (const key of Object.keys(node)) {
          const child: CatalogPath = [...parent, key];
          if (!covered(child)) missing.add(child.join("."));
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it("has search keywords for every section a user can pick", () => {
    const keywords = enShell.settings.search.keywords as Record<string, string>;
    for (const { id } of SECTIONS) expect(keywords[id], id).toBeTruthy();
  });
});

describe("settings search tabs", () => {
  it("names the sub-tab of rows whose keys do not name it", () => {
    expect(settingsTabFor(["appearance", "preview", "darkMode"])).toBe("pdf");
    expect(settingsTabFor(["integrations", "cookies"])).toBe("overleaf");
    expect(settingsTabFor(["shortcuts", "editorKeys"])).toBe("editor");
    expect(settingsTabFor(["downloads", "fontPacks", "lato"])).toBe("fonts");
    expect(settingsTabFor(["mcp", "servers"])).toBe("mcp");
    expect(settingsTabFor(["mcp", "section", "port"])).toBe("oleafly-mcp");
    expect(settingsTabFor(["appearance", "editor", "fontSize"])).toBeNull();
  });

  it("opens the Notes tab for Notes shortcuts and the Application tab for the rest", () => {
    for (const { id, scope } of SHORTCUT_DEFINITIONS) {
      expect(settingsTabFor(["shortcuts", "actions", id, "label"]), id).toBe(scope === "notes" ? "notes" : "application");
    }
  });

  it("names the default tab for rows on it, so they open from another tab", () => {
    expect(settingsTabFor(["engine", "defaultEngine"])).toBe("latex");
    expect(settingsTabFor(["engine", "choices", "latexmk"])).toBe("latex");
    expect(settingsTabFor(["engine", "distributions"])).toBe("latex");
    expect(settingsTabFor(["engine", "packages"])).toBe("latex");
    expect(settingsTabFor(["engine", "tagging"])).toBe("latex");
    expect(settingsTabFor(["engine", "notebook", "languages"])).toBe("quarto");
    expect(settingsTabFor(["ai", "approvals", "file"])).toBe("providers");
    expect(settingsTabFor(["ai", "budget"])).toBe("providers");
    expect(settingsTabFor(["ai", "models"])).toBe("providers");
    expect(settingsTabFor(["settings", "data", "storage"])).toBe("local");
    expect(settingsTabFor(["settings", "data", "recycleBin"])).toBe("local");
    expect(settingsTabFor(["settings", "data", "danger"])).toBe("local");
    expect(settingsTabFor(["checkpoints", "afterCompile"])).toBe("local");
    expect(settingsTabFor(["settings", "general", "spellcheck"])).toBe("general");
    expect(settingsTabFor(["settingsFile", "view"])).toBe("general");
    expect(settingsTabFor(["shellCommand"])).toBe("system");
    expect(settingsTabFor(["pdfViewer"])).toBe("system");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "pdf viewer"))).toBe("general");
  });

  it("points every tab entry at rows the index has", () => {
    const paths = [...buildSettingsIndex(lookup, "en", "linux", new Set(["notes"])).values()].flatMap((entry) =>
      entry.rows.map((row) => row.path.join(".")),
    );
    for (const prefix of Object.keys(SETTINGS_SEARCH_TABS)) {
      expect(
        paths.some((path) => path === prefix || path.startsWith(`${prefix}.`)),
        prefix,
      ).toBe(true);
    }
  });
});

function samePrefix(entry: CatalogPath, path: CatalogPath): boolean {
  return samePath(entry.slice(0, path.length), path);
}

describe("Zen mode settings in the search", () => {
  it("finds the group by its name and its options", () => {
    for (const query of ["zen", "zen mode", "full screen", "show the pdf"]) {
      expect(matchSettingsSections(index, SECTIONS, query), query).toContain("appearance");
    }
    const [appearance] = searchSettings(index, SECTIONS, "go full screen");
    expect(appearance.id).toBe("appearance");
    expect(appearance.rows[0]).toEqual({
      label: enSettings.appearance.zen.fullScreen.label,
      path: ["appearance", "zen", "fullScreen"],
    });
  });

  it("opens the Zen rows on the Project tab", () => {
    expect(settingsTabFor(["appearance", "zen"])).toBe("files");
    expect(settingsTabFor(["appearance", "zen", "showPdf"])).toBe("files");
  });

  it("finds the Zen shortcut on the Shortcuts tab", () => {
    const [shortcuts] = searchSettings(index, SECTIONS, "toggle zen mode");
    expect(shortcuts.id === "shortcuts" || shortcuts.id === "appearance").toBe(true);
    expect(matchSettingsSections(index, SECTIONS, "toggle zen mode")).toContain("shortcuts");
    expect(settingsTabFor(["shortcuts", "actions", "toggleZenMode"])).toBe("application");
  });
});

describe("Collaboration settings in the search", () => {
  it("finds the section by the words people use for it", () => {
    for (const query of ["collaboration", "maintainers", "live editing", "security log", "lab server"]) {
      expect(matchSettingsSections(index, SECTIONS, query), query).toContain("collaboration");
    }
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "collaboration"))).toBe("collaboration");
    expect(bestSettingsHit(searchSettings(index, SECTIONS, "maintainers"))).toBe("collaboration");
  });
});
