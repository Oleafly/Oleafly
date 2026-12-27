import { parseLatexLog } from "@oleafly/latex";
import { annotate } from "./standards";
import { message, type MessageRef } from "./messages";
import { TAGGING_FORMAT_DATE, TAGGING_SKIPPED_NOTICE } from "./document-metadata";
import type { Finding, PdfFacts, ProjectContext } from "./types";

export interface CompileContext {
  status: "idle" | "success" | "error" | "unavailable";
  log: string;
}

function finding(
  id: string,
  severity: Finding["severity"],
  title: MessageRef,
  detail: MessageRef,
): Finding {
  return annotate({ id, lens: "compile", severity, title, detail, certainty: "verified" }, "compile-log");
}

const REPORT_START = /^\s*Status\s+report\s+of\s+the\s+tagging\s+support\s*$/i;
const REPORT_END = /^\s*End\s+of\s+status\s+report\s*$/i;
const CLASS_LINE = /^\s*(\S+\.cls)\s+is\s(.*)$/;
const SECTION_LINE = /^\s*([1-6])\.\s(.*)$/;
const TAGPDF_WARNING = "Package tagpdf Warning:";
const KERNEL_BANNER = /LaTeX2e <(\d{4}-\d{2}-\d{2})>/;
const FILE_LINE = /^\s*(\S+\.(?:sty|def|ldf|cfg|tex|clo|cls))\s*$/;

export type TaggingStatusGroup =
  | "unsupported"
  | "incompatible"
  | "partial"
  | "compatible"
  | "unknown"
  | "unclassified";

export interface TaggingStatusReport {
  documentClass: { name: string; status: string } | null;
  groups: Record<TaggingStatusGroup, string[]>;
}

const GROUP_BY_SECTION: Record<string, TaggingStatusGroup> = {
  "1": "unsupported",
  "2": "incompatible",
  "3": "partial",
  "4": "compatible",
  "5": "unknown",
  "6": "unclassified",
};

const CLEAN_CLASS_STATUS = new Set(["compatible"]);

export function parseTaggingStatusReport(logLines: readonly string[]): TaggingStatusReport | null {
  const start = logLines.findIndex((line) => REPORT_START.test(line));
  if (start === -1) return null;
  const report: TaggingStatusReport = {
    documentClass: null,
    groups: {
      unsupported: [],
      incompatible: [],
      partial: [],
      compatible: [],
      unknown: [],
      unclassified: [],
    },
  };
  let group: TaggingStatusGroup | null = null;
  for (let i = start + 1; i < logLines.length; i++) {
    const line = logLines[i];
    if (REPORT_END.test(line)) break;
    const section = SECTION_LINE.exec(line);
    if (section?.[2].trim()) {
      group = GROUP_BY_SECTION[section[1]] ?? null;
      continue;
    }
    if (!report.documentClass) {
      const klass = CLASS_LINE.exec(line);
      if (klass) {
        report.documentClass = { name: klass[1], status: klass[2].trim() };
        continue;
      }
    }
    const file = FILE_LINE.exec(line);
    if (file && group) report.groups[group].push(file[1]);
  }
  return report;
}

function taggingStatusFinding(report: TaggingStatusReport): Finding[] {
  const classStatus = report.documentClass?.status.toLowerCase() ?? null;
  const classProblem = classStatus !== null && !CLEAN_CLASS_STATUS.has(classStatus);
  const blocking = [...report.groups.unsupported, ...report.groups.incompatible];
  const unproven = [...report.groups.unknown, ...report.groups.unclassified];
  if (!classProblem && blocking.length === 0 && unproven.length === 0) return [];
  const parts: MessageRef[] = [
    classProblem && report.documentClass
      ? message("rules.output-tagging-status.partClass", {
          name: report.documentClass.name,
          status: report.documentClass.status,
        })
      : null,
    blocking.length > 0
      ? message("rules.output-tagging-status.partBlocking", { files: blocking.slice(0, 8).join(", ") })
      : null,
    unproven.length > 0
      ? message("rules.output-tagging-status.partUnproven", { files: unproven.slice(0, 8).join(", ") })
      : null,
    report.groups.partial.length > 0
      ? message("rules.output-tagging-status.partPartial", {
          files: report.groups.partial.slice(0, 8).join(", "),
        })
      : null,
  ].filter((part): part is MessageRef => part !== null);
  const flagged = (classProblem ? 1 : 0) + blocking.length + unproven.length;
  return [
    annotate(
      {
        id: "output-tagging-status",
        lens: "a11y",
        severity: "warning",
        title: message("rules.output-tagging-status.title", { count: flagged }),
        detail: message("rules.output-tagging-status.detail"),
        detailParts: [...parts, message("rules.output-tagging-status.partAdvice")],
        certainty: "verified",
      },
      "compile-log",
    ),
  ];
}

// The guard Oleafly writes around \DocumentMetadata prints this notice when the
// kernel is too old to tag, so the build succeeds untagged and claims nothing.
function taggingSkippedFinding(log: string): Finding[] {
  if (!log.includes(TAGGING_SKIPPED_NOTICE)) return [];
  const date = KERNEL_BANNER.exec(log)?.[1];
  return [
    annotate(
      {
        id: "compile-tagging-skipped",
        lens: "a11y",
        severity: "warning",
        title: message("rules.compile-tagging-skipped.title"),
        detail: date
          ? message("rules.compile-tagging-skipped.detail", { date, required: TAGGING_FORMAT_DATE })
          : message("rules.compile-tagging-skipped.detailUndated", { required: TAGGING_FORMAT_DATE }),
        certainty: "verified",
      },
      "compile-log",
    ),
  ];
}

function taggingLogFindings(logLines: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const warnings = logLines
    .map((line) => {
      const at = line.indexOf(TAGPDF_WARNING);
      return at === -1 ? undefined : line.slice(at + TAGPDF_WARNING.length).trim();
    })
    .filter((message): message is string => Boolean(message));
  const unique = [...new Set(warnings)];
  if (unique.length > 0) {
    out.push(
      annotate(
        {
          id: "output-tagpdf-warning",
          lens: "a11y",
          severity: "warning",
          title: message("rules.output-tagpdf-warning.title", { count: unique.length }),
          detail: message("rules.output-tagpdf-warning.detail", { warnings: unique.slice(0, 5).join(" ") }),
          certainty: "verified",
        },
        "compile-log",
      ),
    );
  }
  const report = parseTaggingStatusReport(logLines);
  if (report) out.push(...taggingStatusFinding(report));
  return out;
}

function distinctPageSizes(pdf: PdfFacts): string[] {
  const sizes = new Set<string>();
  for (const page of pdf.pages) {
    const width = Math.round(page.width * 10) / 10;
    const height = Math.round(page.height * 10) / 10;
    sizes.add(`${width} × ${height}`);
  }
  return [...sizes];
}

interface PlacedOverfullBox {
  readonly file: string;
  readonly line: number;
  readonly width: number;
}

const BOX_WIDTH = /\(([\d.]+)pt too wide\)/;

function placedOverfullBoxes(log: string, project?: ProjectContext): PlacedOverfullBox[] {
  const boxes: PlacedOverfullBox[] = [];
  for (const diagnostic of parseLatexLog(log, project?.mainFile)) {
    const width = BOX_WIDTH.exec(diagnostic.message)?.[1];
    if (diagnostic.category !== "overfull-box" || !width || !diagnostic.file || diagnostic.line === null) continue;
    boxes.push({ file: projectPath(diagnostic.file, project), line: diagnostic.line, width: Number(width) });
  }
  return boxes;
}

function projectPath(file: string, project?: ProjectContext): string {
  const relative = file.replace(/^\.\//, "");
  return project?.files.find((entry) => entry.path === relative || relative.endsWith(`/${entry.path}`))?.path ?? relative;
}

function lineRange(project: ProjectContext | undefined, file: string, line: number): Pick<Finding, "from" | "to"> {
  const content = project?.files.find((entry) => entry.path === file)?.content;
  if (content === undefined) return {};
  let from = 0;
  for (let current = 1; current < line; current++) {
    const next = content.indexOf("\n", from);
    if (next === -1) return {};
    from = next + 1;
  }
  const end = content.indexOf("\n", from);
  return { from, to: end === -1 ? content.length : end };
}

function overfullBoxFinding(widths: number[], log: string, project?: ProjectContext): Finding {
  const widest = Math.max(...widths);
  const result = finding(
    "compile-overfull-box",
    widest >= 10 ? "error" : "warning",
    message("rules.compile-overfull-box.title", { count: widths.length }),
    message("rules.compile-overfull-box.detail", { width: widest.toFixed(1) }),
  );
  const placed = placedOverfullBoxes(log, project);
  if (placed.length === 0) return result;
  const widestPlaced = placed.reduce((wide, box) => (box.width > wide.width ? box : wide), placed[0]);
  const locations = placed.map((box) => `${box.file}:${box.line} (${box.width.toFixed(1)} pt)`).join(", ");
  return {
    ...result,
    file: widestPlaced.file,
    ...lineRange(project, widestPlaced.file, widestPlaced.line),
    detailParts: [message("rules.compile-overfull-box.locations", { locations })],
  };
}

export function runCompileRules(context?: CompileContext, pdf?: PdfFacts, project?: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const log = context?.log ?? "";
  const logLines = log.split("\n");
  const lowerLog = log.toLowerCase();

  if (context?.status === "error") {
    out.push(
      finding(
        "compile-failed",
        "error",
        message("rules.compile-failed.title"),
        message("rules.compile-failed.detail"),
      ),
    );
  }

  const overfull = [...log.matchAll(/Overfull \\hbox \(([\d.]+)pt too wide\)/gi)].map((match) => Number(match[1]));
  if (overfull.length > 0) out.push(overfullBoxFinding(overfull, log, project));

  const missingGlyphs = logLines.filter((line) => {
    const lower = line.toLowerCase();
    return (
      lower.includes("missing character:") &&
      lower.includes("there is no ") &&
      !lower.includes(" in font nullfont")
    );
  });
  if (missingGlyphs.length > 0) {
    out.push(
      finding(
        "compile-missing-glyph",
        "error",
        message("rules.compile-missing-glyph.title", { count: missingGlyphs.length }),
        message("rules.compile-missing-glyph.detail"),
      ),
    );
  }

  const hasUndefinedReference =
    lowerLog.includes("there were undefined references") ||
    lowerLog.includes("undefined citation") ||
    logLines.some((line) => {
      const lower = line.toLowerCase();
      return lower.includes("reference ") && lower.includes(" on page ") && lower.includes(" undefined");
    });
  if (hasUndefinedReference) {
    out.push(
      finding(
        "compile-unresolved-references",
        "error",
        message("rules.compile-unresolved-references.title"),
        message("rules.compile-unresolved-references.detail"),
      ),
    );
  }

  if (/Label\(s\) may have changed|Rerun to get cross-references right|Please \(re\)run (?:Biber|BibTeX)/i.test(log)) {
    out.push(
      finding(
        "compile-rerun-required",
        "warning",
        message("rules.compile-rerun-required.title"),
        message("rules.compile-rerun-required.detail"),
      ),
    );
  }

  const hasDuplicateDestination = logLines.some((line) => {
    const lower = line.toLowerCase();
    return lower.includes("destination with the same identifier") && lower.includes("duplicate ignored");
  });
  if (hasDuplicateDestination) {
    out.push(
      finding(
        "compile-duplicate-destination",
        "warning",
        message("rules.compile-duplicate-destination.title"),
        message("rules.compile-duplicate-destination.detail"),
      ),
    );
  }

  if (pdf) {
    const sizes = distinctPageSizes(pdf);
    if (sizes.length > 1) {
      out.push(
        finding(
          "compile-mixed-page-sizes",
          "warning",
          message("rules.compile-mixed-page-sizes.title"),
          message("rules.compile-mixed-page-sizes.detail", { count: sizes.length, sizes: sizes.join(", ") }),
        ),
      );
    }
  }

  out.push(...taggingSkippedFinding(log), ...taggingLogFindings(logLines));

  return out;
}
