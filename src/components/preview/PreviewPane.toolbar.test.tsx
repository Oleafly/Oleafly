// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { usePdfViewStore } from "@/store/pdf-view";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { useTourStore } from "@/store/tours";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };

const viewerStub = vi.hoisted(() => ({
  loadStatus: "ready" as string,
  outlineItems: [] as unknown[],
  pages: 3,
  fitScales: {} as Record<string, number>,
  activateOutlineItem: vi.fn(),
  gotoPage: vi.fn(),
  scrollToPage: vi.fn(),
  findNext: vi.fn(),
  findPrevious: vi.fn(),
  lastProps: null as Record<string, unknown> | null,
}));

vi.mock("@/components/pdf/PdfViewer", async () => {
  const react = await import("react");
  interface StubProps {
    documentIdentity: string;
    scale: number;
    onPageChange?: (page: number, total: number) => void;
    onLoadStateChange?: (state: Record<string, unknown>) => void;
    onOutlineStateChange?: (state: Record<string, unknown>) => void;
    onSearchStateChange?: (state: Record<string, unknown>) => void;
  }
  const PdfViewer = react.forwardRef<unknown, StubProps>((props, ref) => {
    viewerStub.lastProps = props as unknown as Record<string, unknown>;
    react.useImperativeHandle(
      ref,
      () => ({
        getFitScale: (mode: string) => viewerStub.fitScales[mode] ?? 1.5,
        activateOutlineItem: viewerStub.activateOutlineItem,
        gotoPage: viewerStub.gotoPage,
        scrollToPage: viewerStub.scrollToPage,
        findNext: viewerStub.findNext,
        findPrevious: viewerStub.findPrevious,
      }),
      [],
    );
    const announce = react.useRef(props);
    announce.current = props;
    react.useEffect(() => {
      announce.current.onPageChange?.(1, viewerStub.pages);
      announce.current.onLoadStateChange?.({
        status: viewerStub.loadStatus,
        documentIdentity: props.documentIdentity,
      });
      announce.current.onOutlineStateChange?.({
        status: "ready",
        items: viewerStub.outlineItems,
      });
    }, [props.documentIdentity]);
    return <div data-testid="mock-pdf-viewer" />;
  });
  return { PdfViewer };
});
vi.mock("@/components/editor/LogPane", () => ({
  LogPane: () => <div data-testid="mock-log-pane" />,
}));
vi.mock("@/features/synctex", () => ({
  canUseSyncTexForCheckpoint: vi.fn(() => false),
  inverseFromClick: vi.fn(),
}));
vi.mock("@/features/ask-ai-compile-errors", () => ({
  askAiAboutCompileErrors: vi.fn(),
}));
const openPreviewWindow = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
const logError = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock("@/lib/log", () => ({ logError, logWarning: vi.fn() }));
vi.mock("@/lib/preview-window", () => ({ openPreviewWindow }));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailableWidth: () => ({
    containerRef: () => {},
    availableWidth: Number.POSITIVE_INFINITY,
  }),
}));

const annotationHosts = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("./use-pdf-annotations", () => ({
  annotationsHostFor: () => (props: Record<string, unknown>) => {
    annotationHosts.props.push(props);
    return <div data-testid="pdf-annotations-host" />;
  },
}));
vi.mock("@/features/pdf-annotations/main-port", () => ({ mainAnnotationPort: {} }));
const reviewHosts = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("./use-pdf-review", () => ({
  reviewHostFor: () => (props: Record<string, unknown>) => {
    reviewHosts.props.push(props);
    return <div data-testid="pdf-review-host" />;
  },
}));
vi.mock("@/features/pdf-review/store-port", () => ({ storeReviewPort: {} }));

import { useCommentsRail } from "@/components/collab/comments-rail";
import { DEFAULT_PANE_LAYOUT, usePaneLayoutStore } from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";
import { PreviewPane } from "./PreviewPane";
import { closePreviewMenus, choosePreviewControl, findPreviewControl, openPreviewMenu } from "./test-preview-controls";

const PROJECT = "toolbar-fixture";
const TOOLS = '[data-tour="project-preview-zoom"]';
const TOOLS_ROOM = 360;
const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

function measureTools(width: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches(TOOLS) ? width : 0;
    },
  });
}

const zoomTriggerName = (percent: number) =>
  enPreview.zoom.percentLabel.replace("{{percent}}", String(percent));

function openProject(revision = 2) {
  useProjectAnalysisStore.getState().activateProject({
    projectId: PROJECT,
    projectRevision: revision,
    languageServiceGeneration: 0,
  });
  useFilesStore.setState({
    projectId: PROJECT,
    projectName: "Toolbar fixture",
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
    compileTimeMs: 120,
    lastAttemptIdentity: null,
    pdfBytes: new Uint8Array([1, 2, 3]),
    lastCompileCheckpoint: {
      version: 1,
      projectId: PROJECT,
      mainDocument: "main.tex",
      projectRevision: revision,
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

async function renderWithPdf() {
  openProject();
  const view = render(<PreviewPane />);
  await screen.findByTestId("mock-pdf-viewer");
  await waitFor(() =>
    expect(screen.getByLabelText(zoomTriggerName(150))).toBeInTheDocument(),
  );
  return view;
}

beforeEach(() => {
  viewerStub.loadStatus = "ready";
  viewerStub.outlineItems = [];
  viewerStub.pages = 3;
  viewerStub.fitScales = {};
  viewerStub.activateOutlineItem.mockClear();
  viewerStub.gotoPage.mockClear();
  openPreviewWindow.mockClear();
  localStorage.clear();
  useTourStore.setState({ activeTourId: null });
  usePdfViewStore.setState({ page: 1 });
});

afterEach(() => {
  document.documentElement.style.removeProperty("font-size");
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

describe("PreviewPane toolbar", () => {
  it("moves controls into the menu when larger text makes them too wide", async () => {
    measureTools(TOOLS_ROOM);
    openProject();
    const view = render(<PreviewPane />);
    await screen.findByTestId("mock-pdf-viewer");
    expect(await screen.findByRole("button", { name: enPreview.actions.fullscreen })).toBeVisible();

    document.documentElement.style.fontSize = "22px";
    view.rerender(<PreviewPane />);
    expect(screen.queryByRole("button", { name: enPreview.actions.fullscreen })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: enPreview.search.open })).toBeVisible();
    expect(within(openPreviewMenu()).getByRole("menuitem", { name: enPreview.actions.fullscreen })).toBeVisible();
  });

  it("lays out every control with a resolved label", async () => {
    await renderWithPdf();
    for (const label of [
      enPreview.zoom.in,
      enPreview.zoom.out,
      enPreview.outline.open,
      enPreview.search.open,
      enPreview.pages.previous,
      enPreview.pages.next,
      enPreview.pages.number,
      enPreview.actions.invert,
      enPreview.actions.fullscreen,
      enPreview.actions.openWindow,
    ]) {
      expect(screen.getByLabelText(label), label).toBeInTheDocument();
    }
    expect(
      screen.getByText(enPreview.pages.ofTotal.replace("{{total}}", "3")),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(zoomTriggerName(150))).toBeInTheDocument();
    for (const label of [
      enPreview.pageLayout.single,
      enPreview.pageLayout.double,
      enPreview.actions.readerView,
      enPreview.actions.rotate,
      enPreview.actions.savePdf,
    ]) {
      expect(findPreviewControl(label), label).not.toBeNull();
      closePreviewMenus();
    }
  });

  it("zooms in and out from the toolbar buttons", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.zoom.in));
    await waitFor(() =>
      expect(screen.getByLabelText(zoomTriggerName(170))).toBeInTheDocument(),
    );
    await user.click(screen.getByLabelText(enPreview.zoom.out));
    await waitFor(() =>
      expect(screen.getByLabelText(zoomTriggerName(150))).toBeInTheDocument(),
    );
  });

  it("offers every zoom choice in the floating zoom menu", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(zoomTriggerName(150)));
    const menu = await screen.findByRole("menu");
    for (const label of [
      enPreview.zoom.fitToWidth,
      enPreview.zoom.fitToHeight,
      enPreview.zoom.reset,
    ]) {
      expect(within(menu).getByRole("menuitem", { name: label })).toBeInTheDocument();
    }
    await user.click(
      within(menu).getByRole("menuitem", { name: enPreview.zoom.reset }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(zoomTriggerName(100))).toBeInTheDocument(),
    );
  });

  it("switches the page layout and keeps the toggles and their indicator in sync", async () => {
    await renderWithPdf();
    const layout = (name: string) => screen.getByRole("button", { name });
    const lit = (name: string) =>
      (layout(name).closest('[data-tour="project-preview-zoom"] > div > *') as HTMLElement).querySelector(
        '[data-slot="tab-indicator"]',
      ) !== null;
    expect(layout(enPreview.pageLayout.single)).toHaveAttribute("aria-pressed", "true");
    expect(layout(enPreview.pageLayout.double)).toHaveAttribute("aria-pressed", "false");
    expect(lit(enPreview.pageLayout.single)).toBe(true);
    expect(lit(enPreview.pageLayout.double)).toBe(false);
    fireEvent.click(layout(enPreview.pageLayout.double));
    await waitFor(() => expect(screen.getByTestId("preview-pane")).toHaveAttribute("data-preview-layout", "double"));
    expect(layout(enPreview.pageLayout.double)).toHaveAttribute("aria-pressed", "true");
    expect(layout(enPreview.pageLayout.single)).toHaveAttribute("aria-pressed", "false");
    expect(lit(enPreview.pageLayout.double)).toBe(true);
    expect(lit(enPreview.pageLayout.single)).toBe(false);
  });

  it("lays the two-page view out as book spreads unless the setting pairs pages 1 and 2", async () => {
    await renderWithPdf();
    fireEvent.click(screen.getByRole("button", { name: enPreview.pageLayout.double }));
    await waitFor(() => expect(viewerStub.lastProps?.layout).toBe("book"));
    act(() => useSettingsStore.getState().setPdfBookSpreads(false));
    await waitFor(() => expect(viewerStub.lastProps?.layout).toBe("double"));
    act(() => useSettingsStore.getState().setPdfBookSpreads(true));
  });

  it("goes back to the fit the single page had when it leaves a two-page layout", async () => {
    await renderWithPdf();
    viewerStub.fitScales = { width: 1.2, height: 0.8 };
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(zoomTriggerName(150)));
    await user.click(await screen.findByRole("menuitem", { name: enPreview.zoom.fitToWidth }));
    await waitFor(() => expect(screen.getByLabelText(zoomTriggerName(120))).toBeInTheDocument());
    viewerStub.fitScales = { width: 0.9, height: 0.8 };
    fireEvent.click(screen.getByRole("button", { name: enPreview.pageLayout.double }));
    await waitFor(() => expect(screen.getByLabelText(zoomTriggerName(90))).toBeInTheDocument());
    viewerStub.fitScales = { width: 1.2, height: 0.8 };
    fireEvent.click(screen.getByRole("button", { name: enPreview.pageLayout.single }));
    await waitFor(() => expect(screen.getByLabelText(zoomTriggerName(120))).toBeInTheDocument());
  });

  it("shows the sidebar toggle only while the PDF itself sits next to the sidebar", async () => {
    useSettingsStore.setState({ viewMode: "pdf", showTree: true, assistantOpen: true, workspaceHidden: false, chatFloating: false });
    usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
    await renderWithPdf();
    const toggle = () => screen.queryByLabelText(enShell.dock.sidebar.hide);
    expect(toggle()).toBeInTheDocument();

    act(() => usePaneLayoutStore.getState().move("assistant", { kind: "pane", pane: "sidebar", side: "right" }));
    expect(toggle()).toBeNull();

    act(() => usePaneLayoutStore.getState().reset());
    act(() => useSettingsStore.setState({ viewMode: "split" }));
    expect(toggle()).toBeNull();
  });

  it("presses the invert and reader toggles", async () => {
    await renderWithPdf();
    const invert = () => screen.getByRole("button", { name: enPreview.actions.invert });
    fireEvent.click(invert());
    await waitFor(() => expect(invert()).toHaveAttribute("aria-pressed", "true"));
    const reader = () => screen.getByRole("button", { name: enPreview.actions.readerView });
    expect(reader()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(reader());
    await waitFor(() => expect(reader()).toHaveAttribute("aria-pressed", "true"));
  });

  it("passes the new rotation to the viewer", async () => {
    await renderWithPdf();
    expect(viewerStub.lastProps?.rotation).toBe(0);
    choosePreviewControl(enPreview.actions.rotate);
    await waitFor(() => expect(viewerStub.lastProps?.rotation).toBe(90));
  });

  it("opens and closes the search panel", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.search.open));
    const input = await screen.findByLabelText(enPreview.search.input);
    await user.type(input, "alpha");
    expect(input).toHaveValue("alpha");
    expect(screen.getByLabelText(enPreview.search.next)).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.search.previous)).toBeInTheDocument();
    await user.click(screen.getByLabelText(enPreview.search.close));
    await waitFor(() =>
      expect(screen.queryByLabelText(enPreview.search.input)).not.toBeInTheDocument(),
    );
  });

  it("says an outline is empty when the PDF has none", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.outline.open));
    expect(await screen.findByText(enPreview.outline.empty)).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.outline.panel)).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.outline.open)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const close = screen.getAllByRole("button", { name: enPreview.outline.close });
    await user.click(close[0]);
    await waitFor(() =>
      expect(screen.getByLabelText(enPreview.outline.open)).toHaveAttribute(
        "aria-pressed",
        "false",
      ),
    );
  });

  it("activates an outline entry the reader picks", async () => {
    viewerStub.outlineItems = [
      { id: "sec-1", title: "Method", external: false, children: [] },
    ];
    await renderWithPdf();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.outline.open));
    expect(await screen.findByRole("complementary", { name: enPreview.outline.panel })).not.toHaveAttribute("data-docked");
    await user.click(await screen.findByRole("button", { name: "Method" }));
    expect(viewerStub.activateOutlineItem).toHaveBeenCalledWith("sec-1");
    const closed = screen.getByRole("complementary", { name: enPreview.outline.panel });
    expect(closed).toHaveAttribute("data-state", "closed");
    expect(closed).toHaveAttribute("inert");
  });

  it("keeps the outline after the layout hides the preview and shows it again", async () => {
    viewerStub.outlineItems = [
      { id: "sec-1", title: "Method", external: false, children: [] },
    ];
    const view = await renderWithPdf();
    view.rerender(<PreviewPane active={false} />);
    view.rerender(<PreviewPane active />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.outline.open));
    expect(await screen.findByRole("button", { name: "Method" })).toBeInTheDocument();
    expect(screen.queryByText(enPreview.outline.loading)).toBeNull();
  });

  it("opens the save dialog with a name derived from the project title", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    choosePreviewControl(enPreview.actions.savePdf);
    const name = await screen.findByLabelText(enPreview.save.nameLabel);
    expect(name).toHaveValue("Toolbar_fixture.pdf");
    expect(screen.getByText(enPreview.save.description)).toBeInTheDocument();
    await user.click(
      screen.getAllByRole("button", { name: enPreview.save.close })[0],
    );
    await waitFor(() =>
      expect(screen.queryByLabelText(enPreview.save.nameLabel)).not.toBeInTheDocument(),
    );
  });

  it("hands the current compile state to a new preview window", async () => {
    await renderWithPdf();
    choosePreviewControl(enPreview.actions.openWindow);
    await waitFor(() => expect(openPreviewWindow).toHaveBeenCalledTimes(1));
  });

  it("logs a preview window that fails to open", async () => {
    const failure = new Error("window refused");
    openPreviewWindow.mockRejectedValueOnce(failure);
    await renderWithPdf();
    choosePreviewControl(enPreview.actions.openWindow);
    await waitFor(() =>
      expect(logError).toHaveBeenCalledWith("open preview window", failure),
    );
  });

  it("steps through the pages from the toolbar", async () => {
    await renderWithPdf();
    const user = userEvent.setup();
    expect(screen.getByLabelText(enPreview.pages.previous)).toBeDisabled();
    await user.click(screen.getByLabelText(enPreview.pages.next));
    expect(viewerStub.gotoPage).toHaveBeenCalledWith(2);
    const number = screen.getByLabelText(enPreview.pages.number);
    await user.clear(number);
    await user.type(number, "3");
    await user.tab();
    expect(viewerStub.gotoPage).toHaveBeenLastCalledWith(3);
  });

  it("explains a failed load and offers a retry", async () => {
    viewerStub.loadStatus = "invalid";
    openProject();
    render(<PreviewPane />);
    expect(await screen.findByText(enPreview.viewer.invalidTitle)).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: enPreview.viewer.retry });
    await act(async () => {
      retry.click();
    });
  });

  it("asks for the password of a locked PDF", async () => {
    viewerStub.loadStatus = "password_required";
    openProject();
    render(<PreviewPane />);
    expect(await screen.findByText(enPreview.password.title)).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.password.label)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: enPreview.password.submit }),
    ).toBeInTheDocument();
  });
});

describe("PreviewPane PDF review", () => {
  beforeAll(async () => {
    await loadNamespace("annotations");
  });

  afterEach(() => {
    annotationHosts.props = [];
    reviewHosts.props = [];
    useSettingsStore.setState({ pdfReview: false });
  });

  const lastReview = () =>
    reviewHosts.props.at(-1) as { build: string | null; onView: (view: unknown) => void; onPickView: () => void };

  it("adds the review's marks to the notes, swaps in a task's PDF and turns off jumping to the source", async () => {
    useSettingsStore.setState({ pdfReview: true });
    await renderWithPdf();
    await waitFor(() => expect(lastReview()?.build).toBeTruthy());
    const shownBuild = lastReview().build;
    expect(shownBuild).toBeTruthy();
    const note = { id: "n1", label: "1", rects: [] };
    const change = { id: "u1", label: "1", rects: [], tone: "change" };
    const pick = vi.fn();
    const toolbar = { view: { choice: "preview", fits: true, onChoose: pick }, showPage: vi.fn() };
    act(() => {
      (annotationHosts.props.at(-1) as { onView: (view: unknown) => void }).onView({ viewerProps: { marks: [note] }, toolbar: null });
      lastReview().onView({ marks: [change], annotationLayer: null, document: null, dock: null, toolbar });
    });
    await waitFor(() => expect(viewerStub.lastProps?.marks).toEqual([note, change]));
    fireEvent.click(await screen.findByTestId("pdf-review-view-diff"));
    expect(pick).toHaveBeenCalledExactlyOnceWith("diff");

    const bytes = new Uint8Array([4, 5]);
    act(() =>
      lastReview().onView({
        marks: [change],
        annotationLayer: null,
        document: { bytes, identity: "review:t:1" },
        dock: null,
        toolbar,
      }),
    );
    await waitFor(() => expect(viewerStub.lastProps).toMatchObject({ data: bytes, documentIdentity: "review:t:1" }));
    expect(viewerStub.lastProps?.marks).toEqual([change]);
    expect(viewerStub.lastProps?.onInverse).toBeUndefined();
    await waitFor(() => expect(lastReview()).toMatchObject({ build: "review:t:1" }));

    act(() => lastReview().onView(null));
    await waitFor(() => expect(viewerStub.lastProps?.documentIdentity).toBe(shownBuild));
  });

  it("puts the switch after the find tools and before the page tools in every view, leaves it out of the compile log, and drops the page tools in Diff", async () => {
    useSettingsStore.setState({ pdfReview: true });
    await renderWithPdf();
    await waitFor(() => expect(lastReview()?.build).toBeTruthy());
    const toolbar = { view: { choice: "preview", fits: true, onChoose: vi.fn() }, showPage: vi.fn() };
    const dock = { fill: false, size: 352, min: "18rem", max: "32rem", pageMin: "30rem", collapsible: true, label: "Resize", onLayout: () => {}, onSeparatorKey: () => {} };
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
    act(() => lastReview().onView({ marks: [], annotationLayer: null, document: null, dock, toolbar }));
    expect(await screen.findByTestId("pdf-review-view")).toBeInTheDocument();
    beside(findTools, pageTools);
    expect(screen.getByRole("button", { name: zoomTriggerName(150) })).toBeInTheDocument();
    act(() => lastReview().onView({ marks: [], annotationLayer: null, document: null, dock: { ...dock, fill: true }, toolbar }));
    await waitFor(() => expect(screen.queryByRole("button", { name: zoomTriggerName(150) })).toBeNull());
    beside([], windowTools);
    expect(screen.queryByRole("button", { name: enPreview.search.open })).toBeNull();
    expect(findPreviewControl(enPreview.actions.downloadPdf)).not.toBeNull();
    closePreviewMenus();
    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    expect(await screen.findByTestId("mock-log-pane")).toBeInTheDocument();
    expect(screen.queryByTestId("pdf-review-view")).toBeNull();
    act(() => lastReview().onPickView());
    await waitFor(() => expect(screen.queryByTestId("mock-log-pane")).toBeNull());
  });
});

describe("PreviewPane selection actions", () => {
  afterEach(() => {
    annotationHosts.props = [];
    useCommentsRail.setState({ canCompose: false });
    useSettingsStore.setState({ pdfReview: false });
  });

  it("offers PDF selections for comments when coauthors can comment, without turning on annotations", async () => {
    useSettingsStore.setState({ pdfReview: false });
    useCommentsRail.setState({ canCompose: false });
    const view = await renderWithPdf();
    expect(screen.queryByTestId("pdf-annotations-host")).not.toBeInTheDocument();
    act(() => useCommentsRail.setState({ canCompose: true }));
    view.rerender(<PreviewPane />);
    expect(await screen.findByTestId("pdf-annotations-host")).toBeInTheDocument();
    expect(annotationHosts.props.at(-1)).toMatchObject({ projectId: PROJECT, annotate: false, comment: true });
    act(() => useSettingsStore.setState({ pdfReview: true }));
    await waitFor(() => expect(annotationHosts.props.at(-1)).toMatchObject({ annotate: true, comment: true }));
    act(() => useCommentsRail.setState({ canCompose: false }));
    await waitFor(() => expect(annotationHosts.props.at(-1)).toMatchObject({ annotate: true, comment: false }));
    act(() => useSettingsStore.setState({ pdfReview: false }));
    await waitFor(() => expect(screen.queryByTestId("pdf-annotations-host")).not.toBeInTheDocument());
  });
});
