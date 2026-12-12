import { modelKey } from "@/lib/ai-model-state";
import { getProvider } from "@/lib/ai-providers";
import type { ModelMetadata, ModelTrust, StoredModel } from "@/lib/tauri";

type PickerModelClass = "current" | "legacy" | "excluded";

interface PickerModelFacts {
  readonly favorite: boolean;
  readonly custom: boolean;
  readonly active: boolean;
  readonly now: number;
  readonly listed: ReadonlySet<string>;
}

interface PickerOrder<T> {
  readonly shown: T[];
  readonly folded: T[];
}

export interface SearchCandidate {
  readonly name: string;
  readonly id: string;
  readonly about: readonly (string | null | undefined)[];
  readonly favorite: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_MODEL_DAYS = 7;
const CURRENT_MODEL_DAYS = 30;
const EXACT_NAME = -1000;
const FAVORITE_BONUS = 24;
const FIELD_STEP = 10;
const WORD_BREAK = /[\s/_-]/;
const DATED_SNAPSHOT = /^(.+)[-@]20\d{2}(-?)(?:0[1-9]|1[0-2])\2(?:0[1-9]|[12]\d|3[01])$/;
const curatedByProvider = new Map<string, ReadonlySet<string> | null>();

function snapshotBase(modelId: string): string | null {
  return DATED_SNAPSHOT.exec(modelId)?.[1] ?? null;
}

export function customModelKeys(
  providerModels: Readonly<Record<string, readonly StoredModel[] | undefined>> | undefined,
): Set<string> {
  const keys = new Set<string>();
  for (const [provider, models] of Object.entries(providerModels ?? {})) {
    for (const model of models ?? []) {
      if (model.source === "custom") keys.add(modelKey(provider, model.id));
    }
  }
  return keys;
}

function answersInText(metadata: Pick<ModelMetadata, "inputModalities" | "outputModalities"> | undefined): boolean {
  const takesText = (modalities: readonly string[] | undefined) =>
    !modalities || modalities.length === 0 || modalities.includes("text");
  return !metadata || (takesText(metadata.inputModalities) && takesText(metadata.outputModalities));
}

function releasedWithin(metadata: ModelMetadata | undefined, days: number, now: number): boolean {
  if (!metadata?.releaseDate || metadata.status === "deprecated") return false;
  const age = now - Date.parse(metadata.releaseDate);
  return age >= 0 && age < days * DAY_MS;
}

export function isNewModel(metadata: ModelMetadata | undefined, now: number): boolean {
  return releasedWithin(metadata, NEW_MODEL_DAYS, now);
}

function curatedModelIds(providerId: string | null): ReadonlySet<string> | null {
  if (!providerId) return null;
  const known = curatedByProvider.get(providerId);
  if (known !== undefined) return known;
  const provider = getProvider(providerId);
  const ids = provider && !provider.isHost && provider.models.length > 0 ? new Set(provider.models.map((model) => model.id)) : null;
  curatedByProvider.set(providerId, ids);
  return ids;
}

export function pickerModelClass(
  providerId: string | null,
  model: { readonly id: string; readonly trust?: ModelTrust; readonly metadata?: ModelMetadata },
  facts: PickerModelFacts,
): PickerModelClass {
  if (!facts.active && (model.trust === "blocked" || !answersInText(model.metadata))) return "excluded";
  if (facts.favorite || facts.custom) return "current";
  if (model.metadata?.status === "deprecated") return "legacy";
  const curated = curatedModelIds(providerId);
  if (curated?.has(model.id)) return "current";
  const base = snapshotBase(model.id);
  if (base !== null && facts.listed.has(base)) return "legacy";
  if (!curated) return "current";
  return releasedWithin(model.metadata, CURRENT_MODEL_DAYS, facts.now) ? "current" : "legacy";
}

export function pickerOrder<T>(
  models: readonly T[],
  isFavorite: (model: T) => boolean,
  isLegacy: (model: T) => boolean,
): PickerOrder<T> {
  const favorites: T[] = [];
  const current: T[] = [];
  const folded: T[] = [];
  for (const model of models) {
    if (isFavorite(model)) favorites.push(model);
    else if (isLegacy(model)) folded.push(model);
    else current.push(model);
  }
  return { shown: [...favorites, ...current], folded };
}

function tokenScore(field: string, token: string): number | null {
  if (field === token) return 0;
  if (field.startsWith(token)) return 2;
  let at = field.indexOf(token);
  if (at > 0) {
    let best = 6;
    while (at > 0) {
      if (WORD_BREAK.test(field[at - 1])) best = 4;
      at = field.indexOf(token, at + 1);
    }
    return best;
  }
  if (token.length < 3) return null;
  let position = field.indexOf(token[0]);
  if (position === -1) return null;
  const start = position;
  for (const char of token.slice(1)) {
    position = field.indexOf(char, position + 1);
    if (position === -1) return null;
  }
  return 100 + 4 * (position - start + 1 - token.length);
}

function searchScore(candidate: SearchCandidate, tokens: readonly string[], whole: string): number | null {
  const name = candidate.name.toLocaleLowerCase();
  const about = candidate.about.flatMap((part) => (part ? [part.toLocaleLowerCase()] : []));
  const fields = [name, ...about, [name, ...about].join(" "), candidate.id.toLocaleLowerCase()];
  let total = 0;
  for (const token of tokens) {
    let best: number | null = null;
    for (const [index, field] of fields.entries()) {
      const score = tokenScore(field, token);
      if (score !== null && (best === null || index * FIELD_STEP + score < best)) best = index * FIELD_STEP + score;
    }
    if (best === null) return null;
    total += best;
  }
  if (name === whole) total = EXACT_NAME;
  return candidate.favorite ? total - FAVORITE_BONUS : total;
}

export function rankModelSearch<T extends SearchCandidate>(candidates: readonly T[], query: string): T[] {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...candidates];
  const whole = tokens.join(" ");
  return candidates
    .flatMap((candidate, order) => {
      const score = searchScore(candidate, tokens, whole);
      return score === null ? [] : [{ candidate, score, order }];
    })
    .sort(
      (left, right) =>
        left.score - right.score ||
        Number(right.candidate.favorite) - Number(left.candidate.favorite) ||
        left.order - right.order,
    )
    .map((scored) => scored.candidate);
}
