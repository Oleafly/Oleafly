import {
  escapeLatexText,
  insideLatexDefinition,
  isBackslashEscaped,
  LATEX_SECTION_LEVELS,
  latexHeadingTitleBrace,
  latexWrapperSections,
  matchingBrace,
  scanLatexDefinitions,
} from "@oleafly/latex";
import {
  applyTextEdits,
  type FileReferenceEdit,
  type LatexSearchPaths,
  latexSearchPaths,
  type PathReference,
  type PathReferenceKind,
  type ProjectFiles,
  resolvePathReference,
  scanPathReferences,
} from "./file-references";
import { directoryOf, extensionOf, isWithin, withoutExtension } from "./file-references/paths";
import { withoutOverlaps } from "./file-references/plan";
import { REFERENCE_COMPLETION_COMMANDS } from "./latex";
import { maskLatexIgnoredRegions } from "./latex-lexical";
import { escapeRegExp } from "./regexp";

export interface ChapterSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface ChapterWrite extends ChapterSourceFile {
  readonly from: string | null;
}

export type ChapterClashChoice = "rename" | "keep";

export type ChapterDefinitionKind = "command" | "environment" | "counter";

export type ChapterImportBlocker = "slug" | "exists" | "paperDocument" | "thesisDocument";

export interface ChapterImportInput {
  readonly thesis: {
    readonly main: string;
    readonly files: readonly ChapterSourceFile[];
    readonly paths: readonly string[];
  };
  readonly paper: {
    readonly name: string;
    readonly main: string;
    readonly files: readonly ChapterSourceFile[];
    readonly assets: readonly string[];
  };
  readonly slug: string;
  readonly prefixLabels?: boolean;
  readonly clashes?: Readonly<Record<string, ChapterClashChoice>>;
}

export interface ChapterClash {
  readonly name: string;
  readonly kind: ChapterDefinitionKind;
  readonly paper: string;
  readonly thesis: string | null;
  readonly renamed: string;
  readonly choice: ChapterClashChoice;
}

export interface ChapterAsset {
  readonly from: string;
  readonly to: string;
}

export interface ChapterPackage {
  readonly name: string;
  readonly line: string;
}

export interface ChapterImportPlan {
  readonly root: string;
  readonly blockers: readonly ChapterImportBlocker[];
  readonly title: string;
  readonly files: readonly ChapterWrite[];
  readonly assets: readonly ChapterAsset[];
  readonly definitions: number;
  readonly clashes: readonly ChapterClash[];
  readonly labels: {
    readonly count: number;
    readonly duplicates: readonly string[];
    readonly prefix: boolean;
  };
  readonly packages: readonly ChapterPackage[];
  readonly bibliographies: readonly string[];
  readonly unresolved: readonly string[];
  readonly mainEdits: readonly FileReferenceEdit[];
  readonly lines: readonly string[];
}

interface DocumentBounds {
  readonly begin: number;
  readonly bodyFrom: number;
  readonly bodyTo: number;
}

interface PaperWorld {
  readonly main: string;
  readonly texts: ReadonlyMap<string, string>;
  readonly project: ProjectFiles;
  readonly searchPaths: LatexSearchPaths;
  readonly base: string;
}

interface Reach {
  readonly preamble: readonly string[];
  readonly body: readonly string[];
  readonly assets: readonly string[];
  readonly bibliographies: readonly string[];
  readonly packages: ReadonlyMap<string, string>;
  readonly unresolved: readonly string[];
}

interface Definition {
  readonly key: string;
  readonly kind: ChapterDefinitionKind;
  readonly name: string;
  readonly text: string;
  readonly shape: string;
  readonly renew: boolean;
  readonly source: string;
  readonly at: number;
  readonly allocator: string | null;
  readonly values: readonly Assignment[];
}

interface Placed {
  readonly text: string;
  readonly source: string;
  readonly at: number;
}

interface Assignment extends Placed {
  readonly name: string;
}

interface Branch {
  readonly arms: readonly Arm[];
  readonly test: string | null;
}

interface Rename {
  readonly kind: ChapterDefinitionKind;
  readonly from: string;
  readonly to: string;
  readonly flags: boolean;
}

interface Rewrite {
  readonly world: PaperWorld;
  readonly targets: ReadonlyMap<string, string>;
  readonly latexRoot: string;
  readonly renames: readonly Rename[];
  readonly labels: ReadonlySet<string> | null;
  readonly slug: string;
  readonly shift: number;
}

const NAME = String.raw`[\p{L}\p{M}@]+`;
const AFTER_NAME = String.raw`(?![\p{L}\p{M}@])`;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;
const BEGIN_DOCUMENT = /\\begin\s*\{document\}/u;
const END_DOCUMENT = /\\end\s*\{document\}/u;
const GENERATED = ["chapter.tex", "macros.tex"];
const INPUT_KINDS = new Set<PathReferenceKind>(["tex-input", "tex-include", "tex-subfile", "tex-import", "tex-subimport"]);
const BIBLIOGRAPHY_KINDS = new Set<PathReferenceKind>(["tex-bibtex", "tex-biblatex"]);
const UNFOLLOWED_KINDS = new Set<PathReferenceKind>(["tex-class", "tex-graphicspath", "tex-svgpath"]);
const UNMOVED_KINDS = new Set<PathReferenceKind>(["tex-class", "tex-package", "tex-subfile", "tex-subimport"]);
const DIRECTORY_KINDS = new Set<PathReferenceKind>(["tex-graphicspath", "tex-svgpath"]);
const COMMAND_HEAD = new RegExp(
  String.raw`^\\(?:(?:new|renew|provide)command|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand)\*?\s*(?:\{\s*\\(${NAME})\s*\}|\\(${NAME}))`,
  "u",
);
const DEF_HEAD = new RegExp(String.raw`^\\[gex]?def\s*\\(${NAME})`, "u");
const ENVIRONMENT_HEAD =
  /^\\(?:(?:new|renew|provide)environment|(?:New|Renew|Provide|Declare)DocumentEnvironment)\*?\s*\{([^{}]*)\}/u;
const MATH_OPERATOR = new RegExp(
  String.raw`\\DeclareMathOperator${AFTER_NAME}(\*?)\s*(?:\{\s*\\(${NAME})\s*\}|\\(${NAME}))\s*(?=\{)`,
  "gu",
);
const THEOREM = new RegExp(String.raw`\\newtheorem${AFTER_NAME}(\*?)\s*\{([^{}]+)\}`, "gu");
const ALLOCATION = new RegExp(
  String.raw`\\(?:newcounter${AFTER_NAME}\s*\{([^{}]+)\}(?:\s*\[[^\]]*\])?|(newlength|newsavebox|newdimen|newskip|newcount|newtoks|newbox|newif)${AFTER_NAME}\s*(?:\{\s*\\(${NAME})\s*\}|\\(${NAME})))`,
  "gu",
);
const ASSIGNMENT = new RegExp(
  String.raw`\\(?:(?:setcounter|addtocounter)${AFTER_NAME}\s*\{\s*([^{}\s]+)\s*\}|(?:setlength|addtolength|settowidth|settoheight|settodepth|sbox|savebox)${AFTER_NAME}\s*(?:\{\s*\\(${NAME})\s*\}|\\(${NAME}))(?:\s*\[[^\]]*\])*)\s*(?=\{)|\\(${NAME})(?:true|false)${AFTER_NAME}`,
  "gu",
);
const INTERNAL = /\\(?:[\p{L}\p{M}]+@|@[\p{L}\p{M}@])/u;
const COUNTER_COMMANDS =
  "newcounter|setcounter|addtocounter|stepcounter|refstepcounter|value|arabic|roman|Roman|alph|Alph|fnsymbol|counterwithin|counterwithout";
const AT_LETTER = String.raw`\makeatletter`;
const AT_OTHER = String.raw`\makeatother`;
const TAKES_NAME = new Set(["newif", "let", "def", "gdef", "edef", "xdef", "ifx", "ifdefined"]);
const TAKES_TWO_NAMES = new Set(["let", "ifx"]);
const PRECEDING_WORD = /\\([\p{L}@]+)[\s=]*$/u;
const ENSURES_LOADED = /^(?:@ifpackageloaded|IfPackageLoaded(?:TF|F)?)$/u;
const BRANCHING = new RegExp(String.raw`\\(@?[Ii]f[\p{L}@]*|fi|else|or)${AFTER_NAME}|[{}]`, "gu");
const SECTIONS = Object.entries(LATEX_SECTION_LEVELS)
  .sort(([, left], [, right]) => left - right)
  .map(([name]) => name);
const HEADING = new RegExp(String.raw`\\(${SECTIONS.join("|")})${AFTER_NAME}`, "gu");
const TOC_LEVEL = new RegExp(String.raw`(\\addcontentsline\s*\{\s*toc\s*\}\s*\{\s*)(${SECTIONS.join("|")})(?=\s*\})`, "gu");
const BODY_PACKAGES: ReadonlyMap<string, RegExp> = new Map([
  ["longtable", /\\begin\s*\{longtable\}/u],
  ["array", /\\arraybackslash|\\newcolumntype|[<>]\s*\{/u],
  ["calc", /\\(?:real|ratio|widthof|heightof|depthof|totalheightof)\s*\{/u],
  ["booktabs", new RegExp(String.raw`\\(?:top|mid|bottom|cmid)rule${AFTER_NAME}`, "u")],
  ["graphicx", new RegExp(String.raw`\\(?:includegraphics|scalebox|resizebox|rotatebox)${AFTER_NAME}`, "u")],
  ["multirow", new RegExp(String.raw`\\multirow${AFTER_NAME}`, "u")],
  ["tabularx", /\\begin\s*\{tabularx\}/u],
]);
const PACKAGE = new RegExp(
  String.raw`\\(?:usepackage|RequirePackage)${AFTER_NAME}\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}`,
  "gu",
);
const TITLE = new RegExp(String.raw`\\title${AFTER_NAME}\s*(?:\[[^\]]*\]\s*)?(?=\{)`, "gu");
const THANKS = new RegExp(String.raw`\\thanks${AFTER_NAME}\s*(?=\{)`, "gu");
const DROPPED = new RegExp(
  String.raw`\\(maketitle|title|author|date|bibliographystyle|bibliography|printbibliography|appendix)${AFTER_NAME}`,
  "gu",
);
const WITH_ARGUMENT = new Set(["title", "author", "date", "bibliographystyle", "bibliography"]);
const ABSTRACT = /\\(begin|end)\s*\{abstract\}/gu;
const INCLUDE = new RegExp(String.raw`\\include${AFTER_NAME}`, "gu");
const LABEL = /\\label\s*\{([^{}]*)\}/gu;
const REFERENCES = new RegExp(
  String.raw`\\(?:${REFERENCE_COMPLETION_COMMANDS.join("|")})${AFTER_NAME}\*?\s*\{([^{}]*)\}`,
  "gu",
);
const CHAPTER_END = new RegExp(
  String.raw`\\(?:appendix|backmatter|bibliographystyle|bibliography|printbibliography)${AFTER_NAME}|\\end\s*\{document\}`,
  "gu",
);

function collapse(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function skipSpace(text: string, from: number): number {
  let at = from;
  while (at < text.length && /\s/u.test(text[at])) at += 1;
  return at;
}

function skipInline(text: string, from: number): number {
  let at = from;
  while (text[at] === " " || text[at] === "\t") at += 1;
  return at;
}

function lineStart(text: string, at: number): number {
  return text.lastIndexOf("\n", at - 1) + 1;
}

function documentBounds(masked: string): DocumentBounds | null {
  const begin = BEGIN_DOCUMENT.exec(masked);
  if (!begin) return null;
  const bodyFrom = begin.index + begin[0].length;
  const end = END_DOCUMENT.exec(masked.slice(bodyFrom));
  return { begin: begin.index, bodyFrom, bodyTo: end ? bodyFrom + end.index : masked.length };
}

function replaceMatches(
  text: string,
  pattern: RegExp,
  replace: (match: RegExpExecArray) => string | null,
): string {
  const masked = maskLatexIgnoredRegions(text);
  const edits: FileReferenceEdit[] = [];
  pattern.lastIndex = 0;
  for (let match = pattern.exec(masked); match; match = pattern.exec(masked)) {
    if (isBackslashEscaped(masked, match.index)) continue;
    const insert = replace(match);
    if (insert !== null) edits.push({ from: match.index, to: match.index + match[0].length, insert });
  }
  return edits.length > 0 ? applyTextEdits(text, edits) : text;
}

function resolveTarget(world: PaperWorld, reference: PathReference, sourcePath: string): string | null {
  return (
    resolvePathReference(reference, { sourcePath, project: world.project, searchPaths: world.searchPaths })?.path ??
    null
  );
}

interface ReachState {
  readonly preamble: Set<string>;
  readonly body: Set<string>;
  readonly assets: Set<string>;
  readonly bibliographies: Set<string>;
  readonly packages: Map<string, string>;
  readonly unresolved: Set<string>;
  readonly queue: { path: string; inBody: boolean }[];
}

function isSkippedReference(reference: PathReference, isMain: boolean, bounds: DocumentBounds): boolean {
  if (UNFOLLOWED_KINDS.has(reference.kind) || reference.command === "includeonly") return true;
  return isMain && reference.from >= bounds.bodyTo;
}

function isReportedUnresolved(reference: PathReference, inBody: boolean): boolean {
  return (inBody && reference.kind !== "tex-package") || BIBLIOGRAPHY_KINDS.has(reference.kind);
}

function followReference(
  world: PaperWorld,
  bounds: DocumentBounds,
  state: ReachState,
  next: { path: string; inBody: boolean },
  reference: PathReference,
): void {
  const isMain = next.path === world.main;
  if (isSkippedReference(reference, isMain, bounds)) return;
  const inBody = isMain ? reference.from >= bounds.bodyFrom : next.inBody;
  const target = resolveTarget(world, reference, next.path);
  if (target === null) {
    if (isReportedUnresolved(reference, inBody)) state.unresolved.add(reference.raw);
    return;
  }
  if (BIBLIOGRAPHY_KINDS.has(reference.kind)) state.bibliographies.add(target);
  if (reference.kind === "tex-package") state.packages.set(reference.raw.trim(), target);
  if (INPUT_KINDS.has(reference.kind) && world.texts.has(target)) {
    if (target === world.main) return;
    (inBody ? state.body : state.preamble).add(target);
    state.queue.push({ path: target, inBody });
    return;
  }
  state.assets.add(target);
}

function reach(world: PaperWorld, bounds: DocumentBounds): Reach {
  const state: ReachState = {
    preamble: new Set<string>(),
    body: new Set<string>(),
    assets: new Set<string>(),
    bibliographies: new Set<string>(),
    packages: new Map<string, string>(),
    unresolved: new Set<string>(),
    queue: [{ path: world.main, inBody: false }],
  };
  const seen = new Set<string>();
  for (let next = state.queue.shift(); next; next = state.queue.shift()) {
    const key = `${next.inBody}\0${next.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const reference of scanPathReferences("latex", world.texts.get(next.path) ?? "")) {
      followReference(world, bounds, state, next, reference);
    }
  }
  const { preamble, body, assets, bibliographies, packages, unresolved } = state;
  return {
    preamble: [...preamble].filter((path) => !body.has(path)),
    body: [...body],
    assets: [...assets].filter((path) => !body.has(path)),
    bibliographies: [...bibliographies],
    packages,
    unresolved: [...unresolved],
  };
}

function runOrder(world: PaperWorld, bounds: DocumentBounds): Map<string, number[]> {
  const origin = new Map<string, number[]>();
  const visit = (path: string, chain: number[]) => {
    const references = scanPathReferences("latex", world.texts.get(path) ?? "").sort((left, right) => left.from - right.from);
    for (const reference of references) {
      if (path === world.main && reference.from >= bounds.bodyFrom) return;
      if (!INPUT_KINDS.has(reference.kind)) continue;
      const target = resolveTarget(world, reference, path);
      if (target === null || target === world.main || origin.has(target) || !world.texts.has(target)) continue;
      const runs = [...chain, reference.from];
      origin.set(target, runs);
      visit(target, runs);
    }
  };
  visit(world.main, []);
  return origin;
}

function copyTargets(paths: readonly string[], base: string): Map<string, string> {
  const taken = new Set(GENERATED);
  const targets = new Map<string, string>();
  for (const path of paths) {
    const relative = base && isWithin(path, base) ? path.slice(base.length + 1) : path;
    let candidate = relative;
    let counter = 2;
    while (taken.has(candidate.toLowerCase())) {
      candidate = `${withoutExtension(relative)}-${counter}${extensionOf(relative)}`;
      counter += 1;
    }
    taken.add(candidate.toLowerCase());
    targets.set(path, candidate);
  }
  return targets;
}

function definition(
  kind: ChapterDefinitionKind,
  name: string,
  text: string,
  range: readonly [number, number],
  shape: string,
  source: string,
  allocator: string | null = null,
): Definition {
  const full = text.slice(range[0], range[1]);
  return {
    key: `${kind}:${name}`,
    kind,
    name,
    text: full,
    shape: collapse(shape),
    renew: /^\\(?:renew|Renew)/u.test(full),
    source,
    at: range[0],
    allocator,
    values: [],
  };
}

function spanDefinition(text: string, masked: string, span: readonly [number, number], source: string): Definition | null {
  const head = masked.slice(span[0], span[1]);
  const command = COMMAND_HEAD.exec(head) ?? DEF_HEAD.exec(head);
  if (command) {
    return definition("command", command[1] ?? command[2], text, span, head.slice(command[0].length), source);
  }
  const environment = ENVIRONMENT_HEAD.exec(head);
  if (!environment) return null;
  return definition("environment", environment[1].trim(), text, span, head.slice(environment[0].length), source);
}

function theoremEnd(masked: string, from: number): number {
  let at = skipSpace(masked, from);
  if (masked[at] === "[") {
    const counter = masked.indexOf("]", at);
    if (counter < 0) return -1;
    at = skipSpace(masked, counter + 1);
  }
  if (masked[at] !== "{") return -1;
  const close = matchingBrace(masked, at);
  if (close < 0) return -1;
  const after = skipInline(masked, close + 1);
  const within = masked[after] === "[" ? masked.indexOf("]", after) : -1;
  return within < 0 ? close + 1 : within + 1;
}

function* topLevel(
  masked: string,
  spans: Parameters<typeof insideLatexDefinition>[0],
  pattern: RegExp,
): Generator<RegExpExecArray> {
  for (const match of masked.matchAll(pattern)) {
    if (!insideLatexDefinition(spans, match.index) && !isBackslashEscaped(masked, match.index)) yield match;
  }
}

function scanDefinitions(text: string, source: string): { definitions: Definition[]; assignments: Assignment[] } {
  const masked = maskLatexIgnoredRegions(text);
  const { spans } = scanLatexDefinitions(masked);
  const definitions: Definition[] = [];
  for (const span of spans) {
    const read = spanDefinition(text, masked, span, source);
    if (read) definitions.push(read);
  }
  for (const match of topLevel(masked, spans, MATH_OPERATOR)) {
    const open = match.index + match[0].length;
    const close = matchingBrace(masked, open);
    if (close < 0) continue;
    const shape = `${match[1]}${masked.slice(open, close + 1)}`;
    definitions.push(definition("command", match[2] ?? match[3], text, [match.index, close + 1], shape, source));
  }
  for (const match of topLevel(masked, spans, THEOREM)) {
    const head = match.index + match[0].length;
    const end = theoremEnd(masked, head);
    if (end < 0) continue;
    const shape = `${match[1]}${masked.slice(head, end)}`;
    definitions.push(definition("environment", match[2].trim(), text, [match.index, end], shape, source));
  }
  for (const match of topLevel(masked, spans, ALLOCATION)) {
    const range = [match.index, match.index + match[0].length] as const;
    definitions.push(
      match[1]
        ? definition("counter", match[1].trim(), text, range, "newcounter", source, "newcounter")
        : definition("command", match[3] ?? match[4], text, range, match[2], source, match[2]),
    );
  }
  definitions.sort((left, right) => left.at - right.at);
  return { definitions, assignments: scanAssignments(text, masked, spans, source) };
}

function scanAssignments(
  text: string,
  masked: string,
  spans: Parameters<typeof insideLatexDefinition>[0],
  source: string,
): Assignment[] {
  const assignments: Assignment[] = [];
  for (const match of topLevel(masked, spans, ASSIGNMENT)) {
    const open = match[4] === undefined ? match.index + match[0].length : -1;
    const close = open < 0 ? match.index + match[0].length - 1 : matchingBrace(masked, open);
    if (close < 0) continue;
    assignments.push({
      name: match[1] ?? match[2] ?? match[3] ?? `if${match[4]}`,
      text: text.slice(match.index, close + 1),
      source,
      at: match.index,
    });
  }
  return assignments;
}

function scanSources(files: readonly ChapterSourceFile[]): Definition[] {
  const scans = files.map((file) => scanDefinitions(file.content, file.path));
  const definitions = scans.flatMap((scan) => scan.definitions);
  const values = new Map<Definition, Assignment[]>();
  for (const assignment of scans.flatMap((scan) => scan.assignments)) {
    const owners = definitions.filter((entry) => entry.allocator !== null && entry.name === assignment.name);
    const earlier = owners.reduce<Definition | undefined>(
      (latest, entry) => (entry.source === assignment.source && entry.at < assignment.at ? entry : latest),
      undefined,
    );
    const owner = earlier ?? owners.find((entry) => entry.source !== assignment.source);
    if (owner) values.set(owner, [...(values.get(owner) ?? []), assignment]);
  }
  return definitions.map((entry) => ({ ...entry, values: values.get(entry) ?? [] }));
}

function grouped(definitions: readonly Definition[]): Map<string, Definition[]> {
  const groups = new Map<string, Definition[]>();
  for (const entry of definitions) {
    const group = groups.get(entry.key);
    if (group) group.push(entry);
    else groups.set(entry.key, [entry]);
  }
  return groups;
}

function calls(text: string, name: string): boolean {
  const escaped = escapeRegExp(name);
  if (new RegExp(String.raw`\\${escaped}${AFTER_NAME}|\\csname\s*${escaped}\s*\\endcsname`, "u").test(text)) return true;
  const style = /^(ps|th)@(.+)$/u.exec(name);
  if (!style) return false;
  const command = style[1] === "ps" ? "(?:this)?pagestyle" : "theoremstyle";
  return new RegExp(String.raw`\\${command}\s*\{\s*${escapeRegExp(style[2])}\s*\}`, "u").test(text);
}

function reachable(definitions: readonly Definition[], body: string): Definition[] {
  const kept = new Set(definitions.filter((entry) => entry.kind !== "command" || !entry.name.includes("@")));
  for (let grew = true; grew; ) {
    const text = [body, ...[...kept].map((entry) => entry.text)].join("\n");
    const found = definitions.filter((entry) => !kept.has(entry) && calls(text, entry.name));
    for (const entry of found) kept.add(entry);
    grew = found.length > 0;
  }
  return definitions.filter((entry) => kept.has(entry));
}

function camelSuffix(slug: string): string {
  const parts = slug.split(/[^A-Za-z]+/u).filter(Boolean);
  return parts.map((part) => part[0].toUpperCase() + part.slice(1)).join("") || "Chapter";
}

function letterTag(index: number): string {
  let tag = "";
  for (let rest = index + 2; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    tag = String.fromCodePoint(65 + ((rest - 1) % 26)) + tag;
  }
  return tag;
}

function displayName(kind: ChapterDefinitionKind, name: string): string {
  return kind === "command" ? `\\${name}` : name;
}

function freeName(
  kind: ChapterDefinitionKind,
  base: string,
  definitions: readonly Definition[],
  taken: ReadonlySet<string>,
  thesisGroups: ReadonlyMap<string, readonly Definition[]>,
  settled: readonly Rename[],
): { renamed: string; reuse: boolean } {
  let renamed = base;
  let index = 0;
  while (taken.has(`${kind}:${renamed}`)) {
    const same = thesisGroups.get(`${kind}:${renamed}`);
    if (same && matches(definitions, same, settled)) {
      return { renamed, reuse: true };
    }
    renamed = `${base}${letterTag(index)}`;
    index += 1;
  }
  return { renamed, reuse: false };
}

function matches(paper: readonly Definition[], thesis: readonly Definition[], settled: readonly Rename[]): boolean {
  if (paper.some((entry) => entry.values.length > 0)) return false;
  const shapes = new Set(thesis.map((entry) => entry.shape));
  return paper.every((entry) => shapes.has(applyRenames(entry.shape, settled)));
}

function asNewDefinition(text: string): string {
  return text.replace(/^\\renew/u, String.raw`\new`).replace(/^\\Renew/u, String.raw`\New`);
}

function resolveDefinitions(
  paper: readonly Definition[],
  thesis: readonly Definition[],
  suffix: string,
  choices: Readonly<Record<string, ChapterClashChoice>> | undefined,
  settled: readonly Rename[] = [],
): { copied: Definition[]; clashes: ChapterClash[]; renames: Rename[] } {
  const thesisGroups = grouped(thesis);
  const paperGroups = grouped(paper);
  const taken = new Set([...thesisGroups.keys(), ...paperGroups.keys()]);
  const copied: Definition[] = [];
  const clashes: ChapterClash[] = [];
  const renames: Rename[] = [];
  for (const [key, definitions] of paperGroups) {
    const existing = thesisGroups.get(key) ?? [];
    if (existing.length > 0 && matches(definitions, existing, settled)) continue;
    const [first] = definitions;
    if (existing.length === 0 && !first.renew) {
      copied.push(...definitions);
      continue;
    }
    const name = displayName(first.kind, first.name);
    const choice = choices?.[name] ?? "rename";
    const { renamed, reuse } = freeName(first.kind, `${first.name}${suffix}`, definitions, taken, thesisGroups, settled);
    clashes.push({
      name,
      kind: first.kind,
      paper: first.text,
      thesis: existing[0]?.text ?? null,
      renamed: displayName(first.kind, renamed),
      choice,
    });
    if (choice === "keep") continue;
    taken.add(`${first.kind}:${renamed}`);
    renames.push({ kind: first.kind, from: first.name, to: renamed, flags: first.allocator === "newif" });
    if (!reuse) copied.push(...definitions.map((entry) => ({ ...entry, text: asNewDefinition(entry.text) })));
  }
  return { copied, clashes, renames };
}

function sameRenames(left: readonly Rename[], right: readonly Rename[]): boolean {
  return (
    left.length === right.length &&
    left.every((rename, index) => rename.from === right[index].from && rename.to === right[index].to)
  );
}

function settledDefinitions(
  paper: readonly Definition[],
  thesis: readonly Definition[],
  suffix: string,
  choices: Readonly<Record<string, ChapterClashChoice>> | undefined,
  settled: readonly Rename[] = [],
  passes = paper.length + 1,
): ReturnType<typeof resolveDefinitions> {
  const resolved = resolveDefinitions(paper, thesis, suffix, choices, settled);
  if (passes === 0 || sameRenames(resolved.renames, settled)) return resolved;
  return settledDefinitions(paper, thesis, suffix, choices, resolved.renames, passes - 1);
}

function renamePattern(rename: Rename): RegExp {
  const name = escapeRegExp(rename.from);
  if (rename.kind === "command") {
    const flags = rename.flags ? String.raw`|\\${escapeRegExp(rename.from.slice(2))}(true|false)${AFTER_NAME}` : "";
    return new RegExp(String.raw`\\${name}${AFTER_NAME}${flags}`, "gu");
  }
  if (rename.kind === "counter") {
    return new RegExp(
      String.raw`(\\(?:${COUNTER_COMMANDS})\*?\s*\{\s*)${name}(\s*\})|\\(the|c@|p@|cl@)${name}${AFTER_NAME}`,
      "gu",
    );
  }
  return new RegExp(
    String.raw`(\\(?:begin|end|newtheorem\*?|(?:new|renew|provide)environment\*?|(?:New|Renew|Provide|Declare)DocumentEnvironment)\s*\{\s*)${name}(\s*\})|(\\newtheorem\*?\s*\{[^{}]*\}\s*\[\s*)${name}(\s*\])`,
    "gu",
  );
}

function renamedMatch(rename: Rename, match: RegExpExecArray): string {
  if (rename.kind === "command" && match[1] !== undefined) return `\\${rename.to.slice(2)}${match[1]}`;
  if (rename.kind === "command") return `\\${rename.to}`;
  if (rename.kind === "counter" && match[3] !== undefined) return `\\${match[3]}${rename.to}`;
  return `${match[1] ?? match[3]}${rename.to}${match[2] ?? match[4]}`;
}

function applyRenames(text: string, renames: readonly Rename[]): string {
  return renames.reduce(
    (current, rename) => replaceMatches(current, renamePattern(rename), (match) => renamedMatch(rename, match)),
    text,
  );
}

function literalLabels(text: string): string[] {
  const masked = maskLatexIgnoredRegions(text);
  const labels: string[] = [];
  for (const match of masked.matchAll(LABEL)) {
    const name = match[1].trim();
    if (name && !name.includes("#") && !isBackslashEscaped(masked, match.index)) labels.push(name);
  }
  return labels;
}

function prefixedKeys(list: string, labels: ReadonlySet<string>, slug: string): string {
  return list
    .split(",")
    .map((part) => {
      const name = part.trim();
      return labels.has(name) ? part.replace(name, `${slug}:${name}`) : part;
    })
    .join(",");
}

function prefixLabels(text: string, labels: ReadonlySet<string>, slug: string): string {
  const prefix = (match: RegExpExecArray) => {
    const keys = prefixedKeys(match[1], labels, slug);
    return keys === match[1] ? null : `${match[0].slice(0, match[0].length - match[1].length - 1)}${keys}}`;
  };
  return replaceMatches(replaceMatches(text, LABEL, prefix), REFERENCES, prefix);
}

function respelled(reference: PathReference, mapped: string, latexRoot: string): string {
  const name = reference.raw.trim().replaceAll('"', "");
  const extension = extensionOf(mapped);
  const keep =
    extension !== "" && reference.kind !== "tex-include" && name.toLowerCase().endsWith(extension.toLowerCase());
  const spelled = `${latexRoot}/${keep ? mapped : withoutExtension(mapped)}`;
  return reference.raw.includes('"') ? `"${spelled}"` : spelled;
}

function directorySpelling(directory: string, rewrite: Rewrite): string {
  const { base } = rewrite.world;
  const relative = base && isWithin(directory, base) ? directory.slice(base.length).replace(/^\//u, "") : directory;
  return relative ? `${rewrite.latexRoot}/${relative}/` : `${rewrite.latexRoot}/`;
}

function rewritePaths(text: string, sourcePath: string, rewrite: Rewrite): string {
  const edits: FileReferenceEdit[] = [];
  for (const reference of scanPathReferences("latex", text)) {
    if (UNMOVED_KINDS.has(reference.kind) || reference.directory || reference.command === "includeonly") continue;
    const target = resolveTarget(rewrite.world, reference, sourcePath);
    if (target === null) continue;
    if (DIRECTORY_KINDS.has(reference.kind)) {
      edits.push({ from: reference.from, to: reference.to, insert: directorySpelling(target, rewrite) });
      continue;
    }
    const mapped = rewrite.targets.get(target);
    if (mapped !== undefined) {
      edits.push({ from: reference.from, to: reference.to, insert: respelled(reference, mapped, rewrite.latexRoot) });
    }
  }
  return applyTextEdits(text, edits);
}

function shiftHeadings(text: string, shift: number): string {
  if (shift === 0) return text;
  const lifted = replaceMatches(text, HEADING, (match) => `\\${SECTIONS[LATEX_SECTION_LEVELS[match[1]] - shift]}`);
  return replaceMatches(lifted, TOC_LEVEL, (match) => `${match[1]}${SECTIONS[LATEX_SECTION_LEVELS[match[2]] - shift]}`);
}

function transform(text: string, sourcePath: string, rewrite: Rewrite, body: boolean): string {
  const moved = rewritePaths(text, sourcePath, rewrite);
  const inputs = body ? shiftHeadings(replaceMatches(moved, INCLUDE, () => String.raw`\input`), rewrite.shift) : moved;
  const renamed = applyRenames(inputs, rewrite.renames);
  return rewrite.labels ? prefixLabels(renamed, rewrite.labels, rewrite.slug) : renamed;
}

function argumentEnd(masked: string, from: number, argument: boolean): number {
  let at = masked[from] === "*" ? from + 1 : from;
  for (let open = skipInline(masked, at); masked[open] === "["; open = skipInline(masked, at)) {
    const close = masked.indexOf("]", open);
    if (close < 0) break;
    at = close + 1;
  }
  if (!argument) return at;
  const open = skipSpace(masked, at);
  const close = masked[open] === "{" ? matchingBrace(masked, open) : -1;
  return close < 0 ? at : close + 1;
}

function removal(masked: string, from: number, to: number): FileReferenceEdit {
  const start = lineStart(masked, from);
  const newline = masked.indexOf("\n", to);
  const end = newline < 0 ? masked.length : newline;
  const blank = masked.slice(start, from).trim() === "" && masked.slice(to, end).trim() === "";
  return blank ? { from: start, to: newline < 0 ? end : newline + 1, insert: "" } : { from, to, insert: "" };
}

function cleanTitle(masked: string): string {
  const edits: FileReferenceEdit[] = [];
  for (const match of masked.matchAll(THANKS)) {
    const open = match.index + match[0].length;
    const close = matchingBrace(masked, open);
    if (close >= 0) edits.push({ from: match.index, to: close + 1, insert: "" });
  }
  return collapse(
    applyTextEdits(masked, withoutOverlaps(edits))
      .replace(/\\\\\*?(?:\[[^\]]*\])?/gu, " ")
      .replace(new RegExp(String.raw`\\(?:newline|and)${AFTER_NAME}`, "gu"), " "),
  );
}

function paperTitle(masked: string, bounds: DocumentBounds): string | null {
  for (const match of masked.slice(0, bounds.bodyTo).matchAll(TITLE)) {
    const open = match.index + match[0].length;
    const close = matchingBrace(masked, open);
    const title = close < 0 ? "" : cleanTitle(masked.slice(open + 1, close));
    if (title) return title;
  }
  return null;
}

interface Heading {
  readonly title: string;
  readonly shift: number;
}

function leadingHeading(body: string, others: readonly string[], preambles: readonly string[]): Heading | null {
  const masked = maskLatexIgnoredRegions(body);
  const [first] = masked.matchAll(HEADING);
  const head = first?.index === skipSpace(masked, 0) ? latexHeadingTitleBrace(masked, first.index) : null;
  const close = head ? matchingBrace(masked, head.titleOpen) : -1;
  const level = first ? LATEX_SECTION_LEVELS[first[1]] : 0;
  if (!first || !head || close < 0 || level < 1) return null;
  const rest = [masked.slice(close), ...others.map((text) => maskLatexIgnoredRegions(text))];
  if (rest.some((text) => [...text.matchAll(HEADING)].some((match) => LATEX_SECTION_LEVELS[match[1]] <= level))) return null;
  const next = rest[0].search(HEADING);
  const contents = rest.flatMap((text, part) =>
    [...text.matchAll(TOC_LEVEL)].map((match) => ({ part, at: match.index, level: LATEX_SECTION_LEVELS[match[2]] })),
  );
  const own = contents.find((entry) => entry.part === 0 && (next < 0 || entry.at < next) && entry.level === level);
  if (contents.some((entry) => entry !== own && entry.level <= level)) return null;
  const wrappers = preambles.flatMap((text) => scanLatexDefinitions(maskLatexIgnoredRegions(text)).wrappers);
  if ([masked, ...rest].some((text) => latexWrapperSections(text, wrappers).length > 0)) return null;
  return { title: cleanTitle(masked.slice(head.titleOpen + 1, close)), shift: level - 1 };
}

function chapterBody(text: string, masked: string, bounds: DocumentBounds): { text: string; abstract: boolean } {
  const body = text.slice(bounds.bodyFrom, bounds.bodyTo);
  const maskedBody = masked.slice(bounds.bodyFrom, bounds.bodyTo);
  const edits: FileReferenceEdit[] = [];
  for (const match of maskedBody.matchAll(DROPPED)) {
    const end = argumentEnd(maskedBody, match.index + match[0].length, WITH_ARGUMENT.has(match[1]));
    edits.push(removal(maskedBody, match.index, end));
  }
  const abstracts = [...maskedBody.matchAll(ABSTRACT)];
  for (const match of abstracts) {
    const end = match.index + match[0].length;
    edits.push(
      match[1] === "begin"
        ? { from: match.index, to: end, insert: String.raw`\section*{Abstract}` }
        : removal(maskedBody, match.index, end),
    );
  }
  const kept = applyTextEdits(body, withoutOverlaps(edits))
    .replace(/^(?:[ \t]*\n)+/u, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trimEnd();
  return { text: kept, abstract: abstracts.length > 0 };
}

type Arm = readonly [number, number];

function namesConditional(masked: string, at: number): boolean {
  const window = masked.slice(Math.max(0, at - 120), at);
  const last = PRECEDING_WORD.exec(window);
  const before = last ? PRECEDING_WORD.exec(window.slice(0, last.index)) : null;
  return (last !== null && TAKES_NAME.has(last[1])) || (before !== null && TAKES_TWO_NAMES.has(before[1]));
}

interface Branching {
  readonly found: Branch[];
  readonly groups: Map<number, number>;
  readonly braces: number[];
  readonly conditionals: number[][];
  readonly heads: { end: number; word: string }[];
}

function closeGroup(state: Branching, at: number): void {
  const open = state.braces.pop();
  if (open !== undefined) state.groups.set(open, at);
}

function closeConditional(state: Branching, at: number): void {
  const cuts = state.conditionals.pop();
  if (cuts) state.found.push({ arms: [...cuts, at].slice(1).map((to, index) => [cuts[index], to] as const), test: null });
}

function readBranchToken(masked: string, match: RegExpExecArray, state: Branching): void {
  const [token, word] = match;
  const end = match.index + token.length;
  if (token === "{") state.braces.push(match.index);
  else if (token === "}") closeGroup(state, match.index);
  else if (word === "fi") closeConditional(state, match.index);
  else if (word === "else" || word === "or") state.conditionals.at(-1)?.push(match.index);
  else if (word === "iff" || namesConditional(masked, match.index)) return;
  else if (word.startsWith("if") && masked[skipSpace(masked, end)] !== "{") state.conditionals.push([match.index]);
  else state.heads.push({ end, word });
}

function braceArms(masked: string, groups: ReadonlyMap<number, number>, from: number): Arm[] {
  const arms: Arm[] = [];
  let open = skipSpace(masked, from);
  for (let close = groups.get(open); close !== undefined; close = groups.get(open)) {
    arms.push([open, close]);
    open = skipSpace(masked, close + 1);
  }
  return arms;
}

function branches(masked: string): Branch[] {
  const state: Branching = { found: [], groups: new Map(), braces: [], conditionals: [], heads: [] };
  for (const match of masked.matchAll(BRANCHING)) {
    if (!isBackslashEscaped(masked, match.index)) readBranchToken(masked, match, state);
  }
  const braced = state.heads
    .map((head) => ({ arms: braceArms(masked, state.groups, head.end), test: head.word }))
    .filter((branch) => branch.arms.length > 0);
  return [...state.found, ...braced];
}

function packageNames(texts: readonly string[]): { name: string; options: string | undefined; guarded: boolean }[] {
  const names: { name: string; options: string | undefined; guarded: boolean }[] = [];
  for (const text of texts) {
    const masked = maskLatexIgnoredRegions(text);
    const loads = [...masked.matchAll(PACKAGE)].flatMap((match) =>
      match[2]
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((name) => ({ name, at: match.index, options: match[1]?.trim() })),
    );
    const within = (at: number, [from, to]: Arm) => from < at && at < to;
    const ensures = (branch: Branch, name: string) =>
      branch.test !== null &&
      ENSURES_LOADED.test(branch.test) &&
      masked.slice(branch.arms[0][0] + 1, branch.arms[0][1]).trim() === name;
    const constructs = branches(masked);
    for (const load of loads) {
      const guarded = constructs.some(
        (branch) =>
          branch.arms.some((arm) => within(load.at, arm)) &&
          !ensures(branch, load.name) &&
          branch.arms.filter((arm) => loads.some((other) => other.name === load.name && within(other.at, arm))).length < 2,
      );
      names.push({ name: load.name, options: load.options, guarded });
    }
  }
  return names;
}

function missingPackages(
  preambles: readonly string[],
  thesis: readonly ChapterSourceFile[],
  local: ReadonlyMap<string, string>,
  targets: ReadonlyMap<string, string>,
  latexRoot: string,
  written: string,
): { added: string[]; manual: ChapterPackage[] } {
  const loaded = new Set(packageNames(thesis.map((file) => file.content)).map((entry) => entry.name));
  const used = maskLatexIgnoredRegions(written);
  const added = new Set<string>();
  const manual = new Map<string, ChapterPackage>();
  const loads = packageNames(preambles);
  const variants = new Map<string, Set<string | undefined>>();
  for (const load of loads) variants.set(load.name, (variants.get(load.name) ?? new Set()).add(load.options));
  for (const { name, options, guarded } of loads) {
    if (loaded.has(name) || added.has(name) || manual.has(name)) continue;
    const localPath = local.get(name);
    if (localPath === undefined && BODY_PACKAGES.get(name)?.test(used)) added.add(name);
    else if (!guarded) {
      const target = packageTarget(name, localPath, targets, latexRoot);
      manual.set(name, { name, line: packageLine(target, variants.get(name)?.size === 1 ? options : undefined) });
    }
  }
  return { added: [...added], manual: [...manual.values()] };
}

function packageTarget(
  name: string,
  localPath: string | undefined,
  targets: ReadonlyMap<string, string>,
  latexRoot: string,
): string {
  const mapped = localPath === undefined ? undefined : targets.get(localPath);
  return mapped === undefined ? name : `${latexRoot}/${withoutExtension(mapped)}`;
}

function packageLine(target: string, options: string | undefined): string {
  const bracketed = options ? `[${options}]` : "";
  return String.raw`\usepackage${bracketed}{${target}}`;
}

function wiring(
  main: string,
  latexRoot: string,
  preamble: readonly string[],
): { edits: FileReferenceEdit[]; lines: string[] } {
  const masked = maskLatexIgnoredRegions(main);
  const begin = BEGIN_DOCUMENT.exec(masked);
  if (!begin) return { edits: [], lines: [] };
  const edits: FileReferenceEdit[] = [];
  const lines: string[] = [];
  if (preamble.length > 0) {
    const at = lineStart(masked, begin.index);
    lines.push(...preamble);
    edits.push({ from: at, to: at, insert: `${preamble.join("\n")}\n\n` });
  }
  const chapter = String.raw`\include{${latexRoot}/chapter}`;
  const present = new RegExp(
    String.raw`\\(?:include|input)\s*\{\s*${escapeRegExp(latexRoot)}/chapter(?:\.tex)?\s*\}`,
    "u",
  ).test(masked);
  if (!present) {
    CHAPTER_END.lastIndex = begin.index + begin[0].length;
    const end = CHAPTER_END.exec(masked);
    const at = end ? lineStart(masked, end.index) : masked.length;
    lines.push(chapter);
    edits.push({ from: at, to: at, insert: end ? `${chapter}\n\n` : `\n${chapter}\n` });
  }
  return { edits, lines };
}

function folderTaken(thesis: ChapterImportInput["thesis"], root: string): boolean {
  const folder = root.toLowerCase();
  return [...thesis.paths, ...thesis.files.map((file) => file.path)].some((path) => {
    const lower = path.toLowerCase();
    return lower === folder || lower.startsWith(`${folder}/`);
  });
}

function contentOf(files: readonly ChapterSourceFile[], path: string): string {
  return files.find((file) => file.path === path)?.content ?? "";
}

export function planChapterImport(input: ChapterImportInput): ChapterImportPlan {
  const slug = input.slug.trim();
  const latexRoot = `chapters/${slug}`;
  const thesisBase = directoryOf(input.thesis.main);
  const root = thesisBase ? `${thesisBase}/${latexRoot}` : latexRoot;
  const paperMain = contentOf(input.paper.files, input.paper.main);
  const paperMasked = maskLatexIgnoredRegions(paperMain);
  const thesisMain = contentOf(input.thesis.files, input.thesis.main);
  const bounds = documentBounds(paperMasked);
  const blockers: ChapterImportBlocker[] = [];
  if (!SLUG.test(slug)) blockers.push("slug");
  if (folderTaken(input.thesis, root)) blockers.push("exists");
  if (!bounds) blockers.push("paperDocument");
  if (!BEGIN_DOCUMENT.test(maskLatexIgnoredRegions(thesisMain))) blockers.push("thesisDocument");
  if (!bounds) {
    return {
      root,
      blockers,
      title: escapeLatexText(collapse(input.paper.name)),
      files: [],
      assets: [],
      definitions: 0,
      clashes: [],
      labels: { count: 0, duplicates: [], prefix: false },
      packages: [],
      bibliographies: [],
      unresolved: [],
      mainEdits: [],
      lines: [],
    };
  }
  const world: PaperWorld = {
    main: input.paper.main,
    texts: new Map(input.paper.files.map((file) => [file.path, file.content])),
    project: {
      files: [...input.paper.files.map((file) => file.path), ...input.paper.assets],
      mainDoc: input.paper.main,
    },
    searchPaths: latexSearchPaths(input.paper.files.map((file) => ({ path: file.path, text: file.content }))),
    base: directoryOf(input.paper.main),
  };
  const reached = reach(world, bounds);
  const targets = copyTargets([...reached.body, ...reached.assets], world.base);
  const preambles = [
    ...reached.preamble.map((path) => ({ path, content: world.texts.get(path) ?? "" })),
    { path: input.paper.main, content: paperMain.slice(0, bounds.begin) },
  ];
  const { text: kept, abstract } = chapterBody(paperMain, paperMasked, bounds);
  const named = paperTitle(paperMasked, bounds);
  const heading =
    named === null && !abstract
      ? leadingHeading(
          kept,
          reached.body.map((path) => world.texts.get(path) ?? ""),
          preambles.map((file) => file.content),
        )
      : null;
  const title = named ?? heading?.title ?? escapeLatexText(collapse(input.paper.name));
  const bodies = [
    {
      path: `${root}/chapter.tex`,
      source: input.paper.main,
      content: heading ? `${kept}\n` : `\\chapter{${title}}\n\n${kept}\n`,
    },
    ...reached.body.map((path) => ({
      path: `${root}/${targets.get(path)}`,
      source: path,
      content: world.texts.get(path) ?? "",
    })),
  ];
  const resolved = settledDefinitions(
    reachable(scanSources(preambles), bodies.map((file) => file.content).join("\n")),
    input.thesis.files.flatMap((file) => scanDefinitions(file.content, file.path).definitions),
    camelSuffix(slug),
    input.clashes,
  );
  const copiedLabels = new Set(bodies.flatMap((file) => literalLabels(file.content)));
  const thesisLabels = new Set(input.thesis.files.flatMap((file) => literalLabels(file.content)));
  const duplicates = [...copiedLabels].filter((label) => thesisLabels.has(label));
  const prefix = input.prefixLabels ?? duplicates.length > 0;
  const rewrite: Rewrite = {
    world,
    targets,
    latexRoot,
    renames: resolved.renames,
    labels: prefix ? copiedLabels : null,
    slug,
    shift: heading?.shift ?? 0,
  };
  const files: ChapterWrite[] = bodies.map((file) => ({
    path: file.path,
    content: transform(file.content, file.source, rewrite, true),
    from: file.source,
  }));
  const origin = runOrder(world, bounds);
  const runsAt = (entry: Placed) => [...(origin.get(entry.source) ?? []), entry.at];
  const placed: Placed[] = resolved.copied
    .flatMap((entry) => [entry, ...entry.values])
    .sort((left, right) => {
      const [a, b] = [runsAt(left), runsAt(right)];
      const step = a.findIndex((value, index) => value !== b[index]);
      return step < 0 ? a.length - b.length : a[step] - (b[step] ?? Number.NEGATIVE_INFINITY);
    });
  const texts = placed.map((entry) => transform(entry.text, entry.source, rewrite, false));
  const internal = texts.map((entry) => INTERNAL.test(entry));
  const macros = texts
    .map((entry, index) => {
      const open = internal[index] && !internal[index - 1] ? `${AT_LETTER}\n` : "";
      const close = internal[index] && !internal[index + 1] ? `\n${AT_OTHER}` : "";
      return `${open}${entry}${close}`;
    })
    .join("\n");
  if (macros) files.splice(1, 0, { path: `${root}/macros.tex`, content: `${macros}\n`, from: null });
  const packages = missingPackages(
    preambles.map((file) => file.content),
    input.thesis.files,
    reached.packages,
    targets,
    latexRoot,
    files.map((file) => file.content).join("\n"),
  );
  const wired = wiring(thesisMain, latexRoot, [
    ...packages.added.map((name) => String.raw`\usepackage{${name}}`),
    ...(macros ? [String.raw`\input{${latexRoot}/macros}`] : []),
  ]);
  return {
    root,
    blockers,
    title,
    files,
    assets: reached.assets.map((path) => ({ from: path, to: `${root}/${targets.get(path)}` })),
    definitions: resolved.copied.length,
    clashes: resolved.clashes,
    labels: { count: copiedLabels.size, duplicates, prefix },
    packages: packages.manual,
    bibliographies: reached.bibliographies.map((path) => `${root}/${targets.get(path)}`),
    unresolved: reached.unresolved,
    mainEdits: wired.edits,
    lines: wired.lines,
  };
}
