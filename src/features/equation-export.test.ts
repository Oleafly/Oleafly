// @vitest-environment jsdom
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  equationAtCursor,
  equationToSvgDocument,
  equationFailureMessage,
  saveEquationAsPng,
  saveEquationAsSvg,
  svgDocumentToPngBytes,
  TypstEquationError,
  typstEquationAt,
  typstEquationAtCursor,
} from "./equation-export";

const mocks = vi.hoisted(() => ({
  editor: vi.fn(),
  selection: vi.fn(),
  enclosing: vi.fn(),
  pickSavePath: vi.fn(),
  writeBytes: vi.fn(),
  reveal: vi.fn(),
  success: vi.fn(),
  successUnique: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
  notifyError: vi.fn(),
  renderTypst: vi.fn(),
  activePath: vi.fn<() => string | null>(() => "main.tex"),
}));
vi.mock("@oleafly/editor", () => ({ getEditorView: mocks.editor }));
vi.mock("@/components/editor/selection-text", () => ({ activeSelectionText: mocks.selection }));
vi.mock("@/components/editor/cm/hover-math", () => ({ enclosingMathEnvironment: mocks.enclosing }));
vi.mock("@/lib/tauri", () => ({
  writeBytesFile: mocks.writeBytes,
  revealInDir: mocks.reveal,
  renderTypstSnippet: mocks.renderTypst,
}));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ activePath: mocks.activePath() }) },
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/lib/toast", () => ({
  notifyError: mocks.notifyError,
  toast: {
    success: mocks.success,
    successUnique: mocks.successUnique,
    error: mocks.error,
    info: mocks.info,
    dismiss: mocks.dismiss,
  },
}));

const SVG_FAILED = "Couldn't export this snippet as SVG";
const PNG_FAILED = "Couldn't export this snippet as an image";

let toastId = 0;

beforeEach(() => {
  vi.clearAllMocks();
  toastId = 0;
  mocks.success.mockImplementation(() => ++toastId);
  mocks.successUnique.mockImplementation(() => ++toastId);
  mocks.error.mockImplementation(() => ++toastId);
  mocks.editor.mockReturnValue({ state: { doc: { toString: () => "Document with math" }, selection: { main: { head: 7 } } } });
  mocks.selection.mockReturnValue("x^2");
  mocks.enclosing.mockReturnValue(null);
  mocks.pickSavePath.mockResolvedValue("/exports/equation.svg");
  mocks.writeBytes.mockResolvedValue(undefined);
  mocks.reveal.mockResolvedValue(undefined);
  mocks.activePath.mockReturnValue("main.tex");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("equationToSvgDocument", () => {
  it("renders TeX to a standalone svg with paths", async () => {
    const svg = await equationToSvgDocument("E = mc^2", true);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("<path");
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  }, 20_000);

  it("renders matrices and aligned systems", async () => {
    const aligned = await equationToSvgDocument(
      "\\begin{aligned} a &= b + c \\\\ d &= e \\end{aligned}",
      true,
    );
    expect(aligned).toContain("<path");
    const matrix = await equationToSvgDocument(
      "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
      true,
    );
    expect(matrix).toContain("<path");
  });

  it("rejects broken input with the MathJax error", async () => {
    await expect(equationToSvgDocument("\\begin{aligned}", true)).rejects.toThrow("MathJax could not render");
  });
});

describe("equationAtCursor", () => {
  it("has no export source without an editor", () => {
    mocks.editor.mockReturnValue(null);
    expect(equationAtCursor()).toBeNull();
    expect(mocks.selection).not.toHaveBeenCalled();
  });

  it.each([
    ["  $$ x + y $$  ", "x + y", true],
    [String.raw` \[ x + y \] `, "x + y", true],
    ["  x + y  ", "x + y", false],
  ])("extracts the selected source %s", (selection, tex, display) => {
    mocks.selection.mockReturnValue(selection);
    expect(equationAtCursor()).toEqual({ tex, display });
    expect(mocks.enclosing).not.toHaveBeenCalled();
  });

  it.each(["inline", "align"])("uses the caret's %s environment when the selection is empty", (environment) => {
    mocks.selection.mockReturnValue(" \n ");
    mocks.enclosing.mockReturnValue({ body: " x = y ", environment });
    expect(equationAtCursor()).toEqual({ tex: "x = y", display: environment !== "inline" });
    expect(mocks.enclosing).toHaveBeenCalledWith("Document with math", 7);
  });

  it("has no source outside an equation", () => {
    mocks.selection.mockReturnValue(null);
    expect(equationAtCursor()).toBeNull();
  });
});

const SVG_SOURCE = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10"></svg>';
const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 255, 0, 128]);

function rasterizer(options: {
  width?: number;
  height?: number;
  loadError?: boolean;
  noContext?: boolean;
  nullBlob?: boolean;
  drawError?: Error;
  encodeError?: Error;
  bytesError?: Error;
  bytes?: Uint8Array;
} = {}) {
  const createUrl = vi.fn((_blob: Blob | MediaSource) => "blob:equation-test");
  const revokeUrl = vi.fn();
  class ExportUrl extends URL {
    static createObjectURL = createUrl;
    static revokeObjectURL = revokeUrl;
  }
  class ExportImage {
    width = options.width ?? 40;
    height = options.height ?? 10;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      queueMicrotask(() => options.loadError ? this.onerror?.() : this.onload?.());
    }
  }
  vi.stubGlobal("URL", ExportUrl);
  vi.stubGlobal("Image", ExportImage);
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
  if (options.drawError) context.drawImage.mockImplementation(() => { throw options.drawError; });
  let canvas: HTMLCanvasElement | undefined;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    canvas = this;
    return options.noContext ? null : context as unknown as CanvasRenderingContext2D;
  });
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => {
    if (options.encodeError) throw options.encodeError;
    callback(options.nullBlob ? null : {
      arrayBuffer: async () => {
        if (options.bytesError) throw options.bytesError;
        return (options.bytes ?? PNG_BYTES).slice().buffer;
      },
    } as Blob);
  });
  return { createUrl, revokeUrl, context, toBlob, canvas: () => canvas };
}

describe("svgDocumentToPngBytes", () => {
  it("scales the canvas and draws a requested background before the equation", async () => {
    const browser = rasterizer();
    expect(await svgDocumentToPngBytes(SVG_SOURCE, 2.25, "#ffffff")).toEqual(PNG_BYTES);
    expect(browser.canvas()).toMatchObject({ width: 90, height: 23 });
    expect(browser.context.fillStyle).toBe("#ffffff");
    expect(browser.context.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 90, 23);
    expect(browser.context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 90, 23);
    expect(browser.context.fillRect.mock.invocationCallOrder[0]).toBeLessThan(browser.context.drawImage.mock.invocationCallOrder[0]);
    expect(browser.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/png");
    expect(browser.createUrl.mock.calls[0][0]).toMatchObject({ type: "image/svg+xml" });
    expect(browser.revokeUrl).toHaveBeenCalledExactlyOnceWith("blob:equation-test");
  });

  it("uses default dimensions and scale without painting a transparent background", async () => {
    const browser = rasterizer({ width: 0, height: 0 });
    await svgDocumentToPngBytes(SVG_SOURCE);
    expect(browser.canvas()).toMatchObject({ width: 900, height: 180 });
    expect(browser.context.fillRect).not.toHaveBeenCalled();
    expect(browser.context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 900, 180);
  });

  it("retains at least one pixel for a very small positive scale", async () => {
    const browser = rasterizer();
    await svgDocumentToPngBytes(SVG_SOURCE, 0.001);
    expect(browser.canvas()).toMatchObject({ width: 1, height: 1 });
  });

  it.each([
    [{ loadError: true }, "could not be rasterized"],
    [{ noContext: true }, "canvas is unavailable"],
    [{ nullBlob: true }, "could not be encoded"],
    [{ drawError: new Error("Drawing failed") }, "Drawing failed"],
    [{ encodeError: new Error("Encoding failed") }, "Encoding failed"],
    [{ bytesError: new Error("Blob read failed") }, "Blob read failed"],
  ] as const)("releases the temporary URL when rasterization fails (%s)", async (options, error) => {
    const browser = rasterizer(options);
    await expect(svgDocumentToPngBytes(SVG_SOURCE)).rejects.toThrow(error);
    expect(browser.revokeUrl).toHaveBeenCalledExactlyOnceWith("blob:equation-test");
  });
});

describe("saving equations", () => {
  it.each([saveEquationAsSvg, saveEquationAsPng])("explains a missing source without opening a save picker", async (save) => {
    mocks.editor.mockReturnValue(null);
    await save();
    expect(mocks.info).toHaveBeenCalledWith("Put the caret inside an equation, or select one, first.");
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
    expect(mocks.writeBytes).not.toHaveBeenCalled();
  });

  it("saves a standalone SVG and reveals the chosen file from the success action", async () => {
    mocks.selection.mockReturnValue("$$x^2$$");
    await saveEquationAsSvg();
    expect(mocks.pickSavePath).toHaveBeenCalledWith({ defaultPath: "equation.svg", filters: [{ name: "SVG image", extensions: ["svg"] }] });
    expect(mocks.writeBytes).toHaveBeenCalledOnce();
    const [path, encoded] = mocks.writeBytes.mock.calls[0];
    expect(path).toBe("/exports/equation.svg");
    const saved = Buffer.from(encoded, "base64").toString("utf8");
    expect(saved).toMatch(/^<svg[^>]*xmlns=/);
    expect(saved).toContain("<path");
    expect(saved.endsWith("</svg>")).toBe(true);
    expect(mocks.successUnique).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "Equation SVG saved",
      expect.objectContaining({ label: "Show in folder" }),
    );
    mocks.successUnique.mock.calls[0][2].onClick();
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledWith("/exports/equation.svg"));
  });

  it("saves exact PNG bytes across base64 chunk boundaries with the default white background", async () => {
    const bytes = Uint8Array.from({ length: 0x8000 + 19 }, (_, index) => index % 256);
    const browser = rasterizer({ bytes });
    mocks.pickSavePath.mockResolvedValue("/exports/equation.png");
    await saveEquationAsPng();
    expect(browser.context.fillStyle).toBe("#ffffff");
    expect(browser.canvas()).toMatchObject({ width: 120, height: 30 });
    expect(mocks.pickSavePath).toHaveBeenCalledWith({ defaultPath: "equation.png", filters: [{ name: "PNG image", extensions: ["png"] }] });
    expect(mocks.writeBytes).toHaveBeenCalledExactlyOnceWith("/exports/equation.png", Buffer.from(bytes).toString("base64"));
    expect(mocks.successUnique).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "Equation PNG saved",
      expect.anything(),
    );
    expect(browser.revokeUrl).toHaveBeenCalledOnce();
  });

  it("supports PNG transparency and a custom export scale", async () => {
    const browser = rasterizer();
    await saveEquationAsPng(2, null);
    expect(browser.context.fillRect).not.toHaveBeenCalled();
    expect(browser.canvas()).toMatchObject({ width: 80, height: 20 });
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it.each([saveEquationAsSvg, saveEquationAsPng])("treats a cancelled save picker as a silent cancellation", async (save) => {
    const browser = rasterizer();
    mocks.pickSavePath.mockResolvedValue(null);
    await save();
    expect(mocks.writeBytes).not.toHaveBeenCalled();
    expect(mocks.successUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    if (save === saveEquationAsPng) expect(browser.revokeUrl).toHaveBeenCalledOnce();
  });

  it.each([
    [saveEquationAsSvg, "export equation svg"],
    [saveEquationAsPng, "export equation png"],
  ] as const)("reports picker failure without writing (%s)", async (save, operation) => {
    rasterizer();
    const error = new Error("Save dialog unavailable");
    mocks.pickSavePath.mockRejectedValue(error);
    await save();
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      operation,
      error,
      save === saveEquationAsSvg ? SVG_FAILED : PNG_FAILED,
    );
    expect(mocks.writeBytes).not.toHaveBeenCalled();
    expect(mocks.successUnique).not.toHaveBeenCalled();
  });

  it.each([
    [saveEquationAsSvg, "export equation svg"],
    [saveEquationAsPng, "export equation png"],
  ] as const)("reports failed disk writes without claiming success (%s)", async (save, operation) => {
    const browser = rasterizer();
    const error = new Error("Disk is full");
    mocks.writeBytes.mockRejectedValue(error);
    await save();
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      operation,
      error,
      save === saveEquationAsSvg ? SVG_FAILED : PNG_FAILED,
    );
    expect(mocks.successUnique).not.toHaveBeenCalled();
    if (save === saveEquationAsPng) expect(browser.revokeUrl).toHaveBeenCalledOnce();
  });

  it.each([
    [saveEquationAsSvg, "export equation svg"],
    [saveEquationAsPng, "export equation png"],
  ] as const)("rejects invalid TeX before asking for a destination (%s)", async (save, operation) => {
    mocks.selection.mockReturnValue("\\begin{aligned}");
    await save();
    expect(mocks.notifyError).toHaveBeenCalledWith(
      operation,
      expect.objectContaining({ message: expect.stringContaining("MathJax could not render") }),
      save === saveEquationAsSvg ? SVG_FAILED : PNG_FAILED,
    );
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
    expect(mocks.writeBytes).not.toHaveBeenCalled();
  });

  it("reports rasterization failure before showing the PNG save picker", async () => {
    const browser = rasterizer({ loadError: true });
    await saveEquationAsPng();
    expect(mocks.notifyError).toHaveBeenCalledWith("export equation png", expect.any(Error), PNG_FAILED);
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
    expect(browser.revokeUrl).toHaveBeenCalledOnce();
  });

  it("keeps the reason of an app error from the file write", async () => {
    rasterizer();
    const denied = '@oleafly/error:{"code":"project.name_conflict","params":{"name":"equation"}}';
    mocks.writeBytes.mockRejectedValue(denied);
    await saveEquationAsSvg();
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      "export equation svg",
      denied,
      "A project named equation already exists.",
    );
  });

  it("replaces the saved notice of an earlier export instead of stacking a second one", async () => {
    const browser = rasterizer();
    mocks.selection.mockReturnValue("$$x^2$$");
    await saveEquationAsSvg();
    mocks.pickSavePath.mockResolvedValue("/exports/equation.png");
    await saveEquationAsPng();

    const [svgKey] = mocks.successUnique.mock.calls[0];
    expect(mocks.successUnique).toHaveBeenLastCalledWith(svgKey, "Equation PNG saved", expect.anything());
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    mocks.successUnique.mock.calls[1][2].onClick();
    await vi.waitFor(() => expect(mocks.reveal).toHaveBeenCalledWith("/exports/equation.png"));
    expect(browser.revokeUrl).toHaveBeenCalledOnce();
  });

  it("lets a repeated identical export merge into the notice already on screen", async () => {
    rasterizer();
    await saveEquationAsPng();
    await saveEquationAsPng();
    expect(mocks.successUnique).toHaveBeenCalledTimes(2);
    const [firstKey] = mocks.successUnique.mock.calls[0];
    expect(mocks.successUnique).toHaveBeenLastCalledWith(firstKey, "Equation PNG saved", expect.anything());
    expect(mocks.dismiss).not.toHaveBeenCalled();
  });
});

describe("equationFailureMessage", () => {
  it("uses the catalog text for anything that is not an app error", () => {
    expect(equationFailureMessage(new Error("the PNG could not be encoded"), "Fallback.")).toBe("Fallback.");
    expect(equationFailureMessage("plain rejection", "Fallback.")).toBe("Fallback.");
    expect(equationFailureMessage(undefined, "Fallback.")).toBe("Fallback.");
  });

  it("describes an app error in its own words", () => {
    expect(
      equationFailureMessage('@oleafly/error:{"code":"project.name_conflict","params":{"name":"x"}}', "Fallback."),
    ).toBe("A project named x already exists.");
  });
});

function typstEditor(doc: string, head: number) {
  mocks.activePath.mockReturnValue("chapters/intro.typ");
  mocks.selection.mockReturnValue(null);
  mocks.editor.mockReturnValue({ state: { doc: { toString: () => doc }, selection: { main: { head } } } });
}

const TYPST_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 24"><path d="M0 0"/></svg>';

describe("Typst equations", () => {
  it.each([
    ["Let $x$ and $ frac(a, b) $ hold.", 5, "$x$", false],
    ["Let $x$ and $ frac(a, b) $ hold.", 17, "$ frac(a, b) $", true],
    ["$\n  sum_(i=1)^n i\n$", 6, "$\n  sum_(i=1)^n i\n$", true],
    ["Only $x $ here", 7, "$x $", false],
  ])("finds the math around the caret in %j", (text, offset, math, display) => {
    expect(typstEquationAt(text, offset)).toEqual({ math, display });
  });

  it("skips dollars that are escaped, commented, raw, quoted, or part of a link", () => {
    const text = [
      "Price \\$5 // $nope$",
      "/* $no$ /* $nested$ */ $still$ */ `$raw$` #let s = \"$str$\"",
      "See https://example.org/$ and $ \"if $\" x $",
    ].join("\n");
    const caret = text.indexOf(" x $") + 1;
    expect(typstEquationAt(text, caret)).toEqual({ math: '$ "if $" x $', display: true });
    expect(typstEquationAt(text, text.indexOf("nope"))).toBeNull();
    expect(typstEquationAt(text, text.indexOf("raw"))).toBeNull();
    expect(typstEquationAt(text, text.indexOf("str"))).toBeNull();
  });

  it("has no Typst source outside math", () => {
    expect(typstEquationAt("Plain words", 3)).toBeNull();
  });

  it.each([
    ["  $ alpha $ ", "$ alpha $", true],
    ["frac(a, b)", "$frac(a, b)$", false],
    ["where $x$ holds", "$x$", false],
  ])("keeps the selected Typst math %j as written", (selection, math, display) => {
    mocks.activePath.mockReturnValue("main.typ");
    mocks.selection.mockReturnValue(selection);
    expect(typstEquationAtCursor()).toEqual({ math, display });
  });

  it("renders Typst math through the Typst sidecar instead of MathJax", async () => {
    typstEditor("Area $ pi r^2 $.", 8);
    mocks.renderTypst.mockResolvedValue({
      status: "rendered",
      image: { format: "svg", svg: TYPST_SVG },
      diagnostics: [],
    });
    await saveEquationAsSvg();
    expect(mocks.renderTypst).toHaveBeenCalledExactlyOnceWith({
      source: '#set text(top-edge: "bounds", bottom-edge: "bounds")\n$ pi r^2 $',
      format: "svg",
    });
    const [, encoded] = mocks.writeBytes.mock.calls[0];
    expect(Buffer.from(encoded, "base64").toString("utf8")).toBe(TYPST_SVG);
    expect(mocks.successUnique).toHaveBeenCalledWith(expect.any(String), "Equation SVG saved", expect.anything());
  });

  it("asks Typst for a PNG at the export scale with the requested background", async () => {
    typstEditor("Area $x^2$.", 7);
    mocks.pickSavePath.mockResolvedValue("/exports/equation.png");
    mocks.renderTypst.mockResolvedValue({
      status: "rendered",
      image: { format: "png", pngBase64: Buffer.from(PNG_BYTES).toString("base64") },
      diagnostics: [],
    });
    await saveEquationAsPng();
    expect(mocks.renderTypst).toHaveBeenLastCalledWith({
      source: '#set text(top-edge: "bounds", bottom-edge: "bounds")\n#set page(fill: rgb("#ffffff"))\n$x^2$',
      format: "png",
      ppi: 288,
    });
    expect(mocks.writeBytes).toHaveBeenCalledExactlyOnceWith(
      "/exports/equation.png",
      Buffer.from(PNG_BYTES).toString("base64"),
    );

    await saveEquationAsPng(2, null);
    expect(mocks.renderTypst).toHaveBeenLastCalledWith({
      source: '#set text(top-edge: "bounds", bottom-edge: "bounds")\n$x^2$',
      format: "png",
      ppi: 192,
    });
  });

  it("explains a Typst error with the compiler's own message", async () => {
    typstEditor("Broken $ frac(a, $ here", 9);
    mocks.renderTypst.mockResolvedValue({
      status: "failed",
      diagnostics: [
        { severity: "warning", message: "unused", line: 1, column: 1 },
        { severity: "error", message: "unclosed delimiter", line: 1, column: 6 },
      ],
    });
    await saveEquationAsSvg();
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      "export equation svg",
      expect.any(TypstEquationError),
      "Typst couldn't render this equation (unclosed delimiter)",
    );
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
  });

  it("falls back to the generic message when the Typst sidecar cannot run", async () => {
    typstEditor("Area $x$.", 7);
    mocks.renderTypst.mockRejectedValue("bundled sidecar not found: /app/typst");
    await saveEquationAsPng();
    expect(mocks.notifyError).toHaveBeenCalledExactlyOnceWith(
      "export equation png",
      "bundled sidecar not found: /app/typst",
      PNG_FAILED,
    );
    expect(mocks.writeBytes).not.toHaveBeenCalled();
  });

  it("keeps LaTeX files on the MathJax path", async () => {
    mocks.selection.mockReturnValue("$$x^2$$");
    await saveEquationAsSvg();
    expect(mocks.renderTypst).not.toHaveBeenCalled();
    expect(mocks.writeBytes).toHaveBeenCalledOnce();
  });
});
