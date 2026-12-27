// @vitest-environment jsdom
import { Text } from "@codemirror/state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LINE = 20;
const PDF_LINE = 30;
const PANE = 400;

const mocks = vi.hoisted(() => ({
  view: null as unknown,
  pdf: null as HTMLElement | null,
  busy: false,
  context: [{}, null] as readonly unknown[] | null,
  sourceLineAt: vi.fn(),
  mapStaleLine: vi.fn(),
  typstForward: vi.fn(),
  synctexForward: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/components/editor/cm/controller", () => ({ getEditorView: () => mocks.view }));
vi.mock("@/components/pdf/pdfController", () => ({
  pdfScroller: () => mocks.pdf,
  pdfPointAt: (x: number, y: number) => ({ page: 1, x, y: y + (mocks.pdf?.scrollTop ?? 0) }),
  pdfClientRect: (rect: { y: number }) => ({ top: rect.y - (mocks.pdf?.scrollTop ?? 0) }),
}));
vi.mock("@/lib/document-engine", async (original) => ({
  ...(await original<typeof import("@/lib/document-engine")>()),
  engineSyncsPath: (_: unknown, path: string) => path.endsWith(".tex") || path.endsWith(".typ"),
}));
vi.mock("@/lib/log", async (original) => ({ ...(await original<typeof import("@/lib/log")>()), logError: mocks.logError }));
vi.mock("@/lib/tauri", async (original) => ({ ...(await original<typeof import("@/lib/tauri")>()), synctexForward: mocks.synctexForward }));
vi.mock("@/lib/tex-root", async (original) => ({
  ...(await original<typeof import("@/lib/tex-root")>()),
  resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }),
}));
vi.mock("@/store/compile", () => ({ compileIsBusy: () => mocks.busy }));
vi.mock("./synctex", () => ({
  currentSyncTexContext: () => mocks.context,
  mapStaleLine: mocks.mapStaleLine,
  sourceLineAt: mocks.sourceLineAt,
  typstForward: mocks.typstForward,
}));

import { useFilesStore } from "@/store/files";
import { editorLineAt, startScrollSync } from "./scroll-sync";

const LINES = 200;
let editor: HTMLElement;
let pdf: HTMLElement;
let stop: () => void = () => {};

function pane(scrollHeight: number): HTMLElement {
  const element = document.createElement("div");
  Object.defineProperties(element, {
    clientHeight: { value: PANE },
    scrollHeight: { value: scrollHeight },
    scrollTop: { value: 0, writable: true },
  });
  element.getBoundingClientRect = () => new DOMRect(0, 0, 300, PANE);
  document.body.append(element);
  return element;
}

function scroll(side: HTMLElement, top: number, input: string | null = "wheel"): void {
  if (input) side.dispatchEvent(new Event(input, { bubbles: true }));
  side.scrollTop = top;
  side.dispatchEvent(new Event("scroll"));
}

const settle = () => vi.advanceTimersByTimeAsync(60);
const lineAtReading = () => editorLineAt(0.3) as number;

beforeEach(() => {
  vi.useFakeTimers();
  editor = pane(LINES * LINE);
  pdf = pane(LINES * PDF_LINE);
  mocks.pdf = pdf;
  const doc = Text.of(Array.from({ length: LINES }, (_, index) => `line ${index + 1}`));
  mocks.view = {
    dom: editor,
    scrollDOM: editor,
    state: { doc },
    get documentTop() {
      return -editor.scrollTop;
    },
    elementAtHeight: (height: number) => ({ from: doc.line(Math.min(LINES, Math.max(1, Math.floor(height / LINE) + 1))).from }),
    lineBlockAt: (from: number) => ({ top: (doc.lineAt(from).number - 1) * LINE }),
  };
  mocks.busy = false;
  mocks.context = [{}, null];
  const rectOf = async (_: string, __: string, ___: string, line: number) => ({ y: line * PDF_LINE });
  mocks.synctexForward.mockReset().mockImplementation(rectOf);
  mocks.typstForward.mockReset().mockImplementation(rectOf);
  mocks.sourceLineAt.mockReset().mockImplementation(async (_: number, __: number, y: number) => ({ path: "main.tex", line: Math.round(y / PDF_LINE) }));
  mocks.mapStaleLine.mockReset();
  mocks.logError.mockReset();
  useFilesStore.setState({ projectId: "p", activePath: "main.tex", engine: { id: "latexmk" }, engineLoaded: true } as never);
  stop = startScrollSync();
});

afterEach(() => {
  stop();
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("scrolling the editor and the PDF together", () => {
  it("brings the PDF to the line someone is reading", async () => {
    scroll(editor, 1000);
    await settle();
    expect(lineAtReading()).toBe(57);
    expect(pdf.scrollTop).toBe(57 * PDF_LINE - PANE * 0.3);
  });

  it("brings the editor to the text under the reading line of the PDF", async () => {
    scroll(pdf, 1500);
    await settle();
    expect(lineAtReading()).toBe(54);
  });

  it("goes all the way when one side is at its start or end", async () => {
    pdf.scrollTop = 900;
    scroll(editor, 0);
    await settle();
    expect(pdf.scrollTop).toBe(0);
    scroll(pdf, LINES * PDF_LINE - PANE);
    await settle();
    expect(editor.scrollTop).toBe(LINES * LINE);
    expect(mocks.synctexForward).not.toHaveBeenCalled();
  });

  it("leaves scrolling alone that nobody asked for, or that comes long after", async () => {
    scroll(editor, 1000, null);
    await settle();
    expect(pdf.scrollTop).toBe(0);
    editor.dispatchEvent(new Event("wheel", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(2_000);
    scroll(editor, 1200, null);
    await settle();
    expect(pdf.scrollTop).toBe(0);
    document.body.dispatchEvent(new Event("wheel", { bubbles: true }));
    document.dispatchEvent(new Event("scroll"));
    await settle();
    expect(pdf.scrollTop).toBe(0);
  });

  it("does not answer the side it has just moved", async () => {
    scroll(editor, 1000);
    await settle();
    const moved = editor.scrollTop;
    pdf.dispatchEvent(new Event("scroll"));
    await settle();
    expect(editor.scrollTop).toBe(moved);
  });

  it("waits while the document compiles, and stops when it is turned off", async () => {
    mocks.busy = true;
    scroll(editor, 1000);
    await settle();
    expect(pdf.scrollTop).toBe(0);
    mocks.busy = false;
    stop();
    scroll(editor, 1200);
    await settle();
    expect(pdf.scrollTop).toBe(0);
  });

  it("does not believe an answer that lies far from where it asked", async () => {
    mocks.sourceLineAt.mockResolvedValueOnce({ path: "main.tex", line: 150 });
    scroll(pdf, 1500);
    await settle();
    expect(mocks.sourceLineAt).toHaveBeenCalledTimes(2);
    expect(Math.abs(lineAtReading() - 54)).toBeLessThan(3);
  });

  it("stays when the PDF shows another file or nothing it can name", async () => {
    mocks.sourceLineAt.mockResolvedValue({ path: "chapters/one.tex", line: 3 });
    scroll(pdf, 1500);
    await settle();
    expect(editor.scrollTop).toBe(0);
    mocks.sourceLineAt.mockResolvedValue(null);
    scroll(pdf, 1600);
    await settle();
    expect(editor.scrollTop).toBe(0);
  });

  it("translates the line when the text changed after the last compile", async () => {
    mocks.context = [{}, { texts: {} }];
    mocks.mapStaleLine.mockResolvedValueOnce(["main.tex", "main.tex", 40, ""]);
    scroll(editor, 1000);
    await settle();
    expect(pdf.scrollTop).toBe(40 * PDF_LINE - PANE * 0.3);
    mocks.mapStaleLine.mockResolvedValueOnce(null);
    scroll(editor, 1400);
    await settle();
    expect(pdf.scrollTop).toBe(40 * PDF_LINE - PANE * 0.3);
  });

  it("stays when there is no build to compare with, or the file is not part of one", async () => {
    mocks.context = null;
    scroll(editor, 1000);
    await settle();
    useFilesStore.setState({ activePath: "notes.txt" } as never);
    mocks.context = [{}, null];
    scroll(editor, 1200);
    await settle();
    expect(pdf.scrollTop).toBe(0);
  });

  it("asks Typst for a Typst document", async () => {
    useFilesStore.setState({ activePath: "main.typ", engine: { id: "typst" } } as never);
    scroll(editor, 1000);
    await settle();
    expect(mocks.typstForward).toHaveBeenCalledWith("p", "main.tex", "main.typ", 57, null);
    expect(pdf.scrollTop).toBe(57 * PDF_LINE - PANE * 0.3);
  });

  it("finishes with the last place when scrolling goes on during a lookup", async () => {
    let answer: (rect: { y: number }) => void = () => {};
    mocks.synctexForward.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    scroll(editor, 1000);
    await settle();
    scroll(editor, 1400);
    await settle();
    expect(pdf.scrollTop).toBe(0);
    answer({ y: 57 * PDF_LINE });
    await settle();
    expect(pdf.scrollTop).toBe(lineAtReading() * PDF_LINE - PANE * 0.3);
  });

  it("logs a lookup that fails and goes on afterwards", async () => {
    mocks.synctexForward.mockRejectedValueOnce(new Error("no synctex"));
    scroll(editor, 1000);
    await settle();
    expect(mocks.logError).toHaveBeenCalledWith("scroll sync", expect.any(Error));
    scroll(editor, 1100);
    await settle();
    expect(pdf.scrollTop).toBeGreaterThan(0);
  });

  it("does nothing without an editor or a PDF", async () => {
    mocks.pdf = null;
    scroll(editor, 1000);
    await settle();
    expect(mocks.synctexForward).not.toHaveBeenCalled();
    mocks.view = null;
    expect(editorLineAt(0.3)).toBeNull();
  });
});
