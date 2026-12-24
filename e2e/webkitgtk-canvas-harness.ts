import { pdfCanvasContext } from "/packages/preview/src/pdfDocumentOptions";

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** Draws the way pdf.js draws around a figure, with a frame painted between the restores. */
async function drawAcrossFrames(contextOf: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 300;
  document.body.append(canvas);
  const context = contextOf(canvas);
  if (!context) throw new Error("2D canvas context is unavailable");
  await nextFrame();
  context.fillStyle = "white";
  context.fillRect(0, 0, 400, 300);
  context.save();
  context.translate(100, 100);
  context.save();
  context.save();
  context.scale(0.2, 0.2);
  context.restore();
  await nextFrame();
  await nextFrame();
  context.restore();
  context.restore();
  context.fillStyle = "red";
  context.fillRect(200, 50, 100, 100);
  const [red, green] = context.getImageData(250, 100, 1, 1).data;
  return red > 200 && green < 50 ? "in place" : "misplaced";
}

const defaultCanvas = await drawAcrossFrames((canvas) => canvas.getContext("2d"));
const pageCanvas = await drawAcrossFrames((canvas) => pdfCanvasContext(canvas));
Object.assign(document.body.dataset, { defaultCanvas, pageCanvas });
