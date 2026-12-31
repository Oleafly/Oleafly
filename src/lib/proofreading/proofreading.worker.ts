import "@/lib/polyfills";
import { trimToWordCharacters, withoutSoftHyphens } from "./word-edges";
import type {
  LocalLinter,
  Lint,
  Span,
  Suggestion,
} from "harper.js";
import type { Hunspell } from "hunspell-asm";
import {
  PROOFREADING_LIMITS,
  PROOFREADING_PROTOCOL_VERSION,
  createGrammarSuppressionKeyer,
  guardProofreadingDiagnostics,
  isProofreadingSurface,
  type ProofreadingDialect,
  type ProofreadingDiagnostic,
  type ProofreadingCancelRequest,
  type ProofreadingDictionaryDelivery,
  type ProofreadingDictionaryRequest,
  type ProofreadingError,
  type ProofreadingIdentity,
  type ProofreadingRequest,
  type ProofreadingResult,
  type ProofreadingSuggestRequest,
  type ProofreadingSuggestResult,
  type ProofreadingSuggestion,
  type ProofreadingWorkerRequest,
  type ProofreadingWorkerResponse,
  EMAIL_ADDRESS_PATTERN,
  mapSpellingWords,
  restoreApostrophes,
  spellingLookupForms,
  spellingWordSpans,
  type SpellingWord,
  PROSE_PLACEHOLDER,
  REPEATED_WORDS_MESSAGE,
  REPEATED_WORDS_RULE,
  findRepeatedWords,
  intersectsMaskedRegion,
  isRepeatedWord,
  maskLatexForProseRegions,
  maskTypstForProseRegions,
  latexSpellingProse,
  type LatexLanguageChange,
  type MaskSpan,
  markdownSpellcheckRanges,
  markdownToProse,
  typstSpellcheckRanges,
} from "@oleafly/editor/prose";
import {
  BUILTIN_PROOFREADING_WORDS,
  isSessionIgnoredWord,
} from "./ignored";
import { harperDialectFor } from "./dialects";
import { latexDictionaryLocale } from "./latex-language";
import {
  DictionaryLoadError,
  isBundledDictionaryLocale,
  loadHunspellDictionary,
  normalizeDictionaryLocaleId,
  type DictionaryPayload,
} from "./hunspell";
import {
  buildLintConfig,
  isLintRuleName,
  lintConfigFingerprint,
} from "./lint-profile";

interface WorkerScope {
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<unknown>) => void,
  ): void;
  postMessage(
    message: ProofreadingWorkerResponse | ProofreadingSuggestResult | ProofreadingDictionaryRequest,
  ): void;
  close(): void;
  location: Location;
}

interface CachedResult {
  key: string;
  text: string;
  ignored: string;
  diagnostics: ProofreadingDiagnostic[];
  characters: number;
}

const workerScope = self as unknown as WorkerScope;
const MAX_CACHE_ENTRIES = 8;
const MAX_CACHE_CHARACTERS = 600_000;
const cache = new Map<string, CachedResult>();
let cachedCharacters = 0;
let grammarPromise: Promise<LocalLinter> | null = null;
let grammarDictionaryKey: string | null = null;
let grammarDialect: ProofreadingDialect | null = null;
let grammarDialectValues: typeof import("harper.js").Dialect | null = null;
let grammarRuleNames: ReadonlySet<string> | null = null;
let grammarLintConfigKey: string | null = null;
const MAX_SPELLCHECKERS = 2;
const SUGGESTION_BUDGET_MS = 1_500;
const MAX_CACHED_SUGGESTIONS = 4_000;
const CANCELLATION_CHECK_MS = 50;
const spellcheckers = new Map<string, Promise<Hunspell>>();
const suggestionCache = new Map<string, ProofreadingSuggestion[]>();
const deliveredDictionaries = new Map<string, DictionaryPayload>();
const queuedRequests = new Map<string, ProofreadingRequest>();
let running = false;
let disposed = false;
const latestGeneration = new Map<string, number>();

function lane(identity: ProofreadingIdentity): string {
  return `${identity.surface}\0${identity.projectId ?? ""}\0${identity.path}`;
}

function normalizeWord(word: string): string {
  return withoutSoftHyphens(word.normalize("NFKC"))
    .trim()
    .toLocaleLowerCase("en-US");
}

function isIgnoredToken(word: string, ignored: ReadonlySet<string>): boolean {
  const normalized = normalizeWord(
    trimToWordCharacters(withoutSoftHyphens(word.normalize("NFKC"))),
  );
  if (!normalized) return true;
  return ignored.has(normalized) || isSessionIgnoredWord(word);
}

function identityIsLatest(identity: ProofreadingIdentity): boolean {
  return (
    latestGeneration.get(lane(identity)) === identity.requestGeneration
  );
}

class ProofreadingCancelledError extends Error {
  constructor() {
    super("Proofreading was cancelled.");
    this.name = "ProofreadingCancelledError";
  }
}

function yieldToMessages(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function cancelLanes(surface: unknown, path: unknown) {
  if (!isProofreadingSurface(surface)) return;
  if (path !== undefined && typeof path !== "string") return;
  const matches = (requestLane: string) => {
    const [laneSurface, , lanePath] = requestLane.split("\0");
    return laneSurface === surface && (path === undefined || lanePath === path);
  };
  for (const requestLane of Array.from(queuedRequests.keys())) {
    if (matches(requestLane)) queuedRequests.delete(requestLane);
  }
  for (const requestLane of Array.from(latestGeneration.keys())) {
    if (matches(requestLane)) latestGeneration.delete(requestLane);
  }
}

function errorResponse(
  request: ProofreadingRequest,
  code: ProofreadingError["error"]["code"],
  message: string,
  retryable: boolean,
): ProofreadingError {
  const safeMessage =
    message.length > 1_024
      ? `${message.slice(0, 1_023)}…`
      : message;
  return {
    protocolVersion: PROOFREADING_PROTOCOL_VERSION,
    type: "error",
    requestId: request.requestId,
    identity: request.identity,
    error: { code, message: safeMessage, retryable },
  };
}

function resultResponse(
  request: ProofreadingRequest,
  status: ProofreadingResult["status"],
  diagnostics: ProofreadingDiagnostic[],
  options: {
    message?: string;
    activeDictionaryLocale?: string;
    missingDictionaryLocales?: string[];
    truncated?: boolean;
  } = {},
): ProofreadingResult {
  const message =
    options.message && options.message.length > 2_048
      ? `${options.message.slice(0, 2_047)}…`
      : options.message;
  return {
    protocolVersion: PROOFREADING_PROTOCOL_VERSION,
    type: "result",
    requestId: request.requestId,
    identity: request.identity,
    status,
    diagnostics,
    ...options,
    ...(message ? { message } : {}),
  };
}

function validRuleList(value: unknown): boolean {
  if (value === undefined) return true;
  return (
    Array.isArray(value) &&
    value.length <= PROOFREADING_LIMITS.disabledRules &&
    value.every(isLintRuleName)
  );
}

function validateRequest(request: ProofreadingRequest): string | null {
  if (
    request.protocolVersion !== PROOFREADING_PROTOCOL_VERSION ||
    request.type !== "proofread" ||
    !Number.isSafeInteger(request.requestId) ||
    request.requestId <= 0
  ) {
    return "Malformed proofreading request.";
  }
  const { identity } = request;
  if (
    (typeof identity.projectId !== "string" &&
      identity.projectId !== null) ||
    (typeof identity.projectId === "string" &&
      identity.projectId.length > 256) ||
    typeof identity.path !== "string" ||
    identity.path.length > 2_048 ||
    !Number.isSafeInteger(identity.revision) ||
    identity.revision < 0 ||
    !Number.isSafeInteger(identity.requestGeneration) ||
    identity.requestGeneration <= 0 ||
    !isProofreadingSurface(identity.surface)
  ) {
    return "Malformed proofreading identity.";
  }
  if (
    !["latex", "markdown", "plaintext", "typst"].includes(
      request.format,
    ) ||
    !["grammar", "spelling", "combined"].includes(request.mode) ||
    typeof request.text !== "string" ||
    !Array.isArray(request.ignoredWords) ||
    request.ignoredWords.length > PROOFREADING_LIMITS.ignoredWords ||
    request.ignoredWords.some(
      (word) =>
        typeof word !== "string" ||
        word.length > PROOFREADING_LIMITS.wordCharacters,
    ) ||
    (request.suppressions !== undefined &&
      (!Array.isArray(request.suppressions) ||
        request.suppressions.length > PROOFREADING_LIMITS.suppressions ||
        request.suppressions.some(
          (key) =>
            typeof key !== "string" ||
            key.length > PROOFREADING_LIMITS.suppressionCharacters,
        ))) ||
    typeof request.preferences !== "object" ||
    request.preferences === null ||
    !validRuleList(request.preferences.disabledRules) ||
    !validRuleList(request.preferences.enabledRules) ||
    typeof request.preferences.showRegionalism !== "boolean" ||
    typeof request.preferences.showWordChoice !== "boolean" ||
    (request.preferences.dictionaryLocale !== undefined &&
      (typeof request.preferences.dictionaryLocale !== "string" ||
        !/^[A-Za-z]{2,3}(?:[_-][A-Za-z]{2,4})?$/u.test(
          request.preferences.dictionaryLocale,
        ))) ||
    ![
      "american",
      "british",
      "australian",
      "canadian",
      "indian",
    ].includes(request.preferences.dialect)
  ) {
    return "Malformed proofreading input.";
  }
  return null;
}

function compactMasked(masked: string): { prose: string; map: number[] } {
  let prose = "";
  const map: number[] = [];
  let pendingSpaceAt = -1;
  for (let index = 0; index < masked.length; index++) {
    const character = masked[index];
    if (/\s/u.test(character)) {
      if (prose.length > 0) pendingSpaceAt = index;
      continue;
    }
    if (pendingSpaceAt >= 0) {
      if (!/[.,:;!?)}\]'’]/u.test(character)) {
        prose += " ";
        map.push(pendingSpaceAt);
      }
      pendingSpaceAt = -1;
    }
    prose += character;
    map.push(index);
  }
  return { prose, map };
}

function plaintextToProse(text: string): {
  prose: string;
  map: number[];
} {
  const characters = text.split("");
  const patterns = [
    /(?:https?:\/\/|www\.)[^\s<>()]+/giu,
    EMAIL_ADDRESS_PATTERN,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      for (
        let index = match.index;
        index < match.index + match[0].length;
        index++
      ) {
        if (characters[index] !== "\n") characters[index] = " ";
      }
    }
  }
  return compactMasked(characters.join(""));
}

interface GrammarInput {
  prose: string;
  map: number[] | null;
  language: "plaintext";
  masked: readonly MaskSpan[];
}

const NO_MASKED_REGIONS: readonly MaskSpan[] = [];

function grammarInput(request: ProofreadingRequest): GrammarInput {
  if (request.format === "latex" || request.format === "typst") {
    const { prose, masked } =
      request.format === "latex"
        ? maskLatexForProseRegions(request.text)
        : maskTypstForProseRegions(request.text);
    return {
      prose: request.format === "latex" ? primaryLanguageProse(request, prose) : prose,
      map: null,
      language: "plaintext",
      masked,
    };
  }
  if (request.format === "markdown") {
    return {
      ...markdownToProse(request.text),
      language: "plaintext",
      masked: NO_MASKED_REGIONS,
    };
  }
  return {
    ...plaintextToProse(request.text),
    language: "plaintext",
    masked: NO_MASKED_REGIONS,
  };
}

const proseWordsByRequest = new WeakMap<
  ProofreadingRequest,
  SpellingWord[]
>();

const languageChanges = new WeakMap<ProofreadingRequest, LatexLanguageChange[]>();

function changesFor(request: ProofreadingRequest): LatexLanguageChange[] {
  if (request.format !== "latex") return [];
  proseWords(request);
  return languageChanges.get(request) ?? [];
}

// Grammar engines receive only the base language, with source offsets intact.
function primaryLanguageProse(request: ProofreadingRequest, prose: string): string {
  const changes = changesFor(request);
  if (!changes.length) return prose;
  const primary = activeDictionaryLocaleFor(request);
  const out = prose.split("");
  for (const [index, { from, language }] of changes.entries()) {
    if (language === null || latexDictionaryLocale(language, primary) === primary) continue;
    const to = changes[index + 1]?.from ?? out.length;
    for (let i = from; i < to; i++) if (out[i] !== "\n") out[i] = " ";
  }
  return out.join("");
}

function proseWords(request: ProofreadingRequest): SpellingWord[] {
  const known = proseWordsByRequest.get(request);
  if (known) return known;
  const words = findProseWords(request);
  proseWordsByRequest.set(request, words);
  return words;
}

function findProseWords(request: ProofreadingRequest): SpellingWord[] {
  if (request.format === "latex") {
    const { words, changes } = latexSpellingProse(request.text);
    languageChanges.set(request, changes);
    return words;
  }
  if (request.format === "markdown") {
    return markdownSpellcheckRanges(request.text);
  }
  if (request.format === "typst") {
    return typstSpellcheckRanges(request.text);
  }
  const { prose, map } = plaintextToProse(request.text);
  return mapSpellingWords(spellingWordSpans(prose), map, request.text);
}

async function getGrammarLinter(): Promise<LocalLinter> {
  if (!grammarPromise) {
    grammarPromise = (async () => {
      const [{ Dialect, LocalLinter }, { binary }] = await Promise.all([
        import("harper.js"),
        import("harper.js/binary"),
      ]);
      grammarDialectValues = Dialect;
      const linter: LocalLinter = new LocalLinter({ binary });
      await linter.setup();
      try {
        grammarRuleNames = new Set(
          Object.keys(await linter.getDefaultLintConfig()),
        );
      } catch {
        grammarRuleNames = null;
      }
      await linter.setDialect(Dialect.American);
      grammarDialect = "american";
      return linter;
    })();
    grammarPromise.catch(() => {
      grammarPromise = null;
      grammarDictionaryKey = null;
      grammarDialect = null;
      grammarDialectValues = null;
      grammarRuleNames = null;
      grammarLintConfigKey = null;
    });
  }
  return grammarPromise;
}

const grammarFailuresLogged = new Set<string>();

function discardGrammarLinter(error: unknown) {
  const dead = grammarPromise;
  grammarPromise = null;
  grammarDictionaryKey = null;
  grammarDialect = null;
  grammarDialectValues = null;
  grammarRuleNames = null;
  grammarLintConfigKey = null;
  dead
    ?.then((linter) => {
      try {
        linter.dispose?.();
      } catch {}
    })
    .catch(() => {});
  const detail = error instanceof Error ? error.message : String(error);
  if (grammarFailuresLogged.has(detail)) return;
  grammarFailuresLogged.add(detail);
  console.warn(
    "Proofreading: the grammar engine failed and will be rebuilt on the next check.",
    detail,
  );
}

async function syncGrammarDialect(
  linter: LocalLinter,
  dialect: ProofreadingDialect,
) {
  if (dialect === grammarDialect) return;
  if (!grammarDialectValues) {
    throw new Error("Harper dialects are unavailable.");
  }
  await linter.setDialect(
    harperDialectFor(grammarDialectValues, dialect),
  );
  grammarDialect = dialect;
  // Be conservative if Harper rebuilds its lexicon while changing dialect.
  grammarDictionaryKey = null;
  grammarLintConfigKey = null;
}

async function syncGrammarLintConfig(
  linter: LocalLinter,
  preferences: ProofreadingRequest["preferences"],
) {
  const config = buildLintConfig(
    [...(preferences.disabledRules ?? []), REPEATED_WORDS_RULE],
    preferences.enabledRules ?? [],
    grammarRuleNames ? [...grammarRuleNames] : undefined,
  );
  const key = lintConfigFingerprint(config);
  if (key === grammarLintConfigKey) return;
  await linter.setLintConfig(config);
  grammarLintConfigKey = key;
}

async function syncGrammarDictionary(
  linter: LocalLinter,
  ignored: ReadonlySet<string>,
) {
  const words = [
    ...new Set([
      PROSE_PLACEHOLDER,
      ...BUILTIN_PROOFREADING_WORDS,
      ...ignored,
    ]),
  ]
    .filter((word) => /^[\p{L}'’-]+$/u.test(word))
    .sort((a, b) => Number(a > b) - Number(a < b));
  const key = words.join("\0");
  if (key === grammarDictionaryKey) return;
  try {
    await linter.clearWords();
    await linter.importWords(words);
    grammarDictionaryKey = key;
  } catch {
    // Exact diagnostic filtering remains authoritative if Harper cannot
    // import its optional inflection-aware dictionary.
    grammarDictionaryKey = null;
  }
}

function evictSpellcheckers() {
  while (spellcheckers.size > MAX_SPELLCHECKERS) {
    const oldest = spellcheckers.keys().next();
    if (oldest.done) return;
    const evicted = spellcheckers.get(oldest.value);
    spellcheckers.delete(oldest.value);
    forgetSuggestions(oldest.value);
    void evicted
      ?.then((spellchecker) => spellchecker.dispose())
      .catch(() => undefined);
  }
}

function forgetSuggestions(locale: string) {
  const prefix = `${locale}\0`;
  for (const key of suggestionCache.keys()) {
    if (key.startsWith(prefix)) suggestionCache.delete(key);
  }
}

function rememberDeliveredDictionary(
  locale: string,
  payload: DictionaryPayload,
) {
  const safeLocale = normalizeDictionaryLocaleId(locale);
  deliveredDictionaries.delete(safeLocale);
  deliveredDictionaries.set(safeLocale, payload);
  forgetSuggestions(safeLocale);
  const stale = spellcheckers.get(safeLocale);
  if (stale) {
    spellcheckers.delete(safeLocale);
    void stale.then((spellchecker) => spellchecker.dispose()).catch(
      () => undefined,
    );
  }
  while (deliveredDictionaries.size > MAX_SPELLCHECKERS) {
    const oldest = deliveredDictionaries.keys().next();
    if (oldest.done) return;
    deliveredDictionaries.delete(oldest.value);
  }
}

async function getSpellchecker(locale = "en_US"): Promise<Hunspell> {
  return spellcheckerFor(normalizeDictionaryLocaleId(locale));
}

function spellcheckerFor(safeLocale: string): Promise<Hunspell> {
  const cached = spellcheckers.get(safeLocale);
  if (cached) {
    spellcheckers.delete(safeLocale);
    spellcheckers.set(safeLocale, cached);
    return cached;
  }
  const loading = loadHunspellDictionary(safeLocale, {
    payload: deliveredDictionaries.get(safeLocale),
  });
  spellcheckers.set(safeLocale, loading);
  evictSpellcheckers();
  loading.catch(() => {
    if (spellcheckers.get(safeLocale) === loading) {
      spellcheckers.delete(safeLocale);
    }
  });
  return loading;
}

function characterLimitFor(mode: ProofreadingRequest["mode"]): number {
  if (mode === "spelling") return PROOFREADING_LIMITS.spellingCharacters;
  if (mode === "grammar") return PROOFREADING_LIMITS.grammarCharacters;
  return Math.min(
    PROOFREADING_LIMITS.grammarCharacters,
    PROOFREADING_LIMITS.spellingCharacters,
  );
}

function mapSuggestionKind(value: number): 0 | 1 | 2 {
  if (value === 1) return 1;
  if (value === 2) return 2;
  return 0;
}

function freeHarperObjects(
  lint: Lint,
  span: Span | null,
  suggestions: Suggestion[],
) {
  for (const suggestion of suggestions) {
    try {
      suggestion.free();
    } catch {
      // The WASM object may already have been released.
    }
  }
  try {
    span?.free();
  } catch {
    // The WASM object may already have been released.
  }
  try {
    lint.free();
  } catch {
    // The WASM object may already have been released.
  }
}

async function organizedGrammarLints(
  linter: LocalLinter,
  input: GrammarInput,
): Promise<{ rule: string | null; lint: Lint }[]> {
  const options = { language: input.language } as const;
  if (typeof linter.organizedLints === "function") {
    const organized = await linter.organizedLints(input.prose, options);
    const rows: { rule: string | null; lint: Lint }[] = [];
    for (const [rule, lints] of Object.entries(organized)) {
      for (const lint of lints) rows.push({ rule, lint });
    }
    return rows;
  }
  const lints = await linter.lint(input.prose, options);
  return lints.map((lint) => ({ rule: null, lint }));
}

type GrammarLintContext = {
  readonly request: ProofreadingRequest;
  readonly prose: string;
  readonly map: number[] | null;
  readonly masked: readonly MaskSpan[];
  readonly ignored: ReadonlySet<string>;
  readonly suppressed: ReadonlySet<string>;
  readonly suppressionKey: ReturnType<typeof createGrammarSuppressionKeyer>;
  readonly checksRepeats: boolean;
};

type GrammarLintOutcome =
  | { kind: "diagnostic"; diagnostic: ProofreadingDiagnostic }
  | { kind: "skip" }
  | { kind: "malformed" };

function lintRange(
  span: Span,
  prose: string,
  map: number[] | null,
  textLength: number,
): { from: number; to: number } | null {
  const proseFrom = Math.max(0, Math.min(span.start, prose.length));
  const proseTo = Math.max(proseFrom + 1, Math.min(span.end, prose.length));
  let from: number;
  let to: number;
  if (map) {
    if (proseFrom >= map.length) return null;
    from = map[proseFrom];
    to = (map[Math.min(proseTo, map.length) - 1] ?? from) + 1;
  } else {
    from = proseFrom;
    to = proseTo;
  }
  if (to <= from || to > textLength) return null;
  return { from, to };
}

function lintKindFiltered(
  kind: string,
  request: ProofreadingRequest,
): boolean {
  // Harper classifies dialect mismatches such as colour/color as
  // "Spelling". Preserve those findings in Harper-only mode so the
  // selected English dialect and Regionalism setting have an observable
  // effect. In combined mode Hunspell remains the spelling authority,
  // avoiding duplicate findings and respecting its selected locale.
  if (
    kind === "Spelling" &&
    (request.mode !== "grammar" || !request.preferences.showRegionalism)
  ) {
    return true;
  }
  if (!request.preferences.showRegionalism && /regional/iu.test(kind)) {
    return true;
  }
  if (!request.preferences.showWordChoice && /word.?choice/iu.test(kind)) {
    return true;
  }
  return false;
}

function mappedSuggestionList(
  suggestions: readonly Suggestion[],
): ProofreadingSuggestion[] {
  const mapped: ProofreadingSuggestion[] = [];
  for (const suggestion of suggestions.slice(0, 8)) {
    const suggestionKind = mapSuggestionKind(suggestion.kind());
    const text = suggestion.get_replacement_text();
    if (!text && suggestionKind !== 1) continue;
    mapped.push({ text, kind: suggestionKind });
  }
  return mapped;
}

function grammarLintOutcome(
  row: { rule: string | null; lint: Lint },
  context: GrammarLintContext,
): GrammarLintOutcome {
  const { lint, rule } = row;
  let span: Span | null = null;
  let suggestions: Suggestion[] = [];
  try {
    span = lint.span();
    const range = lintRange(
      span,
      context.prose,
      context.map,
      context.request.text.length,
    );
    if (!range) return { kind: "malformed" };
    if (
      context.checksRepeats &&
      isRepeatedWord(context.prose.slice(span.start, span.end))
    ) {
      return { kind: "skip" };
    }
    const { from, to } = range;
    if (
      context.masked.length > 0 &&
      intersectsMaskedRegion(context.masked, from, to)
    ) {
      return { kind: "skip" };
    }
    if (
      context.suppressed.size > 0 &&
      context.suppressed.has(context.suppressionKey(rule, from))
    ) {
      return { kind: "skip" };
    }
    const kind = lint.lint_kind();
    if (lintKindFiltered(kind, context.request)) return { kind: "skip" };
    const word = context.request.text.slice(from, to);
    if (isIgnoredToken(word, context.ignored)) return { kind: "skip" };
    suggestions = lint.suggestions();
    const mappedSuggestions = mappedSuggestionList(suggestions);
    return {
      kind: "diagnostic",
      diagnostic: {
        from,
        to,
        message: lint.message(),
        kind,
        source: "harper",
        word,
        suggestions: mappedSuggestions,
        rule,
      },
    };
  } catch {
    return { kind: "malformed" };
  } finally {
    freeHarperObjects(lint, span, suggestions);
  }
}

function repeatedWordDiagnostics({
  request,
  suppressed,
  suppressionKey,
  checksRepeats,
}: GrammarLintContext): ProofreadingDiagnostic[] {
  if (!checksRepeats) return [];
  const diagnostics: ProofreadingDiagnostic[] = [];
  for (const { from, to, word } of findRepeatedWords(
    request.text,
    proseWords(request),
    request.format,
  )) {
    if (
      suppressed.size > 0 &&
      suppressed.has(suppressionKey(REPEATED_WORDS_RULE, from))
    ) {
      continue;
    }
    diagnostics.push({
      from,
      to,
      message: REPEATED_WORDS_MESSAGE,
      kind: "Repetition",
      source: "harper",
      word: request.text.slice(from, to),
      suggestions: [{ text: word, kind: 0 }],
      rule: REPEATED_WORDS_RULE,
    });
  }
  return diagnostics;
}

async function grammarDiagnostics(
  request: ProofreadingRequest,
  ignored: ReadonlySet<string>,
  suppressed: ReadonlySet<string>,
): Promise<{
  diagnostics: ProofreadingDiagnostic[];
  malformedLintCount: number;
}> {
  const input = grammarInput(request);
  const { prose, map } = input;
  if (!prose) return { diagnostics: [], malformedLintCount: 0 };
  let rows: { rule: string | null; lint: Lint }[];
  try {
    const linter = await getGrammarLinter();
    await syncGrammarDialect(linter, request.preferences.dialect);
    await syncGrammarLintConfig(linter, request.preferences);
    await syncGrammarDictionary(linter, ignored);
    rows = await organizedGrammarLints(linter, input);
  } catch (error) {
    discardGrammarLinter(error);
    throw error;
  }
  const context: GrammarLintContext = {
    request,
    prose,
    map,
    masked: input.masked,
    ignored,
    suppressed,
    suppressionKey: createGrammarSuppressionKeyer(request.text),
    checksRepeats:
      !request.preferences.disabledRules?.includes(REPEATED_WORDS_RULE),
  };
  const diagnostics = repeatedWordDiagnostics(context);
  let malformedLintCount = 0;
  for (const row of rows) {
    const outcome = grammarLintOutcome(row, context);
    if (outcome.kind === "malformed") malformedLintCount += 1;
    else if (outcome.kind === "diagnostic") diagnostics.push(outcome.diagnostic);
  }
  diagnostics.sort(
    (left, right) => left.from - right.from || left.to - right.to,
  );
  return { diagnostics, malformedLintCount };
}

function spelledCorrectly(spellchecker: Hunspell, word: string): boolean {
  return spellingLookupForms(word).some((form) => spellchecker.spell(form));
}

function computeSuggestions(
  spellchecker: Hunspell,
  word: string,
): ProofreadingSuggestion[] {
  const seen = new Set<string>();
  const output: ProofreadingSuggestion[] = [];
  for (const form of spellingLookupForms(word).reverse()) {
    for (const text of spellchecker.suggest(form)) {
      const restored = restoreApostrophes(word, text);
      if (!restored || seen.has(restored)) continue;
      seen.add(restored);
      output.push({ text: restored, kind: 0 });
      if (output.length === 8) return output;
    }
    if (output.length > 0) return output;
  }
  return output;
}

function cachedSuggestions(
  locale: string,
  word: string,
): ProofreadingSuggestion[] | undefined {
  const key = `${locale}\0${word}`;
  const cached = suggestionCache.get(key);
  if (!cached) return undefined;
  suggestionCache.delete(key);
  suggestionCache.set(key, cached);
  return cached;
}

function rememberSuggestions(
  locale: string,
  word: string,
  suggestions: ProofreadingSuggestion[],
) {
  suggestionCache.set(`${locale}\0${word}`, suggestions);
  while (suggestionCache.size > MAX_CACHED_SUGGESTIONS) {
    const oldest = suggestionCache.keys().next();
    if (oldest.done) return;
    suggestionCache.delete(oldest.value);
  }
}

function suggestionsFor(
  spellchecker: Hunspell,
  locale: string,
  word: string,
): ProofreadingSuggestion[] {
  const cached = cachedSuggestions(locale, word);
  if (cached) return cached;
  const suggestions = computeSuggestions(spellchecker, word);
  rememberSuggestions(locale, word, suggestions);
  return suggestions;
}

function spellableToken(word: string, ignored: ReadonlySet<string>): boolean {
  return (
    word.length >= 2 &&
    word.length <= PROOFREADING_LIMITS.wordCharacters &&
    !isIgnoredToken(word, ignored)
  );
}

interface SpellingSession {
  loaded: Promise<Hunspell>;
  spellchecker: Hunspell;
  correctness: Map<string, boolean>;
}

function sessionSpelledCorrectly(
  session: SpellingSession,
  word: string,
): boolean {
  let correct = session.correctness.get(word);
  if (correct === undefined) {
    correct = spelledCorrectly(session.spellchecker, word);
    session.correctness.set(word, correct);
  }
  return correct;
}

function misspelledRange(
  range: SpellingWord,
  ignored: ReadonlySet<string>,
  session: SpellingSession,
): boolean {
  if (!spellableToken(range.word, ignored)) return false;
  if (
    range.compound &&
    range.compound.word.length <= PROOFREADING_LIMITS.wordCharacters &&
    sessionSpelledCorrectly(session, range.compound.word)
  ) {
    return false;
  }
  return !sessionSpelledCorrectly(session, range.word);
}

function supersededByDifferentAnalysis(
  request: ProofreadingRequest,
  key: string,
): boolean {
  if (identityIsLatest(request.identity)) return false;
  const newest = queuedRequests.get(lane(request.identity));
  return (
    !newest ||
    validateRequest(newest) !== null ||
    analysisKeys(newest).key !== key
  );
}

function throwIfSuperseded(request: ProofreadingRequest, key: string): void {
  if (supersededByDifferentAnalysis(request, key)) {
    throw new ProofreadingCancelledError();
  }
}

function suggestionsWithinBudget(
  session: SpellingSession,
  locale: string,
  word: string,
  deadline: number,
): ProofreadingSuggestion[] | undefined {
  const suggestions = cachedSuggestions(locale, word);
  if (!suggestions && performance.now() < deadline) {
    return suggestionsFor(session.spellchecker, locale, word);
  }
  return suggestions;
}

function spellingDiagnostic(
  range: SpellingWord,
  suggestions: ProofreadingSuggestion[] | undefined,
): ProofreadingDiagnostic {
  return {
    from: range.from,
    to: range.to,
    message: `Possible misspelling: “${range.word}”`,
    kind: "Spelling",
    source: "hunspell",
    word: range.word,
    suggestions: suggestions ?? [],
    ...(suggestions ? {} : { suggestionsDeferred: true }),
    rule: null,
  };
}

// The queue processes one document at a time. Ask for each extra pack only
// when needed so even a multilingual book fits the two-checker cache.
let waitingForPack: { locale: string; finish: () => void } | null = null;

function requestLocalPack(requestId: number, locale: string): Promise<void> {
  return new Promise((finish) => {
    waitingForPack = { locale, finish };
    workerScope.postMessage({
      protocolVersion: PROOFREADING_PROTOCOL_VERSION,
      type: "dictionary-needed",
      requestId,
      locale,
    });
  });
}

function wordsByDictionary(request: ProofreadingRequest): Map<string, SpellingWord[]> {
  const primary = activeDictionaryLocaleFor(request);
  const words = proseWords(request);
  const changes = changesFor(request);
  if (!changes.length) return new Map([[primary, words]]);
  const groups = new Map<string, SpellingWord[]>([[primary, []]]);
  let index = 0;
  let locale: string | null = primary;
  for (const word of words) {
    while (index < changes.length && changes[index].from <= word.from) {
      const { language } = changes[index++];
      locale = language === null ? primary : latexDictionaryLocale(language, primary);
    }
    if (!locale) continue;
    const group = groups.get(locale);
    if (group) group.push(word);
    else groups.set(locale, [word]);
  }
  if (!groups.get(primary)?.length && groups.size > 1) groups.delete(primary);
  return groups;
}

async function spellingDiagnostics(request: ProofreadingRequest, keys: AnalyzeKeys) {
  const groups = wordsByDictionary(request);
  const primary = activeDictionaryLocaleFor(request);
  const missing: string[] = [];
  const diagnostics: ProofreadingDiagnostic[] = [];
  let deadline: number | undefined;
  for (const [locale, words] of groups) {
    if (locale !== primary && !isBundledDictionaryLocale(locale) &&
      !deliveredDictionaries.has(locale) && !spellcheckers.has(locale)) {
      await requestLocalPack(request.requestId, locale);
      throwIfSuperseded(request, keys.key);
    }
    const loaded = spellcheckerFor(locale);
    let spellchecker: Hunspell;
    try {
      spellchecker = await loaded;
    } catch (error) {
      if (groups.size === 1 && locale === primary) throw error;
      missing.push(locale);
      continue;
    }
    deadline ??= performance.now() + SUGGESTION_BUDGET_MS;
    const session = { loaded, spellchecker, correctness: new Map<string, boolean>() };
    await checkWords(request, keys, session, locale, words, deadline, diagnostics);
  }
  if (groups.size > 1) diagnostics.sort((left, right) => left.from - right.from);
  return { diagnostics, missing };
}

async function checkWords(
  request: ProofreadingRequest,
  keys: AnalyzeKeys,
  session: SpellingSession,
  locale: string,
  words: SpellingWord[],
  deadline: number,
  diagnostics: ProofreadingDiagnostic[],
): Promise<void> {
  const { ignored } = keys;
  let nextCancellationCheck = performance.now() + CANCELLATION_CHECK_MS;
  for (const range of words) {
    if (performance.now() >= nextCancellationCheck) {
      await yieldToMessages();
      throwIfSuperseded(request, keys.key);
      if (spellcheckers.get(locale) !== session.loaded) {
        session.loaded = spellcheckerFor(locale);
        session.spellchecker = await session.loaded;
        session.correctness.clear();
      }
      nextCancellationCheck = performance.now() + CANCELLATION_CHECK_MS;
    }
    if (!misspelledRange(range, ignored, session)) continue;
    const suggestions = suggestionsWithinBudget(
      session,
      locale,
      range.word,
      deadline,
    );
    const diagnostic = spellingDiagnostic(range, suggestions);
    if (locale !== activeDictionaryLocaleFor(request)) diagnostic.dictionaryLocale = locale;
    diagnostics.push(diagnostic);
  }
}

function validSuggestRequest(request: ProofreadingSuggestRequest): boolean {
  return (
    Number.isSafeInteger(request.requestId) &&
    request.requestId > 0 &&
    typeof request.locale === "string" &&
    /^[A-Za-z]{2,3}(?:[_-][A-Za-z]{2,4})?$/u.test(request.locale) &&
    typeof request.word === "string" &&
    request.word.length > 0 &&
    request.word.length <= PROOFREADING_LIMITS.wordCharacters
  );
}

async function answerSuggestRequest(request: ProofreadingSuggestRequest) {
  const locale = normalizeDictionaryLocaleId(request.locale);
  let suggestions: ProofreadingSuggestion[] = [];
  try {
    const spellchecker = await getSpellchecker(locale);
    suggestions = spelledCorrectly(spellchecker, request.word)
      ? []
      : suggestionsFor(spellchecker, locale, request.word);
  } catch {
    suggestions = [];
  }
  if (disposed) return;
  workerScope.postMessage({
    protocolVersion: PROOFREADING_PROTOCOL_VERSION,
    type: "suggestions",
    requestId: request.requestId,
    locale,
    word: request.word,
    suggestions,
  });
}

function fingerprint(value: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

function cacheKey(
  request: ProofreadingRequest,
  ignored: string,
  suppressed: string,
): string {
  return [
    request.mode,
    request.format,
    request.preferences.dialect,
    request.preferences.dictionaryLocale?.replace("-", "_") ?? "",
    request.preferences.showRegionalism ? "r1" : "r0",
    request.preferences.showWordChoice ? "w1" : "w0",
    request.text.length,
    fingerprint(request.text),
    fingerprint(ignored),
    fingerprint((request.preferences.disabledRules ?? []).join("\0")),
    fingerprint((request.preferences.enabledRules ?? []).join("\0")),
    fingerprint(suppressed),
  ].join(":");
}

function readCache(
  key: string,
  text: string,
  ignored: string,
): ProofreadingDiagnostic[] | null {
  const cached = cache.get(key);
  if (cached?.text !== text || cached?.ignored !== ignored) {
    return null;
  }
  cache.delete(key);
  cache.set(key, cached);
  return cached.diagnostics;
}

function writeCache(
  key: string,
  text: string,
  ignored: string,
  diagnostics: ProofreadingDiagnostic[],
) {
  const existing = cache.get(key);
  if (existing) {
    cachedCharacters -= existing.characters;
    cache.delete(key);
  }
  const cached: CachedResult = {
    key,
    text,
    ignored,
    diagnostics,
    characters: text.length,
  };
  cache.set(key, cached);
  cachedCharacters += cached.characters;
  while (
    cache.size > MAX_CACHE_ENTRIES ||
    cachedCharacters > MAX_CACHE_CHARACTERS
  ) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldest = cache.get(oldestKey);
    cache.delete(oldestKey);
    cachedCharacters -= oldest?.characters ?? 0;
  }
}

type AnalyzeKeys = {
  readonly key: string;
  readonly ignoredKey: string;
  readonly ignored: ReadonlySet<string>;
  readonly suppressed: ReadonlySet<string>;
};

const analysisKeysByRequest = new WeakMap<ProofreadingRequest, AnalyzeKeys>();

function analysisKeys(request: ProofreadingRequest): AnalyzeKeys {
  const known = analysisKeysByRequest.get(request);
  if (known) return known;
  const normalizedIgnored = [
    ...new Set(request.ignoredWords.map(normalizeWord).filter(Boolean)),
  ].sort((a, b) => Number(a > b) - Number(a < b));
  const ignoredKey = normalizedIgnored.join("\0");
  const suppressed = new Set(request.suppressions ?? []);
  const suppressedKey = [...suppressed]
    .sort((a, b) => Number(a > b) - Number(a < b))
    .join("\0");
  const keys: AnalyzeKeys = {
    key: cacheKey(request, ignoredKey, suppressedKey),
    ignoredKey,
    ignored: new Set(normalizedIgnored),
    suppressed,
  };
  analysisKeysByRequest.set(request, keys);
  return keys;
}

function activeDictionaryLocaleFor(request: ProofreadingRequest): string {
  return request.preferences.dictionaryLocale?.replace("-", "_") ?? "en_US";
}

function malformedGrammarPhrase(count: number): string {
  return `${count.toLocaleString()} malformed grammar finding${count === 1 ? " was" : "s were"} skipped`;
}

async function analyzeGrammarMode(
  request: ProofreadingRequest,
  keys: AnalyzeKeys,
): Promise<ProofreadingResult | ProofreadingError> {
  try {
    const grammar = await grammarDiagnostics(
      request,
      keys.ignored,
      keys.suppressed,
    );
    const guarded = guardProofreadingDiagnostics(
      grammar.diagnostics,
      request.text,
    );
    if (grammar.malformedLintCount > 0) {
      return resultResponse(request, "partial", guarded, {
        message: `${malformedGrammarPhrase(grammar.malformedLintCount)}. All valid findings are shown.`,
      });
    }
    writeCache(keys.key, request.text, keys.ignoredKey, guarded);
    return resultResponse(request, "ready", guarded);
  } catch (error) {
    return errorResponse(
      request,
      "analysis_failed",
      error instanceof Error
        ? `Grammar checking failed: ${error.message}`
        : "Grammar checking could not finish.",
      true,
    );
  }
}

async function analyzeSpellingMode(
  request: ProofreadingRequest,
  keys: AnalyzeKeys,
): Promise<ProofreadingResult | ProofreadingError> {
  try {
    const spelling = await spellingDiagnostics(request, keys);
    const diagnostics = guardProofreadingDiagnostics(spelling.diagnostics, request.text);
    if (spelling.missing.length) {
      return resultResponse(request, "partial", diagnostics, {
        activeDictionaryLocale: activeDictionaryLocaleFor(request),
        missingDictionaryLocales: spelling.missing,
      });
    }
    writeCache(keys.key, request.text, keys.ignoredKey, diagnostics);
    return resultResponse(request, "ready", diagnostics, {
      activeDictionaryLocale: activeDictionaryLocaleFor(request),
    });
  } catch (error) {
    return errorResponse(
      request,
      "initialization_failed",
      error instanceof Error
        ? error.message
        : `The requested ${
            request.preferences.dictionaryLocale ?? "en_US"
          } spelling dictionary could not start.`,
      !(
        error instanceof DictionaryLoadError &&
        error.reason === "not_installed"
      ),
    );
  }
}

function partialProofreadingReasons(
  request: ProofreadingRequest,
  grammarRejected: boolean,
  spellingRejected: boolean,
  malformedLintCount: number,
): string[] {
  const reasons: string[] = [];
  if (grammarRejected) reasons.push("grammar checking did not finish");
  if (spellingRejected) {
    reasons.push(
      `the requested ${
        request.preferences.dictionaryLocale ?? "en_US"
      } spelling dictionary could not start`,
    );
  }
  if (malformedLintCount > 0) {
    reasons.push(malformedGrammarPhrase(malformedLintCount));
  }
  return reasons;
}

async function analyzeCombinedMode(
  request: ProofreadingRequest,
  keys: AnalyzeKeys,
): Promise<ProofreadingResult | ProofreadingError> {
  const [grammarResult, spellingResult] = await Promise.allSettled([
    grammarDiagnostics(request, keys.ignored, keys.suppressed),
    spellingDiagnostics(request, keys),
  ]);
  if (
    grammarResult.status === "rejected" &&
    spellingResult.status === "rejected"
  ) {
    return errorResponse(
      request,
      "analysis_failed",
      "Grammar and spelling checking could not finish.",
      true,
    );
  }
  const diagnostics = guardProofreadingDiagnostics(
    [
      ...(grammarResult.status === "fulfilled"
        ? grammarResult.value.diagnostics
        : []),
      ...(spellingResult.status === "fulfilled"
        ? spellingResult.value.diagnostics
        : []),
    ].sort(
      (left, right) =>
        left.from - right.from ||
        left.to - right.to ||
        left.source.localeCompare(right.source),
    ),
    request.text,
  );
  const malformedLintCount =
    grammarResult.status === "fulfilled"
      ? grammarResult.value.malformedLintCount
      : 0;
  const reasons = partialProofreadingReasons(
    request,
    grammarResult.status === "rejected",
    spellingResult.status === "rejected",
    malformedLintCount,
  );
  const missing = spellingResult.status === "fulfilled" ? spellingResult.value.missing : [];
  if (spellingResult.status === "rejected" &&
    spellingResult.reason instanceof DictionaryLoadError &&
    spellingResult.reason.reason === "not_installed") {
    missing.push(activeDictionaryLocaleFor(request));
  }
  if (reasons.length > 0 || missing.length) {
    return resultResponse(request, "partial", diagnostics, {
      ...(missing.length ? { missingDictionaryLocales: missing } : {}),
      ...(reasons.length ? {
        message: `Partial proofreading: ${reasons.join(", ")}. Valid findings are still shown.`,
      } : {}),
      ...(spellingResult.status === "fulfilled"
        ? { activeDictionaryLocale: activeDictionaryLocaleFor(request) }
        : {}),
    });
  }
  writeCache(keys.key, request.text, keys.ignoredKey, diagnostics);
  return resultResponse(request, "ready", diagnostics, {
    activeDictionaryLocale: activeDictionaryLocaleFor(request),
  });
}

async function analyze(
  request: ProofreadingRequest,
): Promise<ProofreadingResult | ProofreadingError> {
  const validationFailure = validateRequest(request);
  if (validationFailure) {
    return errorResponse(
      request,
      "invalid_request",
      validationFailure,
      false,
    );
  }
  const limit = characterLimitFor(request.mode);
  if (request.text.length > limit) {
    return resultResponse(request, "too_large", [], {
      message: `Proofreading paused for this ${request.text.length.toLocaleString()}-character document (limit ${limit.toLocaleString()}).`,
    });
  }

  if (request.preferences.grammarElsewhere) return analyzeForGrammarElsewhere(request);

  const keys = analysisKeys(request);
  const cached = readCache(keys.key, request.text, keys.ignoredKey);
  if (cached) {
    return resultResponse(request, "ready", cached, {
      ...(request.mode !== "grammar"
        ? { activeDictionaryLocale: activeDictionaryLocaleFor(request) }
        : {}),
    });
  }

  if (!grammarSupported(request)) {
    if (request.mode === "grammar") {
      return resultResponse(request, "unsupported", [], {
        message: "Grammar checking only works for English documents.",
      });
    }
    return analyzeSpellingMode(request, keys);
  }
  if (request.mode === "grammar") return analyzeGrammarMode(request, keys);
  if (request.mode === "spelling") return analyzeSpellingMode(request, keys);
  return analyzeCombinedMode(request, keys);
}

async function analyzeForGrammarElsewhere(
  request: ProofreadingRequest,
): Promise<ProofreadingResult | ProofreadingError> {
  const { prose, map, masked } = grammarInput(request);
  const sent = {
    text: prose,
    map,
    masked: masked.map(({ from, to }) => ({ from, to })),
  };
  if (request.mode === "grammar") return { ...resultResponse(request, "ready", []), prose: sent };
  const spelling = await analyze({
    ...request,
    mode: "spelling",
    preferences: { ...request.preferences, grammarElsewhere: false },
  });
  return spelling.type === "result" ? { ...spelling, prose: sent } : spelling;
}

function grammarSupported(request: ProofreadingRequest): boolean {
  const language = activeDictionaryLocaleFor(request).split("_")[0];
  return language.toLowerCase() === "en";
}

async function drainQueue() {
  if (running || disposed) return;
  running = true;
  try {
    while (queuedRequests.size > 0 && !disposed) {
      const queued = queuedRequests.entries().next().value as
        | [string, ProofreadingRequest]
        | undefined;
      if (!queued) break;
      const [requestLane, request] = queued;
      queuedRequests.delete(requestLane);
      const response = await analyze(request);
      if (identityIsLatest(request.identity) && !disposed) {
        workerScope.postMessage(response);
        if (
          latestGeneration.get(requestLane) ===
          request.identity.requestGeneration
        ) {
          latestGeneration.delete(requestLane);
        }
      }
    }
  } finally {
    running = false;
  }
}

workerScope.addEventListener("message", (event) => {
  const message = event.data as Partial<ProofreadingWorkerRequest> | null;
  if (
    message?.protocolVersion !== PROOFREADING_PROTOCOL_VERSION ||
    disposed
  ) {
    return;
  }
  if (message.type === "dispose") {
    disposed = true;
    queuedRequests.clear();
    latestGeneration.clear();
    cache.clear();
    cachedCharacters = 0;
    for (const spellchecker of spellcheckers.values()) {
      void spellchecker
        .then((instance) => instance.dispose())
        .catch(() => undefined);
    }
    spellcheckers.clear();
    deliveredDictionaries.clear();
    suggestionCache.clear();
    grammarPromise?.then((linter) => linter.dispose()).catch(() => {
      // Worker termination is authoritative.
    });
    workerScope.close();
    return;
  }
  if (message.type === "dictionary" || message.type === "dictionary-unavailable") {
    const delivery = message as ProofreadingDictionaryDelivery;
    if (
      message.type === "dictionary" &&
      typeof delivery.locale === "string" &&
      delivery.aff instanceof Uint8Array &&
      delivery.dic instanceof Uint8Array
    ) {
      rememberDeliveredDictionary(delivery.locale, {
        aff: delivery.aff,
        dic: delivery.dic,
      });
    }
    if (waitingForPack && waitingForPack.locale === message.locale) {
      waitingForPack.finish();
      waitingForPack = null;
    }
    return;
  }
  if (message.type === "cancel") {
    const cancel = message as ProofreadingCancelRequest;
    cancelLanes(cancel.surface, cancel.path);
    return;
  }
  if (message.type === "suggest") {
    const suggest = message as ProofreadingSuggestRequest;
    if (validSuggestRequest(suggest)) void answerSuggestRequest(suggest);
    return;
  }
  if (message.type !== "proofread") return;
  const request = message as ProofreadingRequest;
  latestGeneration.set(
    lane(request.identity),
    request.identity.requestGeneration,
  );
  const requestLane = lane(request.identity);
  queuedRequests.delete(requestLane);
  queuedRequests.set(requestLane, request);
  void drainQueue();
});
