import type { StandalonePdf } from "@oleafly/preview/pdfStandalone";
import type { PageTextContent } from "@oleafly/preview/pageText";
import type { LiveFrame } from "../frame";
import type { LiveOutline, LivePageText, LiveText } from "../text";

const TEXT_OPTIONS = { includeMarkedContent: true, disableNormalization: true } as const;

/** The top edge a PDF destination names, in PDF space. */
function topOf(destination: readonly unknown[]): number | null {
  const kind = (destination[1] as { name?: string } | null)?.name;
  const top = kind === "XYZ" || kind === "FitR" ? destination[kind === "XYZ" ? 3 : 5] : destination[2];
  return typeof top === "number" ? top : null;
}

/**
 * The words on the live pages, read from a PDF of them. A page keeps its text
 * until the engine typesets it differently.
 */
export class LatexText implements LiveText {
  private pdf: StandalonePdf | null = null;
  private version = 0;
  private readonly changedAt = new Map<number, number>();
  private readAt = -1;
  private failedAt = -1;

  constructor(
    private readonly fetchPdf: () => Promise<Uint8Array>,
    private readonly changed: () => void,
  ) {}

  /** Remembers which pages a run changed. */
  follow(frame: LiveFrame): void {
    if (!frame.published || frame.changed.length === 0) return;
    this.version += 1;
    for (const page of frame.changed) this.changedAt.set(page, this.version);
    this.changed();
  }

  /** A page changed since the words were last read, or couldn't be. */
  get stale(): boolean {
    return Math.max(this.readAt, this.failedAt) < this.version;
  }

  /** The engine can't write some figures, such as EPS, to a PDF, and then has no words to give. */
  get unreadable(): boolean {
    return this.failedAt === this.version;
  }

  async refresh(): Promise<void> {
    const version = this.version;
    try {
      const bytes = await this.fetchPdf();
      const { openStandalonePdf } = await import("@oleafly/preview/pdfStandalone");
      const pdf = await openStandalonePdf(bytes);
      this.pdf?.destroy();
      this.pdf = pdf;
      this.readAt = version;
    } catch (error) {
      this.failedAt = version;
      throw error;
    } finally {
      this.changed();
    }
  }

  keyOf(page: number): string | null {
    const changedAt = this.changedAt.get(page) ?? 0;
    return this.pdf && changedAt <= this.readAt && page < this.pdf.numPages ? `${page}:${changedAt}` : null;
  }

  async read(page: number): Promise<LivePageText> {
    if (!this.pdf) throw new Error("the live pages have no text yet");
    const proxy = await this.pdf.document.getPage(page + 1);
    const { width, height } = proxy.getViewport({ scale: 1, rotation: 0 });
    const content = (await proxy.getTextContent(TEXT_OPTIONS)) as unknown as PageTextContent;
    return { content, width, height, links: null };
  }

  document() {
    return this.readAt === this.version ? (this.pdf?.document ?? null) : null;
  }

  async outline(): Promise<LiveOutline> {
    const pdf = this.pdf?.document;
    const [{ normalizePdfOutline }, { keyEchoTranslator }] = await Promise.all([
      import("@oleafly/preview/pdfOutline"),
      import("@oleafly/preview"),
    ]);
    const { items, targets } = normalizePdfOutline(pdf ? await pdf.getOutline() : null, keyEchoTranslator);
    return {
      items,
      placeOf: async (id) => {
        const target = targets.get(id)?.destination;
        const destination = typeof target === "string" ? await pdf?.getDestination(target) : target;
        if (!pdf || !Array.isArray(destination)) return null;
        const place: unknown = destination[0];
        const page = typeof place === "number" ? place : await pdf.getPageIndex(place as never);
        const top = topOf(destination);
        const { height } = (await pdf.getPage(page + 1)).getViewport({ scale: 1, rotation: 0 });
        return { page, y: top === null ? 0 : Math.max(0, height - top) };
      },
    };
  }

  close(): void {
    this.pdf?.destroy();
    this.pdf = null;
  }
}
