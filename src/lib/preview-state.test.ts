// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompileSuccessCheckpoint, type CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import type { PreviewWorkspace } from "@/store/preview-workspace";

const mocks = vi.hoisted(() => ({
  emitted: [] as { target: string; event: string; payload: Record<string, unknown> }[],
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({
  emitTo: vi.fn(async (target: string, event: string, payload: Record<string, unknown>) => {
    mocks.emitted.push({ target, event, payload });
  }),
  listen: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
    mocks.handlers.set(event, handler);
    return () => mocks.handlers.delete(event);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main", setFocus: async () => {} }) }));

import { LATEX_ENGINE } from "@/lib/document-engine";
import { stampProjectStateRevision } from "@/lib/preview-refresh";
import { envelopeGate } from "@/lib/preview-requests";
import { acceptPreviewState, mainPreviewWindowState, previewWindowState } from "@/lib/preview-state";
import { isPreviewWindowState, type PreviewWindowState } from "@/lib/preview-window";
import { startPreviewWorkspaceBridge } from "@/lib/preview-workspace";
import { receivedWorkspace, type SentLog } from "@/lib/preview-workspace-payload";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useProjectAnalysisStore } from "@/store/project-analysis";

const PROJECT = "thesis";
const tree = (...paths: string[]) => paths.map((path) => ({ path, name: path, is_dir: false, children: [] }));

function identity(mainDocument: string, projectRevision: number, requestGeneration: number, projectId = PROJECT) {
  return { projectId, mainDocument, projectRevision, requestGeneration };
}

function checkpoint(mainDocument: string, projectRevision: number, requestGeneration: number, outputRevision: number, projectId = PROJECT) {
  return createCompileSuccessCheckpoint({
    ...identity(mainDocument, projectRevision, requestGeneration, projectId),
    outputKind: "standard",
    producerId: "main",
    outputRevision,
    outputId: `pdf-v1:${outputRevision}:${(projectId === PROJECT ? "a" : "b").repeat(8)}${String(outputRevision).padStart(8, "0")}`,
    previousCompletedAt: null,
  });
}

function openProject(projectId: string, revision: number) {
  useFilesStore.setState({
    projectId,
    projectName: projectId,
    mainDoc: "main.tex",
    activePath: null,
    engine: LATEX_ENGINE as never,
    engineLoaded: true,
    tree: tree("main.tex", "appendix.tex") as never,
  });
  useProjectAnalysisStore.getState().activateProject({ projectId, projectRevision: revision, languageServiceGeneration: 0 });
  usePreviewDetachedStore.setState({ projectId });
}

class DetachedWindow {
  projectId: string;
  state: PreviewWindowState | null = null;
  displayed: CompileSuccessCheckpoint | null = null;
  projectStateRevision = 0;
  workspace: PreviewWorkspace | null = null;
  resyncs = 0;
  private held: SentLog | null = null;
  private readonly gate = envelopeGate();

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  open(candidate: unknown): PreviewWindowState | null {
    expect(isPreviewWindowState(candidate)).toBe(true);
    return this.take(candidate);
  }

  take(candidate: unknown): PreviewWindowState | null {
    const accepted = acceptPreviewState(candidate, {
      projectId: this.projectId,
      state: this.state,
      displayed: this.displayed,
      projectStateRevision: this.projectStateRevision,
    });
    if (!accepted) return null;
    if (accepted.identity.projectId !== this.projectId) {
      this.projectId = accepted.identity.projectId;
      this.displayed = null;
    }
    this.projectStateRevision = accepted.projectStateRevision;
    this.state = accepted;
    if (accepted.status === "success" && accepted.checkpoint) this.displayed = accepted.checkpoint;
    return accepted;
  }

  retarget(projectId: string): void {
    this.projectId = projectId;
    this.state = null;
    this.displayed = null;
  }

  hear(payload: Record<string, unknown>): PreviewWorkspace | null {
    const verdict = this.gate(payload);
    expect(verdict === "accept" || verdict === "reset").toBe(true);
    const received = receivedWorkspace(payload, this.projectId, verdict === "reset" ? null : this.held);
    this.held = received.held;
    if (received.gap) this.resyncs += 1;
    this.workspace = received.workspace;
    const state = received.workspace?.previewState;
    if (state !== undefined) {
      expect(isPreviewWindowState(state), JSON.stringify(state)).toBe(true);
      this.take(state);
    }
    return received.workspace;
  }
}

async function published(projectId = PROJECT): Promise<Record<string, unknown>> {
  const sent = () => mocks.emitted.filter((entry) => entry.event === "preview:workspace" && entry.payload.projectId === projectId);
  await vi.waitFor(() => expect(sent().length).toBeGreaterThan(0));
  const last = sent().at(-1);
  mocks.emitted.length = 0;
  return last?.payload ?? {};
}

function detachState() {
  const state = mainPreviewWindowState();
  return state ? stampProjectStateRevision(state) : undefined;
}

let stop: (() => void) | null = null;

beforeEach(async () => {
  mocks.emitted.length = 0;
  mocks.handlers.clear();
  openProject(PROJECT, 2);
  useCompileStore.setState({
    status: "idle",
    phase: "idle",
    log: "",
    errors: [],
    failureReason: null,
    lastAttemptIdentity: null,
    lastCompileCheckpoint: null,
    pdfBytes: null,
    compiledSources: null,
  });
  stop = await startPreviewWorkspaceBridge();
});

afterEach(() => {
  stop?.();
  stop = null;
  usePreviewDetachedStore.setState({ projectId: null });
});

describe("every compile state main sends passes the detached window's checks", () => {
  it("walks a session from a fresh compile to a project switch, and the window always ends on main's verified PDF", async () => {
    const window = new DetachedWindow(PROJECT);
    mocks.handlers.get("preview:command")?.({ payload: { projectId: PROJECT, action: "ready" } });
    window.hear(await published());

    const first = checkpoint("main.tex", 2, 1, 1);
    useCompileStore.setState({ status: "compiling", lastAttemptIdentity: identity("main.tex", 2, 1), log: "This is pdfTeX\n" });
    window.hear(await published());
    expect(window.state?.status).toBe("compiling");
    useCompileStore.setState({ status: "success", lastCompileCheckpoint: first, pdfBytes: new Uint8Array([1]), log: "This is pdfTeX\nOutput written\n" });
    window.hear(await published());
    expect(window.displayed).toBe(first);
    expect(window.workspace?.log).toBe("This is pdfTeX\nOutput written\n");

    useCompileStore.setState({ status: "compiling", lastAttemptIdentity: identity("main.tex", 2, 2), log: "" });
    window.hear(await published());
    expect(window.state?.status).toBe("compiling");
    expect(window.displayed).toBe(first);

    useCompileStore.setState({ status: "success", log: "Verified output accepted\n" });
    window.hear(await published());
    expect(window.state).toMatchObject({ status: "success", checkpoint: first });

    useCompileStore.setState({ status: "error", lastAttemptIdentity: identity("main.tex", 3, 3), failureReason: "Undefined control sequence." });
    useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 3, languageServiceGeneration: 0 });
    window.hear(await published());
    expect(window.state).toMatchObject({ status: "error", message: "Undefined control sequence." });
    expect(window.displayed).toBe(first);
    expect(window.open(detachState())).not.toBeNull();

    const second = checkpoint("main.tex", 3, 4, 2);
    useCompileStore.setState({ status: "success", failureReason: null, lastAttemptIdentity: identity("main.tex", 3, 4), lastCompileCheckpoint: second });
    window.hear(await published());
    expect(window.displayed).toBe(second);

    useFilesStore.setState({ mainDoc: "appendix.tex" });
    const moved = window.hear(await published());
    expect(moved?.compileTarget).toBe("appendix.tex");
    expect(moved?.checkpointCurrent).toBe(false);
    expect(window.displayed).toBe(second);
    expect(new DetachedWindow(PROJECT).open(detachState())?.checkpoint).toBe(second);

    const appendix = checkpoint("appendix.tex", 3, 5, 3);
    useCompileStore.setState({ status: "compiling", lastAttemptIdentity: identity("appendix.tex", 3, 5) });
    window.hear(await published());
    useCompileStore.setState({ status: "success", lastCompileCheckpoint: appendix });
    window.hear(await published());
    expect(window.displayed).toBe(appendix);

    useCompileStore.setState({ status: "idle", lastAttemptIdentity: null, lastCompileCheckpoint: null, pdfBytes: null, log: "" });
    window.hear(await published());
    openProject("notes", 1);
    window.retarget("notes");
    const switched = window.hear(await published("notes"));
    expect(switched?.projectId).toBe("notes");
    expect(switched?.previewState).toBeUndefined();
    const notes = checkpoint("main.tex", 1, 1, 1, "notes");
    useCompileStore.setState({ status: "success", lastAttemptIdentity: identity("main.tex", 1, 1, "notes"), lastCompileCheckpoint: notes });
    window.hear(await published("notes"));
    expect(window.displayed).toBe(notes);
    expect(window.take({ ...previewWindowState("success", null, appendix, null), projectStateRevision: 0 })?.identity.projectId).toBe(PROJECT);
  });

  it("hands a window opened on reused verified output the PDF at once", () => {
    const verified = checkpoint("main.tex", 2, 1, 4);
    useCompileStore.setState({ status: "success", lastAttemptIdentity: identity("main.tex", 2, 7), lastCompileCheckpoint: verified });
    const window = new DetachedWindow(PROJECT);
    expect(window.open(detachState())).toMatchObject({
      status: "success",
      checkpoint: verified,
      identity: identity("main.tex", 2, 1),
      attempt: identity("main.tex", 2, 7),
    });
  });

  it("hands over the verified PDF when a compile over a current checkpoint reuses it, even after the window saw the compile start", () => {
    const verified = checkpoint("main.tex", 2, 1, 4);
    const window = new DetachedWindow(PROJECT);
    useCompileStore.setState({ status: "compiling", lastAttemptIdentity: identity("main.tex", 3, 2), lastCompileCheckpoint: verified });
    expect(window.open(detachState())?.status).toBe("compiling");
    useCompileStore.setState({ status: "success" });
    expect(window.open(detachState())?.checkpoint).toBe(verified);
  });

  it("still refuses a late success from an attempt older than the compile the window already heard of", () => {
    const window = new DetachedWindow(PROJECT);
    window.open({ ...previewWindowState("compiling", identity("main.tex", 4, 6), null, null), projectStateRevision: 0 });
    const late = checkpoint("main.tex", 3, 5, 9);
    expect(window.take({ ...previewWindowState("success", identity("main.tex", 3, 5), late, null), projectStateRevision: 0 })).toBeNull();
    expect(window.take({ ...previewWindowState("success", identity("main.tex", 4, 6), late, null), projectStateRevision: 0 })?.checkpoint).toBe(late);
  });

  it("hands over the partial PDF of a failed compile, then the next good one", () => {
    openProject(PROJECT, 2);
    const attempt = identity("main.tex", 2, 5);
    const partial = {
      ...checkpoint("main.tex", 2, 5, 1),
      outputKind: "partial" as const,
      outputRevision: 0,
    };
    useCompileStore.setState({
      status: "error",
      lastAttemptIdentity: attempt,
      lastCompileCheckpoint: checkpoint("main.tex", 1, 4, 3),
      partialOutput: { bytes: new Uint8Array([1]), checkpoint: partial, sources: null },
    });
    const shown = new DetachedWindow(PROJECT);
    expect(shown.open(detachState())?.checkpoint).toEqual(partial);

    const again = identity("main.tex", 2, 6);
    for (const status of ["compiling", "error", "idle"] as const) {
      useCompileStore.setState({ status, lastAttemptIdentity: again });
      expect(new DetachedWindow(PROJECT).open(detachState())).toMatchObject({ checkpoint: partial, attempt: again });
    }
    useCompileStore.setState({ status: "compiling" });
    expect(shown.take(detachState())?.checkpoint).toEqual(partial);
    const fixed = checkpoint("main.tex", 2, 6, 4);
    useCompileStore.setState({ status: "success", lastCompileCheckpoint: fixed, partialOutput: null });
    expect(shown.take(detachState())?.checkpoint).toEqual(fixed);
  });

  it("never sends a success the window would refuse", () => {
    const verified = checkpoint("main.tex", 2, 1, 4);
    for (const status of ["idle", "compiling", "success", "error", "unavailable"] as const) {
      for (const attempt of [null, identity("main.tex", 2, 1), identity("main.tex", 5, 9)]) {
        for (const shown of [null, verified]) {
          const state = previewWindowState(status, attempt, shown, status === "error" ? "boom" : null);
          if (state) expect(isPreviewWindowState({ ...state, projectStateRevision: 0 }), JSON.stringify({ status, attempt, shown })).toBe(true);
          if (status === "success") expect(state?.checkpoint ?? null).toBe(shown);
        }
      }
    }
    expect(previewWindowState("idle", null, null, null)).toBeUndefined();
    expect(previewWindowState("idle", null, verified, null)).toMatchObject({ status: "not_run", checkpoint: null });
    expect(previewWindowState("error", identity("main.tex", 2, 1), null, null)).not.toHaveProperty("message");
  });

  it("refuses an older PDF than the one the window shows, and states from an older project state", () => {
    const newer = checkpoint("main.tex", 3, 4, 2);
    const older = checkpoint("main.tex", 2, 1, 1);
    const window = new DetachedWindow(PROJECT);
    window.open({ ...previewWindowState("success", null, newer, null), projectStateRevision: 4 });
    expect(window.take({ ...previewWindowState("success", null, older, null), projectStateRevision: 4 })).toBeNull();
    expect(window.take({ ...previewWindowState("error", identity("main.tex", 3, 5), null, "x"), projectStateRevision: 3 })).toBeNull();
    expect(window.displayed).toBe(newer);
  });
});

describe("the compile log crosses to the detached window as appended text", () => {
  it("sends only what was added, resends the whole log after a reset, and asks again after a gap", async () => {
    const window = new DetachedWindow(PROJECT);
    useCompileStore.setState({ log: "line 1\n" });
    mocks.handlers.get("preview:command")?.({ payload: { projectId: PROJECT, action: "ready" } });
    const full = await published();
    expect(full.log).toBe("line 1\n");
    window.hear(full);

    useCompileStore.setState({ status: "compiling", lastAttemptIdentity: identity("main.tex", 2, 1), log: "line 1\nline 2\n" });
    const appended = await published();
    expect(appended).not.toHaveProperty("log");
    expect(appended).toMatchObject({ logAppend: "line 2\n", logFrom: 7 });
    expect(window.hear(appended)?.log).toBe("line 1\nline 2\n");

    useCompileStore.setState({ log: "fresh\n" });
    const reset = await published();
    expect(reset.log).toBe("fresh\n");
    expect(window.hear(reset)?.log).toBe("fresh\n");

    useCompileStore.setState({ log: "fresh\nmore\n" });
    await published();
    useCompileStore.setState({ log: "fresh\nmore\nand more\n" });
    const afterGap = await published();
    expect(window.hear(afterGap)?.log).toBe("fresh\n");
    expect(window.resyncs).toBe(1);
    mocks.handlers.get("preview:command")?.({ payload: { projectId: PROJECT, action: "ready" } });
    expect(window.hear(await published())?.log).toBe("fresh\nmore\nand more\n");
  });
});
