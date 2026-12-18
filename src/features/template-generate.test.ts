import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  compileIsolated: vi.fn(),
  getConfig: vi.fn(),
  getOrCreateScratchProject: vi.fn(),
  readIsolatedPdf: vi.fn(),
  renderTypstSnippet: vi.fn(),
  saveCustomTemplate: vi.fn(),
  deleteCustomTemplate: vi.fn(),
  listTemplates: vi.fn(),
}));
const pdfPageToPng = vi.hoisted(() => vi.fn());

vi.mock("@/lib/pdf-image", () => ({ pdfPageToPng }));
vi.mock("@/lib/tauri", () => tauri);
vi.mock("@/lib/ai-providers", () => ({
  hasConfiguredProvider: vi.fn(),
  resolveActiveModel: vi.fn(),
}));

import { hasConfiguredProvider } from "@/lib/ai-providers";
import { useSettingsStore } from "@/store/settings";
import {
  briefReady,
  compileGeneratedTemplate,
  deleteGeneratedTemplate,
  type GeneratedTemplate,
  generateTemplateAvailable,
  isTemplateEngine,
  isWordedChoice,
  pickedIn,
  repairRequest,
  type RequestSentence,
  type RequestWords,
  requestParts,
  requestText,
  saveGeneratedTemplate,
  TEMPLATE_KIND_ORDER,
  TEMPLATE_KINDS,
  type TemplateBrief,
  templateFromDraft,
  templateSlug,
} from "./template-generate";

function brief(overrides: Partial<TemplateBrief> = {}): TemplateBrief {
  return { kind: "paper", engine: "auto", picked: {}, notes: "", ...overrides };
}

function template(overrides: Partial<GeneratedTemplate>): GeneratedTemplate {
  return {
    slug: "draft",
    name: "Draft",
    description: "",
    engine: "typst",
    mainDoc: "main.typ",
    source: "= Title\n\nBody text.",
    ...overrides,
  };
}

const SENTENCES: Record<RequestSentence, string> = {
  opening: "Make a {{format}} template for this kind of document: {{kind}}.",
  openingAuto: "Make a template for this kind of document: {{kind}}. Pick the format.",
  openingOther: "Make a {{format}} template for this document:",
  openingOtherAuto: "Make a template for this document:",
  group: "{{label}}: {{choices}}.",
  also: "Also, {{notes}}",
};

const WORDS: RequestWords = {
  sentence: (key, values) => SENTENCES[key].replace(/\{\{(\w+)\}\}/gu, (_, name: string) => values[name] ?? ""),
  kind: (kind) => kind.toUpperCase(),
  format: (engine) => `<${engine}>`,
  group: (id) => `[${id}]`,
  choice: (id) => id,
  list: (items) => items.join(" + "),
};

describe("drafts from the assistant", () => {
  it("knows the three engines and nothing else", () => {
    expect(["xetex", "typst", "markdown"].every(isTemplateEngine)).toBe(true);
    expect(isTemplateEngine("latex")).toBe(false);
    expect(isTemplateEngine(3)).toBe(false);
  });

  it("makes a slug from the name, and falls back when the name has no Latin letters or digits", () => {
    expect(templateSlug("  Two-column Workshop Paper! ")).toBe("two-column-workshop-paper");
    expect(templateSlug("Café résumé 2026")).toBe("cafe-resume-2026");
    expect(templateSlug("论文模板")).toBe("template");
  });

  it("turns a drafted template into one the app can compile and save", () => {
    expect(
      templateFromDraft({ name: " Lab report ", engine: "xetex", source: "\\documentclass{article}", description: " Weekly " }),
    ).toEqual({
      slug: "lab-report",
      name: "Lab report",
      description: "Weekly",
      engine: "xetex",
      mainDoc: "main.tex",
      source: "\\documentclass{article}",
    });
    expect(templateFromDraft({ name: "Notes", engine: "markdown", source: "# Notes" })).toMatchObject({
      description: "",
      mainDoc: "main.md",
    });
    expect(templateFromDraft({ name: "Poster", engine: "typst", source: "= P" }).mainDoc).toBe("main.typ");
  });
});

describe("the request built from the choices", () => {
  it("names the format and the kind, then one sentence per group, then the notes", () => {
    const parts = requestParts(
      brief({ engine: "xetex", picked: { columns: ["two"] }, notes: "  Margins of 2.5 cm.  " }),
      WORDS,
    );
    expect(requestText(parts)).toBe(
      "Make a <xetex> template for this kind of document: PAPER. [columns]: two. [parts]: abstract + references. Also, Margins of 2.5 cm.",
    );
    expect(parts.filter((part) => part.chosen).map((part) => part.text)).toEqual([
      "<xetex>",
      "PAPER",
      "two",
      "abstract + references",
    ]);
  });

  it("leaves the format to the assistant when it is Automatic, and skips a group with nothing picked", () => {
    const parts = requestParts(brief({ picked: { parts: [] } }), WORDS);
    expect(requestText(parts)).toBe("Make a template for this kind of document: PAPER. Pick the format. [columns]: one.");
    expect(parts[0]).toEqual({ text: "Make a template for this kind of document: ", chosen: false });
  });

  it("opens with the description alone for the kind other", () => {
    expect(requestText(requestParts(brief({ kind: "other", notes: "A lab handout" }), WORDS))).toBe(
      "Make a template for this document: A lab handout",
    );
    expect(requestText(requestParts(brief({ kind: "other", engine: "typst", notes: "A zine" }), WORDS))).toBe(
      "Make a <typst> template for this document: A zine",
    );
  });

  it("keeps a sentence that ends on a choice without an empty tail", () => {
    const words = { ...WORDS, sentence: (_key: RequestSentence, values: Readonly<Record<string, string>>) => values.choices ?? "" };
    const parts = requestParts(brief({ kind: "poster" }), words);
    expect(parts.every((part) => part.text !== "")).toBe(true);
  });
});

describe("compileGeneratedTemplate", () => {
  beforeEach(() => {
    for (const mock of Object.values(tauri)) mock.mockReset();
    pdfPageToPng.mockReset();
  });

  it("renders page 1 of a Typst draft as a PNG preview without the snippet preamble", async () => {
    tauri.renderTypstSnippet.mockResolvedValue({
      status: "rendered",
      image: { format: "png", pngBase64: "iVBORw0KGgo=" },
      diagnostics: [{ severity: "warning", message: "unused label", line: 3, column: 1 }],
    });
    const result = await compileGeneratedTemplate(template({}));
    expect(tauri.renderTypstSnippet).toHaveBeenCalledWith({
      source: "= Title\n\nBody text.",
      format: "png",
      ppi: 108,
      document: true,
    });
    expect(result).toEqual({
      png: "data:image/png;base64,iVBORw0KGgo=",
      log: "main.typ:3:1: warning: unused label",
    });
    expect(tauri.compileIsolated).not.toHaveBeenCalled();
    expect(pdfPageToPng).not.toHaveBeenCalled();
  });

  it("returns the Typst compile log and no preview when the draft fails", async () => {
    tauri.renderTypstSnippet.mockResolvedValue({
      status: "failed",
      diagnostics: [
        { severity: "error", message: "unclosed delimiter", line: 2, column: 9 },
        { severity: "warning", message: "unknown font", line: 5, column: null },
        { severity: "error", message: "Typst stopped with exit code 1.", line: null, column: null },
      ],
    });
    const result = await compileGeneratedTemplate(template({ mainDoc: "paper.typ" }));
    expect(result).toEqual({
      png: null,
      log: "paper.typ:2:9: error: unclosed delimiter\npaper.typ:5:1: warning: unknown font\nerror: Typst stopped with exit code 1.",
    });
  });

  it("keeps only the tail of a long Typst log", async () => {
    tauri.renderTypstSnippet.mockResolvedValue({
      status: "failed",
      diagnostics: Array.from({ length: 32 }, (_, index) => ({
        severity: "error",
        message: `problem ${index} ${"x".repeat(100)}`,
        line: index + 1,
        column: 1,
      })),
    });
    const { log } = await compileGeneratedTemplate(template({}));
    expect(log).toHaveLength(2000);
    expect(log.endsWith(`problem 31 ${"x".repeat(100)}`)).toBe(true);
  });

  it("still compiles LaTeX drafts through the isolated scratch project", async () => {
    tauri.getOrCreateScratchProject.mockResolvedValue("scratch");
    tauri.compileIsolated.mockResolvedValue({ has_pdf: true, log: "Output written" });
    tauri.readIsolatedPdf.mockResolvedValue([37, 80, 68, 70]);
    pdfPageToPng.mockResolvedValue("data:image/png;base64,TEX");
    const result = await compileGeneratedTemplate(
      template({ engine: "xetex", mainDoc: "main.tex", source: "\\documentclass{article}" }),
    );
    expect(result).toEqual({ png: "data:image/png;base64,TEX", log: "Output written" });
    expect(tauri.compileIsolated).toHaveBeenCalledWith("scratch", "\\documentclass{article}");
    expect(tauri.renderTypstSnippet).not.toHaveBeenCalled();
  });

  it("returns the LaTeX log without a preview when the draft makes no PDF", async () => {
    tauri.getOrCreateScratchProject.mockResolvedValue("scratch");
    tauri.compileIsolated.mockResolvedValue({ has_pdf: false, log: null });

    await expect(
      compileGeneratedTemplate(template({ engine: "xetex", mainDoc: "main.tex", source: "\\bad" })),
    ).resolves.toEqual({ png: null, log: "" });
    expect(tauri.readIsolatedPdf).not.toHaveBeenCalled();
  });

  it("keeps a draft compile offline when the app is offline", async () => {
    useSettingsStore.setState({ offline: true });
    tauri.getOrCreateScratchProject.mockResolvedValue("scratch");
    tauri.compileIsolated.mockResolvedValue({ has_pdf: false, log: "failed" });
    tauri.renderTypstSnippet.mockResolvedValue({ status: "failed", diagnostics: [] });
    try {
      await compileGeneratedTemplate(
        template({ engine: "xetex", mainDoc: "main.tex", source: "\\documentclass{article}" }),
      );
      await compileGeneratedTemplate(template({}));
    } finally {
      useSettingsStore.setState({ offline: false });
    }
    expect(tauri.compileIsolated).toHaveBeenCalledWith("scratch", "\\documentclass{article}", true);
    expect(tauri.renderTypstSnippet).toHaveBeenCalledWith(expect.objectContaining({ offline: true }));
  });

  it("does not try to preview Markdown drafts", async () => {
    const result = await compileGeneratedTemplate(
      template({ engine: "markdown", mainDoc: "main.md", source: "# Title" }),
    );
    expect(result).toEqual({ png: null, log: "" });
    expect(tauri.renderTypstSnippet).not.toHaveBeenCalled();
    expect(tauri.compileIsolated).not.toHaveBeenCalled();
  });
});

describe("briefReady, pickedIn and the choices", () => {
  it("needs a description only for the kind other", () => {
    expect(briefReady(brief())).toBe(true);
    expect(briefReady(brief({ kind: "other" }))).toBe(false);
    expect(briefReady(brief({ kind: "other", notes: "  \n" }))).toBe(false);
    expect(briefReady(brief({ kind: "other", notes: "a lab handout" }))).toBe(true);
  });

  it("falls back to the preset until a group is picked, and keeps an emptied group empty", () => {
    const [columns, parts] = TEMPLATE_KINDS.paper.groups;
    expect(pickedIn(brief(), columns)).toEqual(["one"]);
    expect(pickedIn(brief(), parts)).toEqual(["abstract", "references"]);
    expect(pickedIn(brief({ picked: { parts: ["keywords"] } }), parts)).toEqual(["keywords"]);
    expect(pickedIn(brief({ picked: { parts: [] } }), parts)).toEqual([]);
    expect(pickedIn(brief({ picked: { parts: [] } }), columns)).toEqual(["one"]);
  });

  it("offers every kind with its groups, and words only the choices that need a translation", () => {
    expect(TEMPLATE_KIND_ORDER).toEqual(["paper", "report", "cv", "letter", "slides", "poster", "newsletter", "other"]);
    expect(TEMPLATE_KINDS.other.groups).toEqual([]);
    expect(isWordedChoice("titlePage")).toBe(true);
    expect(isWordedChoice("16:9")).toBe(false);
  });
});

describe("repairRequest", () => {
  it("asks for the compile errors to be fixed and nothing else, with the log", () => {
    expect(repairRequest("main.tex:3: Undefined control sequence")).toBe(
      "It does not compile. Fix the errors below and change nothing else.\nmain.tex:3: Undefined control sequence",
    );
  });
});

describe("availability, saving and deleting", () => {
  beforeEach(() => {
    for (const mock of Object.values(tauri)) mock.mockReset();
  });

  it("is available with a configured AI provider or a CLI agent, and not when the settings can't be read", async () => {
    tauri.getConfig.mockResolvedValueOnce({ ai_provider: "openai" });
    vi.mocked(hasConfiguredProvider).mockReturnValueOnce(true);
    await expect(generateTemplateAvailable()).resolves.toBe(true);

    vi.mocked(hasConfiguredProvider).mockReturnValue(false);
    tauri.getConfig.mockResolvedValueOnce({ ai_tools_model: { provider: "acp:claude", model: "default", label: "Claude Code" } });
    await expect(generateTemplateAvailable()).resolves.toBe(true);
    vi.mocked(hasConfiguredProvider).mockReset();

    tauri.getConfig.mockRejectedValueOnce(new Error("no config"));
    await expect(generateTemplateAvailable()).resolves.toBe(false);
  });

  it("saves the template with its manifest and PNG preview, and deletes it", async () => {
    const draft = template({ slug: "report", name: "Report", description: "Weekly" });
    tauri.listTemplates.mockResolvedValue([{ id: "article" }]);

    await expect(saveGeneratedTemplate(draft, "data:image/png;base64,QUJD")).resolves.toBe("report");
    await saveGeneratedTemplate(draft, "https://example.com/preview.png");
    await deleteGeneratedTemplate("report");

    const [slug, manifest, files] = tauri.saveCustomTemplate.mock.calls[0];
    expect(slug).toBe("report");
    expect(JSON.parse(manifest)).toMatchObject({
      id: "report",
      name: "Report",
      description: "Weekly",
      category: "AI Generated",
      engine: "typst",
      main_doc: "main.typ",
      license: { spdx: "CC0-1.0" },
    });
    expect(files).toEqual([
      { name: "main.typ", content: "= Title\n\nBody text." },
      { name: "preview.png", content: "", content_base64: "QUJD" },
    ]);
    expect(tauri.saveCustomTemplate.mock.calls[1][2]).toHaveLength(1);
    expect(tauri.deleteCustomTemplate).toHaveBeenCalledWith("report");
  });

  it("saves under the next free id when a template already has the generated one", async () => {
    const draft = template({ slug: "report", name: "Report" });
    tauri.listTemplates.mockResolvedValue([{ id: "report" }, { id: "report-2" }, { id: "article" }]);

    await expect(saveGeneratedTemplate(draft)).resolves.toBe("report-3");

    const [slug, manifest] = tauri.saveCustomTemplate.mock.calls[0];
    expect(slug).toBe("report-3");
    expect(JSON.parse(manifest)).toMatchObject({ id: "report-3", name: "Report" });
  });
});
