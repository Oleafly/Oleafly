import { i18n } from "@/i18n";
import { create } from "zustand";
import {
  trimToWordCharacters,
  withoutSoftHyphens,
} from "@/lib/proofreading/word-edges";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import { followPersistedStore } from "@/lib/storage-sync";
import { toast } from "@/lib/toast";
import {
  clearWordsIgnoredHere,
  forgetFindingSuppressedHere,
  forgetWordIgnoredHere,
} from "@/lib/proofreading/ignored";

const memory = new Map<string, string>();
const memoryStorage: StateStorage = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => {
    memory.set(k, v);
  },
  removeItem: (k) => {
    memory.delete(k);
  },
};

interface DictionaryState {
  ignored: Record<string, string[]>;
  global: string[];
  suppressed: Record<string, string[]>;
  synced: Record<string, string[]>;
  revision: number;
  ignore: (projectId: string, word: string) => void;
  ignoreGlobal: (word: string) => void;
  unignore: (projectId: string, word: string) => void;
  unignoreGlobal: (word: string) => void;
  suppress: (projectId: string, key: string) => void;
  unsuppress: (projectId: string, key: string) => void;
  clearSuppressed: (projectId: string) => void;
  clear: (projectId: string) => void;
  clearGlobal: () => void;
  clearAll: () => void;
  applyLearned: (add: readonly string[], remove: readonly string[]) => void;
  setSynced: (account: string, words: readonly string[]) => void;
}

export const DICTIONARY_LIMITS = {
  wordsPerScope: 5_000,
  wordCharacters: 128,
  projectScopes: 256,
  totalProjectWords: 20_000,
  suppressionsPerProject: 500,
  suppressionCharacters: 320,
  syncedAccounts: 16,
  syncedWords: 20_000,
  syncedWordCharacters: 256,
  accountCharacters: 512,
} as const;

export type DictionaryWriteOutcome =
  | "stored"
  | "duplicate"
  | "unsupported_word"
  | "limit_reached"
  | "no_project";

type DictionaryNotice = (message: string) => void;

function toastNotice(message: string): void {
  toast.info(message);
}

let notice: DictionaryNotice = toastNotice;

export function setDictionaryNotice(next: DictionaryNotice | null): void {
  notice = next ?? toastNotice;
}

function announceProofreadingChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("oleafly:proofreading-settings-changed", {
      detail: { setting: "suppressions" },
    }),
  );
}

function reportDictionaryOutcome(
  outcome: DictionaryWriteOutcome,
  word = "",
): DictionaryWriteOutcome {
  if (
    outcome === "unsupported_word" &&
    word.length > DICTIONARY_LIMITS.wordCharacters
  ) {
    notice(
      i18n.t(($) => $.core.dictionary.wordTooLong, {
        max: DICTIONARY_LIMITS.wordCharacters,
      }),
    );
  } else if (outcome === "unsupported_word") {
    notice(i18n.t(($) => $.core.dictionary.unsupportedCharacters));
  } else if (outcome === "limit_reached") {
    notice(i18n.t(($) => $.core.dictionary.full));
  }
  return outcome;
}

export function normalizeDictionaryWord(word: string): string {
  return withoutSoftHyphens(word.normalize("NFKC"))
    .trim()
    .replace(/\s+/gu, " ");
}

export function dictionaryWordFromSelection(word: string): string {
  return normalizeDictionaryWord(
    trimToWordCharacters(normalizeDictionaryWord(word)),
  );
}

function dictionaryKey(word: string): string {
  return normalizeDictionaryWord(word).toLocaleLowerCase("en-US");
}

const dictionarySetCache = new WeakMap<string[], ReadonlySet<string>>();
const EMPTY_WORDS: string[] = [];

function dictionarySet(words: string[]): ReadonlySet<string> {
  const cached = dictionarySetCache.get(words);
  if (cached) return cached;
  const keys = new Set(words.map(dictionaryKey));
  dictionarySetCache.set(words, keys);
  return keys;
}

const WORD_JOINERS = /(?<=[\p{L}\p{M}])[\u200C\u200D]+(?=[\p{L}\p{M}])/gu;

export function canStoreWord(word: string): boolean {
  return (
    word.length > 0 &&
    word.length <= DICTIONARY_LIMITS.wordCharacters &&
    !/[\p{Cc}\p{Cf}]/u.test(word.replace(WORD_JOINERS, ""))
  );
}

function canStoreSuppression(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= DICTIONARY_LIMITS.suppressionCharacters &&
    !/[\p{Cc}\p{Cf}]/u.test(key)
  );
}

function sanitizeSuppressionKeys(raw: readonly unknown[]): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const candidate of raw) {
    if (typeof candidate !== "string") continue;
    if (!canStoreSuppression(candidate) || seen.has(candidate)) continue;
    seen.add(candidate);
    keys.push(candidate);
    if (keys.length >= DICTIONARY_LIMITS.suppressionsPerProject) break;
  }
  return keys;
}

function sanitizeSuppressions(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string[]> = {};
  let scopes = 0;
  for (const [projectId, raw] of Object.entries(value)) {
    if (scopes >= DICTIONARY_LIMITS.projectScopes) break;
    if (!canStoreProjectId(projectId) || !Array.isArray(raw)) continue;
    const keys = sanitizeSuppressionKeys(raw);
    if (keys.length === 0) continue;
    output[projectId] = keys;
    scopes++;
  }
  return output;
}

function canStoreProjectId(projectId: string): boolean {
  return (
    projectId.length > 0 &&
    projectId.length <= 256 &&
    projectId !== "__proto__" &&
    projectId !== "constructor" &&
    projectId !== "prototype" &&
    !/[\p{Cc}\p{Cf}]/u.test(projectId)
  );
}

function sanitizeWords(
  value: unknown,
  limit: number = DICTIONARY_LIMITS.wordsPerScope,
): string[] {
  if (!Array.isArray(value)) return [];
  const output: string[] = [];
  const keys = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string") continue;
    const word = normalizeDictionaryWord(candidate);
    const key = dictionaryKey(word);
    if (!canStoreWord(word) || keys.has(key)) continue;
    keys.add(key);
    output.push(word);
    if (output.length >= limit) break;
  }
  return output;
}

function canStoreAccount(account: string): boolean {
  const parts = account.split("\n");
  return (
    account.length <= DICTIONARY_LIMITS.accountCharacters &&
    parts.length === 2 &&
    parts.every((part) => part.length > 0 && !/[\p{Cc}\p{Cf}]/u.test(part))
  );
}

function canStoreSyncedWord(word: string): boolean {
  return (
    word.length > 0 &&
    word.length <= DICTIONARY_LIMITS.syncedWordCharacters &&
    !/\p{Cc}/u.test(word)
  );
}

function sanitizeSyncedWords(value: readonly unknown[]): string[] {
  const words = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string" || !canStoreSyncedWord(candidate)) continue;
    words.add(candidate);
    if (words.size >= DICTIONARY_LIMITS.syncedWords) break;
  }
  return [...words];
}

function sanitizeSynced(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const output: Record<string, string[]> = {};
  for (const [account, raw] of Object.entries(value)) {
    if (Object.keys(output).length >= DICTIONARY_LIMITS.syncedAccounts) break;
    if (!canStoreAccount(account) || !Array.isArray(raw)) continue;
    output[account] = sanitizeSyncedWords(raw);
  }
  return output;
}

function sanitizeProjectWords(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const output: Record<string, string[]> = {};
  let totalWords = 0;
  let scopes = 0;
  for (const [projectId, rawWords] of Object.entries(value)) {
    if (
      scopes >= DICTIONARY_LIMITS.projectScopes ||
      totalWords >= DICTIONARY_LIMITS.totalProjectWords ||
      !canStoreProjectId(projectId)
    ) {
      continue;
    }
    const words = sanitizeWords(
      rawWords,
      Math.min(
        DICTIONARY_LIMITS.wordsPerScope,
        DICTIONARY_LIMITS.totalProjectWords - totalWords,
      ),
    );
    if (words.length === 0) continue;
    output[projectId] = words;
    totalWords += words.length;
    scopes++;
  }
  return output;
}

export const useDictionary = create<DictionaryState>()(
  persist(
    (set, get) => ({
      ignored: {},
      global: [],
      suppressed: {},
      synced: {},
      revision: 0,
      ignore: (projectId, word) =>
        set((s) => {
          if (!canStoreProjectId(projectId)) return s;
          const w = normalizeDictionaryWord(word);
          if (!canStoreWord(w)) return s;
          const cur = s.ignored[projectId] ?? [];
          const totalProjectWords = Object.values(s.ignored).reduce(
            (total, words) => total + words.length,
            0,
          );
          if (
            cur.length >= DICTIONARY_LIMITS.wordsPerScope ||
            totalProjectWords >=
              DICTIONARY_LIMITS.totalProjectWords ||
            (!Object.hasOwn(s.ignored, projectId) &&
              Object.keys(s.ignored).length >=
                DICTIONARY_LIMITS.projectScopes) ||
            cur.some((item) => dictionaryKey(item) === dictionaryKey(w))
          ) {
            return s;
          }
          return {
            ignored: { ...s.ignored, [projectId]: [...cur, w] },
            revision: s.revision + 1,
          };
        }),
      ignoreGlobal: (word) =>
        set((s) => {
          const w = normalizeDictionaryWord(word);
          if (
            !canStoreWord(w) ||
            s.global.length >= DICTIONARY_LIMITS.wordsPerScope ||
            s.global.some(
              (item) => dictionaryKey(item) === dictionaryKey(w),
            )
          ) {
            return s;
          }
          return { global: [...s.global, w], revision: s.revision + 1 };
        }),
      unignore: (projectId, word) => {
        forgetWordIgnoredHere(word);
        set((s) => ({
          ignored: {
            ...s.ignored,
            [projectId]: (s.ignored[projectId] ?? []).filter(
              (item) => dictionaryKey(item) !== dictionaryKey(word),
            ),
          },
          revision: s.revision + 1,
        }));
      },
      unignoreGlobal: (word) => {
        forgetWordIgnoredHere(word);
        set((s) => ({
          global: s.global.filter(
            (item) => dictionaryKey(item) !== dictionaryKey(word),
          ),
          revision: s.revision + 1,
        }));
      },
      suppress: (projectId, key) =>
        set((s) => {
          if (!canStoreProjectId(projectId) || !canStoreSuppression(key)) {
            return s;
          }
          const current = s.suppressed[projectId] ?? [];
          if (
            current.includes(key) ||
            current.length >= DICTIONARY_LIMITS.suppressionsPerProject
          ) {
            return s;
          }
          return {
            suppressed: {
              ...s.suppressed,
              [projectId]: [...current, key],
            },
            revision: s.revision + 1,
          };
        }),
      unsuppress: (projectId, key) => {
        forgetFindingSuppressedHere(key);
        set((s) => ({
          suppressed: {
            ...s.suppressed,
            [projectId]: (s.suppressed[projectId] ?? []).filter(
              (item) => item !== key,
            ),
          },
          revision: s.revision + 1,
        }));
        announceProofreadingChange();
      },
      clearSuppressed: (projectId) => {
        for (const key of get().suppressed[projectId] ?? EMPTY_WORDS) {
          forgetFindingSuppressedHere(key);
        }
        set((s) => {
          const next = { ...s.suppressed };
          delete next[projectId];
          return { suppressed: next, revision: s.revision + 1 };
        });
        announceProofreadingChange();
      },
      clear: (projectId) => {
        for (const word of get().ignored[projectId] ?? EMPTY_WORDS) {
          forgetWordIgnoredHere(word);
        }
        set((s) => {
          const next = { ...s.ignored };
          delete next[projectId];
          return { ignored: next, revision: s.revision + 1 };
        });
      },
      clearGlobal: () => {
        for (const word of get().global) forgetWordIgnoredHere(word);
        set((s) => ({ global: [], revision: s.revision + 1 }));
      },
      clearAll: () => {
        clearWordsIgnoredHere();
        set((s) => ({
          ignored: {},
          global: [],
          suppressed: {},
          revision: s.revision + 1,
        }));
      },
      applyLearned: (add, remove) => {
        const removing = new Set(remove.map(dictionaryKey));
        for (const word of get().global) {
          if (removing.has(dictionaryKey(word))) forgetWordIgnoredHere(word);
        }
        set((s) => {
          const global = s.global.filter((word) => !removing.has(dictionaryKey(word)));
          const keys = new Set(global.map(dictionaryKey));
          for (const candidate of add) {
            const word = normalizeDictionaryWord(candidate);
            const key = dictionaryKey(word);
            if (global.length >= DICTIONARY_LIMITS.wordsPerScope) break;
            if (!canStoreWord(word) || keys.has(key)) continue;
            keys.add(key);
            global.push(word);
          }
          if (global.length === s.global.length && global.every((word, at) => word === s.global[at])) return s;
          return { global, revision: s.revision + 1 };
        });
      },
      setSynced: (account, words) =>
        set((s) => {
          if (!canStoreAccount(account)) return s;
          const others = Object.keys(s.synced).filter((known) => known !== account);
          if (others.length >= DICTIONARY_LIMITS.syncedAccounts) return s;
          const next = sanitizeSyncedWords(words);
          const known = s.synced[account];
          if (known?.length === next.length && known.every((word, at) => word === next[at])) return s;
          return { synced: { ...s.synced, [account]: next } };
        }),
    }),
    {
      name: "oleafly.dictionary",
      storage: createJSONStorage(() =>
        typeof localStorage !== "undefined" ? localStorage : memoryStorage
      ),
      merge: (persisted, current) => {
        const value =
          persisted && typeof persisted === "object"
            ? (persisted as Record<string, unknown>)
            : {};
        return {
          ...current,
          global: sanitizeWords(value.global),
          ignored: sanitizeProjectWords(value.ignored),
          suppressed: sanitizeSuppressions(value.suppressed),
          synced: sanitizeSynced(value.synced),
        };
      },
    }
  )
);

followPersistedStore(useDictionary, announceProofreadingChange);

export function isWordIgnored(projectId: string | null, word: string): boolean {
  const key = dictionaryKey(word);
  if (!key) return false;
  const s = useDictionary.getState();
  if (dictionarySet(s.global).has(key)) return true;
  if (
    projectId &&
    dictionarySet(s.ignored[projectId] ?? EMPTY_WORDS).has(key)
  ) {
    return true;
  }
  return false;
}

export function ignoreWordForProject(
  projectId: string | null,
  word: string,
): DictionaryWriteOutcome {
  if (!projectId) return "no_project";
  const normalized = dictionaryWordFromSelection(word);
  if (!canStoreWord(normalized)) {
    return reportDictionaryOutcome("unsupported_word", normalized);
  }
  if (isWordIgnored(projectId, normalized)) return "duplicate";
  useDictionary.getState().ignore(projectId, normalized);
  return reportDictionaryOutcome(
    isWordIgnored(projectId, normalized) ? "stored" : "limit_reached",
  );
}

export function ignoreWordGlobally(word: string): DictionaryWriteOutcome {
  const normalized = dictionaryWordFromSelection(word);
  if (!canStoreWord(normalized)) {
    return reportDictionaryOutcome("unsupported_word", normalized);
  }
  if (isWordIgnored(null, normalized)) return "duplicate";
  useDictionary.getState().ignoreGlobal(normalized);
  return reportDictionaryOutcome(
    isWordIgnored(null, normalized) ? "stored" : "limit_reached",
  );
}

export function suppressGrammarFinding(
  projectId: string | null,
  key: string,
): boolean {
  if (!projectId) return false;
  useDictionary.getState().suppress(projectId, key);
  announceProofreadingChange();
  return isGrammarFindingSuppressed(projectId, key);
}

export function isGrammarFindingSuppressed(
  projectId: string | null,
  key: string,
): boolean {
  if (!projectId) return false;
  return (
    useDictionary.getState().suppressed[projectId]?.includes(key) ?? false
  );
}

export function grammarSuppressionsFor(
  projectId: string | null,
): string[] {
  if (!projectId) return EMPTY_WORDS;
  return useDictionary.getState().suppressed[projectId] ?? EMPTY_WORDS;
}

export interface LearnedMerge {
  addLocal: string[];
  removeLocal: string[];
  learn: string[];
  unlearn: string[];
}

function keysOf(words: readonly string[]): Set<string> {
  return new Set(words.map(dictionaryKey));
}

function storable(words: readonly string[]): string[] {
  return words.filter((word) => canStoreWord(normalizeDictionaryWord(word)));
}

export function mergeLearnedWords(
  base: readonly string[] | null,
  remote: readonly string[],
  local: readonly string[],
): LearnedMerge {
  const shared = storable(remote);
  const was = keysOf(base ?? []);
  const there = keysOf(shared);
  const here = keysOf(local);
  const first = base === null;
  const added = new Set<string>();
  const addLocal: string[] = [];
  for (const word of shared) {
    const key = dictionaryKey(word);
    if (here.has(key) || added.has(key) || (!first && was.has(key))) continue;
    added.add(key);
    addLocal.push(normalizeDictionaryWord(word));
  }
  return {
    addLocal,
    removeLocal: first
      ? []
      : local.filter((word) => was.has(dictionaryKey(word)) && !there.has(dictionaryKey(word))),
    learn: local.filter((word) => !there.has(dictionaryKey(word)) && (first || !was.has(dictionaryKey(word)))),
    unlearn: first
      ? []
      : shared.filter((word) => was.has(dictionaryKey(word)) && !here.has(dictionaryKey(word))),
  };
}

export function learnedAfter(
  remote: readonly string[],
  sent: { learned: readonly string[]; unlearned: readonly string[] },
): string[] {
  const gone = new Set(sent.unlearned);
  return [...new Set([...remote.filter((word) => !gone.has(word)), ...sent.learned])];
}

export function syncedBase(
  remote: readonly string[],
  local: readonly string[],
  base: readonly string[] | null,
): string[] {
  const agreed = keysOf([...local, ...(base ?? [])]);
  return [...new Set(storable(remote).filter((word) => agreed.has(dictionaryKey(word))))];
}
