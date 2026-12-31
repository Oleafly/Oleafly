// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };

const viewer = vi.hoisted(() => ({
  mounts: 0,
  identity: "",
  scales: [] as number[],
  getFitScale: vi.fn((_mode: "width" | "height") => 1.41),
}));
const notes = vi.hoisted(() => ({ open: false }));
const observers = vi.hoisted(() => ({ callbacks: new Set<ResizeObserverCallback>() }));
const actions = vi.hoisted(() => ({
  decide: vi.fn(async () => ({ value: true, notices: [] })),
  undoLastDecision: vi.fn(async () => ({ value: true, notices: [] })),
}));

vi.mock("@/components/pdf/PdfViewer", async () => {
  const react = await import("react");
  interface StubProps {
    scale: number;
    documentIdentity: string;
    onPageChange?: (page: number, total: number) => void;
    onLoadStateChange?: (state: Record<string, unknown>) => void;
  }
  const PdfViewer = react.forwardRef<unknown, StubProps>((props, ref) => {
    react.useImperativeHandle(ref, () => ({ getFitScale: (mode: "width" | "height") => viewer.getFitScale(mode), gotoPage: () => {}, getScrollPosition: () => null }), []);
    react.useEffect(() => {
      viewer.mounts += 1;
    }, []);
    react.useEffect(() => {
      viewer.scales.push(props.scale);
    }, [props.scale]);
    const latest = react.useRef(props);
    latest.current = props;
    react.useEffect(() => {
      viewer.identity = props.documentIdentity;
      latest.current.onPageChange?.(1, 3);
      latest.current.onLoadStateChange?.({ status: "ready", documentIdentity: props.documentIdentity });
    }, [props.documentIdentity]);
    return <div data-testid="mock-pdf-viewer" />;
  });
  return { PdfViewer };
});
vi.mock("@/components/editor/LogPane", () => ({ LogPane: () => null }));
vi.mock("@/features/synctex", () => ({ canUseSyncTexForCheckpoint: vi.fn(() => false), inverseFromClick: vi.fn() }));
vi.mock("@/features/ask-ai-compile-errors", () => ({ askAiAboutCompileErrors: vi.fn() }));
vi.mock("@/lib/preview-window", () => ({ openPreviewWindow: vi.fn() }));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailableWidth: () => ({ containerRef: () => {}, availableWidth: Number.POSITIVE_INFINITY }),
}));
vi.mock("./use-pdf-annotations", async () => {
  const react = await import("react");
  const toolbar = { count: 0, panelOpen: true, regionMode: false, shown: true, togglePanel() {}, toggleRegionMode() {}, toggle() {} };
  return {
    annotationsHostFor: () =>
      function NotesHost({ onView }: { onView: (view: unknown) => void }) {
        react.useEffect(() => {
          if (notes.open) onView({ viewerProps: {}, toolbar });
        }, [onView]);
        return null;
      },
  };
});
vi.mock("@/features/pdf-annotations/main-port", () => ({ mainAnnotationPort: {} }));
vi.mock("@/features/pdf-review/actions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/pdf-review/actions")>()),
  decide: actions.decide,
  undoLastDecision: actions.undoLastDecision,
}));

import type { ReviewChange } from "@/features/pdf-review/model";
import { type ReviewSession, usePdfReviewStore } from "@/features/pdf-review/store";
import { PreviewPane } from "./PreviewPane";

const PROJECT = "review-fixture";
const NARROW_TOOLS = 120;
const zoomLabel = (percent: number) => enPreview.zoom.percentLabel.replace("{{percent}}", String(percent));
const original = globalThis.ResizeObserver;

class RecordingObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() {
    observers.callbacks.add(this.callback);
  }
  unobserve() {}
  disconnect() {
    observers.callbacks.delete(this.callback);
  }
}

function change(key: string, number: number): ReviewChange {
  return {
    key,
    number,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [number, number],
    beforeLines: [number, number],
    afterBoxes: [{ page: 1, x: 50, y: 100 * number, width: 300, height: 12 }],
    beforeBoxes: [],
    afterWords: [{ page: 1, x: 60, y: 100 * number + 1, width: 40, height: 10 }],
    beforeWords: [],
    removedAt: [],
    addedText: "quick",
    removedText: "slow",
    beforeSource: "",
    afterSource: "",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: 100 * number,
  };
}

function session(build: string): ReviewSession {
  return {
    id: 1,
    target: { kind: "turn", projectId: PROJECT, snapshotId: "s", conversation: null },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [],
    changes: [change("a", 1), change("b", 2)],
    elsewhere: [],
    elsewhereState: "idle",
    activeKey: "a",
    view: "preview",
    split: true,
    showOriginal: false,
    decisions: {},
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: build,
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    updating: false,
    updateFailed: false,
  };
}

function openProject() {
  useProjectAnalysisStore.getState().activateProject({ projectId: PROJECT, projectRevision: 2, languageServiceGeneration: 0 });
  useFilesStore.setState({
    projectId: PROJECT,
    projectName: PROJECT,
    projectKind: "",
    mainDoc: "main.tex",
    engineLoaded: true,
    refreshTree: vi.fn().mockResolvedValue(undefined),
  } as unknown as ReturnType<typeof useFilesStore.getState>);
  useCompileStore.setState({
    status: "success",
    phase: "idle",
    log: "",
    errors: [],
    failureReason: null,
    compileTimeMs: 1,
    lastAttemptIdentity: null,
    pdfBytes: new Uint8Array([1, 2, 3]),
    lastCompileCheckpoint: {
      version: 1,
      projectId: PROJECT,
      mainDocument: "main.tex",
      projectRevision: 2,
      requestGeneration: 1,
      outputKind: "standard",
      producerId: "test",
      outputRevision: 1,
      outputId: `pdf-v1:3:${PROJECT}`,
      completedAt: 1,
    },
    recompile: vi.fn().mockResolvedValue(undefined),
  } as unknown as ReturnType<typeof useCompileStore.getState>);
}

async function resized() {
  await act(async () => {
    for (const callback of [...observers.callbacks]) callback([], {} as ResizeObserver);
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

async function reviewing() {
  openProject();
  render(<PreviewPane />);
  await screen.findByTestId("mock-pdf-viewer");
  await waitFor(() => expect(viewer.identity).not.toBe(""), { timeout: 5000 });
  await waitFor(() => expect(screen.getByLabelText(zoomLabel(141))).toBeInTheDocument(), { timeout: 5000 });
  const scroller = document.querySelector("[data-pdf-scroll-root]");
  act(() => usePdfReviewStore.setState({ session: session(viewer.identity) }));
  await waitFor(() => expect(document.getElementById("pdf-review-dock")).not.toBeNull(), { timeout: 5000 });
  return { scroller };
}

beforeAll(async () => {
  globalThis.ResizeObserver = RecordingObserver as unknown as typeof ResizeObserver;
  await loadNamespace("annotations");
  await import("./use-pdf-review");
});

afterAll(() => {
  globalThis.ResizeObserver = original;
});

beforeEach(() => {
  notes.open = false;
  viewer.mounts = 0;
  viewer.identity = "";
  viewer.scales = [];
  viewer.getFitScale.mockReset().mockReturnValue(1.41);
  observers.callbacks.clear();
  actions.decide.mockClear();
  actions.undoLastDecision.mockClear();
  localStorage.clear();
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ pdfReview: true });
  usePdfReviewStore.setState({ session: null });
  vi.spyOn(usePdfReviewStore.getState(), "map").mockResolvedValue(undefined);
});

function pickView(view: "preview" | "diff" | "both") {
  fireEvent.click(screen.getByTestId(`pdf-review-view-${view}`));
}

describe("PreviewPane with a PDF review", () => {
  it("switches between Preview, Diff and Both without reloading the PDF or remounting the changes", async () => {
    const { scroller } = await reviewing();
    expect(viewer.mounts).toBe(1);
    const findTools = [enPreview.outline.open, enPreview.search.open];
    const windowTools = [enPreview.actions.openWindow, enPreview.toolbar.export];
    const pageTools = [
      enPreview.pages.previous,
      enPreview.actions.invert,
      enPreview.actions.fullscreen,
      enPreview.actions.openWindow,
      enPreview.actions.readerView,
      enPreview.actions.rotate,
      enPreview.pageLayout.single,
      enPreview.pageLayout.double,
      enPreview.presentation.present,
      enPreview.toolbar.export,
    ];
    const labelOf = (element: Element) => element.querySelector("button")?.getAttribute("aria-label") ?? "";
    const beside = (before: string[], after: string[]) => {
      const view = screen.getByTestId("pdf-review-view");
      const row = view.parentElement as HTMLElement;
      expect(row.parentElement).toHaveAttribute("data-tour", "project-preview-zoom");
      const controls = Array.from(row.children);
      const at = controls.indexOf(view);
      expect(controls.slice(0, at).map(labelOf)).toEqual(before);
      expect(controls.slice(at + 1).map(labelOf)).toEqual(after);
      expect(row.parentElement?.parentElement?.lastElementChild?.querySelector("button")).toHaveAccessibleName(enPreview.actions.settings);
    };
    beside(findTools, pageTools);
    expect(screen.getByRole("separator", { name: "Resize the changes panel" })).toHaveClass("resize-handle-col");
    const panel = screen.getByRole("complementary", { name: "Changes (2)" });
    const page = document.getElementById("pdf-review-page") as HTMLElement;
    expect(screen.getByTestId("pdf-review-view-both")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(zoomLabel(141))).toBeInTheDocument();

    pickView("diff");
    await waitFor(() => expect(page).toHaveAttribute("inert"));
    expect(page).toHaveAttribute("aria-hidden", "true");
    expect(page).toHaveAttribute("data-disabled", "true");
    expect(scroller?.closest(".invisible.absolute")).not.toBeNull();
    expect(screen.queryByRole("separator", { name: "Resize the changes panel" })).toBeNull();
    expect(document.getElementById("pdf-review-panel")).toBe(panel);
    expect(panel).toHaveClass("border-r-0");
    expect(screen.queryByLabelText(zoomLabel(141))).toBeNull();
    expect(screen.queryByRole("button", { name: enPreview.outline.open })).toBeNull();
    expect(screen.queryByRole("region", { name: "Change 1" })).toBeNull();
    beside([], windowTools);

    pickView("both");
    await waitFor(() => expect(page).not.toHaveAttribute("inert"));
    expect(page).not.toHaveAttribute("data-disabled");
    expect(screen.getByRole("separator", { name: "Resize the changes panel" })).toBeInTheDocument();
    expect(document.getElementById("pdf-review-panel")).toBe(panel);
    expect(panel).not.toHaveClass("border-r-0");

    pickView("preview");
    await waitFor(() => expect(document.getElementById("pdf-review-dock")).toBeNull());
    expect(screen.getByLabelText(zoomLabel(141))).toBeInTheDocument();
    expect(document.querySelector("[data-pdf-scroll-root]")).toBe(scroller);
    expect(viewer.mounts).toBe(1);
    expect(localStorage.getItem("oleafly.pdfReview.view")).toBe("preview");
    beside(findTools, pageTools);
  });

  it("turns Both off in a narrow preview and shows the view under it", async () => {
    await reviewing();
    const group = document.getElementById("pdf-review") as HTMLElement;
    const width = { value: 700 };
    Object.defineProperties(group, { clientWidth: { get: () => width.value }, clientHeight: { value: 800 } });
    await resized();
    await waitFor(() => expect(document.getElementById("pdf-review-dock")).toBeNull());
    expect(screen.getByTestId("pdf-review-view")).toHaveAttribute("data-value", "preview");
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: true });
    expect(screen.getByTestId("pdf-review-view-both")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("pdf-review-view-preview")).toHaveAttribute("aria-checked", "true");
    width.value = 500;
    const tools = document.querySelector('[data-tour="project-preview-zoom"]') as HTMLElement;
    Object.defineProperty(tools, "clientWidth", { configurable: true, value: NARROW_TOOLS });
    await resized();
    await waitFor(() => expect(screen.getByTestId("pdf-review-view-preview")).toHaveTextContent(""));
    expect(screen.getByRole("radio", { name: "Preview" })).toBe(screen.getByTestId("pdf-review-view-preview"));
  });

  it("shows the review tools again when the PDF is chosen over the compile log, and Find in Diff opens the PDF first", async () => {
    await reviewing();
    const root = screen.getByTestId("preview-pane");
    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    await waitFor(() => expect(document.getElementById("pdf-review")).toBeNull());
    expect(screen.queryByTestId("pdf-review-view")).toBeNull();
    fireEvent.click(screen.getByTestId("preview-mode-pdf"));
    expect(await screen.findByTestId("pdf-review-view")).toBeInTheDocument();
    pickView("diff");
    await waitFor(() => expect(document.getElementById("pdf-review-page")).toHaveAttribute("inert"));
    expect(screen.getByTestId("preview-mode-logs")).toHaveAttribute("aria-checked", "false");
    expect(root).toHaveAttribute("data-preview-review", "diff");

    fireEvent.keyDown(root, { key: "f", metaKey: true });
    await waitFor(() => expect(document.getElementById("pdf-review-page")).not.toHaveAttribute("inert"));
    expect(usePdfReviewStore.getState().session).toMatchObject({ view: "preview", split: false });
    expect(localStorage.getItem("oleafly.pdfReview.view")).toBe("diff");
    expect(await screen.findByRole("textbox", { name: enPreview.search.input })).toBeInTheDocument();
  });

  it("refits a page shown at fit to width when the changes open", async () => {
    await reviewing();
    viewer.getFitScale.mockClear();
    viewer.getFitScale.mockReturnValue(1.1);
    await resized();
    await waitFor(() => expect(viewer.getFitScale).toHaveBeenCalledWith("width"));
    await waitFor(() => expect(screen.getByLabelText(zoomLabel(110))).toBeInTheDocument());
  });

  it("leaves the changes alone for letters typed in the annotation list, on the toolbar or over the compile log", async () => {
    notes.open = true;
    await reviewing();
    const list = await screen.findByTestId("pdf-annotations-dock");
    const settings = screen.getByRole("button", { name: enPreview.actions.settings });
    const typeOn = (place: HTMLElement) => {
      place.focus();
      expect(document.activeElement).toBe(place);
      for (const key of ["a", "r", "u", "e"]) fireEvent.keyDown(place, { key });
    };
    typeOn(list);
    typeOn(settings);
    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    await waitFor(() => expect(document.getElementById("pdf-review")).toBeNull());
    typeOn(screen.getByTestId("preview-pane"));
    expect(actions.decide).not.toHaveBeenCalled();
    expect(actions.undoLastDecision).not.toHaveBeenCalled();
  });

  it("keeps the zoom when changes are accepted and reverted from the bar and by keys", async () => {
    await reviewing();
    const root = screen.getByTestId("preview-pane");
    const before = [...viewer.scales];
    const bar = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-testid="pdf-review-bar"][aria-label="Change 1"]');
      if (!found) throw new Error("no bar yet");
      return found;
    });
    expect(root.contains(bar)).toBe(true);
    fireEvent.click(bar.querySelector('button[aria-label="Accept change 1"]') as HTMLElement);
    fireEvent.click(bar.querySelector('button[aria-label="Revert change 1"]') as HTMLElement);
    fireEvent.keyDown(root, { key: "a" });
    fireEvent.keyDown(root, { key: "r" });
    await waitFor(() => expect(actions.decide).toHaveBeenCalledTimes(4));
    expect(actions.decide.mock.calls).toEqual([
      ["a", "accept"],
      ["a", "revert"],
      ["a", "accept"],
      ["a", "revert"],
    ]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(viewer.scales).toEqual(before);
    expect(screen.getByLabelText(zoomLabel(141))).toBeInTheDocument();
  });
});
