import type {
  ZoteroExportedEntry,
  ZoteroExportStyle,
  ZoteroHit,
  ZoteroProjectLink,
} from "@oleafly/backend-port";
import { maskLatexIgnoredRegions } from "@oleafly/editor/latex-analysis";
import type { UndoStep } from "@oleafly/editor/undo-step";
import { embeddedBibliographiesIn } from "@oleafly/latex";
import { flushWysiwygPendingEdits } from "@/components/editor/wysiwyg/controller";
import { i18n } from "@/i18n";
import {
  type BibliographySourceText,
  rememberBibliography,
  rememberedBibliography,
} from "@/lib/citation/bibliography-choices";
import { parseEntry } from "@/lib/citation/bibtex";
import {
  appendHayagrivaEntries,
  bibtexToHayagriva,
  hayagrivaEntries,
  isHayagrivaPath,
} from "@/lib/citation/hayagriva";
import {
  readFileContent,
  zoteroLibraryExport,
  zoteroLibraryItems,
  zoteroLibraryLookup,
  zoteroProjectLinks,
  zoteroUpdateProjectLinks,
} from "@/lib/tauri";
import { normalizeSourceText } from "@/lib/project-sources";
import { onlyInOtherDocuments } from "@/lib/tex-root";
import {
  appendEntries,
  type BibKeyIndex,
  bibKeyIndex,
  bibStyleOf,
  entryHash,
  findEntry,
  latexUsesBiblatex,
  normalizeDoi,
  replaceEntry,
  withEntryKey,
} from "@/lib/zotero/bib-text";
import { collisionSuffix } from "@/lib/zotero/keys";
import {
  bibliographyInDocument,
  citationBibliography,
  citedDocument,
  declareBibliography,
  declaredBibliographies,
  latexNameOf,
  type ReadText,
  readWith,
  sourceTexts,
} from "./citation-bibliographies";
import {
  askHandListMove,
  handListEntries,
  handListText,
  type HandListMove,
  type HandListRequest,
} from "./zotero-hand-bibliography";
import { useFilesStore } from "@/store/files";
import { writeProjectText } from "@/lib/edit-project-file";
import { sharedWriteRefusal } from "@/lib/shared-document-writes";
import { projectFolderIsReadOnly, readOnlyFolderMessage } from "@/store/folder-access";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";

export interface ZoteroPick {
  readonly hit: ZoteroHit;
  readonly key: string;
}

export interface ProjectBibliography {
  readonly keys: ReadonlySet<string>;
  readonly doiToKey: ReadonlyMap<string, string>;
  readonly links: Readonly<Record<string, ZoteroProjectLink>>;
}

export interface EnsureOptions {
  readonly bibliography?: string;
  readonly chooseBibliography?: (choices: readonly string[]) => Promise<string | null>;
  readonly confirmHandList?: (request: HandListRequest) => Promise<boolean>;
  readonly step?: UndoStep;
}

export interface EnsureResult {
  readonly added: string[];
  readonly reused: string[];
  readonly bibPath: string | null;
  readonly error?: string;
}

export interface MissingReport {
  readonly found: ZoteroPick[];
  readonly duplicates: { key: string; existing: string }[];
  readonly missing: string[];
}

export interface StaleEntry {
  readonly key: string;
  readonly bib: string;
  readonly hit: ZoteroHit;
  readonly link: ZoteroProjectLink;
  readonly handEdited: boolean;
}

interface BibTarget {
  readonly path: string;
  readonly exists: boolean;
}

interface SortedPicks {
  readonly reused: string[];
  readonly pending: ZoteroPick[];
  readonly adopted: Record<string, ZoteroProjectLink>;
}

interface ExportedPicks {
  readonly entries: string[];
  readonly links: Record<string, ZoteroProjectLink>;
  readonly added: string[];
}

interface PendingWrite {
  readonly projectId: string;
  readonly document: string;
  readonly target: BibTarget;
  readonly content: string;
  readonly pending: readonly ZoteroPick[];
  readonly reused: string[];
  readonly handList: HandListMove | null;
  readonly step?: UndoStep;
}

interface UpdateProgress {
  readonly updated: string[];
  readonly links: Record<string, ZoteroProjectLink>;
}

const linksByProject = new Map<string, Record<string, ZoteroProjectLink>>();
const linkLoads = new Map<string, Promise<Record<string, ZoteroProjectLink>>>();
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

function projectText(path: string): string | undefined {
  return useFilesStore.getState().files[path]?.content ?? useIndexStore.getState().texts[path];
}

async function readText(path: string): Promise<string> {
  flushWysiwygPendingEdits();
  const { files, projectId } = useFilesStore.getState();
  return files[path]?.content ?? (projectId ? normalizeSourceText(await readFileContent(projectId, path, true)) : "");
}

export function projectLinks(projectId: string | null = useFilesStore.getState().projectId): Readonly<Record<string, ZoteroProjectLink>> {
  return (projectId && linksByProject.get(projectId)) || {};
}

export function loadProjectLinks(projectId: string): Promise<Record<string, ZoteroProjectLink>> {
  const cached = linksByProject.get(projectId);
  if (cached) return Promise.resolve(cached);
  let pending = linkLoads.get(projectId);
  if (!pending) {
    pending = zoteroProjectLinks(projectId)
      .then((links) => {
        linksByProject.set(projectId, links);
        return links;
      })
      .finally(() => linkLoads.delete(projectId));
    linkLoads.set(projectId, pending);
  }
  return pending;
}

async function saveLinks(projectId: string, changes: Record<string, ZoteroProjectLink | null>): Promise<void> {
  if (Object.keys(changes).length === 0) return;
  const links = await zoteroUpdateProjectLinks(projectId, changes);
  linksByProject.set(projectId, links);
}

function entriesIn({ file, content }: BibliographySourceText): Pick<BibKeyIndex, "keys" | "doiToKey"> {
  if (!isHayagrivaPath(file)) return bibKeyIndex(content);
  const doiToKey = new Map<string, string>();
  const entries = hayagrivaEntries(content);
  for (const { key, doi } of entries) {
    const known = normalizeDoi(doi);
    if (known && !doiToKey.has(known)) doiToKey.set(known, key);
  }
  return { keys: new Set(entries.map(({ key }) => key)), doiToKey };
}

function documentText(file: string, read: ReadText = projectText): BibliographySourceText {
  return { file, content: read(file) ?? "" };
}

function bibliographyTexts(
  also: string | null | undefined,
  document = citedDocument(),
  read: ReadText = projectText,
): BibliographySourceText[] {
  const kept = bibliographyInDocument(documentText(document, read), read);
  const isBibliography = (path: string) =>
    path === also
      ? path !== document && path !== kept?.file
      : /\.bib$/i.test(path) && !onlyInOtherDocuments(document, path);
  const { tree } = useFilesStore.getState();
  const texts = tree
    .filter((entry) => !entry.is_dir && isBibliography(entry.path))
    .map(({ path }) => documentText(path, read));
  return kept ? [...texts, { file: kept.file, content: kept.entries }] : texts;
}

export function bibliographyFilesByDoi(also?: string | null): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  for (const text of bibliographyTexts(also)) {
    for (const doi of entriesIn(text).doiToKey.keys()) if (!files.has(doi)) files.set(doi, text.file);
  }
  return files;
}

export function projectBibliography(also?: string | null, document?: string, read?: ReadText): ProjectBibliography {
  const keys = new Set<string>();
  const doiToKey = new Map<string, string>();
  for (const text of bibliographyTexts(also, document, read)) {
    const index = entriesIn(text);
    for (const key of index.keys) keys.add(key);
    for (const [doi, key] of index.doiToKey) if (!doiToKey.has(doi)) doiToKey.set(doi, key);
  }
  return { keys, doiToKey, links: projectLinks() };
}

function sameItem(link: ZoteroProjectLink | undefined, hit: ZoteroHit): boolean {
  if (link === undefined) return false;
  return link.library === hit.library && link.itemKey === hit.itemKey;
}

export function existingKeyForHit(hit: ZoteroHit, project: ProjectBibliography = projectBibliography()): string | null {
  for (const [key, link] of Object.entries(project.links)) {
    if (sameItem(link, hit) && project.keys.has(key)) return key;
  }
  for (const key of [hit.citationKey, ...(hit.aliases ?? [])]) {
    if (!project.keys.has(key)) continue;
    const link = project.links[key];
    if (!link || sameItem(link, hit)) return key;
  }
  const doi = normalizeDoi(hit.doi);
  return (doi && project.doiToKey.get(doi)) || null;
}

export function citationKeyForHit(hit: ZoteroHit, project: ProjectBibliography = projectBibliography()): string {
  const existing = existingKeyForHit(hit, project);
  if (existing) return existing;
  if (!project.keys.has(hit.citationKey)) return hit.citationKey;
  let index = 0;
  let key = `${hit.citationKey}${collisionSuffix(index)}`;
  while (project.keys.has(key)) key = `${hit.citationKey}${collisionSuffix(++index)}`;
  return key;
}

function targetAt(path: string): BibTarget {
  const { tree } = useFilesStore.getState();
  return { path, exists: tree.some((entry) => !entry.is_dir && entry.path === path) };
}

async function chooseTarget(
  projectId: string,
  document: string,
  { bibliography, chooseBibliography }: EnsureOptions,
): Promise<BibTarget | null> {
  if (bibliography) return targetAt(bibliography);
  const choices = declaredBibliographies(document, projectText);
  if (choices.length > 1) {
    const remembered = rememberedBibliography(projectId);
    if (remembered && choices.includes(remembered)) return targetAt(remembered);
    const chosen = chooseBibliography ? await chooseBibliography(choices) : choices[0];
    if (!chosen || !choices.includes(chosen)) return null;
    rememberBibliography(projectId, chosen);
    return targetAt(chosen);
  }
  const kept = bibliographyInDocument(documentText(document), projectText);
  if (kept) return targetAt(kept.file);
  return targetAt(await citationBibliography(document, projectText));
}

function exportStyle(document: string, targetText: string): ZoteroExportStyle {
  if (useFilesStore.getState().engine.capabilities.formatting_profile === "latex") {
    return sourceTexts(document, projectText).some((source) => latexUsesBiblatex(source.content)) ? "biblatex" : "bibtex";
  }
  return bibStyleOf(targetText) ?? "biblatex";
}

async function writeText(
  projectId: string,
  path: string,
  next: string,
  exists: boolean,
  base: string | undefined,
  step?: UndoStep,
): Promise<void> {
  const refusal = sharedWriteRefusal(projectId);
  if (refusal) throw refusal;
  if (useFilesStore.getState().projectId !== projectId) throw new Error(i18n.t(($) => $.core.citation.projectChanged));
  if (!(await writeProjectText(projectId, path, next, base, step))) {
    throw new Error(i18n.t(($) => $.core.citation.linkedBibliography, { path }));
  }
  if (exists) useIndexStore.getState().updateFile(path, next);
  else await useIndexStore.getState().rebuildFromDisk();
}

async function ensureDeclaration({ projectId, document, target, step }: PendingWrite): Promise<void> {
  const content = await readText(document);
  const next = declareBibliography({ file: document, content }, target.path, projectText);
  if (next !== content) await writeText(projectId, document, next, true, content, step);
}

function hayagrivaEntry(entry: string, key: string): string {
  const parsed = parseEntry(entry);
  return parsed ? bibtexToHayagriva({ ...parsed, key }) : "";
}

function linkFor(hit: ZoteroHit, bib: string, hash: string, dateModified = hit.dateModified, version = 0): ZoteroProjectLink {
  return { library: hit.library, itemKey: hit.itemKey, dateModified, version, hash, bib };
}

export function ensureZoteroEntries(picks: readonly ZoteroPick[], options: EnsureOptions = {}): Promise<EnsureResult> {
  const { projectId } = useFilesStore.getState();
  const document = citedDocument();
  return serialized(() => ensureNow(projectId, document, picks, options));
}

function presentKey(pick: ZoteroPick, project: ProjectBibliography): string | null {
  const doi = normalizeDoi(pick.hit.doi);
  return project.keys.has(pick.key) ? pick.key : (doi && project.doiToKey.get(doi)) || null;
}

function sortPicks(picks: readonly ZoteroPick[], project: ProjectBibliography, bib: string): SortedPicks {
  const reused: string[] = [];
  const pending: ZoteroPick[] = [];
  const adopted: Record<string, ZoteroProjectLink> = {};
  const seen = new Set<string>();
  for (const pick of picks) {
    if (seen.has(pick.key)) continue;
    seen.add(pick.key);
    const present = presentKey(pick, project);
    if (present) {
      reused.push(present);
      if (!project.links[present]) adopted[present] = linkFor(pick.hit, bib, "");
      continue;
    }
    pending.push(pick);
  }
  return { reused, pending, adopted };
}

function exportedPicks(
  pending: readonly ZoteroPick[],
  exported: readonly ZoteroExportedEntry[],
  bib: string,
  yaml: boolean,
): ExportedPicks {
  const entries: string[] = [];
  const links: Record<string, ZoteroProjectLink> = {};
  const added: string[] = [];
  for (const pick of pending) {
    const match = exported.find((entry) => entry.library === pick.hit.library && entry.itemKey === pick.hit.itemKey);
    if (!match) continue;
    const entry = yaml ? hayagrivaEntry(match.entry, pick.key) : withEntryKey(match.entry, pick.key);
    if (!entry) continue;
    entries.push(entry);
    added.push(pick.key);
    links[pick.key] = linkFor(pick.hit, bib, entryHash(entry), match.dateModified, match.version);
  }
  return { entries, links, added };
}

function withEntries(
  document: string,
  { file, content }: BibliographySourceText,
  entries: readonly string[],
): string {
  if (isHayagrivaPath(file)) return appendHayagrivaEntries(content, entries);
  if (/\.bib$/i.test(file)) return appendEntries(content, entries);
  const read = readWith({ file, content });
  const kept = bibliographyInDocument(documentText(document, read), read);
  if (!kept || kept.file !== file) throw new Error(i18n.t(($) => $.core.citation.fileChanged, { path: file }));
  return kept.withEntries(appendEntries(kept.entries, entries));
}

async function addPending(write: PendingWrite): Promise<EnsureResult> {
  const { projectId, document, reused, handList, step } = write;
  const { path, exists } = write.target;
  const exported = await zoteroLibraryExport(
    write.pending.map((pick) => ({ library: pick.hit.library, itemKey: pick.hit.itemKey })),
    exportStyle(document, write.content),
    useSettingsStore.getState().offline,
  );
  const { entries, links, added } = exportedPicks(write.pending, exported, path, isHayagrivaPath(path));
  if (entries.length === 0) return { added: [], reused, bibPath: path };
  const latest = await readText(path);
  const sources = () => sourceTexts(document, projectText);
  const moved = handList ? handListEntries(handList, { sources: sources(), bib: latest, adding: added }) : [];
  const next = withEntries(document, { file: path, content: latest }, [...moved, ...entries]);
  await writeText(projectId, path, next, exists, latest, step);
  const handText = handList ? handListText(handList, sources(), latexNameOf(document, path)) : null;
  if (handList && handText !== null) {
    await writeText(projectId, handList.file, handText, true, projectText(handList.file), step);
  }
  await ensureDeclaration(write);
  await saveLinks(projectId, links).catch(() => undefined);
  return { added, reused, bibPath: path };
}

async function ensureNow(
  projectId: string | null,
  document: string,
  picks: readonly ZoteroPick[],
  options: EnsureOptions,
): Promise<EnsureResult> {
  if (!projectId || picks.length === 0) return { added: [], reused: [], bibPath: null };
  const refused = (error: string, bibPath: string | null = null) => ({ added: [], reused: [], bibPath, error });
  if (useFilesStore.getState().projectId !== projectId) return refused(i18n.t(($) => $.core.citation.projectChanged));
  if (projectFolderIsReadOnly(projectId)) return refused(readOnlyFolderMessage());
  await loadProjectLinks(projectId).catch(() => ({}));
  const target = await chooseTarget(projectId, document, options);
  if (!target) return { added: [], reused: [], bibPath: null };
  const { path } = target;
  const content = await readText(path);
  const project = projectBibliography(path, document, readWith({ file: path, content }));
  const { reused, pending, adopted } = sortPicks(picks, project, path);
  await saveLinks(projectId, adopted).catch(() => undefined);
  if (pending.length === 0) return { added: [], reused, bibPath: path };
  if (useFilesStore.getState().tree.some((entry) => entry.path === path && entry.read_only)) {
    return { ...refused(i18n.t(($) => $.core.citation.linkedBibliography, { path }), path), reused };
  }
  const handList = await askHandListMove({
    sources: sourceTexts(document, projectText),
    target: path,
    confirm: options.confirmHandList,
  });
  if (handList === "cancel") return { added: [], reused: [], bibPath: null };
  return addPending({ projectId, document, target, content, pending, reused, handList, step: options.step });
}

const LATEX_COMMAND_WITH_ARGUMENT = /\\([A-Za-z]+)\*?\s*[[{]/g;

function citesInLatex(text: string): boolean {
  for (const match of text.matchAll(LATEX_COMMAND_WITH_ARGUMENT)) {
    if (match[1].includes("cite")) return true;
  }
  return false;
}

export function latexCiteSources(current: string): string[] {
  if (citesInLatex(current)) return [current];
  const texts = useIndexStore.getState().texts;
  return [current, ...Object.entries(texts).filter(([path]) => /\.(?:tex|ltx|latex|rnw|jnw)$/i.test(path)).map(([, text]) => text)];
}

export function unresolvedCitationKeys(): string[] {
  const data = useIndexStore.getState().intelligenceState.data as
    | { uses?: readonly { kind: string; name: string; resolution: string }[] }
    | null;
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const use of data?.uses ?? []) {
    if (use.kind !== "citation" || use.resolution !== "unresolved") continue;
    if (!use.name || use.name === "*" || seen.has(use.name)) continue;
    seen.add(use.name);
    keys.push(use.name);
  }
  return keys;
}

export async function findMissingInZotero(keys: readonly string[] = unresolvedCitationKeys()): Promise<MissingReport> {
  if (keys.length === 0) return { found: [], duplicates: [], missing: [] };
  const projectId = useFilesStore.getState().projectId;
  if (projectId) await loadProjectLinks(projectId).catch(() => ({}));
  const hits = await zoteroLibraryLookup([...keys]);
  const project = projectBibliography();
  const found: ZoteroPick[] = [];
  const duplicates: { key: string; existing: string }[] = [];
  const missing: string[] = [];
  keys.forEach((key, index) => {
    const hit = hits[index];
    if (!hit) {
      missing.push(key);
      return;
    }
    const existing = existingKeyForHit(hit, project);
    if (existing && existing !== key) {
      duplicates.push({ key, existing });
      return;
    }
    found.push({ hit, key });
  });
  return { found, duplicates, missing };
}

function findLinkedEntry(path: string, text: string, key: string): ReturnType<typeof findEntry> {
  if (/\.bib$/i.test(path) || isHayagrivaPath(path)) return findEntry(text, key);
  for (const { from, to } of embeddedBibliographiesIn(maskLatexIgnoredRegions(text))) {
    const span = findEntry(text.slice(from, to), key);
    if (span) return { ...span, from: from + span.from, to: from + span.to };
  }
  return null;
}

export async function staleZoteroEntries(): Promise<StaleEntry[]> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return [];
  const links = await loadProjectLinks(projectId);
  const keys = Object.keys(links);
  if (keys.length === 0) return [];
  const hits = await zoteroLibraryItems(keys.map((key) => ({ library: links[key].library, itemKey: links[key].itemKey })));
  const stale: StaleEntry[] = [];
  keys.forEach((key, index) => {
    const hit = hits[index];
    const link = links[key];
    if (!hit?.dateModified || hit.dateModified <= link.dateModified) return;
    const text = projectText(link.bib);
    if (text === undefined) return;
    const span = findLinkedEntry(link.bib, text, key);
    if (!span) return;
    const handEdited = !link.hash || entryHash(text.slice(span.from, span.to)) !== link.hash;
    stale.push({ key, bib: link.bib, hit, link, handEdited });
  });
  return stale;
}

async function updateBib(projectId: string, bib: string, group: readonly StaleEntry[], progress: UpdateProgress): Promise<void> {
  const text = await readText(bib);
  const exported = await zoteroLibraryExport(
    group.map((entry) => ({ library: entry.hit.library, itemKey: entry.hit.itemKey })),
    exportStyle(citedDocument(), text),
    useSettingsStore.getState().offline,
  );
  let next = text;
  const replacements = group
    .map((entry) => ({
      entry,
      span: findLinkedEntry(bib, text, entry.key),
      exported: exported.find((candidate) => candidate.library === entry.hit.library && candidate.itemKey === entry.hit.itemKey),
    }))
    .filter((candidate) => candidate.span && candidate.exported)
    .sort((left, right) => (right.span?.from ?? 0) - (left.span?.from ?? 0));
  for (const { entry, span, exported: fresh } of replacements) {
    if (!span || !fresh) continue;
    const body = withEntryKey(fresh.entry, entry.key);
    next = replaceEntry(next, span, body);
    progress.updated.push(entry.key);
    progress.links[entry.key] = linkFor(entry.hit, bib, entryHash(body), fresh.dateModified, fresh.version);
  }
  if (next !== text) await writeText(projectId, bib, next, true, text);
}

async function updateBibs(
  projectId: string,
  groups: readonly (readonly [string, StaleEntry[]])[],
  index: number,
  progress: UpdateProgress,
): Promise<void> {
  if (index >= groups.length) return;
  const [bib, group] = groups[index];
  await updateBib(projectId, bib, group, progress);
  await updateBibs(projectId, groups, index + 1, progress);
}

export function updateZoteroEntries(entries: readonly StaleEntry[]): Promise<{ updated: string[]; error?: string }> {
  return serialized(async () => {
    const projectId = useFilesStore.getState().projectId;
    if (!projectId || entries.length === 0) return { updated: [] };
    const progress: UpdateProgress = { updated: [], links: {} };
    const byBib = new Map<string, StaleEntry[]>();
    for (const entry of entries) byBib.set(entry.bib, [...(byBib.get(entry.bib) ?? []), entry]);
    await updateBibs(projectId, [...byBib], 0, progress);
    await saveLinks(projectId, progress.links);
    return { updated: progress.updated };
  });
}

export async function requestZoteroUpdate(
  key: string,
  confirm: (entries: StaleEntry[]) => Promise<boolean>,
): Promise<"updated" | "declined" | "current" | "failed"> {
  const entry = (await staleZoteroEntries()).find((candidate) => candidate.key === key);
  if (!entry) return "current";
  if (entry.handEdited && !(await confirm([entry]))) return "declined";
  const result = await updateZoteroEntries([entry]);
  return result.updated.includes(key) ? "updated" : "failed";
}

export function forgetProjectLinks(projectId: string): void {
  linksByProject.delete(projectId);
}

export function resetZoteroCiteForTest(): void {
  linksByProject.clear();
  linkLoads.clear();
  queue = Promise.resolve();
}
