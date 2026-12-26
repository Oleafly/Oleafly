import { maskComments } from "./mask";
import {
  findDocumentMetadata,
  guardedDocumentMetadata,
  type MetadataKeys,
  parseMetadataKeys,
  serializeMetadataKeys,
  TAGGING_FORMAT_DATE,
  unwrapBraces,
} from "./document-metadata";
import { loadedPackagesOf, packageTaggingVerdict } from "./tagging-status";
import { message, type MessageRef } from "./messages";
import type { PreflightEngine } from "./types";

export interface PrepChange {
  kind: "add" | "modify" | "warn" | "info";
  summary: MessageRef;
}

export interface PrepResult {
  output: string;
  changes: PrepChange[];
}

export interface PrepOptions {
  lang?: string;
  engine?: PreflightEngine;
  scope?: "root" | "included";
  hasTables?: boolean;
}

const REQUIRED_META: Record<string, string> = { pdfstandard: "ua-2", tagging: "on" };
const TABLE_ENVIRONMENT = /\\begin\s*\{(?:tabular\*?|tabularx|longtable|tabulary)\}/;
const HEADER_ROWS_KEY = /table\/header-rows/;
const UNICODE_MATH_ENGINES = new Set<PreflightEngine>(["lualatex", "xelatex"]);

const list = (names: readonly string[]) => names.join(", ");

function applyRequiredKeys(keys: MetadataKeys, lang: string): boolean {
  let touched = false;
  if (!keys.map.has("lang")) {
    keys.order.push("lang");
    keys.map.set("lang", lang);
    touched = true;
  }
  for (const [key, value] of Object.entries(REQUIRED_META)) {
    if (!keys.map.has(key)) {
      keys.order.push(key);
      keys.map.set(key, value);
      touched = true;
    }
  }
  return touched;
}

function applyHeaderRows(keys: MetadataKeys): boolean {
  const setup = keys.map.get("tagging-setup");
  if (setup === undefined) {
    keys.order.push("tagging-setup");
    keys.map.set("tagging-setup", "{table/header-rows={1}}");
    return true;
  }
  if (HEADER_ROWS_KEY.test(setup)) return false;
  const inner = unwrapBraces(setup);
  const prefix = inner ? `${inner},` : "";
  keys.map.set("tagging-setup", `{${prefix}table/header-rows={1}}`);
  return true;
}

function applyDocumentMetadata(
  source: string,
  lang: string,
  needsHeaderRows: boolean,
): { out: string; changes: PrepChange[]; headerRowsSet: boolean } {
  const existing = findDocumentMetadata(maskComments(source));
  if (!existing) {
    const headerRows = needsHeaderRows ? ",tagging-setup={table/header-rows={1}}" : "";
    const metadata = guardedDocumentMetadata(`lang=${lang},pdfstandard=ua-2,tagging=on${headerRows}`);
    return {
      out: `${metadata}\n${source}`,
      changes: [{ kind: "add", summary: message("prep.metadataAdded", { date: TAGGING_FORMAT_DATE }) }],
      headerRowsSet: needsHeaderRows,
    };
  }
  const keys = parseMetadataKeys(existing.body);
  let touched = applyRequiredKeys(keys, lang);
  let headerRowsSet = false;
  if (needsHeaderRows) {
    headerRowsSet = applyHeaderRows(keys);
    touched = touched || headerRowsSet;
  }
  if (!touched) return { out: source, changes: [], headerRowsSet };
  return {
    out: String.raw`${source.slice(0, existing.start)}\DocumentMetadata{${serializeMetadataKeys(keys)}}${source.slice(existing.end)}`,
    changes: [{ kind: "modify", summary: message("prep.metadataUpdated") }],
    headerRowsSet,
  };
}

const UNICODE_MATH = /\\usepackage(?:\[[^\]]{0,500}\])?\{unicode-math\}/;
const EIGHT_BIT_SETUP =
  /\\usepackage\s{0,20}(?:\[\s{0,20}T1\s{0,20}\]\s{0,20}\{fontenc\}|\[[^\]\n]{0,50}\]\s{0,20}\{inputenc\})[ \t]*(?:\r?\n)?/g;

function applyUnicodeMath(source: string, engine: PreflightEngine): string | null {
  const masked = maskComments(source);
  const hasUnicodeMath = UNICODE_MATH.test(masked);
  const dc = /\\documentclass\s{0,20}(?:\[[^\]]{0,500}\])?\s{0,20}\{[^}]{0,500}\}/.exec(masked);
  if (hasUnicodeMath || !dc || !UNICODE_MATH_ENGINES.has(engine)) return null;
  const insertAt = dc.index + dc[0].length;
  return `${source.slice(0, insertAt)}\n\\usepackage{unicode-math}${source.slice(insertAt)}`;
}

function withoutEightBitSetup(source: string): { out: string; removed: string[] } {
  const masked = maskComments(source);
  if (!UNICODE_MATH.test(masked)) return { out: source, removed: [] };
  const matches = [...masked.matchAll(EIGHT_BIT_SETUP)];
  let out = source;
  for (let index = matches.length - 1; index >= 0; index--) {
    const { index: at, 0: text } = matches[index];
    out = out.slice(0, at) + out.slice(at + text.length);
  }
  return { out, removed: matches.map((match) => match[0].trim()) };
}

function applyAltPlaceholders(source: string): { out: string; added: number } {
  let added = 0;
  const out = source.replace(/\\includegraphics\s{0,20}(?:\[([^\]]{0,500})\])?\s{0,20}\{([^}]{0,2000})\}/g, (whole, optsGroup, file) => {
    const o = optsGroup ?? "";
    if (/\balt\s*=/.test(o)) return whole;
    added++;
    const stub = `alt={TODO: describe ${file.trim()}}`;
    return o
      ? String.raw`\includegraphics[${stub},${o}]{${file}}`
      : String.raw`\includegraphics[${stub}]{${file}}`;
  });
  return { out, added };
}

function packageChanges(source: string): PrepChange[] {
  const verdicts = loadedPackagesOf(maskComments(source)).map(packageTaggingVerdict);
  const changes: PrepChange[] = [];
  const incompatible = verdicts
    .filter((entry) => entry.status === "currently-incompatible" || entry.status === "no-support")
    .map((entry) => entry.name);
  if (incompatible.length > 0) {
    changes.push({
      kind: "warn",
      summary: message("prep.incompatiblePackages", {
        count: incompatible.length,
        packages: list(incompatible),
      }),
    });
  }
  const cautions = verdicts
    .filter(
      (entry) =>
        entry.status === "partially-compatible" ||
        entry.status === "unchecked" ||
        entry.status === "unknown",
    )
    .map((entry) => entry.name);
  if (cautions.length > 0) {
    changes.push({
      kind: "warn",
      summary: message("prep.cautionPackages", { packages: list(cautions) }),
    });
  }
  return changes;
}

export function hasTableEnvironment(source: string): boolean {
  return TABLE_ENVIRONMENT.test(maskComments(source));
}

function applyRootOnlyChanges(
  source: string,
  lang: string,
  engine: PreflightEngine,
  hasTables: boolean,
): { out: string; changes: PrepChange[] } {
  const changes: PrepChange[] = [];
  const metadata = applyDocumentMetadata(source, lang, hasTables || hasTableEnvironment(source));
  changes.push(...metadata.changes);
  if (metadata.headerRowsSet) {
    changes.push({ kind: "info", summary: message("prep.headerRows") });
  }
  const withUnicodeMath = applyUnicodeMath(metadata.out, engine);
  if (withUnicodeMath !== null) {
    changes.push({ kind: "add", summary: message("prep.unicodeMath") });
  }
  const unicode = withUnicodeMath ?? metadata.out;
  if (!UNICODE_MATH_ENGINES.has(engine)) return { out: unicode, changes };
  const unicodeOnly = withoutEightBitSetup(unicode);
  if (unicodeOnly.removed.length > 0) {
    changes.push({
      kind: "modify",
      summary: message("prep.eightBitSetupRemoved", { packages: list(unicodeOnly.removed) }),
    });
  }
  return { out: unicodeOnly.out, changes };
}

export function prepareAccessibleSource(source: string, opts?: PrepOptions): PrepResult {
  const lang = opts?.lang ?? "en-US";
  const engine = opts?.engine ?? "unknown";
  const included = opts?.scope === "included";

  const root = included
    ? { out: source, changes: [{ kind: "warn", summary: message("prep.metadataInMain") } satisfies PrepChange] }
    : applyRootOnlyChanges(source, lang, engine, opts?.hasTables === true);
  const changes = [...root.changes];

  const alt = applyAltPlaceholders(root.out);
  const out = alt.out;
  if (alt.added > 0) {
    changes.push({
      kind: "modify",
      summary: message("prep.altPlaceholders", { count: alt.added }),
    });
  }

  const hasTitle = /pdftitle\s*=/.test(maskComments(out));
  const showsTitle = /pdfdisplaydoctitle\s*=\s*true/i.test(maskComments(out));
  if (!included && (!hasTitle || !showsTitle)) {
    changes.push({ kind: "warn", summary: message("prep.titleRequired") });
  }

  changes.push(...packageChanges(out), {
    kind: "info",
    summary: message(engine === "lualatex" ? "prep.compileLua" : "prep.compileAny"),
  });

  return { output: out, changes };
}
