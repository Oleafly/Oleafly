import { describe, it, expect } from "vitest";
import {
  analyzeReadingOrder,
  detectGarbledText,
  checkSelectability,
  catalogFindings,
  outputGeometryFindings,
  runPdfRules,
} from "./pdf-rules";
import type { PositionedText } from "./types";

const t = (str: string, x: number, y: number, width = 20): PositionedText => ({ str, x, y, width });

describe("analyzeReadingOrder", () => {
  it("flags a page where two x-columns share the same visual rows, and quotes the first pair", () => {
    const page: PositionedText[] = [
      t("Email", 0, 100),
      t("Experience at Acme Corp since 2021, leading", 300, 100, 200),
      t("Phone", 0, 80),
      t("the redesign of a core payments service", 300, 80, 190),
    ];
    const [finding] = analyzeReadingOrder([page]);
    expect(finding).toMatchObject({
      id: "pdf-reading-order",
      page: 1,
      detail: {
        key: "rules.pdf-reading-order.detail",
        params: { left: "Email", right: "Experience at Acme Corp since 2021, lea…" },
      },
    });
  });

  it("does not take a job title and its right-aligned dates for two columns", () => {
    const page: PositionedText[] = [
      t("Profile", 0, 700, 40),
      t("Software engineer with 7+ years building reliable backend systems.", 0, 685, 400),
      t("Senior Software Engineer", 0, 640, 120),
      t("2021 – Present", 420, 640, 60),
      t("Acme Corp", 0, 626, 50),
      t("Led the redesign of a core service, cutting latency by 40%.", 12, 612, 330),
      t("Software Engineer", 0, 580, 90),
      t("2018 – 2021", 430, 580, 50),
      t("Startup Inc", 0, 566, 55),
      t("Built the payments service handling $20M per year.", 12, 552, 300),
      t("B.S. Computer Science", 0, 510, 110),
      t("2014 – 2018", 430, 510, 50),
      t("State University", 0, 496, 80),
    ];
    expect(analyzeReadingOrder([page])).toEqual([]);
  });

  it("does not flag a clean single column", () => {
    const page: PositionedText[] = [t("Acme Corp", 0, 100), t("Engineer", 0, 80), t("2020-2024", 0, 60)];
    expect(analyzeReadingOrder([page]).some((f) => f.id === "pdf-reading-order")).toBe(false);
  });
});

describe("detectGarbledText", () => {
  it("flags the Unicode replacement character", () => {
    expect(detectGarbledText("Software Engi�eer").length).toBeGreaterThan(0);
  });
  it("flags unmapped (cid:NNN) glyph markers", () => {
    expect(detectGarbledText("see (cid:415) here").length).toBeGreaterThan(0);
  });
  it("passes clean text", () => {
    expect(detectGarbledText("Software Engineer")).toHaveLength(0);
  });
});

describe("checkSelectability", () => {
  it("flags a page with no extractable text (vector image / scan)", () => {
    expect(checkSelectability([[]]).some((f) => f.id === "pdf-selectable")).toBe(true);
  });
  it("does not flag a page with real text", () => {
    expect(checkSelectability([[t("real content here", 0, 100)]]).some((f) => f.id === "pdf-selectable")).toBe(false);
  });
});

describe("catalogFindings", () => {
  it("warns when the PDF has no language", () => {
    expect(catalogFindings({ lang: null, title: "CV", tagged: false }).some((f) => f.id === "pdf-lang-title")).toBe(true);
  });
  it("warns when the PDF has no title", () => {
    expect(catalogFindings({ lang: "en", title: null, tagged: false }).some((f) => f.id === "pdf-lang-title")).toBe(true);
  });
  it("is quiet when language and title are present", () => {
    expect(catalogFindings({ lang: "en", title: "CV", tagged: true }).some((f) => f.id === "pdf-lang-title")).toBe(false);
  });
  it("leaves the structure-tree checker as the single owner of tagging verdicts", () => {
    const fs = catalogFindings({ lang: "en", title: "CV", tagged: false });
    expect(fs.some((f) => f.id === "pdf-tagged")).toBe(false);
    expect(fs.some((f) => f.id === "pdf-untagged-output")).toBe(false);
  });
  it("does not add the not-tagged note when the PDF is tagged", () => {
    expect(catalogFindings({ lang: "en", title: "CV", tagged: true }).some((f) => f.id === "pdf-tagged")).toBe(false);
  });
  it("reports failed metadata and MarkInfo inspection without inventing a verdict", () => {
    const findings = catalogFindings(
      { lang: null, title: null, tagged: null },
      { metadata: "failed", markInfo: "failed" },
    );
    expect(findings.map((finding) => finding.id)).toEqual([
      "pdf-metadata-extraction-failed",
      "pdf-mark-info-extraction-failed",
    ]);
  });
});

describe("outputGeometryFindings", () => {
  it("finds clipped text and a meaningful amount of very small type", () => {
    const page = Array.from({ length: 20 }, (_, index) =>
      ({ str: "x", x: index === 0 ? -2 : 10, y: 10, width: 4, height: index < 2 ? 6 : 10 }),
    );
    const findings = outputGeometryFindings([page], {
      version: "1.7",
      pageCount: 1,
      pages: [{ width: 100, height: 100, rotation: 0 }],
      outlineCount: 0,
      linkCount: 0,
      attachmentCount: 0,
      formFieldCount: 0,
      restricted: false,
      author: null,
      creator: null,
      producer: null,
      fonts: [],
    });
    expect(findings.map((finding) => finding.id)).toEqual([
      "output-clipped-content",
      "output-small-text",
    ]);
  });

  it("ignores unmeasured text and rotated page geometry", () => {
    const page = [{ str: "x", x: -10, y: -10, width: 2 }];
    const findings = outputGeometryFindings([page], {
      version: null,
      pageCount: 1,
      pages: [{ width: 100, height: 100, rotation: 90 }],
      outlineCount: 0,
      linkCount: 0,
      attachmentCount: 0,
      formFieldCount: 0,
      restricted: null,
      author: null,
      creator: null,
      producer: null,
      fonts: [],
    });
    expect(findings).toHaveLength(0);
  });
});

describe("runPdfRules", () => {
  it("combines reading-order, garble, selectability, and catalog findings", () => {
    const page: PositionedText[] = [t("Acme", 0, 100), t("Corp� built reliable backend services", 300, 100, 190)];
    const findings = runPdfRules([page], { lang: null, title: null, tagged: false });
    const ids = new Set(findings.map((f) => f.id));
    expect(ids.has("pdf-reading-order")).toBe(true);
    expect(ids.has("pdf-garbled")).toBe(true);
    expect(ids.has("pdf-lang-title")).toBe(true);
  });

  it("requires bookmarks for long documents unless the publication profile forbids them", () => {
    const facts = {
      version: "1.7",
      pageCount: 12,
      pages: [],
      outlineCount: 0,
      linkCount: 0,
      attachmentCount: 0,
      formFieldCount: 0,
      restricted: false,
      author: null,
      creator: null,
      producer: null,
      fonts: [],
    };
    expect(runPdfRules([], undefined, undefined, facts, "generic").map((finding) => finding.id))
      .toContain("pdf-no-bookmarks");
    expect(runPdfRules([], undefined, undefined, facts, "ieee").map((finding) => finding.id))
      .not.toContain("pdf-no-bookmarks");
    expect(runPdfRules([], undefined, undefined, { ...facts, outlineCount: 1 }, "generic"))
      .toHaveLength(0);
  });
});
