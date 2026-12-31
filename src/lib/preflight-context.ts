import { maskComments } from "@oleafly/preflight";
import type { ProjectContext, RefsContext } from "@oleafly/preflight";
import {
  type BibliographyEngine,
  bibliographyDeclarations,
  bibliographyEngineForCommand,
  namesBibliographyFile,
  resolveBibliographyPath,
} from "@oleafly/latex";
import { parseEntry } from "@/lib/citation/bibtex";
import { nameTarget } from "@/lib/index/build";
import { parseBibliography } from "@/lib/index/parse-file";
import type { ProjectIndex, Sym } from "@/lib/index/types";
import { bibliographiesWrittenIn, type WrittenBibliography } from "@/lib/project-intelligence/embedded-bibliography";
import { byCodePoint, type LatexUnitScope } from "@/lib/project-intelligence/latex-units";
import { labelScope } from "@/lib/project-intelligence/resolution";
import { engineForPath } from "@/lib/project-intelligence/source";

export interface PreflightContextInput {
  readonly mainDoc: string;
  readonly treePaths: readonly string[];
  readonly indexTexts: Readonly<Record<string, string>>;
  readonly openTexts: Readonly<Record<string, string>>;
  readonly index: ProjectIndex | null;
}

type BibliographySource = Pick<WrittenBibliography, "file" | "text">;

interface DeclaredBibliography {
  readonly raw: string;
  readonly file: string;
  readonly engine: BibliographyEngine;
  readonly path: string | null;
  readonly writers: readonly WrittenBibliography[];
}

function latexTexts(texts: Readonly<Record<string, string>>): [path: string, content: string][] {
  return Object.entries(texts).filter(([path]) => /\.(?:tex|ltx)$/i.test(path));
}

function declaredBibliographies(
  texts: Readonly<Record<string, string>>,
  knownPaths: readonly string[],
  written: readonly WrittenBibliography[],
): DeclaredBibliography[] {
  return latexTexts(texts).flatMap(([file, content]) =>
    bibliographyDeclarations(maskComments(content)).map(({ raw, command }) => {
      const engine = bibliographyEngineForCommand(command);
      return {
        raw,
        file,
        engine,
        path: resolveBibliographyPath(raw, file, knownPaths, engine),
        writers: written.filter(({ name }) => namesBibliographyFile(raw, name, engine)),
      };
    }),
  );
}

function unresolvedBibliographiesFor(
  declared: readonly DeclaredBibliography[],
): { file: string; name: string }[] {
  const unresolved = new Map<string, { file: string; name: string }>();
  for (const { raw, file, path, writers } of declared) {
    if (path === null && writers.length === 0) unresolved.set(`${file}\n${raw}`, { file, name: raw });
  }
  return [...unresolved.values()];
}

function bibliographySources(
  texts: Readonly<Record<string, string>>,
  declared: readonly DeclaredBibliography[],
  written: readonly WrittenBibliography[],
  isChecked: (file: string) => boolean,
): BibliographySource[] {
  const loaded = new Set(declared.flatMap(({ path }) => (path === null ? [] : [path])));
  const kept = new Set(
    declared
      .filter(({ path, file }) => path === null && isChecked(file))
      .flatMap(({ writers }) => {
        const own = writers.filter(({ file }) => isChecked(file));
        return own.length > 0 ? own : writers;
      }),
  );
  const undeclared = loaded.size + kept.size === 0;
  return [
    ...Object.entries(texts)
      .filter(([path]) => path.endsWith(".bib") && (undeclared || loaded.has(path)))
      .map(([file, text]) => ({ file, text })),
    ...written.filter((source) => (undeclared ? isChecked(source.file) : kept.has(source))),
  ];
}

function collectBibEntries(sources: readonly BibliographySource[]): {
  bibEntries: NonNullable<RefsContext["bibEntries"]>;
  duplicateDois: { doi: string; keys: string[] }[];
} {
  const doiToKeys = new Map<string, string[]>();
  const bibEntries: NonNullable<RefsContext["bibEntries"]> = [];
  for (const { text } of sources) {
    for (const chunk of text.split(/(?=@\w+\s*\{)/)) {
      const p = parseEntry(chunk.trim());
      if (!p) continue;
      bibEntries.push(p);
      const doi = p.fields.doi?.trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "");
      if (doi) doiToKeys.set(doi, [...(doiToKeys.get(doi) ?? []), p.key]);
    }
  }
  const duplicateDois = [...doiToKeys.entries()]
    .filter(([, keys]) => keys.length > 1)
    .map(([doi, keys]) => ({ doi, keys }));
  return { bibEntries, duplicateDois };
}

function collectBibKeyDefinitions(
  sources: readonly BibliographySource[],
): NonNullable<RefsContext["bibKeyDefinitions"]> {
  return sources
    .flatMap(({ file, text }) => parseBibliography(file, text).defs)
    .map(({ name, file, line, from, to }) => ({ key: name, file, line, from, to }));
}

const CITE_COMMAND =
  /\\(?:cite|citep|citet|citeauthor|citeyear|citealt|parencite|textcite|autocite|nocite)\*?\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g;

function collectCitedKeys(texts: Readonly<Record<string, string>>): string[] {
  const allCitedKeys: string[] = [];
  for (const [, content] of latexTexts(texts)) {
    for (const match of maskComments(content).matchAll(CITE_COMMAND)) {
      allCitedKeys.push(...match[1].split(",").map((key) => key.trim()).filter(Boolean));
    }
  }
  return allCitedKeys;
}

function symbolFile(symbol: Sym): string {
  return symbol.file;
}

function latexPools(index: ProjectIndex | null): Map<string, Sym[]> {
  const pools = new Map<string, Sym[]>();
  for (const definition of index?.defs ?? []) {
    if (definition.kind !== "label" || engineForPath(definition.file) !== "latex") continue;
    const pool = pools.get(definition.name);
    if (pool) pool.push(definition);
    else pools.set(definition.name, [definition]);
  }
  return pools;
}

type LatexPools = ReadonlyMap<string, readonly Sym[]>;

/** Which labels each file's own document cannot see, by file. */
function collectUnreachableLabels(
  index: ProjectIndex | null,
  pools: LatexPools,
): { file: string; labels: string[] }[] {
  const scope = index?.unitScope;
  if (!scope) return [];
  const byFile = new Map<string, Set<string>>();
  for (const use of index?.uses ?? []) {
    if (use.kind !== "ref" || engineForPath(use.file) !== "latex") continue;
    if (nameTarget("label", use).file !== null) continue;
    const pool = pools.get(use.name);
    if (!pool || scope.select(use.file, pool, symbolFile).items.length > 0) continue;
    const labels = byFile.get(use.file);
    if (labels) labels.add(use.name);
    else byFile.set(use.file, new Set([use.name]));
  }
  return [...byFile.keys()].sort(byCodePoint).map((file) => ({
    file,
    labels: [...(byFile.get(file) ?? [])].sort(byCodePoint),
  }));
}

/** The definitions a reference lands on: the file it names, or its selection. */
function definitionsOfRef(
  use: Sym,
  pool: readonly Sym[],
  scope: LatexUnitScope,
): readonly Sym[] {
  const { file } = nameTarget("label", use);
  if (file !== null) return pool.filter((definition) => definition.file === file);
  return engineForPath(use.file) === "latex" ? scope.select(use.file, pool, symbolFile).items : [];
}

/**
 * Preflight reports on the document it checks. Another document's labels, and
 * what its references reach, are that document's findings.
 */
function checkedDocument(index: ProjectIndex | null, mainDoc: string): (file: string) => boolean {
  const scope = index?.unitScope;
  if (!scope || scope.isOrphan(mainDoc)) return () => true;
  return (file) => engineForPath(file) !== "latex" || scope.sharesScope(mainDoc, file);
}

function selectedDefinitions(
  index: ProjectIndex | null,
  pools: LatexPools,
  isChecked: (file: string) => boolean,
): ReadonlySet<Sym> | null {
  const scope = index?.unitScope;
  if (!scope) return null;
  const selected = new Set<Sym>();
  const seen = new Set<readonly Sym[]>();
  for (const use of index?.uses ?? []) {
    const pool = use.kind === "ref" ? pools.get(use.name) : undefined;
    const counts = isChecked(use.file) || nameTarget("label", use).file !== null;
    const items = pool && counts ? definitionsOfRef(use, pool, scope) : [];
    if (seen.has(items)) continue;
    seen.add(items);
    for (const definition of items) selected.add(definition);
  }
  return selected;
}

function collectLabelFacts(
  index: ProjectIndex | null,
  pools: LatexPools,
  isChecked: (file: string) => boolean,
): {
  duplicateLabels: { label: string; files: string[] }[];
  unreferencedLabels: { label: string; file: string }[];
} {
  const labelFiles = new Map<string, { label: string; files: Set<string>; latex: boolean }>();
  const referenceKey = (scope: string, file: string | null, name: string) => {
    const target = file === null ? "*" : `=${file}`;
    return `${scope}\0${target}\0${name}`;
  };
  const referencedLabels = new Set<string>();
  for (const use of index?.uses ?? []) {
    if (use.kind !== "ref") continue;
    const { scope, file } = nameTarget("label", use);
    referencedLabels.add(referenceKey(scope, file, use.name));
  }
  const selected = selectedDefinitions(index, pools, isChecked);
  const isReferenced = (definition: Sym) => {
    if (selected && engineForPath(definition.file) === "latex") return selected.has(definition);
    const { scope } = nameTarget("label", definition);
    return (
      referencedLabels.has(referenceKey(scope, null, definition.name)) ||
      referencedLabels.has(referenceKey(scope, definition.file, definition.name))
    );
  };
  for (const definition of index?.defs ?? []) {
    if (definition.kind !== "label") continue;
    const key = `${nameTarget("label", definition).scope}\0${definition.name}`;
    const latex = engineForPath(definition.file) === "latex";
    const entry = labelFiles.get(key) ?? { label: definition.name, files: new Set<string>(), latex };
    entry.files.add(definition.file);
    labelFiles.set(key, entry);
  }
  const unitScope = index?.unitScope;
  const duplicateLabels = [...labelFiles.values()]
    .filter((entry) => entry.files.size > 1)
    .flatMap((entry) =>
      (unitScope && entry.latex
        ? unitScope.duplicateRows([...entry.files]).filter((row) => row.every(isChecked))
        : [[...entry.files]]
      ).map((files) => ({ label: entry.label, files })),
    );
  const unreferencedLabels = (index?.defs ?? [])
    .filter(
      (definition) =>
        definition.kind === "label" &&
        /^(?:fig|figure|tab|table|eq|equation)[:._-]/i.test(definition.name) &&
        isChecked(definition.file) &&
        !isReferenced(definition),
    )
    .map((definition) => ({ label: definition.name, file: definition.file }));
  return { duplicateLabels, unreferencedLabels };
}

function projectTexts(input: Omit<PreflightContextInput, "index">): Record<string, string> {
  return { ...input.indexTexts, ...input.openTexts };
}

export function buildRefsContext(input: PreflightContextInput): RefsContext {
  const { index } = input;
  const mainEngine = engineForPath(input.mainDoc);
  const mainScope = mainEngine ? labelScope(mainEngine, input.mainDoc) : null;
  const definedLabels = index
    ? index.defs
        .filter((d) => d.kind === "label" && (mainScope === null || nameTarget("label", d).scope === mainScope))
        .map((d) => d.name)
    : [];
  const bibKeys = index ? index.defs.filter((d) => d.kind === "bibentry").map((d) => d.name) : [];
  const texts = projectTexts(input);

  const projectFiles = [...input.treePaths];
  const knownPaths = [...new Set([...projectFiles, ...Object.keys(input.openTexts)])];
  const isChecked = checkedDocument(index, input.mainDoc);
  const written = latexTexts(texts).flatMap(([path, content]) => bibliographiesWrittenIn(path, content));
  const declared = declaredBibliographies(texts, knownPaths, written);
  const unresolvedBibliographies = unresolvedBibliographiesFor(declared);
  const bibLoaded = declared.length > 0
    ? unresolvedBibliographies.length === 0
    : bibKeys.length > 0 || knownPaths.some((path) => path.endsWith(".bib"));
  const sources = bibliographySources(texts, declared, written, isChecked);
  const { bibEntries, duplicateDois } = collectBibEntries(sources);
  const allCitedKeys = collectCitedKeys(texts);
  const currentBibKeys = [...new Set([...bibKeys, ...bibEntries.map((entry) => entry.key)])];
  const pools = latexPools(index);
  const { duplicateLabels, unreferencedLabels } = collectLabelFacts(index, pools, isChecked);
  const unreachableLabels = collectUnreachableLabels(index, pools);
  const bibKeyDefinitions = collectBibKeyDefinitions(sources);
  return {
    bibKeys: currentBibKeys,
    definedLabels,
    bibLoaded,
    projectFiles,
    unresolvedBibliographies,
    duplicateDois,
    bibEntries,
    allCitedKeys,
    duplicateLabels,
    unreferencedLabels,
    ...(unreachableLabels.length > 0 ? { unreachableLabels } : {}),
    bibKeyDefinitions,
    bibKeyDialect: declared.some((declaration) => declaration.engine === "biblatex") ? "biber" : "bibtex",
  };
}

export function buildProjectContext(input: Omit<PreflightContextInput, "index">): ProjectContext {
  const texts = projectTexts(input);
  const paths = new Set(input.treePaths);
  for (const path of Object.keys(texts)) paths.add(path);
  return {
    mainFile: input.mainDoc,
    files: [...paths].map((path) => ({ path, ...(texts[path] !== undefined ? { content: texts[path] } : {}) })),
  };
}
