import { openStandalonePdf } from "@oleafly/preview/pdfStandalone";

export interface SlideBox {
  readonly width: number;
  readonly height: number;
}

export interface SlideDocument {
  readonly numPages: number;
  render(page: number, canvas: HTMLCanvasElement, box: SlideBox, pixelRatio: number): Promise<boolean>;
  destroy(): void;
}

export async function openSlideDocument(bytes: Uint8Array): Promise<SlideDocument> {
  const standalone = await openStandalonePdf(bytes);
  return {
    numPages: standalone.numPages,
    async render(page, canvas, box, pixelRatio) {
      const size = await standalone.pageSize(page);
      if (!size) return false;
      const fit = Math.max(0.01, Math.min(box.width / size.width, box.height / size.height));
      return standalone.renderClip(page, { page, x: 0, y: 0, width: size.width, height: size.height }, canvas, fit, pixelRatio);
    },
    destroy() {
      standalone.destroy();
    },
  };
}
