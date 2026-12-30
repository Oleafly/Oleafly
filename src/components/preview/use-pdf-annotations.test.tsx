// @vitest-environment jsdom
import { loadNamespace } from "@/i18n";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import type { PlaceDeps } from "@/features/pdf-annotations/place";
import type { AnnotationPort } from "@/features/pdf-annotations/port";
import type { AiReviewDone, AiReviewStatus } from "@/features/pdf-review/ai-review-run";
import { stopAiReview, useAiReviewRun } from "@/features/pdf-review/ai-review-run";
import {
  annotationsHostFor,
  DRAFT_MARK,
  PdfAnnotationsHost,
  usePdfAnnotations,
  type PdfAnnotationsView,
} from "./use-pdf-annotations";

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
  toastError: vi.fn(),
  notifyError: vi.fn(),
  reviewWithAi: vi.fn(),
  edit: vi.fn(async (): Promise<string> => "inline"),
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
    toast: { ...original.toast, info: mocks.toastInfo, success: mocks.toastSuccess, error: mocks.toastError },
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

function added(item: PdfAnnotation) {
  return { added: [item], items: [...usePdfAnnotationsStore.getState().items, item], revision: 1 };
}

const editing: AnnotationPort = { ...mainAnnotationPort, edit: mocks.edit as AnnotationPort["edit"] };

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
  mocks.update.mockImplementation(async () => ({ items: usePdfAnnotationsStore.getState().items, revision: 1 }));
  mocks.remove.mockImplementation(async () => ({ items: [], revision: 1 }));
});

describe("usePdfAnnotations", () => {
  it("saves a comment with the quote, its context and its source in one write", async () => {
    await mount();
    select();
    mocks.add.mockResolvedValue(added(note()));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    expect(await screen.findByText("p. 3 → main.tex:4")).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox"), "Cite it");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    expect(mocks.add).toHaveBeenCalledWith("project", [
      {
        kind: "comment",
        comment: "Cite it",
        quote: { text: selection.text, before: selection.before, after: selection.after },
        page: 3,
        source,
        boxes: selection.rects,
        build: "build-1",
        origin: "pdf",
      },
    ]);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.locateSource).toHaveBeenCalledTimes(1);
  });

  it("saves a requested revision without any text, and says when the source isn't found", async () => {
    mocks.locateSource.mockResolvedValue(null);
    await mount();
    select();
    mocks.add.mockResolvedValue(added(note({ comment: "", intent: "shorten", source: null })));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    expect(await screen.findByText("p. 3, source not found")).toBeTruthy();
    const save = screen.getByRole("button", { name: strings.composer.save });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: strings.composer.intent.shorten }));
    expect(screen.getByRole("button", { name: strings.composer.intent.shorten })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(save);
    expect(mocks.add).toHaveBeenCalledWith("project", [expect.objectContaining({ comment: "", intent: "shorten", source: null })]);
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
    mocks.add.mockResolvedValue(added(note({ kind: "region" })));
    act(() =>
      latest?.viewerProps.onSelectRegion?.({
        page: 3,
        rect: { page: 3, x: 75, y: 125, width: 200, height: 20 },
        clientRect: { left: 75, top: 125, width: 200, height: 20 },
      }),
    );
    await userEvent.type(await screen.findByRole("textbox", {}, PLACING), "What is this?");
    expect(within(screen.getByRole("dialog", { name: strings.composer.title })).queryByRole("radiogroup")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() =>
      expect(mocks.add).toHaveBeenCalledWith("project", [
        expect.objectContaining({
          kind: "region",
          comment: "What is this?",
          quote: { text: "def greet(name):", before: "Highlighted code", after: "Next section" },
          source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "def greet(name):" },
        }),
      ]),
    );
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("still saves a region whose text can't be read, with no quote", async () => {
    const failure = new Error("page text unavailable");
    await mount();
    mocks.pdfPageText.mockRejectedValue(failure);
    mocks.locateSource.mockResolvedValue(null);
    mocks.add.mockResolvedValue(added(note({ kind: "region" })));
    act(() =>
      latest?.viewerProps.onSelectRegion?.({
        page: 3,
        rect: { page: 3, x: 75, y: 125, width: 200, height: 20 },
        clientRect: { left: 75, top: 125, width: 200, height: 20 },
      }),
    );
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("read the text in a PDF region", failure), PLACING);
    await userEvent.type(await screen.findByRole("textbox", {}, PLACING), "What is this?");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() =>
      expect(mocks.add).toHaveBeenCalledWith("project", [
        expect.objectContaining({ kind: "region", comment: "What is this?", quote: { text: "", before: "", after: "" } }),
      ]),
    );
  });
  it("draws a region or a passage on the page while its comment is written, until it is closed or saved", async () => {
    await mount();
    const drafts = () => latest?.viewerProps.marks?.filter((mark) => mark.id === DRAFT_MARK) ?? [];
    const rect = { page: 3, x: 75, y: 125, width: 200, height: 20 };
    act(() => latest?.viewerProps.onSelectRegion?.({ page: 3, rect, clientRect: { left: 75, top: 125, width: 200, height: 20 } }));
    expect(drafts()).toEqual([{ id: DRAFT_MARK, label: "", rects: [rect], active: true, badge: false }]);
    act(() => latest?.toolbar?.toggle());
    act(() => latest?.toolbar?.toggle());
    expect(latest?.toolbar?.shown).toBe(false);
    expect(drafts()).toHaveLength(1);
    await screen.findByRole("textbox", {}, PLACING);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(drafts()).toEqual([]));
    expect(mocks.toastInfo).not.toHaveBeenCalled();

    select();
    expect(drafts()).toEqual([]);
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    expect(drafts()).toEqual([expect.objectContaining({ rects: selection.rects, badge: false })]);
    mocks.add.mockResolvedValue(added(note()));
    await userEvent.type(screen.getByRole("textbox"), "Cite it");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    await waitFor(() => expect(drafts()).toEqual([]));
  });
  it("opens a delete with an optional reason, and switches kind without losing the text", async () => {
    await mount();
    select();
    mocks.add.mockResolvedValue(added(note({ kind: "delete", comment: "" })));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.delete }, PLACING));
    expect(mocks.add).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: strings.composer.label.delete })).toHaveAttribute("placeholder", strings.composer.placeholder.delete);
    await userEvent.type(screen.getByRole("textbox"), "Repeats the abstract");
    await userEvent.click(screen.getByRole("radio", { name: strings.composer.action.comment }));
    expect(screen.getByRole("textbox", { name: strings.composer.label.comment })).toHaveValue("Repeats the abstract");
    await userEvent.click(screen.getByRole("radio", { name: strings.composer.action.delete }));
    await userEvent.clear(screen.getByRole("textbox"));
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    expect(mocks.add).toHaveBeenCalledWith("project", [expect.objectContaining({ kind: "delete", comment: "" })]);
  });

  it("fills a replacement with the quote, shows the word changes, and keeps typed quotes exactly", async () => {
    await mount();
    select();
    mocks.add.mockResolvedValue(added(note({ kind: "replace", comment: "a claim we support" })));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING));
    const field = screen.getByRole("textbox", { name: strings.composer.label.replace });
    expect(field).toHaveValue(selection.text);
    expect(field).toHaveAttribute("spellcheck", "false");
    await userEvent.clear(field);
    await userEvent.type(field, 'a "claim" -- we support');
    expect(screen.getByText("a")).toBeTruthy();
    expect(document.querySelector(".line-through")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    expect(mocks.add).toHaveBeenCalledWith("project", [expect.objectContaining({ kind: "replace", comment: 'a "claim" -- we support' })]);
  });

  it("only saves a comment, even with Shift, and saves and applies a replacement through the port", async () => {
    mocks.list.mockResolvedValue({ items: [], readOnly: false, setAside: false });
    render(<Harness port={editing} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    select();
    const comment = note({ intent: "clarify" });
    mocks.add.mockResolvedValueOnce(added(comment));
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.click(screen.getByRole("button", { name: strings.composer.intent.clarify }));
    await userEvent.type(screen.getByRole("textbox"), "{Shift>}{Meta>}{Enter}{/Meta}{/Shift}");
    await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(1));
    expect(mocks.edit).not.toHaveBeenCalled();

    select();
    const replace = note({ id: "n2", kind: "replace", comment: "x" });
    mocks.add.mockResolvedValueOnce(added(replace));
    mocks.edit.mockResolvedValueOnce("noSource");
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "{Shift>}{Meta>}{Enter}{/Meta}{/Shift}");
    expect(mocks.add).toHaveBeenCalledTimes(1);
    await userEvent.type(screen.getByRole("textbox"), "x{Shift>}{Meta>}{Enter}{/Meta}{/Shift}");
    await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith("project", replace, "apply"));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.noSource));
  });
  it("counts only open notes on the toolbar, and colours and describes each pin", async () => {
    await mount([note(), note({ id: "n2", number: 2, status: "resolved" }), note({ id: "n3", number: 3, origin: "aiReview" })]);
    expect(latest?.toolbar?.count).toBe(2);
    const marks = latest?.viewerProps.marks ?? [];
    expect(marks.map((mark) => [mark.id, mark.tone])).toEqual([
      ["n1", "note"],
      ["n3", "finding"],
    ]);
    expect(marks[0]?.tip).toContain("Cite it");
  });

  it("shows a pin's note in a bubble when the pointer rests on it", async () => {
    await mount([note()]);
    const pin = document.createElement("button");
    pin.className = "pdf-mark-badge";
    pin.dataset.markId = "n1";
    pin.dataset.tooltip = "1 · You · Comment";
    document.body.append(pin);
    const stray = document.createElement("button");
    stray.dataset.markId = "gone";
    stray.dataset.tooltip = "Gone";
    document.body.append(stray);
    try {
      await userEvent.hover(pin);
      const bubble = await screen.findByRole("tooltip", {}, { timeout: 1500 });
      expect(bubble).toHaveTextContent(strings.bubble.you);
      expect(bubble).toHaveTextContent("Cite it");
      await userEvent.hover(stray);
      await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Gone"));
    } finally {
      pin.remove();
      stray.remove();
    }
  });

  it("says when the source can't be edited from a note, and when the edit fails", async () => {
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    render(<Harness port={editing} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
    mocks.edit.mockResolvedValueOnce("busy");
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.reviseOne.replace("{{number}}", "1") }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.panel.editBusy));
    mocks.edit.mockResolvedValueOnce("changed");
    await userEvent.click(screen.getByRole("button", { name: strings.panel.reviseOne.replace("{{number}}", "1") }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.panel.revertChanged));
    mocks.edit.mockRejectedValueOnce(new Error("locked"));
    await userEvent.click(screen.getByRole("button", { name: strings.panel.reviseOne.replace("{{number}}", "1") }));
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith("edit the source from a PDF annotation", expect.any(Error), strings.panel.editFailed));
    mocks.edit.mockResolvedValueOnce("applied");
    await userEvent.click(screen.getByRole("button", { name: /^Show annotation 1 on the PDF/u }));
    expect(mocks.gotoRect).toHaveBeenCalledWith(selection.rects[0]);
    await waitFor(() => expect(mocks.edit).toHaveBeenLastCalledWith("project", expect.objectContaining({ id: "n1" }), "follow"));
  });

  it("heads the list by file and section from the port, and logs when it can't read them", async () => {
    const outlines = vi.fn(async () => ({ "main.tex": [{ line: 1, level: 2, title: "Methods" }] }));
    const headed: AnnotationPort = { ...mainAnnotationPort, outlines };
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    const view = render(<Harness port={headed} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
    expect(await screen.findByText("main.tex · Methods")).toBeTruthy();
    expect(outlines).toHaveBeenCalledExactlyOnceWith("project", ["main.tex"]);
    act(() => usePdfAnnotationsStore.setState({ items: [{ ...note(), status: "sent" }] }));
    expect(outlines).toHaveBeenCalledTimes(1);
    act(() => usePdfAnnotationsStore.setState({ items: [{ ...note(), build: "build-2" }] }));
    await waitFor(() => expect(outlines).toHaveBeenCalledTimes(2));
    view.unmount();
    const broken: AnnotationPort = { ...mainAnnotationPort, outlines: async () => Promise.reject(new Error("no")) };
    render(<Harness port={broken} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("read the section headings for PDF annotations", expect.any(Error)));
  });

  it("gives back a half-written region on the same PDF, with its requested revision", async () => {
    localStorage.setItem(
      "oleafly.pdf.annotationDraft.project",
      JSON.stringify({
        from: "region",
        build: "build-1",
        region: { page: 3, rect: { page: 3, x: 75, y: 125, width: 200, height: 20 }, clientRect: { left: 75, top: 125, width: 200, height: 20 } },
        fractions: { left: 0.1, top: 0.2, width: 0.3, height: 0.1 },
        kind: "region",
        text: "What is this?",
        intent: "clarify",
      }),
    );
    await mount();
    expect(await screen.findByRole("textbox", {}, PLACING)).toHaveValue("What is this?");
    expect(screen.getByRole("button", { name: strings.composer.intent.clarify })).toHaveAttribute("aria-pressed", "true");
  });

  it("finds nothing for a note made on an older PDF and logs a source search that breaks", async () => {
    mocks.locateSource.mockRejectedValue(new Error("synctex died"));
    mocks.sourceTexts.mockImplementation(() => {
      throw new Error("no sources");
    });
    await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    expect(await screen.findByText("p. 3, source not found")).toBeTruthy();
    expect(mocks.logError).toHaveBeenCalledWith("find the source of a PDF annotation", expect.any(Error));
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

  it("keeps the notes and the pressed button from one Annotations click to the next, whatever the panel does", async () => {
    const view = await mount([note()]);
    const pins = () => (latest?.viewerProps.marks ?? []).map((mark) => mark.id);
    const state = () => ({ shown: latest?.toolbar?.shown, panelOpen: latest?.toolbar?.panelOpen });
    const closePanel = async () => userEvent.click(await screen.findByRole("button", { name: strings.panel.close }));
    expect(state()).toEqual({ shown: false, panelOpen: false });
    expect(pins()).toEqual(["n1"]);

    act(() => latest?.viewerProps.onMarkActivate?.("n1"));
    expect(state()).toEqual({ shown: true, panelOpen: true });
    await closePanel();
    await waitFor(() => expect(state()).toEqual({ shown: false, panelOpen: false }));
    expect(pins()).toEqual(["n1"]);

    act(() => latest?.toolbar?.toggle());
    expect(state()).toEqual({ shown: true, panelOpen: true });
    await closePanel();
    await waitFor(() => expect(state()).toEqual({ shown: true, panelOpen: false }));
    expect(pins()).toEqual(["n1"]);

    act(() => latest?.toolbar?.toggle());
    expect(state()).toEqual({ shown: false, panelOpen: false });
    expect(latest?.viewerProps.marks).toEqual([]);

    act(() => latest?.toolbar?.toggle());
    expect(state()).toEqual({ shown: true, panelOpen: true });
    expect(pins()).toEqual(["n1"]);

    view.rerender(<Harness annotate={false} />);
    expect(latest?.toolbar).toBeNull();
    view.rerender(<Harness />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    expect(state()).toEqual({ shown: false, panelOpen: false });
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

  it("gives the placer each compiled file once and the typeset lines it asks for", async () => {
    const compiledText = vi.fn(async () => null);
    const typesetLines = vi.fn(async () => null);
    mocks.list.mockResolvedValue({ items: [note({ build: "old" })], readOnly: false, setAside: false });
    render(<Harness port={{ ...mainAnnotationPort, compiledText, typesetLines }} />);
    await waitFor(() => expect(mocks.placeAnnotations).toHaveBeenCalledTimes(1), PLACING);
    const deps = mocks.placeAnnotations.mock.calls[0][2] as PlaceDeps;
    await deps.compiledText("main.tex");
    await deps.compiledText("main.tex");
    await deps.compiledText("intro.tex");
    expect(compiledText.mock.calls).toEqual([
      ["project", "main.tex", null],
      ["project", "intro.tex", null],
    ]);
    await deps.linesOf("main.tex", 2, 4);
    expect(typesetLines).toHaveBeenCalledWith("project", "main.tex", 2, 4, null);
  });

  it("logs notes it could not place again and keeps them as they were", async () => {
    const failure = new Error("synctex is gone");
    mocks.placeAnnotations.mockRejectedValue(failure);
    await mount([note({ build: "old" })]);
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("place PDF annotations again", failure), PLACING);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(usePdfAnnotationsStore.getState().items).toEqual([note({ build: "old" })]);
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
    await userEvent.clear(screen.getByRole("textbox"));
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
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
  });
  it("closes a written annotation on a click elsewhere and brings it back from Restore", async () => {
    await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.click(screen.getByRole("button", { name: strings.composer.intent.cite }));
    await userEvent.type(screen.getByRole("textbox"), "Cite the trial");
    await userEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.closed, expect.objectContaining({ label: strings.composer.restore }));
    const [, restore] = mocks.toastInfo.mock.calls.at(-1) as [string, { onClick: () => void }];
    act(() => restore.onClick());
    expect(await screen.findByRole("textbox", {}, PLACING)).toHaveValue("Cite the trial");
    expect(screen.getByRole("button", { name: strings.composer.intent.cite })).toHaveAttribute("aria-pressed", "true");
  });
  it("discards a written annotation from its button, with the same way back", async () => {
    await mount();
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "Not needed after all");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.discard }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.add).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.closed, expect.objectContaining({ label: strings.composer.restore }));
  });
  it("closes the actions on Escape, and closes a written annotation on Escape with a way back", async () => {
    await mount();
    select();
    await screen.findByRole("button", { name: strings.composer.action.replace }, PLACING);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: strings.composer.action.replace })).toBeNull());

    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.insert }, PLACING));
    expect(screen.getByText("a claim that needs a citation", { selector: "q" })).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox"), " today");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.closed, expect.anything());
  });
  it("keeps a written annotation open while a button or a menu is used", async () => {
    await mount();
    const button = document.body.appendChild(document.createElement("button"));
    const menu = document.body.appendChild(document.createElement("div"));
    menu.setAttribute("role", "menu");
    const press = async (target: Element) => {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      fireEvent.pointerDown(target);
      fireEvent.click(target);
    };
    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await press(button);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());

    select();
    await userEvent.click(await screen.findByRole("button", { name: strings.composer.action.comment }, PLACING));
    await userEvent.type(screen.getByRole("textbox"), "Half a thought");
    await press(button);
    await press(menu);
    expect(screen.getByRole("textbox")).toHaveValue("Half a thought");
    await press(document.body);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(mocks.toastInfo).toHaveBeenCalledWith(strings.composer.closed, expect.anything());
    button.remove();
    menu.remove();
  });
  it("shows a review that runs in the main window, and opens the list on its result only where it was watched", async () => {
    published.setState({ done: { seq: 4, added: 9, dropped: 0, files: 2, total: 2, model: null } });
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    render(<Harness port={elsewhere} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    expect(latest?.toolbar?.panelOpen).toBe(false);

    act(() => published.setState({ status: { running: true, model: "GLM-5.3", failure: null, files: 2, findings: 1 } }));
    act(() => latest?.toolbar?.togglePanel());
    await waitFor(() =>
      expect(screen.getByTestId("ai-review-status")).toHaveTextContent("Reviewing 2 files with GLM-5.3. 1 finding so far."),
    );
    act(() => latest?.toolbar?.togglePanel());
    act(() => published.setState({ status: null, done: { seq: 5, added: 1, dropped: 0, files: 2, total: 2, model: "GLM-5.3" } }));
    await waitFor(() => expect(latest?.toolbar?.panelOpen).toBe(true));
    expect(latest?.toolbar?.shown).toBe(true);
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent("1 finding in 2 files.");
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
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

  it("adds the AI review's findings and says in the list how many it added, left out and skipped", async () => {
    mocks.reviewWithAi
      .mockResolvedValueOnce({ added: 2, dropped: 1, files: 2, total: 3 })
      .mockResolvedValueOnce({ added: 0, dropped: 0, files: 2, total: 2 });
    await openPanel([note()]);
    const button = await screen.findByRole("button", { name: strings.panel.aiReview });
    await userEvent.click(button);
    await waitFor(() =>
      expect(screen.getByTestId("ai-review-status")).toHaveTextContent(
        "2 findings in 2 files. 1 did not match the source and was omitted. Reviewed 2 of 3 files. The rest are over the size limit.",
      ),
    );
    expect(mocks.reviewWithAi).toHaveBeenCalledWith("project", expect.any(AbortSignal), expect.any(Function));
    await userEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("ai-review-status")).toHaveTextContent("No problems found in 2 files."));
  });
  it("asks for an AI provider first and says in the list what went wrong, with a way to try again", async () => {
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
    mocks.reviewWithAi.mockResolvedValueOnce({ added: 0, dropped: 0, files: 1, total: 1 });
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.retry }));
    await waitFor(() => expect(mocks.reviewWithAi).toHaveBeenCalledTimes(2));
  });
  it("logs a review that could not start", async () => {
    const failure = new Error("no model");
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    render(<Harness port={{ ...mainAnnotationPort, startAiReview: async () => Promise.reject(failure) }} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.aiReview }));
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("review the document with AI", failure));
    expect(mocks.toastInfo).not.toHaveBeenCalledWith(strings.panel.aiBusy);
  });
  it("says so when a review can't start because one is running", async () => {
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    render(<Harness port={{ ...mainAnnotationPort, startAiReview: async () => "busy" }} />);
    await waitFor(() => expect(latest?.toolbar).not.toBeNull());
    act(() => latest?.toolbar?.togglePanel());
    await userEvent.click(await screen.findByRole("button", { name: strings.panel.aiReview }));
    await waitFor(() => expect(mocks.toastInfo).toHaveBeenCalledWith(strings.panel.aiBusy));
  });
  it("says the review is running and stops it on Stop", async () => {
    let signal: AbortSignal | undefined;
    mocks.reviewWithAi.mockImplementationOnce((_project: string, given: AbortSignal) => {
      signal = given;
      return new Promise(() => {});
    });
    await openPanel([note()]);
    const button = await screen.findByRole("button", { name: strings.panel.aiReview });
    await userEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("ai-review-status")).toHaveTextContent(strings.panel.aiReviewingPlain));
    expect(button).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.stop }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId("ai-review-status")).toBeNull();
    await waitFor(() => expect(button).toBeEnabled());
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("exports the shown PDF with its notes to the file the user picks", async () => {
    const items = [note()];
    mocks.exportAnnotatedPdf.mockResolvedValue(true);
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
    expect(mocks.exportAnnotatedPdf).toHaveBeenCalledWith(checkpoint, "/papers/paper-annotated.pdf", items, "build-1");
    mocks.toastSuccess.mockClear();
    mocks.pickSavePath.mockResolvedValueOnce("/papers/older.pdf");
    mocks.exportAnnotatedPdf.mockResolvedValueOnce(false);
    await userEvent.click(button);
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(strings.panel.exportStale));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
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

describe("usePdfAnnotations region mode", () => {
  it("turns region selection on and off from the toolbar", async () => {
    await mount();
    expect(latest?.viewerProps.regionSelect).toBe(false);
    act(() => latest?.toolbar?.toggleRegionMode());
    expect(latest?.toolbar?.regionMode).toBe(true);
    expect(latest?.viewerProps.regionSelect).toBe(true);
    act(() => latest?.toolbar?.toggleRegionMode());
    expect(latest?.toolbar?.regionMode).toBe(false);
    expect(latest?.viewerProps.regionSelect).toBe(false);
  });
});

describe("PdfAnnotationsHost", () => {
  it("is built for a port and reports the annotations of the project", async () => {
    mocks.list.mockResolvedValue({ items: [note()], readOnly: false, setAside: false });
    const Host = annotationsHostFor(mainAnnotationPort);
    const onView = vi.fn();
    const view = render(
      <Host
        projectId="project"
        annotate
        comment={false}
        build="build-1"
        documentReady
        checkpoint={null}
        pdfRef={{ current: null }}
        containerRef={{ current: document.body }}
        slot={null}
        dock={null}
        onView={onView}
      />,
    );
    await waitFor(() => expect(onView).toHaveBeenLastCalledWith(expect.objectContaining({ toolbar: expect.objectContaining({ count: 1 }) })));
    view.unmount();
    expect(onView).toHaveBeenLastCalledWith(null);
  });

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
