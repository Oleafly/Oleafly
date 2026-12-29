import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const countUse = vi.fn();
const trackEvent = vi.fn();
let snapshotConfig: Record<string, unknown> | null = null;

vi.mock("@/lib/app-usage", () => ({
  countUse: (...args: unknown[]) => countUse(...args),
  trackEvent: (...args: unknown[]) => trackEvent(...args),
}));

vi.mock("@/lib/initial-state", () => ({
  getSnapshotConfig: () => snapshotConfig,
}));

vi.mock("@/lib/theme", () => ({
  getStoredPreference: () => "dark",
}));

import { extraUsageCatalog, installAppUsageObservers, resetAppUsageObserversForTests } from "./app-usage-observers";
import { LIVE_PAGES_OFF, useLivePagesStore } from "@/features/live-pages/store";
import { EMPTY_LAYOUT } from "@/lib/library-layout";
import { useDiffStore } from "@/store/diff";
import { useHomeViewStore } from "@/store/home-view";
import { useInlineEditStore } from "@/store/inlineEdit";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { usePlanModeStore } from "@/store/plan-mode";
import { useSettingsStore } from "@/store/settings";
import { useVisualModeStore } from "@/store/visual-mode";
import { useZenStore } from "@/store/zen";
import { useZoteroConnectorStore } from "@/store/zotero-connector";

beforeEach(() => {
  resetAppUsageObserversForTests();
  countUse.mockClear();
  trackEvent.mockClear();
  snapshotConfig = {
    ai_api_key: "sk-test",
    ai_keys: {},
    ai_custom_providers: [],
    ai_pdf_capture: true,
    checkpoints_enabled: true,
    git_auto_init: false,
    github_connected: false,
    mcp_enabled: true,
    mcp_servers: [{ name: "s1", enabled: true }],
    research_tasks_enabled: true,
    cua_driver: { enabled: false, apps: [], sites: [] },
  };
  useSettingsStore.setState({
    aiCompletion: false,
    latexTools: false,
    livePages: false,
    notes: false,
    overleafLive: false,
    pdfReview: false,
    pdfSyncByDefault: false,
    previewOpensOn: "pdf",
    vim: false,
    spellcheck: true,
    harper: true,
    languageTool: false,
    offline: false,
    defaultView: "editor-only",
    defaultLatexEngine: "tectonic",
    editorKeymap: "default",
    pdfDarkMode: "off",
    pdfViewer: "none",
    viewMode: "split",
    paletteOpen: false,
  });
  useVisualModeStore.setState({ projectId: "p1", kinds: {}, files: {}, markdownSplitLayout: "split" });
  useZenStore.getState().end();
  useInlineEditStore.getState().reset();
  useHomeViewStore.setState({ page: "library", activeConverter: null, activeReferenceTool: null });
  useDiffStore.setState({ diffs: [], activeKey: null, mode: "unified" });
  usePlanModeStore.setState({ enabledByProject: {}, loaded: {} });
  useZoteroConnectorStore.setState({ connected: false });
  useLivePagesStore.setState(LIVE_PAGES_OFF);
  useLibraryLayoutStore.setState({
    layout: EMPTY_LAYOUT,
    place: { workspace: "main", folder: null },
  });
});

afterEach(() => {
  resetAppUsageObserversForTests();
});

describe("extraUsageCatalog", () => {
  it("includes visual mode, experimental flags, and all gallery tools", () => {
    const keys = extraUsageCatalog();
    expect(keys).toContain("editor.mode.visual");
    expect(keys).toContain("editor.mode.code");
    expect(keys).toContain("exp.ai_completion");
    expect(keys).toContain("ai.completion.accept");
    expect(keys).toContain("tool.pdf-to-latex");
    expect(keys).toContain("tool.page.notes");
    expect(keys).toContain("doc.export.pdf");
  });
});

describe("installAppUsageObservers", () => {
  it("records a single config snapshot on boot", () => {
    useSettingsStore.setState({ aiCompletion: true, notes: true });
    installAppUsageObservers();
    expect(countUse).toHaveBeenCalledWith("exp.ai_completion");
    expect(countUse).toHaveBeenCalledWith("exp.notes");
    expect(countUse).toHaveBeenCalledWith("exp.research_tasks");
    expect(countUse).toHaveBeenCalledWith("cfg.theme.dark");
    expect(countUse).toHaveBeenCalledWith("cfg.ai_configured");
    expect(countUse).toHaveBeenCalledWith("cfg.mcp_server");
    expect(countUse).toHaveBeenCalledWith("cfg.mcp_client");
    expect(trackEvent).toHaveBeenCalledWith(
      "app.config",
      "config",
      expect.objectContaining({
        props: expect.objectContaining({
          ai_completion: true,
          notes: true,
          theme: "dark",
          ai_configured: true,
        }),
      }),
    );
  });

  it("tracks experimental and feature toggles when flipped", () => {
    installAppUsageObservers();
    countUse.mockClear();
    trackEvent.mockClear();

    useSettingsStore.getState().setAiCompletion(true);
    expect(countUse).toHaveBeenCalledWith("exp.ai_completion");
    expect(trackEvent).toHaveBeenCalledWith("setting.toggle", "config", {
      props: { key: "exp.ai_completion", on: true },
    });

    countUse.mockClear();
    trackEvent.mockClear();
    useSettingsStore.getState().setAiCompletion(false);
    expect(countUse).not.toHaveBeenCalledWith("exp.ai_completion");
    expect(trackEvent).toHaveBeenCalledWith("setting.toggle", "config", {
      props: { key: "exp.ai_completion", on: false },
    });
  });

  it("tracks visual mode openings and active mode switches without firing on project load", () => {
    installAppUsageObservers();
    countUse.mockClear();
    trackEvent.mockClear();

    useVisualModeStore.getState().loadProject("p2");
    expect(countUse).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();

    useVisualModeStore.getState().remember("main.tex");
    expect(countUse).toHaveBeenCalledWith("editor.mode.code");
    expect(trackEvent).not.toHaveBeenCalled();

    countUse.mockClear();
    useVisualModeStore.getState().setMode("main.tex", "visual");
    expect(countUse).toHaveBeenCalledWith("editor.mode.visual");
    expect(trackEvent).toHaveBeenCalledWith("editor.mode", "editor", {
      props: { mode: "visual", kind: "source" },
    });
  });

  it("tracks zen, inline edit, home tools, diff, plan mode, and zotero connect", () => {
    installAppUsageObservers();
    countUse.mockClear();
    trackEvent.mockClear();

    useZenStore.getState().begin({
      projectId: "p1",
      snapshot: {
        showTree: true,
        railTab: "files",
        assistantOpen: false,
        workspaceHidden: false,
        viewMode: "split",
        terminalOpen: false,
      },
      pdfVisibleAtStart: true,
      fullscreen: "on",
    });
    expect(countUse).toHaveBeenCalledWith("editor.zen");

    useInlineEditStore.getState().open({ from: 0, to: 4, original: "test" });
    useInlineEditStore.getState().startStreaming();
    expect(countUse).toHaveBeenCalledWith("editor.inline_ai.open");
    expect(countUse).toHaveBeenCalledWith("ai.inline_edit.run");

    useHomeViewStore.getState().openConverter("latex-to-word");
    expect(countUse).toHaveBeenCalledWith("tool.page.converter");
    expect(countUse).toHaveBeenCalledWith("tool.latex-to-word");

    useDiffStore.getState().openDiff("main.tex", "working");
    expect(countUse).toHaveBeenCalledWith("editor.diff.working");

    usePlanModeStore.setState({ enabledByProject: { p1: false }, loaded: { p1: true } });
    usePlanModeStore.getState().setEnabled("p1", true);
    expect(countUse).toHaveBeenCalledWith("ai.plan_mode");

    useZoteroConnectorStore.setState({ connected: true });
    expect(countUse).toHaveBeenCalledWith("integ.zotero.connect");

    useSettingsStore.getState().setLivePages(true);
    expect(countUse).toHaveBeenCalledWith("exp.live_pages");
    expect(trackEvent).toHaveBeenCalledWith("setting.toggle", "config", {
      props: { key: "exp.live_pages", on: true },
    });

    useSettingsStore.getState().setPdfSyncByDefault(true);
    expect(countUse).toHaveBeenCalledWith("cfg.pdf_sync_default");

    useLivePagesStore.setState({ shown: true, projectId: "p1", engine: "latex" });
    expect(countUse).toHaveBeenCalledWith("editor.preview.live");
    expect(trackEvent).toHaveBeenCalledWith("live.pages", "live", {
      props: { engine: "latex", compiler: "texyon" },
    });

    useLibraryLayoutStore.setState({
      layout: {
        ...EMPTY_LAYOUT,
        revision: 1,
        workspaces: [...EMPTY_LAYOUT.workspaces, { id: "w2", name: "Lab" }],
        folders: [{ id: "f1", workspace: "main", parent: null, name: "Papers", color: "#fff" }],
      },
      place: { workspace: "w2", folder: "f1" },
    });
    expect(countUse).toHaveBeenCalledWith("workspace.create");
    expect(countUse).toHaveBeenCalledWith("folder.create");
    expect(countUse).toHaveBeenCalledWith("folder.open");
  });
});
