import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { createRoot } from "react-dom/client";
import "/packages/preview/src/polyfills";
import { type PdfMark, type PdfMarkTone, pdfAnnotationLayer } from "/packages/preview/src/pdfMarks";
import { type PdfPageColors, PdfViewer } from "/packages/preview/src/PdfViewer";
import { prepareHarnessI18n } from "./harness-i18n";
import "/src/styles/globals.css";

const LINE_X = 72;
const LINE_WIDTH = 430;
const LINE_SIZE = 14;
const FIRST_LINE = 740;
const LINE_STEP = 34;
// Lines set tightly enough for the boxes of a comment on them to overlap.
const WRAPPED_LINES = [330, 315, 300];
const TONES: readonly PdfMarkTone[] = ["note", "delete", "replace", "insert", "finding", "done"];

function lineY(line: number): number {
  return FIRST_LINE - line * LINE_STEP;
}

async function makeMarkedFixture(): Promise<Uint8Array> {
  const document = await PDFDocument.create({ updateMetadata: false });
  const font = await document.embedFont(StandardFonts.Helvetica);
  const source = await PDFDocument.create({ updateMetadata: false });
  const drawing = source.addPage([200, 80]);
  drawing.drawRectangle({ x: 0, y: 0, width: 200, height: 80, color: rgb(1, 1, 1) });
  drawing.drawRectangle({ x: 20, y: 10, width: 60, height: 60, color: rgb(0.8, 0.16, 0.16) });
  drawing.drawRectangle({ x: 110, y: 10, width: 60, height: 60, color: rgb(0.16, 0.31, 0.78) });
  const [figure] = await document.embedPdf(await source.save({ useObjectStreams: false }));
  const page = document.addPage([612, 792]);
  for (const y of [...SINGLE_LINES.map((_, line) => lineY(line)), ...WRAPPED_LINES]) {
    page.drawText("The marked words must stay readable under the highlight", { x: LINE_X, y, size: LINE_SIZE, font });
  }
  page.drawPage(figure, { x: 156, y: 120, width: 300, height: 120 });
  return document.save({ useObjectStreams: false });
}

function lineBox(y: number) {
  return { page: 1, x: LINE_X, y: 792 - y - LINE_SIZE + 2, width: LINE_WIDTH, height: LINE_SIZE + 3 };
}

function markedLine(id: string, line: number, tone: PdfMarkTone, active: boolean): PdfMark {
  return {
    id,
    label: String(line + 1),
    tone,
    active,
    rects: [lineBox(lineY(line))],
  };
}

const SINGLE_LINES: readonly PdfMark[] = [
  ...TONES.map((tone, index) => markedLine(`resting-${tone}`, index, tone, false)),
  ...TONES.map((tone, index) => markedLine(`active-${tone}`, index + TONES.length, tone, true)),
];

/** A comment on three lines. A selection reports the line it takes in whole twice: its text, then its element. */
function wrappedMark(): PdfMark {
  const [first, middle, last] = WRAPPED_LINES.map(lineBox);
  const middleText = { ...middle, y: middle.y + 1, height: middle.height - 2 };
  return { id: "wrapped", label: "13", tone: "note", rects: [first, middleText, middle, last] };
}

const MARKS: readonly PdfMark[] = [...SINGLE_LINES, wrappedMark()];

const pageColors: PdfPageColors | undefined =
  new URLSearchParams(location.search).get("colors") === "dark" ? "dark" : undefined;

function Harness({ bytes }: { bytes: Uint8Array }) {
  return (
    <main
      id="pdf-viewport"
      aria-label="PDF marks fixture"
      style={{ width: "900px", height: "900px", overflow: "auto", background: "#808080" }}
    >
      <PdfViewer
        data={bytes}
        scale={1}
        pageColors={pageColors}
        annotationLayer={pdfAnnotationLayer}
        marks={MARKS}
        expectText
      />
    </main>
  );
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("PDF harness root is missing");

try {
  const bytes = await makeMarkedFixture();
  await prepareHarnessI18n();
  createRoot(rootElement).render(<Harness bytes={bytes} />);
  document.body.dataset.fixtureState = "mounted";
} catch (error) {
  document.body.dataset.fixtureState = "error";
  document.body.dataset.fixtureError = String(error);
  throw error;
}
