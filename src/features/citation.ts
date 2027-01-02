import {
  fetchArxiv,
  crossrefSearch,
  fetchDoiBibtex,
  fetchIsbnBibtex,
  fetchPmidBibtex,
  readFileContent,
} from "@/lib/tauri";
import { detectInput } from "@/lib/citation/detect";
import { i18n } from "@/i18n";
import { parseEntry, generateCiteKey, setKey, stringifyBibEntry } from "@/lib/citation/bibtex";
import type { CitationHit, ParsedBib } from "@/lib/citation/types";
import { parseCrossrefSearch } from "@/lib/citation/crossref";
import { arxivXmlToBibtex } from "@/lib/citation/arxiv";
import { findKeyByDoi } from "@/lib/citation/dedup";
import {
  appendHayagrivaEntries,
  bibtexToHayagriva,
  findHayagrivaKeyByDoi,
  hayagrivaKeys,
  isHayagrivaPath,
} from "@/lib/citation/hayagriva";
import { parseBib } from "@/lib/latex-tools";
import { type UndoStep, undoStep } from "@oleafly/editor/undo-step";
import { parseRis } from "@/lib/citation/ris";
import { parseEndNoteXml } from "@/lib/citation/endnote-xml";
import { parseZoteroRdf } from "@/lib/citation/zotero-rdf";
import { isReadOnlyLink } from "@/lib/project-paths";
import { useFilesStore } from "@/store/files";
import { SharedReadOnlyError, sharedBaseOption, sharedViewOnly, sharedWriteRefusal } from "@/lib/shared-document-writes";
import { writeProjectText } from "@/lib/edit-project-file";
import { projectFolderIsReadOnly, readOnlyFolderMessage } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";
import { useIndexStore } from "@/store/project-index";
import { E2E_HOOKS } from "@/lib/e2e-flags";
import { logError } from "@/lib/log";
import { onlyInOtherDocuments } from "@/lib/tex-root";
import type { BibliographySourceText } from "@/lib/citation/bibliography-choices";
import {
  bibliographyInDocument,
  citationBibliography,
  citedDocument,
  declareBibliography,
  isCitationFile,
  preferredCitationBibliography,
  type ReadText,
  readWith,
} from "./citation-bibliographies";
import { insertCitationKey } from "./cite-insert";

export async function resolveCitation(
  input: string,
): Promise<{ bibtex?: string; hits?: CitationHit[]; error?: string }> {
  if (useSettingsStore.getState().offline) {
    return { error: i18n.t(($) => $.core.citation.offline) };
  }
  const d = detectInput(input);
  try {
    if (d.kind === "doi") return { bibtex: (await fetchDoiBibtex(d.value)).trim() };
    if (d.kind === "arxiv") {
      const bib = arxivXmlToBibtex(await fetchArxiv(d.value));
      return bib ? { bibtex: bib } : { error: i18n.t(($) => $.core.citation.noArxivEntry) };
    }
    if (d.kind === "isbn") {
      return { bibtex: (await fetchIsbnBibtex(d.value)).trim() };
    }
    if (d.kind === "pmid") {
      return { bibtex: (await fetchPmidBibtex(d.value)).trim() };
    }
    return { hits: parseCrossrefSearch(await crossrefSearch(d.value)) };
  } catch (e) {
    return { error: String(e) };
  }
}

export async function bibtexForHit(hit: CitationHit): Promise<string> {
  if (hit.doi) {
    try {
      return (await fetchDoiBibtex(hit.doi)).trim();
    } catch {
      /* fall through to a synthesized entry */
    }
  }
  const fields = [
    `  title = {${hit.title}}`,
    hit.authors.length ? `  author = {${hit.authors.join(" and ")}}` : "",
    hit.year ? `  year = {${hit.year}}` : "",
    hit.venue ? `  journal = {${hit.venue}}` : "",
    hit.doi ? `  doi = {${hit.doi}}` : "",
  ].filter(Boolean);
  return `@article{ref,\n${fields.join(",\n")}\n}`;
}

export function linkedBibliographyMessage(path: string): string {
  const projectId = useFilesStore.getState().projectId;
  if (sharedViewOnly(projectId)) return new SharedReadOnlyError().message;
  return i18n.t(($) => $.core.citation.linkedBibliography, { path });
}

type CitationFiles = ReturnType<typeof useFilesStore.getState>;

interface CitationTarget {
  readonly path: string;
  readonly readOnly: boolean;
}

interface CitationOptions {
  readonly acceptHayagriva?: boolean;
  readonly preferred?: string;
  readonly keptInDocument?: boolean;
}

interface LoadedCitationFiles {
  readonly target: CitationTarget;
  readonly text: string;
  readonly content: string;
  readonly document: BibliographySourceText;
  readonly read: ReadText;
  readonly withContent: (content: string) => string;
}

function assertCitationProject(projectId: string | null): void {
  if (useFilesStore.getState().projectId !== projectId) {
    throw new Error(i18n.t(($) => $.core.citation.projectChangedRetry));
  }
}

function validateCitationFiles(files: CitationFiles, { target, document }: LoadedCitationFiles): void {
  assertCitationProject(files.projectId);
  const current = useFilesStore.getState();
  for (const path of [target.path, document.file]) {
    if (current.files[path]?.content !== files.files[path]?.content) {
      throw new Error(i18n.t(($) => $.core.citation.fileChanged, { path }));
    }
  }
}

async function loadCitationFiles(files: CitationFiles, options: CitationOptions): Promise<LoadedCitationFiles> {
  const id = files.projectId;
  const text = async (path: string, allowMissing = false) => {
    try {
      return files.files[path]?.content ?? (id ? await readFileContent(id, path, allowMissing) : "");
    } catch (error) {
      throw new Error(i18n.t(($) => $.core.citation.readFailed, { path, detail: String(error) }));
    }
  };
  const loaded = (path: string) => ({ path, readOnly: isReadOnlyLink(path, files.tree) });

  const latex = files.engine.capabilities.formatting_profile === "latex";
  const file = citedDocument();
  const document = { file, content: latex ? await text(file, true).catch(() => "") : await text(file) };
  assertCitationProject(id);
  const read = readWith(document);
  const preferred = options.preferred && isCitationFile(file, options.preferred) ? options.preferred : null;
  const kept = options.keptInDocument && !preferred ? bibliographyInDocument(document, read) : null;
  if (kept) {
    const { file: keptFile, entries, withEntries } = kept;
    const keptText = keptFile === file ? document.content : (read(keptFile) ?? (await text(keptFile)));
    return { target: loaded(keptFile), text: keptText, content: entries, document, read, withContent: withEntries };
  }
  const path = preferred ?? (await citationBibliography(file, read, options.acceptHayagriva));
  const content = await text(path, true);
  return { target: loaded(path), text: content, content, document, read, withContent: (next) => next };
}

export async function bibliographyTargetForProject(
  options: { acceptHayagriva?: boolean } = {},
): Promise<
  { path: string; exists: boolean; content: string; readOnly: boolean } | null
> {
  const files = useFilesStore.getState();
  if (!files.projectId) return null;
  const loaded = await loadCitationFiles(files, { acceptHayagriva: options.acceptHayagriva === true });
  const exists = files.tree.some(
    (entry) => !entry.is_dir && entry.path === loaded.target.path,
  );
  return {
    path: loaded.target.path,
    exists,
    content: loaded.content,
    readOnly: loaded.target.readOnly,
  };
}

async function loadCitationTarget(
  files: CitationFiles,
  preferred?: string,
): Promise<{ loaded: LoadedCitationFiles } | { error: string }> {
  try {
    const loaded = await loadCitationFiles(files, { preferred, keptInDocument: true });
    validateCitationFiles(files, loaded);
    return { loaded };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

type BibliographyFormat = "bibtex" | "hayagriva";

function bibliographyFormat(path: string): BibliographyFormat {
  return isHayagrivaPath(path) ? "hayagriva" : "bibtex";
}

function existingBibKeys({ content, document }: LoadedCitationFiles, format: BibliographyFormat): Set<string> {
  const defs = useIndexStore.getState().index?.defs ?? [];
  const keys = new Set<string>(
    defs.filter((d) => d.kind === "bibentry" && !onlyInOtherDocuments(document.file, d.file)).map((d) => d.name),
  );
  if (format === "hayagriva") {
    for (const key of hayagrivaKeys(content)) keys.add(key);
    return keys;
  }
  for (const km of content.matchAll(/@\w+\s*\{\s*([^,\s}]+)/g)) keys.add(km[1]);
  return keys;
}

function keyForDoi(content: string, doi: string, format: BibliographyFormat): string | null {
  return format === "hayagriva" ? findHayagrivaKeyByDoi(content, doi) : findKeyByDoi(content, doi);
}

function formatEntry(entry: ParsedBib, format: BibliographyFormat): string {
  return format === "hayagriva" ? bibtexToHayagriva(entry) : stringifyBibEntry(entry);
}

async function writeCitationTarget(
  files: CitationFiles,
  loaded: LoadedCitationFiles,
  content: string,
  step?: UndoStep,
): Promise<string | null> {
  const id = files.projectId;
  const { path } = loaded.target;
  const refusal = sharedWriteRefusal(id);
  if (refusal) return refusal.message;
  try {
    if (!(await writeProjectText(id, path, loaded.withContent(content), loaded.text, step))) {
      return linkedBibliographyMessage(path);
    }
    assertCitationProject(id);
  } catch (error) {
    return i18n.t(($) => $.core.citation.writeFailed, { path, detail: String(error) });
  }
  return null;
}

async function ensureBibliographyDeclared(files: CitationFiles, loaded: LoadedCitationFiles, step?: UndoStep): Promise<void> {
  const id = files.projectId;
  const profile = files.engine.capabilities.formatting_profile;
  if (!id || (profile !== "typst" && profile !== "markdown")) return;
  const { file } = loaded.document;
  const content = useFilesStore.getState().files[file]?.content ?? loaded.document.content;
  const next = declareBibliography({ file, content }, loaded.target.path, loaded.read);
  if (next === content) return;
  if (await writeProjectText(id, file, next, content, step)) return;
  await useFilesStore.getState().writeProjectFile(id, file, next, ...sharedBaseOption(id, content));
}

function appendBibEntries(content: string, blocks: readonly string[], format: BibliographyFormat = "bibtex"): string {
  if (format === "hayagriva") return appendHayagrivaEntries(content, blocks);
  const body = blocks.join("\n\n");
  return content.trim() ? `${content.trimEnd()}\n\n${body}\n` : `${body}\n`;
}

function dedupeImportedEntries(
  entries: readonly ParsedBib[],
  content: string,
  existingKeys: Set<string>,
  format: BibliographyFormat,
): { newBlocks: string[]; duplicates: number } {
  const seenDois = new Set<string>();
  const newBlocks: string[] = [];
  let duplicates = 0;
  for (const entry of entries) {
    const doi = entry.fields.doi?.trim().toLowerCase();
    if (doi && (keyForDoi(content, doi, format) || seenDois.has(doi))) {
      duplicates++;
      continue;
    }
    if (doi) seenDois.add(doi);
    const key = generateCiteKey(entry.fields, existingKeys);
    existingKeys.add(key);
    newBlocks.push(formatEntry({ ...entry, key }, format));
  }
  return { newBlocks, duplicates };
}

const VALID_KEY = /^[^\s,{}()"#%'=\\]+$/u;

export function validCiteKey(key: string): boolean {
  return VALID_KEY.test(key);
}

export function suggestedCiteKey(bibtex: string, taken: ReadonlySet<string>, keepOwn = false): string | null {
  const parsed = parseEntry(bibtex);
  if (!parsed) return null;
  if (keepOwn && parsed.key && validCiteKey(parsed.key) && !taken.has(parsed.key)) return parsed.key;
  return generateCiteKey(parsed.fields, new Set(taken));
}

export async function addCitation(
  bibtex: string,
  options: { bibliography?: string; key?: string; cite?: boolean } = {},
): Promise<{ key: string; cite: string | null } | { error: string }> {
  const cite = options.cite ?? true;
  if (projectFolderIsReadOnly(useFilesStore.getState().projectId)) {
    return { error: readOnlyFolderMessage() };
  }
  const parsed = parseEntry(bibtex);
  if (!parsed) return { error: i18n.t(($) => $.core.citation.parseFailed) };

  const files = useFilesStore.getState();
  const id = files.projectId;
  const outcome = await loadCitationTarget(files, options.bibliography);
  if ("error" in outcome) return { error: outcome.error };
  const loaded = outcome.loaded;
  const { target, content } = loaded;
  const format = bibliographyFormat(target.path);

  const doi = parsed.fields.doi;
  const existing = doi ? keyForDoi(content, doi, format) : null;
  if (existing) return { key: existing, cite: cite ? insertCitationKey(existing) : null };

  if (target.readOnly) return { error: linkedBibliographyMessage(target.path) };

  const taken = existingBibKeys(loaded, format);
  const wanted = options.key?.trim();
  if (wanted && taken.has(wanted)) return { error: i18n.t(($) => $.shell.addCitation.keyTaken, { key: wanted }) };
  const key = wanted || generateCiteKey(parsed.fields, taken);
  const entry = format === "hayagriva"
    ? bibtexToHayagriva({ ...parsed, key })
    : setKey(bibtex.trim(), key);
  const step = undoStep();
  const writeError = await writeCitationTarget(files, loaded, appendBibEntries(content, [entry], format), step);
  if (writeError) return { error: writeError };

  await ensureBibliographyDeclared(files, loaded, step);

  if (cite && useFilesStore.getState().projectId !== id) {
    return { error: i18n.t(($) => $.core.citation.projectChangedNotInserted) };
  }
  const inserted = cite ? insertCitationKey(key, step) : null;
  await useIndexStore.getState().rebuildFromDisk();
  return { key, cite: inserted };
}

export interface BatchImportResult {
  imported: number;
  duplicates: number;
  errors: string[];
  bibPath?: string;
}

export async function addCitations(entries: ParsedBib[]): Promise<BatchImportResult> {
  if (!entries.length) return { imported: 0, duplicates: 0, errors: [] };
  if (projectFolderIsReadOnly(useFilesStore.getState().projectId)) {
    return { imported: 0, duplicates: 0, errors: [readOnlyFolderMessage()] };
  }

  const preferred = await preferredCitationBibliography().catch((error: unknown) => {
    void logError("choose citation bibliography", error);
    return null;
  });
  const files = useFilesStore.getState();
  const id = files.projectId;
  const outcome = await loadCitationTarget(files, preferred ?? undefined);
  if ("error" in outcome) return { imported: 0, duplicates: 0, errors: [outcome.error] };
  const loaded = outcome.loaded;
  const { target, content } = loaded;
  const format = bibliographyFormat(target.path);

  const { newBlocks, duplicates } = dedupeImportedEntries(
    entries,
    content,
    existingBibKeys(loaded, format),
    format,
  );

  if (!newBlocks.length) return { imported: 0, duplicates, errors: [], bibPath: target.path };
  if (target.readOnly) {
    return {
      imported: 0,
      duplicates,
      errors: [linkedBibliographyMessage(target.path)],
      bibPath: target.path,
    };
  }

  const errors: string[] = [];
  const writeError = await writeCitationTarget(files, loaded, appendBibEntries(content, newBlocks, format));
  if (writeError) errors.push(writeError);

  if (!errors.length) {
    await ensureBibliographyDeclared(files, loaded);
  }

  if (useFilesStore.getState().projectId !== id) {
    errors.push(i18n.t(($) => $.core.citation.projectChanged));
  }
  if (!errors.length) await useIndexStore.getState().rebuildFromDisk();
  return { imported: newBlocks.length, duplicates, errors, bibPath: target.path };
}

export function parseCitationFile(filename: string, text: string): ParsedBib[] | null {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "rdf") return parseZoteroRdf(text);
  if (ext === "xml") return parseEndNoteXml(text);
  if (ext === "ris") return parseRis(text);
  if (ext === "bib") return parseBib(text).entries;
  return null;
}

if (typeof window !== "undefined" && E2E_HOOKS) {
  const w = window as unknown as {
    __importCitationFile?: (name: string, text: string) => Promise<BatchImportResult | { error: string }>;
  };
  w.__importCitationFile = async (name, text) => {
    const entries = parseCitationFile(name, text);
    if (!entries) return { error: i18n.t(($) => $.core.citation.unrecognizedFile, { name }) };
    if (!entries.length) return { error: i18n.t(($) => $.core.citation.noReferences) };
    return addCitations(entries);
  };
}
