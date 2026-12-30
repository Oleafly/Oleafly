import type { AppConfig } from "@oleafly/backend-port";
import { useLivePagesStore } from "@/features/live-pages/store";
import { countUse, trackEvent } from "@/lib/app-usage";
import { getSnapshotConfig } from "@/lib/initial-state";
import { getStoredPreference } from "@/lib/theme";
import { TOOL_DEFINITIONS } from "@/lib/tool-catalog";
import { viewKind } from "@/lib/wysiwyg-mode";
import { diffKey, useDiffStore } from "@/store/diff";
import { useHomeViewStore, type HomePage } from "@/store/home-view";
import { useInlineEditStore } from "@/store/inlineEdit";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { usePlanModeStore } from "@/store/plan-mode";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import { useVisualModeStore } from "@/store/visual-mode";
import { useZenStore } from "@/store/zen";
import { useZoteroConnectorStore } from "@/store/zotero-connector";

type SettingsState = ReturnType<typeof useSettingsStore.getState>;

const EXPERIMENTAL_FLAGS: readonly [keyof SettingsState, string][] = [
  ["aiCompletion", "ai_completion"],
  ["latexTools", "tools"],
  ["livePages", "live_pages"],
  ["notes", "notes"],
  ["overleafLive", "remote_live"],
  ["pdfReview", "pdf_review"],
];

const FEATURE_FLAGS: readonly [keyof SettingsState, string][] = [
  ["vim", "vim"],
  ["spellcheck", "spellcheck"],
  ["harper", "harper"],
  ["languageTool", "languagetool"],
  ["offline", "offline"],
  ["scrollSync", "scroll_sync"],
  ["editorGhostCompletion", "ghost_completion"],
  ["snippetsAuto", "snippets_auto"],
  ["editorMathPreview", "math_preview"],
  ["editorStickyScroll", "sticky_scroll"],
  ["editorKeepVisualMode", "keep_visual_mode"],
  ["visualMarkdown", "visual_markdown"],
  ["latexFormatOnSave", "format_on_save.latex"],
  ["typstFormatOnSave", "format_on_save.typst"],
  ["typstInlayHints", "typst_inlay_hints"],
  ["typstLint", "typst_lint"],
  ["pdfBookSpreads", "pdf_book_spreads"],
  ["pdfSyncByDefault", "pdf_sync_default"],
  ["chatFloating", "chat_floating"],
];

const ENUM_SETTINGS: readonly [keyof SettingsState, string, string][] = [
  ["defaultLatexEngine", "cfg.latex_engine", "latex_engine"],
  ["editorKeymap", "cfg.keymap", "keymap"],
  ["pdfDarkMode", "cfg.pdf_dark", "pdf_dark"],
  ["pdfViewer", "cfg.ext_pdf_viewer", "pdf_viewer"],
  ["previewOpensOn", "cfg.preview_opens_on", "preview_opens_on"],
];

const MODAL_FLAGS: readonly [keyof SettingsState, string][] = [
  ["paletteOpen", "editor.palette"],
  ["searchOpen", "editor.search_in_project"],
  ["wordCountOpen", "editor.word_count"],
  ["versioningOpen", "editor.history"],
  ["hotkeysOpen", "editor.hotkeys"],
  ["settingsOpen", "editor.settings"],
  ["newProjectOpen", "editor.new_project"],
  ["assistantOpen", "editor.assistant_open"],
  ["terminalOpen", "integ.terminal.toggle"],
];

const HOME_PAGES: readonly HomePage[] = [
  "tools",
  "converter",
  "reference",
  "pdf-import",
  "equation",
  "bibtex",
  "table",
  "lab-search",
  "literature-search",
  "deadlines",
  "diagram-composer",
  "notes",
  "stats",
  "generators",
  "symbols",
];

const STATIC_CATALOG: readonly string[] = [
  "editor.mode.visual",
  "editor.mode.code",
  "editor.md_layout.split",
  "editor.md_layout.stacked",
  "editor.view.editor",
  "editor.view.split",
  "editor.view.pdf",
  "editor.preview.live",
  "editor.zen",
  "editor.diff.working",
  "editor.diff.staged",
  "editor.diff.disk",
  "editor.inline_ai.open",
  "editor.snippet.insert",
  "editor.synctex.forward",
  "editor.synctex.inverse",
  "editor.writing_fix",
  "editor.palette",
  "editor.search_in_project",
  "editor.word_count",
  "editor.history",
  "editor.hotkeys",
  "editor.settings",
  "editor.new_project",
  "editor.assistant_open",
  "exp.ai_completion",
  "exp.tools",
  "exp.live_pages",
  "exp.notes",
  "exp.remote_live",
  "exp.pdf_review",
  "exp.research_tasks",
  "exp.cua_driver",
  "workspace.create",
  "workspace.switch",
  "folder.create",
  "folder.open",
  "ai.completion.request",
  "ai.completion.shown",
  "ai.completion.accept",
  "ai.inline_edit.run",
  "ai.inline_edit.accept",
  "ai.inline_edit.reject",
  "ai.pdf_review",
  "ai.ocr.latex",
  "ai.ocr.typst",
  "ai.plan_mode",
  "ai.ask_compile_error",
  "ai.ask_preflight",
  "tool.diagram.tikz",
  "tool.diagram.mermaid",
  "tool.diagram.cetz",
  "doc.export.pdf",
  "doc.export.docx",
  "doc.export.html",
  "doc.export.md",
  "doc.export.typst",
  "doc.export.zip",
  "doc.export.png",
  "doc.export.equation",
  "doc.export.typst-pdf",
  "doc.export.typst-png",
  "doc.export.typst-svg",
  "doc.export.typst-html",
  "doc.import.archive",
  "doc.import.word",
  "doc.import.markdown",
  "doc.import.html",
  "doc.import.typst",
  "doc.import.pdf",
  "doc.import.arxiv",
  "doc.import.forge",
  "doc.import.git",
  "doc.present",
  "doc.present.presenter",
  "doc.pdf.review",
  "doc.cite.insert",
  "doc.cite.zotero",
  "doc.migrate.typst",
  "doc.template.generate",
  "integ.zotero.connect",
  "integ.terminal.toggle",
  "onboarding.tour.start",
  "onboarding.tour.complete",
  "cfg.checkpoints",
  "cfg.git_auto_init",
  "cfg.mcp_server",
  "cfg.mcp_client",
  "cfg.ai_configured",
  "cfg.ai_custom_provider",
  "cfg.ai_pdf_capture",
  "cfg.github_connected",
  "cfg.research_background",
];

let installed = false;
let unsubscribers: (() => void)[] = [];

export function extraUsageCatalog(): string[] {
  return [
    ...STATIC_CATALOG,
    ...FEATURE_FLAGS.map(([, name]) => `cfg.${name}`),
    ...HOME_PAGES.map((page) => `tool.page.${page}`),
    ...TOOL_DEFINITIONS.map((tool) => `tool.${tool.id}`),
  ];
}

function hasAiProvider(config: AppConfig | null): boolean {
  if (!config) return false;
  if (config.ai_api_key?.trim()) return true;
  return Object.values(config.ai_keys ?? {}).some((value) => typeof value === "string" && value.trim().length > 0);
}

function recordLaunchSnapshot(settings: SettingsState, config: AppConfig | null): void {
  for (const [field, name] of EXPERIMENTAL_FLAGS) {
    if (settings[field] === true) countUse(`exp.${name}`);
  }
  for (const [field, name] of FEATURE_FLAGS) {
    if (settings[field] === true) countUse(`cfg.${name}`);
  }
  const theme = getStoredPreference();
  countUse(`cfg.theme.${theme}`);
  countUse(`cfg.layout.${settings.defaultView}`);
  countUse(`cfg.latex_engine.${settings.defaultLatexEngine}`);
  countUse(`cfg.keymap.${settings.editorKeymap}`);
  countUse(`cfg.pdf_dark.${settings.pdfDarkMode}`);
  countUse(`cfg.preview_opens_on.${settings.previewOpensOn}`);
  if (settings.pdfViewer && settings.pdfViewer !== "none") {
    countUse(`cfg.ext_pdf_viewer.${settings.pdfViewer}`);
  }
  const aiConfigured = hasAiProvider(config);
  if (config) {
    if (config.research_tasks_enabled) countUse("exp.research_tasks");
    if (config.cua_driver?.enabled) countUse("exp.cua_driver");
    if (config.checkpoints_enabled) countUse("cfg.checkpoints");
    if (config.git_auto_init) countUse("cfg.git_auto_init");
    if (config.mcp_enabled) countUse("cfg.mcp_server");
    if ((config.mcp_servers ?? []).some((server) => server.enabled)) countUse("cfg.mcp_client");
    if (aiConfigured) countUse("cfg.ai_configured");
    if ((config.ai_custom_providers ?? []).length > 0) countUse("cfg.ai_custom_provider");
    if (config.ai_pdf_capture) countUse("cfg.ai_pdf_capture");
    if (config.github_connected) countUse("cfg.github_connected");
    if (config.research_background_enabled) countUse("cfg.research_background");
  }
  trackEvent("app.config", "config", {
    props: {
      theme,
      layout: settings.defaultView,
      latex_engine: settings.defaultLatexEngine,
      keymap: settings.editorKeymap,
      ai_completion: settings.aiCompletion,
      tools: settings.latexTools,
      live_pages: settings.livePages,
      notes: settings.notes,
      pdf_sync_default: settings.pdfSyncByDefault,
      vim: settings.vim,
      spellcheck: settings.spellcheck,
      harper: settings.harper,
      offline: settings.offline,
      ai_configured: aiConfigured,
    },
  });
}

function subscribeSettings(): () => void {
  return useSettingsStore.subscribe((next, prev) => {
    for (const [field, name] of EXPERIMENTAL_FLAGS) {
      if (next[field] !== prev[field]) {
        const on = next[field] === true;
        if (on) countUse(`exp.${name}`);
        trackEvent("setting.toggle", "config", { props: { key: `exp.${name}`, on } });
      }
    }
    for (const [field, name] of FEATURE_FLAGS) {
      if (next[field] !== prev[field]) {
        const on = next[field] === true;
        if (on) countUse(`cfg.${name}`);
        trackEvent("setting.toggle", "config", { props: { key: name, on } });
      }
    }
    for (const [field, prefix, name] of ENUM_SETTINGS) {
      if (next[field] !== prev[field]) {
        const value = String(next[field] ?? "");
        if (value && (field !== "pdfViewer" || value !== "none")) countUse(`${prefix}.${value}`);
        if (value) trackEvent("setting.change", "config", { props: { key: name, value } });
      }
    }
    if (next.viewMode !== prev.viewMode) {
      countUse(`editor.view.${next.viewMode}`);
      trackEvent("editor.view", "editor", { props: { mode: next.viewMode } });
    }
    for (const [field, key] of MODAL_FLAGS) {
      if (!prev[field] && next[field]) countUse(key);
    }
  });
}

function subscribeVisualMode(): () => void {
  return useVisualModeStore.subscribe((next, prev) => {
    if (next.projectId !== prev.projectId) return;
    if (next.markdownSplitLayout !== prev.markdownSplitLayout) {
      countUse(`editor.md_layout.${next.markdownSplitLayout}`);
      trackEvent("editor.md_layout", "editor", { props: { layout: next.markdownSplitLayout } });
    }
    if (next.files !== prev.files) {
      for (const [compositeKey, mode] of Object.entries(next.files)) {
        const before = prev.files[compositeKey];
        if (before === mode) continue;
        const path = compositeKey.includes("\n") ? compositeKey.slice(compositeKey.indexOf("\n") + 1) : compositeKey;
        const kind = viewKind(path);
        countUse(`editor.mode.${mode}`);
        if (before !== undefined) {
          trackEvent("editor.mode", "editor", { props: { mode, kind } });
        }
      }
    }
  });
}

function subscribeZen(): () => void {
  return useZenStore.subscribe((next, prev) => {
    if (!prev.active && next.active) {
      countUse("editor.zen");
      trackEvent("editor.zen", "editor", { props: { fullscreen: next.fullscreen !== "none" } });
    }
  });
}

function subscribeInlineEdit(): () => void {
  return useInlineEditStore.subscribe((next, prev) => {
    if (!prev.session && next.session) countUse("editor.inline_ai.open");
    if (prev.session?.phase !== "streaming" && next.session?.phase === "streaming") {
      countUse("ai.inline_edit.run");
      trackEvent("ai.inline_edit", "ai", { props: { action: "run" } });
    }
  });
}

function subscribeHomeView(): () => void {
  return useHomeViewStore.subscribe((next, prev) => {
    const pageChanged = next.page !== prev.page;
    const converterChanged = next.page === "converter" && next.activeConverter && next.activeConverter !== prev.activeConverter;
    const referenceChanged = next.page === "reference" && next.activeReferenceTool && next.activeReferenceTool !== prev.activeReferenceTool;
    if (next.page === "library" || (!pageChanged && !converterChanged && !referenceChanged)) return;
    countUse(`tool.page.${next.page}`);
    if (next.page === "converter" && next.activeConverter) {
      countUse(`tool.${next.activeConverter}`);
      trackEvent("tool.open", "tool", { props: { page: next.page, tool: next.activeConverter } });
      return;
    }
    if (next.page === "reference" && next.activeReferenceTool) {
      countUse(`tool.${next.activeReferenceTool}`);
      trackEvent("tool.open", "tool", { props: { page: next.page, tool: next.activeReferenceTool } });
      return;
    }
    trackEvent("tool.open", "tool", { props: { page: next.page } });
  });
}

function subscribeDiff(): () => void {
  return useDiffStore.subscribe((next, prev) => {
    if (!next.activeKey || next.activeKey === prev.activeKey) return;
    const opened = next.diffs.find((entry) => diffKey(entry) === next.activeKey);
    if (!opened) return;
    countUse(`editor.diff.${opened.side}`);
    trackEvent("editor.diff", "editor", { props: { side: opened.side, mode: next.mode } });
  });
}

function subscribePlanMode(): () => void {
  return usePlanModeStore.subscribe((next, prev) => {
    for (const [projectId, enabled] of Object.entries(next.enabledByProject)) {
      if (enabled && prev.enabledByProject[projectId] === false) {
        countUse("ai.plan_mode");
        trackEvent("ai.plan_mode", "ai", { props: { on: true } });
      }
    }
  });
}

function subscribeTours(): () => void {
  return useTourStore.subscribe((next, prev) => {
    if (next.activeTourId && next.activeTourId !== prev.activeTourId) {
      countUse("onboarding.tour.start");
      trackEvent("onboarding.tour", "fpti", { props: { tour: next.activeTourId, step: "start" } });
    }
    for (const [id, entry] of Object.entries(next.tours)) {
      if (entry.status === "completed" && prev.tours[id as keyof typeof prev.tours]?.status !== "completed") {
        countUse("onboarding.tour.complete");
        trackEvent("onboarding.tour", "fpti", { ok: true, props: { tour: id, step: "complete" } });
      }
    }
  });
}

function subscribeZotero(): () => void {
  return useZoteroConnectorStore.subscribe((next, prev) => {
    if (!prev.connected && next.connected) {
      countUse("integ.zotero.connect");
      trackEvent("integ.zotero", "sync", { props: { action: "connect" } });
    }
  });
}

function subscribeLivePages(): () => void {
  return useLivePagesStore.subscribe((next, prev) => {
    const activated =
      next.shown &&
      next.engine !== null &&
      (!prev.shown || next.engine !== prev.engine || next.projectId !== prev.projectId);
    if (!activated || !next.engine) return;
    const compiler = next.engine === "latex" ? "texyon" : "tinymist";
    countUse("editor.preview.live");
    trackEvent("live.pages", "live", {
      props: { engine: next.engine, compiler },
    });
  });
}

function subscribeLibraryLayout(): () => void {
  const seen = new Set<string>();
  const unseen = <T extends { id: string }>(items: readonly T[]): T[] => {
    const added = items.filter(({ id }) => !seen.has(id));
    for (const { id } of added) seen.add(id);
    return added;
  };
  const { layout } = useLibraryLayoutStore.getState();
  unseen(layout.workspaces);
  unseen(layout.folders);
  return useLibraryLayoutStore.subscribe((next, prev) => {
    if (next.layout !== prev.layout) {
      const [workspace] = unseen(next.layout.workspaces);
      const [folder] = unseen(next.layout.folders);
      const changedHere = next.layout.revision === prev.layout.revision;
      if (changedHere && workspace) {
        countUse("workspace.create");
        trackEvent("workspace.create", "workspace", {
          props: { total: next.layout.workspaces.length },
        });
      }
      if (changedHere && folder) {
        countUse("folder.create");
        trackEvent("folder.create", "workspace", {
          props: { nested: folder.parent !== null, total: next.layout.folders.length },
        });
      }
    }
    if (next.place.workspace !== prev.place.workspace && prev.layout.revision > 0) {
      countUse("workspace.switch");
      trackEvent("workspace.switch", "workspace");
    }
    if (next.place.folder !== prev.place.folder && next.place.folder !== null) {
      countUse("folder.open");
      trackEvent("folder.open", "workspace");
    }
  });
}

export function installAppUsageObservers(): void {
  if (installed) return;
  installed = true;
  try {
    recordLaunchSnapshot(useSettingsStore.getState(), getSnapshotConfig());
    unsubscribers = [
      subscribeSettings(),
      subscribeVisualMode(),
      subscribeZen(),
      subscribeInlineEdit(),
      subscribeHomeView(),
      subscribeDiff(),
      subscribePlanMode(),
      subscribeTours(),
      subscribeZotero(),
      subscribeLivePages(),
      subscribeLibraryLayout(),
    ];
  } catch {}
}

export function resetAppUsageObserversForTests(): void {
  for (const unsub of unsubscribers) unsub();
  unsubscribers = [];
  installed = false;
}
