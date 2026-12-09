// @vitest-environment jsdom
import { loadNamespace } from "@/i18n";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfMark, PdfTextRun, PdfTextSelectionInfo } from "@oleafly/preview";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import type { PdfViewerHandle } from "@/components/pdf/PdfViewer";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import type { PdfAnnotation } from "@/lib/tauri";
import { useCommentsRail } from "@/components/collab/comments-rail";
import { useFilesStore } from "@/store/files";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useSettingsStore } from "@/store/settings";
import { create } from "zustand";
import { mainAnnotationPort } from "@/features/pdf-annotations/main-port";
import type { AnnotationPort } from "@/features/pdf-annotations/port";
import type { AiReviewDone, AiReviewStatus } from "@/features/pdf-review/ai-review-run";
import { stopAiReview, useAiReviewRun } from "@/features/pdf-review/ai-review-run";
import { DRAFT_MARK, PdfAnnotationsHost, usePdfAnnotations, type PdfAnnotationsView } from "./use-pdf-annotations";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  locateSource: vi.fn(),
  placeAnnotations: vi.fn(),
  handoffToAssistant: vi.fn(),
  ensureAiProviderOrOpenSettings: vi.fn(async () => true),
  gotoRect: vi.fn(),
  pdfPageText: vi.fn(async (): Promise<PdfTextRun[] | null> => null),
  sourceTexts: vi.fn((): Record<string, string> => ({})),
  sourceText: vi.fn((_path: string): string | null => null),
  sourceLineAt: vi.fn(),
  openFile: vi.fn(async (_path: string) => undefined),
  logWarning: vi.fn(async () => undefined),
  logError: vi.fn(async () => undefined),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
  reviewWithAi: vi.fn(),
  reviewModelName: vi.fn(async (): Promise<string | null> => "GLM-5.3"),
  reviewFailure: vi.fn((_error: unknown) => "The model took too long."),
  pickSavePath: vi.fn(),
  exportAnnotatedPdf: vi.fn(),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  pdfAnnotationsList: mocks.list,
  pdfAnnotationsAdd: mocks.add,
  pdfAnnotationsUpdate: mocks.update,
  pdfAnnotationsDelete: mocks.remove,
}));
vi.mock("@/features/pdf-annotations/locate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/pdf-annotations/locate")>()),
  locateSource: mocks.locateSource,
}));
vi.mock("@/features/pdf-annotations/place", () => ({ placeAnnotations: mocks.placeAnnotations }));
vi.mock("@/features/synctex", () => ({
  canUseSyncTexForCheckpoint: () => true,
  sourceText: mocks.sourceText,
  sourceLineAt: mocks.sourceLineAt,
}));
vi.mock("@/features/synctex-forward", () => ({ sourceTexts: mocks.sourceTexts, compiledSourceText: () => null }));
vi.mock("@/features/assistant-handoff", () => ({
  handoffToAssistant: mocks.handoffToAssistant,
  ensureAiProviderOrOpenSettings: mocks.ensureAiProviderOrOpenSettings,
}));
vi.mock("@/components/pdf/pdfController", () => ({
  gotoRect: mocks.gotoRect,
  pdfPageText: mocks.pdfPageText,
  pdfClientRect: () => null,
}));
vi.mock("@/lib/log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/log")>()),
  logWarning: mocks.logWarning,
  logError: mocks.logError,
}));
vi.mock("@/lib/toast", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/toast")>();
  return {
    ...original,
    toast: { ...original.toast, info: mocks.toastInfo, success: mocks.toastSuccess },
    notifyError: mocks.notifyError,
  };
});
vi.mock("@/features/pdf-review/ai-review", () => ({
  reviewWithAi: mocks.reviewWithAi,
  reviewModelName: mocks.reviewModelName,
  reviewFailure: mocks.reviewFailure,
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/features/pdf-review/export", () => ({
  exportAnnotatedPdf: mocks.exportAnnotatedPdf,
  exportFileName: () => "paper-annotated.pdf",
}));

const PLACING = { timeout: 5_000 };
const strings = enAnnotations;

const selection: PdfTextSelectionInfo = {
  page: 3,
  rects: [{ page: 3, x: 10, y: 20, width: 100, height: 12 }],
  text: "a claim that needs a citation",
  before: "We make ",
  after: " here.",
  start: { page: 3, x: 11, y: 26 },
  end: { page: 3, x: 109, y: 26 },
  clientRect: { left: 40, top: 60, width: 100, height: 12 },
};

const source = { path: "main.tex", startLine: 4, endLine: 4, excerpt: "We make a claim that needs a citation here." };

function note(patch: Partial<PdfAnnotation> = {}): PdfAnnotation {
  return {
    id: "n1",
    number: 1,
    kind: "comment",
    comment: "Cite it",
    quote: { text: selection.text, before: selection.before, after: selection.after },
    page: 3,
    source,
    boxes: selection.rects,
    build: "build-1",
    origin: "pdf",
    status: "draft",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

let latest: ReturnType<typeof usePdfAnnotations> | null = null;

function Harness({
  build = "build-1",
  ready = true,
  annotate = true,
  comment = false,
  checkpoint = null,
  port = mainAnnotationPort,
}: Readonly<{
  build?: string;
  ready?: boolean;
  annotate?: boolean;
  comment?: boolean;
  checkpoint?: CompileSuccessCheckpoint | null;
  port?: AnnotationPort;
}>) {
  const annotations = usePdfAnnotations({
    port,
    projectId: "project",
    annotate,
    comment,
    build,
    documentReady: ready,
    checkpoint,
    pdfRef: { current: { gotoPage: vi.fn() } as unknown as PdfViewerHandle },
    containerRef: { current: document.body },
  });
  latest = annotations;
  return (
    <div>
      {annotations.overlay}
      {annotations.panel}
    </div>
  );
}

async function mount(items: PdfAnnotation[] = []) {
  mocks.list.mockResolvedValue({ items, readOnly: false, setAside: false });
  const view = render(<Harness />);
  await waitFor(() => expect(usePdfAnnotationsStore.getState().loaded).toBe(true));
  await waitFor(() => expect(latest?.toolbar).not.toBeNull());
  return view;
}

function select() {
  act(() => latest?.viewerProps.onSelectText?.(selection));
}

beforeAll(async () => {
  await Promise.all([
    import("./PdfAnnotationComposer"),
    import("./PdfAnnotationsPanel"),
    import("@oleafly/preview/pdfMarks"),
    import("@oleafly/preview/pdfQuote"),
    loadNamespace("annotations"),
  ]);
}, 120_000);

beforeEach(() => {
  vi.clearAllMocks();
  latest = null;
  stopAiReview();
  useAiReviewRun.setState({ projectId: null, status: null, done: null });
  localStorage.clear();
  usePdfAnnotationsStore.setState({
    projectId: null,
    items: [],
    loaded: false,
    readOnly: false,
    setAside: false,
    activeId: null,
    error: null,
  });
  mocks.placeAnnotations.mockResolvedValue([]);
  mocks.locateSource.mockResolvedValue(source);
  mocks.pdfPageText.mockResolvedValue(null);
  mocks.sourceTexts.mockReturnValue({});
  mocks.sourceText.mockReturnValue(null);
  mocks.openFile.mockImplementation(async (path: string) => {
    useFilesStore.setState({ activePath: path });
  });
  useFilesStore.setState({ projectId: "project", activePath: "notes.md", openFile: mocks.openFile });
  useCommentsRail.setState({ visible: true, canCompose: true, request: null });
  useSettingsStore.setState({ railTab: "files", showTree: false });
  mocks.update.mockImplementation(async () => usePdfAnnotationsStore.getState().items);
});

describe("usePdfAnnotations", () => {
  it("saves a comment right away with the quote and its context, then finds the source", async () => {
    await mount();
    select();
    mocks.add.mockResolvedValue(note({ source: null }));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "Cite it");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    expect(mocks.add).toHaveBeenCalledWith("project", {
      kind: "comment",
      comment: "Cite it",
      quote: { text: selection.text, before: selection.before, after: selection.after },
      page: 3,
      source: null,
      boxes: selection.rects,
      build: "build-1",
      origin: "pdf",
    });
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith("project", [{ id: "n1", source }]));
  });

  it("saves a region with the text inside it and finds its source by that text when SyncTeX can't", async () => {
    await mount();
    mocks.pdfPageText.mockResolvedValue([
      { str: "Highlighted code", x: 72, top: 100, width: 160, height: 14 },
      { str: "def greet(name):", x: 80, top: 130, width: 160, height: 10 },
      { str: "Next section", x: 72, top: 180, width: 120, height: 14 },
    ]);
    mocks.locateSource.mockResolvedValue(null);
    mocks.sourceTexts.mockReturnValue({ "main.tex": "\\section*{Highlighted code}\ndef greet(name):\n" });
    mocks.add.mockResolvedValue(note({ kind: "region", source: null }));
    act(() =>
      latest?.viewerProps.onSelectRegion?.({
        page: 3,
        rect: { page: 3, x: 75, y: 125, width: 200, height: 20 },
        clientRect: { left: 75, top: 125, width: 200, height: 20 },
      }),
    );
    await userEvent.type(await screen.findByRole("textbox", {}, PLACING), "What is this?");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() =>
      expect(mocks.add).toHaveBeenCalledWith(
        "project",
        expect.objectContaining({
          kind: "region",
          comment: "What is this?",
          quote: { text: "def greet(name):", before: "Highlighted code", after: "Next section" },
        }),
      ),
    );
    await waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith("project", [
        { id: "n1", source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "def greet(name):" } },
      ]),
    );
  });

  it("draws a region or a passage on the page while its comment is written, until it is cancelled or saved", async () => {
    await mount();
    const drafts = () => latest?.viewerProps.marks?.filter((mark) => mark.id === DRAFT_MARK) ?? [];
    const rect = { page: 3, x: 75, y: 125, width: 200, height: 20 };
    act(() => latest?.viewerProps.onSelectRegion?.({ page: 3, rect, clientRect: { left: 75, top: 125, width: 200, height: 20 } }));
    expect(drafts()).toEqual([{ id: DRAFT_MARK, label: "", rects: [rect], active: true, badge: false }]);
    act(() => latest?.toolbar?.toggleMarks());
    expect(drafts()).toHaveLength(1);
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.cancel }, PLACING));
    expect(drafts()).toEqual([]);

    select();
    expect(drafts()).toEqual([]);
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    expect(drafts()).toEqual([expect.objectContaining({ rects: selection.rects, badge: false })]);
    mocks.add.mockResolvedValue(note());
    await userEvent.type(screen.getByRole("textbox"), "Cite it");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() => expect(drafts()).toEqual([]));
  });

  it("adds a delete note straight from the action", async () => {
    await mount();
    select();
    mocks.add.mockResolvedValue(note({ kind: "delete", comment: "" }));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.delete }, PLACING));
    expect(mocks.add).toHaveBeenCalledWith("project", expect.objectContaining({ kind: "delete", comment: "" }));
  });

  it("draws only notes placed on the PDF on screen", async () => {
    await mount([
      note(),
      note({ id: "n2", number: 2, build: "old" }),
      note({ id: "n3", number: 3, placement: "needsPlacing" }),
    ]);
    const marks = latest?.viewerProps.marks as readonly PdfMark[];
    expect(marks.map((mark) => mark.id)).toEqual(["n1"]);
  });

  it("hides the notes on the PDF until they are shown again", async () => {
    await mount([note()]);
    expect(latest?.toolbar?.marksShown).toBe(true);
    act(() => latest?.toolbar?.toggleMarks());
    expect(latest?.toolbar?.marksShown).toBe(false);
    expect(latest?.viewerProps.marks).toEqual([]);
    act(() => latest?.toolbar?.toggleMarks());
    expect((latest?.viewerProps.marks ?? []).map((mark) => mark.id)).toEqual(["n1"]);
  });

  it("places notes from an earlier PDF again when a new one loads", async () => {
    const view = await mount([note({ build: "old" })]);
    await waitFor(
      () => expect(mocks.placeAnnotations).toHaveBeenCalledWith([note({ build: "old" })], "build-1", expect.anything()),
      PLACING,
    );
    mocks.placeAnnotations.mockResolvedValue([{ id: "n1", build: "build-2", boxes: [], placement: "needsPlacing" }]);
    view.rerender(<Harness build="build-2" />);
    await waitFor(
      () =>
        expect(mocks.update).toHaveBeenCalledWith("project", [
          { id: "n1", build: "build-2", boxes: [], placement: "needsPlacing" },
        ]),
      PLACING,
    );
  });

  it("waits for the new PDF to load before placing notes again", async () => {
    mocks.list.mockResolvedValue({ items: [note({ build: "old" })], readOnly: false, setAside: false });
    const view = render(<Harness ready={false} />);
    await waitFor(() => expect(usePdfAnnotationsStore.getState().loaded).toBe(true));
    expect(mocks.placeAnnotations).not.toHaveBeenCalled();
    view.rerender(<Harness ready />);
    await waitFor(() => expect(mocks.placeAnnotations).toHaveBeenCalledTimes(1), PLACING);
  });

  it("places a lost note again on a new selection", async () => {
    await mount([note({ placement: "needsPlacing", boxes: [], build: "old" })]);
    act(() => latest?.toolbar?.togglePanel());
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.placeAgain }));
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.placeHere }));
    expect(mocks.update).toHaveBeenCalledWith("project", [
      {
        id: "n1",
        quote: { text: selection.text, before: selection.before, after: selection.after },
        page: 3,
        boxes: selection.rects,
        build: "build-1",
        placement: "placed",
        source: null,
      },
    ]);
  });

  it("keeps a comment you are writing when a new PDF arrives", async () => {
    const view = await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "Half a thought");
    view.rerender(<Harness build="build-2" />);
    expect(screen.getByRole("textbox")).toHaveValue("Half a thought");
  });

  it("keeps the comment and says so when it can't be saved", async () => {
    await mount();
    select();
    mocks.add.mockRejectedValue(new Error("disk full"));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "Cite it");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() => expect(screen.getAllByText(/disk full/).length).toBeGreaterThan(0));
    expect(screen.getByRole("textbox")).toHaveValue("Cite it");
  });

  it("sends the picked notes to the assistant as context chips", async () => {
    await mount([note(), note({ id: "n2", number: 2, status: "resolved" })]);
    act(() => latest?.toolbar?.togglePanel());
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.send.replace("{{n}}", "1") }));
    await waitFor(() =>
      expect(mocks.handoffToAssistant).toHaveBeenCalledWith("", {
        autoSend: false,
        context: [{ id: "pdfAnnotation:n1", kind: "pdfAnnotation", refId: "n1", label: "1 · main.tex:4" }],
      }),
    );
  });
});

describe("annotations in either window", () => {
  const published = create<{ status: AiReviewStatus | null; done: AiReviewDone | null; places: boolean }>(() => ({
    status: null,
    done: null,
    places: true,
  }));
  const elsewhere: AnnotationPort = {
    ...mainAnnotationPort,
    useAiReview: () => published((state) => state.status),
    useAiReviewDone: () => published((state) => state.done),
    usePlacesHere: () => published((state) => state.places),
  };

  beforeEach(() => published.setState({ status: null, done: null, places: true }));

  it("keeps a half-written annotation for the other window and gives it back only on the same PDF", async () => {
    const view = await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "a better word");
    const key = "oleafly.pdf.annotationDraft.project";
    await waitFor(() => expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toMatchObject({ kind: "replace", text: "a better word" }));
    view.unmount();
    expect(localStorage.getItem(key)).not.toBeNull();

    const other = render(<Harness build="build-2" />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    expect(screen.queryByRole("textbox")).toBeNull();
    other.unmount();

    render(<Harness />);
    expect(await screen.findByRole("textbox", {}, PLACING)).toHaveValue("a better word");
    expect(latest?.viewerProps.marks?.some((mark) => mark.id === DRAFT_MARK)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: strings.composer.cancel }));
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  });

  it("keeps a half-written annotation it gave back when the person clicks elsewhere, as when the PDF moves to its own window", async () => {
    const first = await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "a better word");
    const key = "oleafly.pdf.annotationDraft.project";
    await waitFor(() => expect(localStorage.getItem(key)).not.toBeNull());
    first.unmount();

    render(<Harness />);
    expect(await screen.findByRole("textbox", {}, PLACING)).toHaveValue("a better word");
    await userEvent.click(document.body);
    expect(screen.getByRole("textbox")).toHaveValue("a better word");
    expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toMatchObject({ kind: "replace", text: "a better word" });
  });

  it("closes the actions on Escape, and keeps an annotation open on Escape while its text is being typed", async () => {
    await mount();
    select();
    await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: strings.composer.action.replace })).toBeNull());

    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "a better word");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox")).toHaveValue("a better word");
  });

  it("shows a review that runs in the main window, and reports its result only where it was watched", async () => {
    published.setState({ done: { seq: 4, added: 9, dropped: 0 } });
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    render(<Harness port={elsewhere} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(latest?.toolbar?.panelOpen).toBe(false);

    act(() => published.setState({ status: { running: true, model: "GLM-5.3", failure: null } }));
    act(() => latest?.toolbar?.togglePanel());
    await waitFor(() => expect(screen.getByTestId("ai-review-status")).toHaveTextContent("Reviewing with GLM-5.3…"));
    act(() => latest?.toolbar?.togglePanel());
    act(() => published.setState({ status: null, done: { seq: 5, added: 1, dropped: 0 } }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith("Added 1 finding."));
    expect(latest?.toolbar?.panelOpen).toBe(true);
  });

  it("leaves placing notes again to the window that shows the PDF", async () => {
    published.setState({ places: false });
    mocks.list.mockResolvedValue({ items: [note({ build: "old" })], readOnly: false, setAside: false });
    render(<Harness port={elsewhere} />);
    await waitFor(() => expect(usePdfAnnotationsStore.getState().loaded).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mocks.placeAnnotations).not.toHaveBeenCalled();
    act(() => published.setState({ places: true }));
    await waitFor(() => expect(mocks.placeAnnotations).toHaveBeenCalledTimes(1), PLACING);
  });
});

describe("AI review and export from the annotations list", () => {
  const checkpoint = { mainDocument: "main.tex" } as CompileSuccessCheckpoint;

  async function openPanel(items: PdfAnnotation[], withCheckpoint = false) {
    mocks.list.mockResolvedValue({ items, readOnly: false, setAside: false });
    render(<Harness checkpoint={withCheckpoint ? checkpoint : null} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
  }

  it("adds the AI review's findings and says how many it added and left out", async () => {
    mocks.reviewWithAi.mockResolvedValueOnce({ added: 2, dropped: 1 }).mockResolvedValueOnce({ added: 0, dropped: 0 });
    await openPanel([note()]);
    const button = await screen.findByRole("button", { name: strings.panel.aiReview });
    await userEvent.click(button);
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(
        "Added 2 findings. 1 finding didn't match the source, so it was left out.",
      ),
    );
    expect(mocks.reviewWithAi).toHaveBeenCalledWith("project", expect.any(AbortSignal));
    await userEvent.click(button);
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.panel.aiNone));
  });

  it("asks for an AI provider first and says in the list what went wrong and what to do", async () => {
    await openPanel([note()]);
    const button = await screen.findByRole("button", { name: strings.panel.aiReview });
    mocks.ensureAiProviderOrOpenSettings.mockResolvedValueOnce(false);
    await userEvent.click(button);
    expect(mocks.reviewWithAi).not.toHaveBeenCalled();
    const error = new Error("[timeout] The request timed out.");
    mocks.reviewWithAi.mockRejectedValueOnce(error);
    await userEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("The model took too long.");
    expect(mocks.reviewFailure).toHaveBeenCalledWith(error);
    expect(mocks.logError).toHaveBeenCalledWith("review the document with AI", error);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    await waitFor(() => expect(button).toBeEnabled());
  });

  it("says which model is reviewing and stops the review on Cancel", async () => {
    let signal: AbortSignal | undefined;
    mocks.reviewWithAi.mockImplementationOnce((_project: string, given: AbortSignal) => {
      signal = given;
      return new Promise(() => {});
    });
    await openPanel([note()]);
    const button = await screen.findByRole("button", { name: strings.panel.aiReview });
    await userEvent.click(button);
    await waitFor(() =>
      expect(screen.getByTestId("ai-review-status")).toHaveTextContent("Reviewing with GLM-5.3…"),
    );
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId("ai-review-status")).toBeNull();
    await waitFor(() => expect(button).toBeEnabled());
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("exports the shown PDF with its notes to the file the user picks", async () => {
    const items = [note()];
    await openPanel(items, true);
    const button = await screen.findByRole("button", { name: strings.panel.export });
    mocks.pickSavePath.mockResolvedValueOnce(null).mockResolvedValueOnce("/papers/paper-annotated.pdf");
    await userEvent.click(button);
    await waitFor(() => expect(mocks.pickSavePath).toHaveBeenCalledTimes(1));
    expect(mocks.exportAnnotatedPdf).not.toHaveBeenCalled();
    await userEvent.click(button);
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(strings.panel.exported));
    expect(mocks.pickSavePath).toHaveBeenLastCalledWith({
      defaultPath: "paper-annotated.pdf",
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    expect(mocks.exportAnnotatedPdf).toHaveBeenCalledWith("project", "main.tex", "/papers/paper-annotated.pdf", items, "build-1");
    const error = new Error("disk full");
    mocks.pickSavePath.mockResolvedValueOnce("/papers/again.pdf");
    mocks.exportAnnotatedPdf.mockRejectedValueOnce(error);
    await userEvent.click(button);
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith("export the PDF with annotations", error, strings.panel.exportFailed),
    );
  });

  it("does nothing on export before a PDF has compiled", async () => {
    await openPanel([note()]);
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.export }));
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
  });
});

describe("commenting for coauthors from a PDF selection", () => {
  const paper = [
    String.raw`\documentclass{article}`,
    String.raw`\begin{document}`,
    "Intro.",
    "We make a claim that needs a citation here.",
    String.raw`\end{document}`,
  ].join("\n");
  const coauthors = strings.composer.coauthors;

  function sourceFound() {
    mocks.sourceLineAt.mockResolvedValue({ path: "main.tex", line: 4, column: null });
    mocks.sourceText.mockImplementation((path: string) => (path === "main.tex" ? paper : null));
  }

  async function mountOnly(props: { annotate?: boolean; comment?: boolean } = {}) {
    mocks.list.mockResolvedValue({ items: [], readOnly: false, setAside: false });
    render(<Harness annotate={props.annotate ?? false} comment={props.comment ?? true} />);
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("offers only the coauthor comment while annotations are off, with no notes, toolbar or panel", async () => {
    await mountOnly();
    select();
    expect(await screen.findByRole("button", { name: coauthors })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: strings.composer.action.comment })).toBeNull();
    expect(screen.queryByRole("button", { name: strings.composer.action.delete })).toBeNull();
    expect(latest?.toolbar).toBeNull();
    expect(latest?.viewerProps.marks).toEqual([]);
    expect(latest?.viewerProps.regionSelect).toBe(false);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: strings.panel.title })).toBeNull();
  });

  it("offers both while annotations are on, and no coauthor comment when comments aren't open", async () => {
    await mount();
    select();
    expect(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: coauthors })).toBeNull();
    cleanup();
    await mountOnly({ annotate: true, comment: true });
    select();
    expect(await screen.findByRole("button", { name: coauthors })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: strings.composer.action.comment })).toBeInTheDocument();
  });

  it("maps the selection to its source words and opens the comment composer on them in that file", async () => {
    sourceFound();
    await mountOnly();
    select();
    await userEvent.click(await screen.findByRole("button", { name: coauthors }));
    const from = paper.indexOf("a claim");
    await waitFor(() =>
      expect(useCommentsRail.getState().request).toEqual({
        path: "main.tex",
        from,
        to: from + "a claim that needs a citation".length,
        quote: "a claim that needs a citation",
      }),
    );
    expect(mocks.sourceLineAt).toHaveBeenCalledWith(3, 11, 26, null);
    expect(mocks.openFile).toHaveBeenCalledWith("main.tex");
    expect(useSettingsStore.getState()).toMatchObject({ railTab: "comments", showTree: true });
    expect(screen.queryByRole("button", { name: coauthors })).toBeNull();
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it("says so and keeps the selection when the passage isn't in the source", async () => {
    mocks.sourceLineAt.mockResolvedValue(null);
    await mountOnly();
    select();
    await userEvent.click(await screen.findByRole("button", { name: coauthors }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.noSource));
    expect(mocks.logWarning).toHaveBeenCalledWith("comment on a PDF selection", expect.stringContaining("page 3"));
    expect(useCommentsRail.getState().request).toBeNull();
    expect(mocks.openFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: coauthors })).toBeEnabled();
  });

  it("treats a mapping that breaks like one that finds nothing, and logs why", async () => {
    mocks.sourceLineAt.mockRejectedValue(new Error("synctex crashed"));
    await mountOnly();
    select();
    await userEvent.click(await screen.findByRole("button", { name: coauthors }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.noSource));
    expect(mocks.logError).toHaveBeenCalledWith("comment on a PDF selection", expect.any(Error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reports a file that couldn't be opened", async () => {
    sourceFound();
    const failure = new Error("locked");
    mocks.openFile.mockRejectedValueOnce(failure);
    await mountOnly();
    select();
    await userEvent.click(await screen.findByRole("button", { name: coauthors }));
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith("comment on a PDF selection", failure, strings.composer.commentFailed),
    );
    expect(useCommentsRail.getState().request).toBeNull();
  });

  it("says so when comments closed while the file was opening", async () => {
    sourceFound();
    mocks.openFile.mockImplementationOnce(async (path: string) => {
      useCommentsRail.setState({ canCompose: false });
      useFilesStore.setState({ activePath: path });
    });
    await mountOnly();
    select();
    await userEvent.click(await screen.findByRole("button", { name: coauthors }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.commentsClosed));
    expect(mocks.logWarning).toHaveBeenCalledWith("comment on a PDF selection", expect.stringContaining("main.tex"));
    expect(useCommentsRail.getState().request).toBeNull();
  });
});

describe("PdfAnnotationsHost", () => {
  it("hands its viewer props and toolbar to the preview, docks its list beside the page, and clears them when it goes", async () => {
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    const views: (PdfAnnotationsView | null)[] = [];
    const onView = vi.fn((view: PdfAnnotationsView | null) => void views.push(view));
    const slot = document.createElement("div");
    const dock = document.createElement("div");
    document.body.append(slot, dock);
    const host = (
      <PdfAnnotationsHost
        port={mainAnnotationPort}
        projectId="project"
        annotate
        comment={false}
        build="build-1"
        documentReady
        checkpoint={null}
        pdfRef={{ current: null }}
        containerRef={{ current: document.body }}
        slot={slot}
        dock={dock}
        onView={onView}
      />
    );
    const view = render(host);
    await waitFor(() => expect(views.at(-1)?.toolbar?.count).toBe(1));
    const reported = onView.mock.calls.length;
    view.rerender(host);
    expect(onView).toHaveBeenCalledTimes(reported);

    expect(within(dock).queryByText("Cite it")).not.toBeInTheDocument();
    act(() => views.at(-1)?.toolbar?.togglePanel());
    expect(await within(dock).findByText("Cite it")).toBeInTheDocument();
    expect(within(slot).queryByText("Cite it")).not.toBeInTheDocument();
    expect(dock.querySelector("#pdf-annotations-panel")?.getAttribute("data-docked")).toBe("true");

    view.unmount();
    expect(views.at(-1)).toBeNull();
    slot.remove();
    dock.remove();
  });
});
