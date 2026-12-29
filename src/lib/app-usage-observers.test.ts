import type { LibraryLayout } from "@oleafly/backend-port";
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

vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  libraryLayoutLoad: vi.fn(),
  libraryLayoutSave: vi.fn(),
}));

vi.mock("@/lib/log", () => ({ logError: vi.fn() }));

import { extraUsageCatalog, installAppUsageObservers, resetAppUsageObserversForTests } from "./app-usage-observers";
import { LIVE_PAGES_OFF, useLivePagesStore } from "@/features/live-pages/store";
import {
  createFolder,
  createWorkspace,
  EMPTY_LAYOUT,
  removeFolder,
  topOf,
} from "@/lib/library-layout";
import { libraryLayoutLoad, libraryLayoutSave } from "@/lib/tauri";
import { useDiffStore } from "@/store/diff";
import { useHomeViewStore } from "@/store/home-view";
import { useInlineEditStore } from "@/store/inlineEdit";
import { useLibraryLayoutStore } from "@/store/library-layout";
import { usePlanModeStore } from "@/store/plan-mode";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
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
  useTourStore.getState().resetAll();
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

    useLivePagesStore.setState({ shown: true, projectId: "p2", engine: "typst" });
    expect(trackEvent).toHaveBeenCalledWith("live.pages", "live", {
      props: { engine: "typst", compiler: "tinymist" },
    });
  });

  describe("library folders and workspaces", () => {
    const PAPERS = { id: "papers", workspace: "main", parent: null, name: "Papers", color: "#fff" };
    const YEAR = { id: "year", workspace: "main", parent: "papers", name: "2026", color: "#fff" };
    const layouts = () => useLibraryLayoutStore.getState();
    const uses = (key: string) => countUse.mock.calls.filter(([used]) => used === key).length;
    const saved = () => vi.waitFor(() => expect(layouts().layout).toBe(disk));
    let disk: LibraryLayout;

    beforeEach(() => {
      disk = { ...EMPTY_LAYOUT, revision: 5 };
      vi.mocked(libraryLayoutLoad).mockReset().mockImplementation(async () => ({ layout: disk, writable: true }));
      vi.mocked(libraryLayoutSave)
        .mockReset()
        .mockImplementation(async (revision, layout) => {
          disk = { ...layout, revision: revision + 1 };
          return { saved: true, layout: disk };
        });
      layouts().adopt({ layout: EMPTY_LAYOUT, writable: true });
      installAppUsageObservers();
    });

    it("counts each folder and workspace someone makes once", async () => {
      layouts().adopt({ layout: disk, writable: true });
      layouts().change(createFolder(PAPERS));
      await saved();
      layouts().change(createFolder(YEAR));
      layouts().change(createWorkspace({ id: "lab", name: "Lab" }));
      await saved();
      layouts().open({ workspace: "main", folder: "year" });
      layouts().open(topOf("lab"));

      expect(uses("folder.create")).toBe(2);
      expect(uses("workspace.create")).toBe(1);
      expect(uses("folder.open")).toBe(1);
      expect(uses("workspace.switch")).toBe(1);
      expect(trackEvent).toHaveBeenCalledWith("folder.create", "workspace", {
        props: { nested: false, total: 1 },
      });
      expect(trackEvent).toHaveBeenCalledWith("folder.create", "workspace", {
        props: { nested: true, total: 2 },
      });
    });

    it("doesn't count a folder that comes back when its removal is undone", async () => {
      layouts().adopt({ layout: { ...disk, folders: [PAPERS] }, writable: true });
      const undoRemoval = layouts().change(removeFolder("papers"));
      await saved();
      undoRemoval?.();
      await saved();

      expect(layouts().layout.folders).toEqual([PAPERS]);
      expect(uses("folder.create")).toBe(0);
    });

    it("doesn't count folders and workspaces that were loaded", async () => {
      layouts().adopt({ layout: { ...disk, folders: [PAPERS] }, writable: true });
      disk = {
        ...disk,
        revision: 6,
        workspaces: [...disk.workspaces, { id: "lab", name: "Lab" }],
        folders: [PAPERS, YEAR],
      };
      layouts().noteRevision(6);
      await saved();

      expect(uses("folder.create")).toBe(0);
      expect(uses("workspace.create")).toBe(0);
    });

    it("counts a folder once when saving it fails", async () => {
      layouts().adopt({ layout: disk, writable: true });
      vi.mocked(libraryLayoutSave).mockRejectedValueOnce(new Error("the disk is full"));
      layouts().change(createFolder(PAPERS));
      await vi.waitFor(() => expect(layouts().layout.folders).toEqual([]));
      layouts().noteRevision(5);

      expect(uses("folder.create")).toBe(1);
    });
  });

  it("tracks config flags, enum settings, view mode, markdown layout, tools, and tours", () => {
    snapshotConfig = {
      ai_api_key: "",
      ai_keys: { openai: "sk-key" },
      ai_custom_providers: [{ id: "custom" }],
      ai_pdf_capture: false,
      checkpoints_enabled: false,
      git_auto_init: true,
      github_connected: true,
      mcp_enabled: false,
      mcp_servers: [],
      research_tasks_enabled: false,
      research_background_enabled: true,
      cua_driver: { enabled: true, apps: [], sites: [] },
    };
    useSettingsStore.setState({ pdfViewer: "skim" as ReturnType<typeof useSettingsStore.getState>["pdfViewer"] });
    installAppUsageObservers();
    expect(countUse).toHaveBeenCalledWith("cfg.ai_configured");
    expect(countUse).toHaveBeenCalledWith("cfg.ext_pdf_viewer.skim");
    expect(countUse).toHaveBeenCalledWith("cfg.git_auto_init");
    expect(countUse).toHaveBeenCalledWith("cfg.github_connected");
    expect(countUse).toHaveBeenCalledWith("cfg.ai_custom_provider");
    expect(countUse).toHaveBeenCalledWith("cfg.research_background");
    expect(countUse).toHaveBeenCalledWith("exp.cua_driver");

    countUse.mockClear();
    trackEvent.mockClear();

    useSettingsStore.setState({
      editorKeymap: "texstudio" as ReturnType<typeof useSettingsStore.getState>["editorKeymap"],
      pdfViewer: "none" as ReturnType<typeof useSettingsStore.getState>["pdfViewer"],
      pdfSyncByDefault: false,
      viewMode: "pdf",
      paletteOpen: true,
    });
    expect(countUse).toHaveBeenCalledWith("cfg.keymap.texstudio");
    expect(countUse).not.toHaveBeenCalledWith("cfg.ext_pdf_viewer.none");
    expect(trackEvent).toHaveBeenCalledWith("setting.change", "config", {
      props: { key: "keymap", value: "texstudio" },
    });
    expect(countUse).toHaveBeenCalledWith("editor.view.pdf");
    expect(countUse).toHaveBeenCalledWith("editor.palette");

    useVisualModeStore.setState({
      files: { "main.tex": "code" },
      markdownSplitLayout: "stacked",
    });
    useVisualModeStore.setState({
      files: { "main.tex": "code" },
    });
    expect(countUse).toHaveBeenCalledWith("editor.md_layout.stacked");

    useHomeViewStore.setState({ page: "reference", activeReferenceTool: "bibtex" as never });
    expect(countUse).toHaveBeenCalledWith("tool.page.reference");
    expect(countUse).toHaveBeenCalledWith("tool.bibtex");

    useHomeViewStore.setState({ page: "notes", activeReferenceTool: null });
    expect(countUse).toHaveBeenCalledWith("tool.page.notes");

    const firstTourId = Object.keys(useTourStore.getState().tours)[0] as keyof ReturnType<
      typeof useTourStore.getState
    >["tours"];
    useTourStore.setState((state) => ({
      activeTourId: firstTourId,
      tours: {
        ...state.tours,
        [firstTourId]: { ...state.tours[firstTourId], status: "completed" },
      },
    }));
    expect(countUse).toHaveBeenCalledWith("onboarding.tour.start");
    expect(countUse).toHaveBeenCalledWith("onboarding.tour.complete");
    useLibraryLayoutStore.setState((state) => ({
      layout: { ...state.layout, revision: state.layout.revision + 1 },
    }));
    useLivePagesStore.setState({ shown: true, projectId: "p2", engine: "typst", busy: true });
  });

  it("handles null snapshot config cleanly and ignores repeat installs", () => {
    snapshotConfig = null;
    installAppUsageObservers();
    installAppUsageObservers();
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith(
      "app.config",
      "config",
      expect.objectContaining({
        props: expect.objectContaining({ ai_configured: false }),
      }),
    );
    countUse.mockClear();
    trackEvent.mockClear();
    useLivePagesStore.setState({ shown: false, projectId: "p1", engine: null });
    useHomeViewStore.setState({ page: "library" });
    useDiffStore.setState({ diffs: [], activeKey: "missing" });
    expect(countUse).not.toHaveBeenCalled();
  });
});
