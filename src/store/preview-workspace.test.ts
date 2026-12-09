// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useCommentsRail } from "@/components/collab/comments-rail";
import { COMPILE_CHECKPOINT_VERSION, fingerprintCompileOutput } from "@/lib/compile-checkpoint";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useFontPacksStore } from "@/store/font-packs";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { previewWorkspaceOf } from "@/lib/preview-workspace-payload";
import { keepUnchanged } from "@/lib/preview-workspace";
import {
  buildPreviewWorkspace,
  followMainPreviewWorkspace,
  loadCompileOfferView,
  mainPreviewWorkspace,
} from "./preview-workspace";

const PROJECT = "model-fixture";
const bytes = new Uint8Array([1, 2, 3]);
const checkpoint = {
  version: COMPILE_CHECKPOINT_VERSION,
  projectId: PROJECT,
  mainDocument: "main.tex",
  projectRevision: 2,
  requestGeneration: 1,
  outputKind: "standard" as const,
  producerId: "test",
  outputRevision: 4,
  outputId: fingerprintCompileOutput(bytes),
  completedAt: 1,
};

beforeEach(() => {
  useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 2, languageServiceGeneration: 0 });
  useFilesStore.setState({
    projectId: PROJECT,
    projectName: "Model",
    projectKind: "",
    loading: false,
    engine: LATEX_ENGINE,
    engineLoaded: true,
    mainDoc: "main.tex",
    activePath: null,
    tree: [{ path: "main.tex", name: "main.tex", is_dir: false, children: [] }],
    files: {},
  } as never);
  useCompileStore.setState({
    status: "success",
    phase: "idle",
    log: "Output written",
    clearedLog: null,
    errors: [],
    diagnostics: null,
    compileTimeMs: 90,
    failureReason: null,
    lastAttemptIdentity: null,
    lastCompileCheckpoint: checkpoint,
    pdfBytes: bytes,
    offer: null,
    htmlOutput: null,
    compiledSources: null,
  } as never);
  useCommentsRail.setState({ canCompose: false });
  useFontPacksStore.setState({ packs: [], status: "idle", installing: null });
});

describe("the preview read model", () => {
  it("has no model without an open project", () => {
    useFilesStore.setState({ projectId: null } as never);
    expect(buildPreviewWorkspace()).toBeNull();
  });

  it("carries the project, its compile and the shown checkpoint", () => {
    expect(buildPreviewWorkspace()).toMatchObject({
      projectId: PROJECT,
      projectName: "Model",
      projectKind: "",
      projectLoading: false,
      engineLoaded: true,
      mainDoc: "main.tex",
      compileTarget: "main.tex",
      noMainDocument: false,
      status: "success",
      phase: "idle",
      log: "Output written",
      logCleared: false,
      compileTimeMs: 90,
      checkpoint,
      checkpointCurrent: true,
      hasPdf: true,
      htmlOutput: null,
      pageSavable: false,
      canCompose: false,
      offer: null,
      fontPacks: null,
      analysis: { readiness: "not_run", status: "not_run", revision: 2 },
    });
  });

  it("marks the checkpoint stale once the project moves on, and says why the window's PDF is stale", () => {
    useProjectAnalysisStore.getState().setProjectRevision(3);
    expect(buildPreviewWorkspace()).toMatchObject({ checkpointCurrent: false, analysis: { revision: 3 } });
  });

  it("clears the log it shows once the user cleared it", () => {
    useCompileStore.setState({ clearedLog: "Output written" } as never);
    expect(buildPreviewWorkspace()?.logCleared).toBe(true);
  });

  it("shows a built web page only for the compile target and knows when it can be saved alone", () => {
    const engine = { ...LATEX_ENGINE, id: "quarto", notebook_output: "html" };
    useFilesStore.setState({ engine, mainDoc: "report.qmd" } as never);
    useCompileStore.setState({ htmlOutput: { projectId: PROJECT, mainDocument: "report.qmd", path: "report.html", builtAt: 3 } } as never);
    expect(buildPreviewWorkspace()).toMatchObject({ htmlOutput: { builtAt: 3 }, pageSavable: true });
    useFilesStore.setState({ tree: [{ path: "_quarto.yml", name: "_quarto.yml", is_dir: false, children: [] }] } as never);
    expect(buildPreviewWorkspace()?.pageSavable).toBe(false);
    useCompileStore.setState({ htmlOutput: { projectId: "other", mainDocument: "report.qmd", path: "report.html", builtAt: 3 } } as never);
    expect(buildPreviewWorkspace()?.htmlOutput).toBeNull();
  });

  it("follows the comments rail", () => {
    useCommentsRail.setState({ canCompose: true });
    expect(buildPreviewWorkspace()?.canCompose).toBe(true);
  });

  it("loads the offer view when an offer arrives and describes it as the choices the window shows", async () => {
    useCompileStore.setState({ offer: { kind: "engine-gap", projectId: PROJECT, findings: [] } } as never);
    buildPreviewWorkspace();
    await loadCompileOfferView();
    expect(buildPreviewWorkspace()?.offer).toEqual([
      { suffix: "", label: "Choose engine", primary: true, disabled: false, action: { kind: "accept" } },
    ]);
  });

  it("lists font packs only while a log entry asks for one", () => {
    useFontPacksStore.setState({ packs: [{ id: "typst-text" } as never], installing: "typst-text" });
    expect(buildPreviewWorkspace()?.fontPacks).toBeNull();
    useCompileStore.setState({
      errors: [{ kind: "warning", message: "unknown font family: liberation sans", file: null, line: null, explanation: null }],
    } as never);
    expect(buildPreviewWorkspace()?.fontPacks).toEqual({ packs: [{ id: "typst-text" }], installing: "typst-text" });
  });

  it("keeps the same model object, and each unchanged field, while nothing it shows changed", () => {
    const first = buildPreviewWorkspace();
    expect(keepUnchanged(first, buildPreviewWorkspace())).toBe(first);
    useCompileStore.setState({ log: "Another line" } as never);
    const next = keepUnchanged(first, buildPreviewWorkspace());
    expect(next).not.toBe(first);
    expect(next?.previewState).toBe(first?.previewState);
    expect(next?.analysis).toBe(first?.analysis);
  });

  it("rebuilds the main window's model only when a store it reads changes, and tells followers", () => {
    let calls = 0;
    const stop = followMainPreviewWorkspace(() => {
      calls += 1;
    });
    const first = mainPreviewWorkspace();
    expect(mainPreviewWorkspace()).toBe(first);
    useCompileStore.setState({ status: "compiling" } as never);
    expect(calls).toBeGreaterThan(0);
    expect(mainPreviewWorkspace()?.status).toBe("compiling");
    stop();
  });

  it("fills what an older or partial payload leaves out, and refuses one for another project or without its core", () => {
    const core = { projectId: PROJECT, engine: LATEX_ENGINE, status: "idle" as const, log: "", errors: [] };
    expect(previewWorkspaceOf(core, PROJECT)).toMatchObject({ offer: null, analysis: { readiness: "not_run" }, checkpointCurrent: false });
    expect(previewWorkspaceOf(core, "other")).toBeNull();
    expect(previewWorkspaceOf({ ...core, log: undefined }, PROJECT)).toBeNull();
  });
});
