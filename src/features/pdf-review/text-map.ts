import { pageLines, type PdfWord, UNSPACED_CHARACTER, unspaced } from "@oleafly/preview/pdfWords";
import { mapPool } from "@/lib/map-pool";
import type { SideMapper } from "./map";
import { lineBoxes, type WordSource } from "./words";

const SPACED_LETTER = String.raw`(?!${UNSPACED_CHARACTER})\p{L}`;
const TOKEN = new RegExp(String.raw`${UNSPACED_CHARACTER}|\\?${SPACED_LETTER}(?:${SPACED_LETTER}|\p{N})*`, "gu");
const NEWLINE = /\r?\n/u;
const MIN_TOKEN = 2;
const SINGLE_TOKEN = 4;
const COMMON = 48;
const DRIFT = 4;
const PARALLEL_PAGES = 4;

interface TextIndex {
  words: PdfWord[];
  owners: number[];
  positions: Map<string, number[]>;
}

function tokensIn(text: string): { token: string; at: number }[] {
  const pieces = [...text.matchAll(TOKEN)];
  return pieces.flatMap(({ 0: piece, index }, order) => {
    if (!unspaced(piece)) return piece.startsWith("\\") || piece.length < MIN_TOKEN ? [] : [{ token: piece.toLowerCase(), at: index }];
    const next = pieces[order + 1];
    const followed = next && unspaced(next[0]) && text.slice(index + piece.length, next.index).trim() === "";
    return [{ token: followed ? piece + next[0] : piece, at: index }];
  });
}

export function sourceTokens(text: string): string[] {
  return tokensIn(text.normalize("NFKC")).map(({ token }) => token);
}

async function buildIndex(source: WordSource): Promise<TextIndex> {
  const pages = Array.from({ length: source.pages }, (_, offset) => offset + 1);
  const perPage = await mapPool(pages, PARALLEL_PAGES, async (page) => {
    const runs = await source.text(page).catch(() => null);
    return runs ? pageLines(page, runs).flatMap((line) => line.words) : [];
  });
  const words = perPage.flat();
  const owners: number[] = [];
  const positions = new Map<string, number[]>();
  let owner = 0;
  let end = words[0]?.key.length ?? 0;
  for (const { token, at } of tokensIn(words.map((word) => word.key).join(" "))) {
    while (at > end) {
      owner += 1;
      end += 1 + words[owner].key.length;
    }
    const found = positions.get(token);
    if (found) found.push(owners.length);
    else positions.set(token, [owners.length]);
    owners.push(owner);
  }
  return { words, owners, positions };
}

function bestDiagonal(index: TextIndex, query: readonly string[]): { diagonal: number; votes: number; usable: number } | null {
  const buckets = new Map<number, number[]>();
  let usable = 0;
  query.forEach((token, offset) => {
    const at = index.positions.get(token);
    if (!at || at.length > COMMON) return;
    usable += 1;
    for (const position of at) {
      const diagonal = position - offset;
      const bucket = Math.floor(diagonal / DRIFT);
      const found = buckets.get(bucket);
      if (found) found.push(diagonal);
      else buckets.set(bucket, [diagonal]);
    }
  });
  const near = (bucket: number) => [bucket - 1, bucket, bucket + 1].flatMap((each) => buckets.get(each) ?? []);
  let best: { bucket: number; votes: number; own: number } | null = null;
  for (const [bucket, own] of buckets) {
    const votes = near(bucket).length;
    if (!best || votes > best.votes || (votes === best.votes && own.length > best.own)) best = { bucket, votes, own: own.length };
  }
  if (!best) return null;
  const diagonals = near(best.bucket).sort((a, b) => a - b);
  return { diagonal: diagonals[Math.floor(diagonals.length / 2)], votes: best.votes, usable };
}

function closestTo(positions: readonly number[], expected: number): number {
  return positions.reduce(
    (closest, position) => (Math.abs(position - expected) < Math.abs(closest - expected) ? position : closest),
    positions[0],
  );
}

function locate(index: TextIndex, query: readonly string[]): PdfWord[] {
  if (query.length === 0) return [];
  if (query.length === 1) {
    const only = index.positions.get(query[0]);
    return only?.length === 1 && query[0].length >= SINGLE_TOKEN ? [index.words[index.owners[only[0]]]] : [];
  }
  const best = bestDiagonal(index, query);
  if (!best || best.usable < 2 || best.votes < Math.max(2, Math.ceil(best.usable / 2))) return [];
  const matched = query.flatMap((token, offset) => {
    const at = index.positions.get(token);
    if (!at || at.length > COMMON) return [];
    const expected = best.diagonal + offset;
    const position = closestTo(at, expected);
    return Math.abs(position - expected) <= DRIFT * 2 ? [position] : [];
  });
  if (matched.length === 0) return [];
  const low = Math.min(...matched);
  const high = Math.max(...matched);
  const owners = new Set<number>();
  for (let position = low; position <= high; position += 1) owners.add(index.owners[position]);
  return [...owners].sort((a, b) => a - b).map((owner) => index.words[owner]);
}

export function textMapper(source: WordSource, text: (path: string) => Promise<string | null> | string | null): SideMapper {
  let index: Promise<TextIndex> | null = null;
  const files = new Map<string, Promise<string[]>>();
  const linesOf = (path: string) => {
    let lines = files.get(path);
    if (!lines) {
      lines = Promise.resolve(text(path))
        .then((content) => (content ?? "").split(NEWLINE))
        .catch(() => []);
      files.set(path, lines);
    }
    return lines;
  };
  return {
    async lines(path, wanted) {
      if (wanted.length === 0 || source.pages <= 0) return wanted.map(() => []);
      index ??= buildIndex(source);
      const [built, lines] = await Promise.all([index, linesOf(path)]);
      return wanted.map((line) => lineBoxes(locate(built, sourceTokens(lines[line - 1] ?? ""))));
    },
  };
}
