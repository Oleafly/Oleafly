// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { installGetOrInsert, installIteratorFind } from "./polyfills";

vi.mock("pdfjs-dist", async () => await import("pdfjs-dist/legacy/build/pdf.mjs"));

let createPdfLinkService: typeof import("./PdfViewer").createPdfLinkService;
let createPdfLinkViewerAdapter: typeof import("./PdfViewer").createPdfLinkViewerAdapter;
let calculatePdfFitScale: typeof import("./PdfViewer").calculatePdfFitScale;
let prioritizePdfPages: typeof import("./PdfViewer").prioritizePdfPages;
let selectCurrentPdfPage: typeof import("./PdfViewer").selectCurrentPdfPage;
let spreadPages: typeof import("./PdfViewer").spreadPages;

beforeAll(async () => {
  // pdf.js creates these browser primitives while its ESM bundle evaluates.
  // The link-service test does not exercise canvas operations, so lightweight
  // constructors are sufficient in jsdom.
  vi.stubGlobal("DOMMatrix", class DOMMatrix {});
  vi.stubGlobal("ImageData", class ImageData {});
  vi.stubGlobal("Path2D", class Path2D {});
  ({
    calculatePdfFitScale,
    createPdfLinkService,
    createPdfLinkViewerAdapter,
    prioritizePdfPages,
    selectCurrentPdfPage,
    spreadPages,
  } = await import("./PdfViewer"));
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("PdfViewer current-page geometry", () => {
  it("selects the dominant final page over a sliver of the previous page", () => {
    expect(
      selectCurrentPdfPage(
        [
          { pageNumber: 2, top: -770, bottom: 6 },
          { pageNumber: 3, top: 22, bottom: 798 },
        ],
        0,
        800,
        2,
      ),
    ).toBe(3);
  });

  it("selects the lower page number for equal two-page spread geometry", () => {
    expect(
      selectCurrentPdfPage(
        [
          { pageNumber: 2, top: 16, bottom: 784 },
          { pageNumber: 1, top: 16, bottom: 784 },
          { pageNumber: 3, top: 800, bottom: 1_568 },
        ],
        0,
        800,
        2,
      ),
    ).toBe(1);
  });

  it("falls back to the page nearest the viewport when none overlap", () => {
    expect(
      selectCurrentPdfPage(
        [
          { pageNumber: 7, top: -900, bottom: -180 },
          { pageNumber: 8, top: 850, bottom: 1_570 },
        ],
        0,
        800,
        7,
      ),
    ).toBe(8);
  });

  it("keeps the fallback page when no geometry is usable", () => {
    expect(
      selectCurrentPdfPage(
        [
          { pageNumber: 0, top: 0, bottom: 10 },
          { pageNumber: 2, top: Number.NaN, bottom: 10 },
          { pageNumber: 3, top: 50, bottom: 10 },
        ],
        0,
        800,
        6,
      ),
    ).toBe(6);
    expect(selectCurrentPdfPage([], 0, 800)).toBe(1);
  });

  it("uses visible area for mixed-size and rotated-page geometry", () => {
    expect(
      selectCurrentPdfPage(
        [
          { pageNumber: 4, top: -500, bottom: 140 },
          { pageNumber: 5, top: 156, bottom: 756 },
        ],
        0,
        800,
        4,
      ),
    ).toBe(5);
  });
});

describe("PdfViewer link service", () => {
  it("focuses an already-rendered internal destination after scrolling without leaking its listener", async () => {
    let currentPage = 1;
    const order: string[] = [];
    const scrollPageIntoView = vi.fn(() => {
      order.push("scroll");
    });
    const optionalContentConfig = {
      renderingIntent: "display",
      setOCGState: vi.fn(),
    };
    const pdfDocument = {
      pagesMapper: { pagesNumber: 4 },
      getDestination: vi.fn(() =>
        Promise.resolve([1, { name: "XYZ" }, 24, 700, null]),
      ),
      cachedPageNumber: vi.fn(() => null),
      getPageIndex: vi.fn(),
      getAttachmentContent: vi.fn(),
    };
    const destinationTextLayer = document.createElement("div");
    destinationTextLayer.tabIndex = -1;
    document.body.append(destinationTextLayer);
    const focus = vi
      .spyOn(destinationTextLayer, "focus")
      .mockImplementation(() => {
        order.push("focus");
        HTMLElement.prototype.focus.call(destinationTextLayer);
      });
    const service = await createPdfLinkService({
      pdfDocument: pdfDocument as never,
    });
    const removeListener = vi.spyOn(
      Object.getPrototypeOf(service.eventBus) as {
        off: (eventName: string, listener: (...args: unknown[]) => void) => void;
      },
      "off",
    );
    const viewer = createPdfLinkViewerAdapter({
      pagesCount: 4,
      getCurrentPage: () => currentPage,
      setCurrentPage: (pageNumber) => {
        currentPage = pageNumber;
      },
      scrollPageIntoView,
      eventBus: service.eventBus,
      getRenderedTextLayer: (pageNumber) =>
        pageNumber === 2
          ? { div: destinationTextLayer, numTextDivs: 4 }
          : null,
      optionalContentConfigPromise: Promise.resolve(
        optionalContentConfig as never,
      ),
    });
    service.setViewer(viewer);

    await service.goToDestination("methods");
    expect(pdfDocument.getDestination).toHaveBeenCalledWith("methods");
    expect(scrollPageIntoView).toHaveBeenCalledWith({
      pageNumber: 2,
      destArray: [1, { name: "XYZ" }, 24, 700, null],
      ignoreDestinationZoom: true,
    });
    expect(order).toEqual(["scroll", "focus"]);
    expect(document.activeElement).toBe(destinationTextLayer);
    expect(focus).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledWith(
      "textlayerrendered",
      expect.any(Function),
    );
    focus.mockClear();
    service.eventBus.dispatch("textlayerrendered", {
      pageNumber: 2,
      source: { textLayer: { div: destinationTextLayer } },
    });
    expect(focus).not.toHaveBeenCalled();

    service.executeNamedAction("NextPage");
    expect(currentPage).toBe(2);
    service.executeNamedAction("PrevPage");
    expect(currentPage).toBe(1);
    service.executeNamedAction("LastPage");
    expect(currentPage).toBe(4);
    service.executeNamedAction("FirstPage");
    expect(currentPage).toBe(1);
  });

  it("applies OCG actions and fetches attachment bytes on annotation activation", async () => {
    const attachment = new Uint8Array([0x50, 0x44, 0x46]);
    const optionalContentConfig = {
      renderingIntent: "display",
      setOCGState: vi.fn(),
    };
    const onOptionalContentConfigChange = vi.fn();
    const getAttachmentContent = vi.fn(() => Promise.resolve(attachment));
    const pdfDocument = {
      pagesMapper: { pagesNumber: 1 },
      getAttachmentContent,
    };
    const viewer = createPdfLinkViewerAdapter({
      pagesCount: 1,
      getCurrentPage: () => 1,
      setCurrentPage: vi.fn(),
      scrollPageIntoView: vi.fn(),
      optionalContentConfigPromise: Promise.resolve(
        optionalContentConfig as never,
      ),
      onOptionalContentConfigChange,
    });
    const service = await createPdfLinkService({
      pdfDocument: pdfDocument as never,
      pdfViewer: viewer,
    });
    const action = { state: ["Toggle", "research-layer"] };

    await service.executeSetOCGState(action);
    expect(optionalContentConfig.setOCGState).toHaveBeenCalledWith(action);
    expect(onOptionalContentConfigChange).toHaveBeenCalledOnce();

    // Render and activate pdf.js' real FileAttachmentAnnotationElement. This
    // proves the visible double-click path reaches both catalog lookup and the
    // supplied download manager; it is not a hand-written stand-in listener.
    const { AnnotationLayer, AnnotationType } = await import("pdfjs-dist");
    const layerDiv = document.createElement("div");
    document.body.append(layerDiv);
    const viewport = {
      width: 612,
      height: 792,
      scale: 1,
      rotation: 0,
      userUnit: 1,
      transform: [1, 0, 0, -1, 0, 792],
      rawDims: {
        pageWidth: 612,
        pageHeight: 792,
        pageX: 0,
        pageY: 0,
      },
    };
    const annotationLayer = new AnnotationLayer({
      div: layerDiv,
      accessibilityManager: null,
      annotationCanvasMap: null,
      annotationEditorUIManager: null,
      commentManager: null,
      linkService: service,
      annotationStorage: null,
      page: { view: [0, 0, 612, 792] },
      viewport,
      structTreeLayer: null,
    });
    const downloadManager = { openOrDownloadData: vi.fn() };
    await annotationLayer.render({
      viewport: viewport as never,
      div: layerDiv,
      annotations: [
        {
          id: "attachment-1",
          annotationType: AnnotationType.FILEATTACHMENT,
          rect: [72, 680, 92, 700],
          borderStyle: {
            width: 0,
            style: 1,
            horizontalCornerRadius: 0,
            verticalCornerRadius: 0,
          },
          rotation: 0,
          fileId: "supplement",
          file: { filename: "supplement.txt", content: null },
          name: "Paperclip",
          fillAlpha: 0,
          hasAppearance: false,
          contentsObj: { str: "", dir: "ltr" },
          popupRef: null,
          isEditable: false,
        },
      ],
      page: { view: [0, 0, 612, 792] } as never,
      linkService: service,
      downloadManager: downloadManager as never,
      renderForms: false,
      enableScripting: false,
    });
    const attachmentTrigger = layerDiv.querySelector(
      ".fileAttachmentAnnotation > div",
    );
    expect(attachmentTrigger).not.toBeNull();
    attachmentTrigger?.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    await vi.waitFor(() =>
      expect(downloadManager.openOrDownloadData).toHaveBeenCalledWith(
        attachment,
        "supplement.txt",
      ),
    );
    expect(getAttachmentContent).toHaveBeenCalledWith("supplement");
    annotationLayer.destroy();
  });

  it("removes an aborted listener on engines without native Map upsert or iterator helpers", async () => {
    const iteratorPrototype = Object.getPrototypeOf(
      Object.getPrototypeOf([][Symbol.iterator]()),
    ) as Record<string, unknown>;
    const mapPrototype = Map.prototype as unknown as Record<string, unknown>;
    const removed = [
      [iteratorPrototype, "find"],
      [mapPrototype, "getOrInsert"],
      [mapPrototype, "getOrInsertComputed"],
    ].map(([target, key]) => ({
      target: target as Record<string, unknown>,
      key: key as string,
      descriptor: Object.getOwnPropertyDescriptor(target, key as string),
    }));
    try {
      for (const { target, key } of removed) {
        Reflect.deleteProperty(target, key);
        expect(target[key]).toBeUndefined();
      }
      installIteratorFind(iteratorPrototype);
      installGetOrInsert(Map as never);

      const service = await createPdfLinkService();
      const listener = vi.fn();
      const controller = new AbortController();
      service.eventBus.on("textlayerrendered", listener, {
        signal: controller.signal,
      });
      service.eventBus.dispatch("textlayerrendered", { pageNumber: 1 });
      expect(listener).toHaveBeenCalledOnce();

      controller.abort();
      service.eventBus.dispatch("textlayerrendered", { pageNumber: 1 });
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      for (const { target, key, descriptor } of removed) {
        Reflect.deleteProperty(target, key);
        if (descriptor) Object.defineProperty(target, key, descriptor);
      }
    }
  });

  it("sets safe external-link attributes through the real service", async () => {
    const service = await createPdfLinkService();
    const link = document.createElement("a");

    expect(() =>
      service.addLinkAttributes(link, "https://example.test/paper", true),
    ).not.toThrow();
    expect(link.href).toBe("https://example.test/paper");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener noreferrer nofollow");
    expect(service.getDestinationHash("methods")).toBe("#methods");
    expect(service.getAnchorUrl("#results")).toBe("#results");
  });
});

describe("calculatePdfFitScale", () => {
  const pageViewports = new Map([
    [1, { width: 612, height: 792 }],
    [2, { width: 900, height: 630 }],
    [3, { width: 420, height: 600 }],
    [4, { width: 700, height: 1_000 }],
  ]);

  it("fits the exact current page rather than page-one geometry", () => {
    expect(
      calculatePdfFitScale({
        mode: "width",
        layout: "single",
        currentPage: 2,
        pagesCount: 4,
        pageViewports: pageViewports as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeCloseTo(1_000 / 900);
    expect(
      calculatePdfFitScale({
        mode: "height",
        layout: "single",
        currentPage: 2,
        pagesCount: 4,
        pageViewports: pageViewports as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeCloseTo(800 / 630);
  });

  it("fits the actual mixed-size two-page spread width and tallest height", () => {
    expect(
      calculatePdfFitScale({
        mode: "width",
        layout: "double",
        currentPage: 2,
        pagesCount: 4,
        pageViewports: pageViewports as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeCloseTo(1_000 / (612 + 900 + 16));
    expect(
      calculatePdfFitScale({
        mode: "height",
        layout: "double",
        currentPage: 3,
        pagesCount: 4,
        pageViewports: pageViewports as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeCloseTo(800 / 1_000);
  });

  it("lays book spreads out like a printed book, page 1 alone and then 2 and 3", () => {
    const spreads = (layout: "double" | "book", count: number) =>
      Array.from({ length: count }, (_, index) => spreadPages(layout, index + 1, count).join("-"));
    expect(spreads("double", 5)).toEqual(["1-2", "1-2", "3-4", "3-4", "5"]);
    expect(spreads("book", 5)).toEqual(["1", "2-3", "2-3", "4-5", "4-5"]);
    expect(spreads("book", 4)).toEqual(["1", "2-3", "2-3", "4"]);
    expect(spreadPages("single", 3, 5)).toEqual([3]);
    expect(spreadPages("book", 1, 1)).toEqual([1]);
  });

  it("fits a book view's opening page to the width of the spreads after it", () => {
    expect(
      calculatePdfFitScale({
        mode: "width",
        layout: "book",
        currentPage: 1,
        pagesCount: 4,
        pageViewports: pageViewports as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeCloseTo(1_000 / (900 + 420 + 16));
  });

  it("fits a final odd page of a two-page layout on its own", () => {
    expect(
      calculatePdfFitScale({
        mode: "width",
        layout: "double",
        currentPage: 5,
        pagesCount: 5,
        pageViewports: new Map([[5, { width: 500, height: 700 }]]) as never,
        viewportWidth: 532,
        viewportHeight: 732,
      }),
    ).toBeCloseTo(1);
  });

  it("returns null for degenerate page geometry", () => {
    expect(
      calculatePdfFitScale({
        mode: "height",
        layout: "single",
        currentPage: 1,
        pagesCount: 1,
        pageViewports: new Map([[1, { width: 0, height: 0 }]]) as never,
        viewportWidth: 800,
        viewportHeight: 600,
      }),
    ).toBeNull();
  });

  it("returns null instead of borrowing geometry for an unresolved spread page", () => {
    expect(
      calculatePdfFitScale({
        mode: "width",
        layout: "double",
        currentPage: 3,
        pagesCount: 4,
        pageViewports: new Map([[3, { width: 420, height: 600 }]]) as never,
        viewportWidth: 1_032,
        viewportHeight: 832,
      }),
    ).toBeNull();
  });
});

describe("prioritizePdfPages", () => {
  it("keeps a bounded window nearest the current page when more than 14 are visible", () => {
    const candidates = prioritizePdfPages(
      Array.from({ length: 30 }, (_, index) => index + 1),
      20,
      14,
    );

    expect(candidates).toHaveLength(14);
    expect(candidates[0]).toBe(20);
    expect(candidates).toEqual(expect.arrayContaining([14, 26]));
    expect(candidates).not.toContain(1);
    expect(candidates).not.toContain(30);
  });
});

describe("createPdfLinkViewerAdapter", () => {
  function adapter(overrides: Partial<Parameters<typeof createPdfLinkViewerAdapter>[0]> = {}) {
    let current = 1;
    const setCurrentPage = vi.fn((pageNumber: number) => {
      current = pageNumber;
    });
    const viewer = createPdfLinkViewerAdapter({
      pagesCount: 3,
      getCurrentPage: () => current,
      setCurrentPage,
      scrollPageIntoView: vi.fn(),
      optionalContentConfigPromise: Promise.resolve({} as never),
      ...overrides,
    });
    return { viewer, setCurrentPage, page: () => current };
  }

  it("clamps the current page and steps within the document", () => {
    const { viewer, setCurrentPage, page } = adapter();

    viewer.currentPageNumber = 9.6;
    expect(setCurrentPage).toHaveBeenLastCalledWith(3);
    expect(viewer.nextPage()).toBe(false);
    expect(viewer.previousPage()).toBe(true);
    expect(page()).toBe(2);
    viewer.currentPageNumber = -4;
    expect(page()).toBe(1);
    expect(viewer.previousPage()).toBe(false);
    expect(viewer.nextPage()).toBe(true);
    expect(viewer.currentPageNumber).toBe(2);
  });

  it("accepts only quarter-turn rotations and never reports presentation mode", () => {
    const { viewer } = adapter();

    viewer.pagesRotation = 90;
    viewer.pagesRotation = 45;
    viewer.pagesRotation = 180.5;

    expect(viewer.pagesRotation).toBe(90);
    expect(viewer.isInPresentationMode).toBe(false);
  });

  it("maps numeric page labels inside the document", () => {
    const { viewer } = adapter();

    expect(viewer.pageLabelToPageNumber("2")).toBe(2);
    expect(viewer.pageLabelToPageNumber("0")).toBeNull();
    expect(viewer.pageLabelToPageNumber("4")).toBeNull();
    expect(viewer.pageLabelToPageNumber("iv")).toBeNull();
  });

  it("delegates page labels to the document's own label map", () => {
    const pageLabelToPageNumber = vi.fn((label: string) => (label === "iv" ? 3 : null));
    const { viewer } = adapter({ pageLabelToPageNumber });

    expect(viewer.pageLabelToPageNumber("iv")).toBe(3);
    expect(viewer.pageLabelToPageNumber("2")).toBeNull();
  });

  it("scrolls without re-emitting a text layer when none is rendered", async () => {
    const scrollPageIntoView = vi.fn();
    const dispatch = vi.fn();
    const { viewer } = adapter({
      scrollPageIntoView,
      eventBus: { dispatch },
      getRenderedTextLayer: () => null,
    });

    viewer.scrollPageIntoView({ pageNumber: 2 });
    await Promise.resolve();

    expect(scrollPageIntoView).toHaveBeenCalledWith({ pageNumber: 2 });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("swaps the optional content configuration and notifies the viewer", () => {
    const onOptionalContentConfigChange = vi.fn();
    const { viewer } = adapter({ onOptionalContentConfigChange });
    const next = Promise.resolve({ renderingIntent: "print" } as never);

    viewer.optionalContentConfigPromise = next;

    expect(viewer.optionalContentConfigPromise).toBe(next);
    expect(onOptionalContentConfigChange).toHaveBeenCalledWith(next);
  });
});
