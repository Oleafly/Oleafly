import { aiFeaturesReady } from "@/lib/ai-route";
import { countUse, trackEvent } from "@/lib/app-usage";
import {
  compileIsolated,
  deleteCustomTemplate,
  getConfig,
  getOrCreateScratchProject,
  listTemplates,
  readIsolatedPdf,
  renderTypstSnippet,
  saveCustomTemplate,
  type TypstSnippetDiagnostic,
} from "@/lib/tauri";
import { trimCharacter } from "@/lib/trim-character";
import { useSettingsStore } from "@/store/settings";

const PREVIEW_PPI = 108;
const LOG_TAIL_CHARS = 2000;
const FALLBACK_SLUG = "template";
const MARK_OPEN = "";
const MARK_CLOSE = "";
const MARKED = /(\d+)/gu;

export type TemplateEngine = "xetex" | "typst" | "markdown";
export type TemplateEngineChoice = "auto" | TemplateEngine;
export type TemplateKind = "paper" | "report" | "cv" | "letter" | "slides" | "poster" | "newsletter" | "other";
export type TemplateGroupId = "columns" | "parts" | "length" | "style" | "ratio" | "size";

export interface GeneratedTemplate {
  slug: string;
  name: string;
  description: string;
  engine: TemplateEngine;
  mainDoc: string;
  source: string;
}

export interface DraftedTemplate {
  name: string;
  engine: TemplateEngine;
  source: string;
  description?: string;
}

export interface TemplateOptionGroup {
  id: TemplateGroupId;
  many: boolean;
  choices: readonly string[];
  preset: readonly string[];
}

export interface TemplateBrief {
  kind: TemplateKind;
  engine: TemplateEngineChoice;
  picked: Readonly<Record<string, readonly string[]>>;
  notes: string;
}

const ENGINES: ReadonlySet<string> = new Set<TemplateEngine>(["xetex", "typst", "markdown"]);

export function isTemplateEngine(value: unknown): value is TemplateEngine {
  return typeof value === "string" && ENGINES.has(value);
}

function defaultMainDoc(engine: TemplateEngine): string {
  if (engine === "typst") return "main.typ";
  if (engine === "markdown") return "main.md";
  return "main.tex";
}

export function templateSlug(name: string): string {
  const words = name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-");
  return trimCharacter(words, "-") || FALLBACK_SLUG;
}

export function templateFromDraft(draft: DraftedTemplate): GeneratedTemplate {
  const name = draft.name.trim();
  return {
    slug: templateSlug(name),
    name,
    description: draft.description?.trim() ?? "",
    engine: draft.engine,
    mainDoc: defaultMainDoc(draft.engine),
    source: draft.source,
  };
}

export async function generateTemplateAvailable(): Promise<boolean> {
  try {
    return aiFeaturesReady(await getConfig());
  } catch {
    return false;
  }
}

const WORDED_CHOICES = [
  "one",
  "two",
  "three",
  "four",
  "abstract",
  "keywords",
  "references",
  "titlePage",
  "contents",
  "appendix",
  "onePage",
  "twoPages",
  "photo",
  "skills",
  "publications",
  "formal",
  "plain",
  "senderBlock",
  "subjectLine",
  "signature",
  "sectionSlides",
  "pageNumbers",
  "speakerNotes",
  "masthead",
  "pullQuotes",
  "footer",
] as const;
export type WordedChoice = (typeof WORDED_CHOICES)[number];

export function isWordedChoice(id: string): id is WordedChoice {
  return (WORDED_CHOICES as readonly string[]).includes(id);
}

const one = (id: TemplateGroupId, choices: readonly string[]): TemplateOptionGroup => ({ id, many: false, choices, preset: [choices[0]] });
const many = (id: TemplateGroupId, choices: readonly string[], preset: readonly string[]): TemplateOptionGroup => ({
  id,
  many: true,
  choices,
  preset,
});

export const TEMPLATE_KINDS: Record<TemplateKind, { groups: readonly TemplateOptionGroup[] }> = {
  paper: { groups: [one("columns", ["one", "two"]), many("parts", ["abstract", "keywords", "references"], ["abstract", "references"])] },
  report: { groups: [one("columns", ["one", "two"]), many("parts", ["titlePage", "contents", "appendix"], ["titlePage", "contents"])] },
  cv: { groups: [one("length", ["onePage", "twoPages"]), many("parts", ["photo", "skills", "publications"], ["skills"])] },
  letter: { groups: [one("style", ["formal", "plain"]), many("parts", ["senderBlock", "subjectLine", "signature"], ["senderBlock", "signature"])] },
  slides: {
    groups: [one("ratio", ["16:9", "4:3"]), many("parts", ["sectionSlides", "pageNumbers", "speakerNotes"], ["sectionSlides", "pageNumbers"])],
  },
  poster: { groups: [one("size", ["A0", "A1", "A2"]), one("columns", ["two", "three", "four"])] },
  newsletter: { groups: [one("columns", ["two", "three"]), many("parts", ["masthead", "pullQuotes", "footer"], ["masthead"])] },
  other: { groups: [] },
};

export const TEMPLATE_KIND_ORDER = Object.keys(TEMPLATE_KINDS) as TemplateKind[];

export function pickedIn(brief: TemplateBrief, group: TemplateOptionGroup): readonly string[] {
  return brief.picked[group.id] ?? group.preset;
}

export function briefReady(brief: TemplateBrief): boolean {
  return brief.kind !== "other" || brief.notes.trim() !== "";
}

export type RequestSentence = "opening" | "openingAuto" | "openingOther" | "openingOtherAuto" | "group" | "also";

export interface RequestWords {
  sentence: (key: RequestSentence, values: Readonly<Record<string, string>>) => string;
  kind: (kind: TemplateKind) => string;
  format: (engine: TemplateEngine) => string;
  group: (id: TemplateGroupId) => string;
  choice: (id: string) => string;
  list: (items: readonly string[]) => string;
}

export interface RequestPart {
  readonly text: string;
  readonly chosen: boolean;
}

function sentenceParts(
  words: RequestWords,
  key: RequestSentence,
  chosen: readonly (readonly [string, string])[],
  plain: Readonly<Record<string, string>> = {},
): RequestPart[] {
  const marked = Object.fromEntries(chosen.map(([name], index) => [name, `${MARK_OPEN}${index}${MARK_CLOSE}`]));
  const text = words.sentence(key, { ...plain, ...marked });
  const parts: RequestPart[] = [];
  let from = 0;
  for (const match of text.matchAll(MARKED)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), chosen: false });
    parts.push({ text: chosen[Number(match[1])][1], chosen: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), chosen: false });
  return parts;
}

function openingKey(brief: TemplateBrief): RequestSentence {
  const auto = brief.engine === "auto";
  if (brief.kind === "other") return auto ? "openingOtherAuto" : "openingOther";
  return auto ? "openingAuto" : "opening";
}

export function requestParts(brief: TemplateBrief, words: RequestWords): RequestPart[] {
  const opening: (readonly [string, string])[] = [];
  if (brief.engine !== "auto") opening.push(["format", words.format(brief.engine)]);
  if (brief.kind !== "other") opening.push(["kind", words.kind(brief.kind)]);
  const sentences = [sentenceParts(words, openingKey(brief), opening)];
  for (const group of TEMPLATE_KINDS[brief.kind].groups) {
    const chosen = pickedIn(brief, group);
    if (chosen.length === 0) continue;
    const choices = words.list(chosen.map((id) => words.choice(id)));
    sentences.push(sentenceParts(words, "group", [["choices", choices]], { label: words.group(group.id) }));
  }
  const notes = brief.notes.trim();
  if (notes) sentences.push(brief.kind === "other" ? [{ text: notes, chosen: false }] : sentenceParts(words, "also", [], { notes }));
  return sentences.flatMap((parts, index) => (index === 0 ? parts : [{ text: " ", chosen: false }, ...parts]));
}

export function requestText(parts: readonly RequestPart[]): string {
  return parts.map((part) => part.text).join("");
}

export function repairRequest(log: string): string {
  return `It does not compile. Fix the errors below and change nothing else.\n${log}`;
}

function typstLogLine(file: string, diagnostic: TypstSnippetDiagnostic): string {
  const location =
    diagnostic.line === null ? "" : `${file}:${diagnostic.line}:${diagnostic.column ?? 1}: `;
  return `${location}${diagnostic.severity}: ${diagnostic.message}`;
}

async function compileGeneratedTypst(
  template: GeneratedTemplate,
): Promise<{ png: string | null; log: string }> {
  const { offline } = useSettingsStore.getState();
  const result = await renderTypstSnippet({
    source: template.source,
    format: "png",
    ppi: PREVIEW_PPI,
    document: true,
    ...(offline ? { offline } : {}),
  });
  const log = result.diagnostics
    .map((diagnostic) => typstLogLine(template.mainDoc, diagnostic))
    .join("\n")
    .slice(-LOG_TAIL_CHARS);
  if (result.status !== "rendered" || result.image.format !== "png") {
    return { png: null, log };
  }
  return { png: `data:image/png;base64,${result.image.pngBase64}`, log };
}

export async function compileGeneratedTemplate(
  template: GeneratedTemplate,
): Promise<{ png: string | null; log: string }> {
  if (template.engine === "typst") return compileGeneratedTypst(template);
  if (template.engine !== "xetex") {
    return { png: null, log: "" };
  }
  const scratchId = await getOrCreateScratchProject();
  const { offline } = useSettingsStore.getState();
  const res = await (offline
    ? compileIsolated(scratchId, template.source, offline)
    : compileIsolated(scratchId, template.source));
  const log = (res.log ?? "").slice(-LOG_TAIL_CHARS);
  if (!res.has_pdf) return { png: null, log };
  const bytes = new Uint8Array(await readIsolatedPdf(scratchId));
  const { pdfPageToPng } = await import("@/lib/pdf-image");
  const png = await pdfPageToPng(bytes, 1, 1.5, "#ffffff");
  return { png, log };
}

function freeId(slug: string, taken: ReadonlySet<string>): string {
  if (!taken.has(slug)) return slug;
  let copy = 2;
  while (taken.has(`${slug}-${copy}`)) copy += 1;
  return `${slug}-${copy}`;
}

export async function saveGeneratedTemplate(
  template: GeneratedTemplate,
  previewPng?: string | null,
): Promise<string> {
  const id = freeId(template.slug, new Set((await listTemplates()).map((entry) => entry.id)));
  const manifest = {
    id,
    name: template.name,
    description: template.description,
    category: "AI Generated",
    engine: template.engine,
    main_doc: template.mainDoc,
    license: { spdx: "CC0-1.0", author: "AI generated", url: "" },
  };
  const files: { name: string; content: string; content_base64?: string }[] = [
    { name: template.mainDoc, content: template.source },
  ];
  const b64 = previewPng?.startsWith("data:image/png;base64,")
    ? previewPng.slice("data:image/png;base64,".length)
    : null;
  if (b64) files.push({ name: "preview.png", content: "", content_base64: b64 });
  await saveCustomTemplate(id, JSON.stringify(manifest, null, 2), files);
  countUse("doc.template.generate");
  trackEvent("doc.template", "doc", { ok: true, props: { action: "generate", engine: template.engine } });
  return id;
}

export async function deleteGeneratedTemplate(slug: string): Promise<void> {
  await deleteCustomTemplate(slug);
}
