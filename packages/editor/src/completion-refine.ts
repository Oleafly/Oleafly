import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";

export type CompletionMatchText = (option: Completion) => string;

const labelOf: CompletionMatchText = (option) => option.label;

export function matchesInOrder(text: string, query: string): boolean {
  let at = 0;
  for (const character of query) {
    at = text.indexOf(character, at);
    if (at < 0) return false;
    at += 1;
  }
  return true;
}

function matchRank(label: string, text: string, query: string): number {
  if (label === query || text === query) return 0;
  if (label.startsWith(query)) return 1;
  const at = text.indexOf(query);
  if (at === 0 || (at > 0 && !/[\p{L}\p{N}]/u.test(text[at - 1] ?? ""))) return 2;
  if (at > 0) return 3;
  return 4;
}

export function rankedMatches<T>(
  items: readonly T[],
  typed: string,
  textOf: (item: T) => string,
  labelOfItem: (item: T) => string = textOf,
): T[] {
  const query = typed.toLocaleLowerCase();
  return items
    .map((item, index) => ({ item, index, text: textOf(item).toLocaleLowerCase() }))
    .filter(({ text }) => matchesInOrder(text, query))
    .map((entry) => ({ ...entry, rank: matchRank(labelOfItem(entry.item).toLocaleLowerCase(), entry.text, query) }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ item }) => item);
}

export function narrowOptions(
  options: readonly Completion[],
  typed: string,
  textOf: CompletionMatchText = labelOf,
): Completion[] {
  return rankedMatches(options, typed, textOf, labelOf);
}

export function refinableResult(
  result: CompletionResult,
  token: RegExp,
  textOf: CompletionMatchText = labelOf,
): CompletionResult {
  const all = result.options;
  const update = (
    current: CompletionResult,
    from: number,
    _to: number,
    context: CompletionContext,
  ): CompletionResult | null => {
    const typed = context.state.sliceDoc(from, context.pos);
    if (!token.test(typed)) return null;
    const options = narrowOptions(all, typed, textOf);
    return options.length > 0 ? { ...current, options, update } : null;
  };
  return { ...result, update };
}
