import type { EditorState, Text } from "@codemirror/state";
import type { EmbeddedBibliography } from "@oleafly/latex";
import { bibtexEntryReach } from "./bibtex-folding";
import { embeddedBibtexAt } from "./embedded-bibtex";
import { latexBlocks, type StructureBlock } from "./sticky-structure";
import type { StructureSource } from "./structure-reader";
import { typstTools } from "./typst";

export type BlockLanguage = "latex" | "bibtex" | "typst";

export interface BlockSource extends StructureSource<readonly StructureBlock[]> {
  entryAt?(state: EditorState, at: number): StructureBlock | null;
}

export interface CurrentBlock {
  readonly block: StructureBlock;
  readonly parent: StructureBlock | null;
}

const MAX_ENTRY_LINES = 1_000;
const ENTRY_KEY = /^\s*([^\s,=#"{}()%]+)\s*[,=]/;

function bibtexEntryAt(
  state: EditorState,
  at: number,
  { from, to }: Pick<EmbeddedBibliography, "from" | "to">,
): StructureBlock | null {
  const { doc } = state;
  const here = doc.lineAt(at);
  const first = Math.max(1, here.number - MAX_ENTRY_LINES);
  for (let number = here.number; number >= first; number -= 1) {
    const line = doc.line(number);
    if (line.from < from) return null;
    const reach = bibtexEntryReach(state, line.from, line.to, { to });
    if (!reach) continue;
    const { head, end, complete } = reach;
    if (end < here.from || (complete && end <= line.to)) return null;
    const key = ENTRY_KEY.exec(line.text.slice(head.bodyFrom))?.[1];
    return {
      name: key ?? `@${head.type}`,
      from: line.from + head.at,
      end: complete ? end : null,
      to: complete ? end + 1 : end,
    };
  }
  return null;
}

export const BLOCK_SOURCES: Readonly<Record<BlockLanguage, BlockSource>> = {
  latex: {
    read: latexBlocks,
    entryAt(state, at) {
      const region = embeddedBibtexAt(state, at);
      return region && bibtexEntryAt(state, at, region);
    },
  },
  bibtex: {
    read: () => [],
    entryAt: (state, at) => bibtexEntryAt(state, at, { from: 0, to: state.doc.length }),
  },
  typst: {
    read: (state) => typstTools()?.typstBlocks(state) ?? [],
    followsTree: true,
  },
};

function touching(blocks: readonly StructureBlock[], from: number, to: number): StructureBlock[] {
  const found: StructureBlock[] = [];
  for (const block of blocks) {
    if (block.from > to) break;
    if (block.to >= from) found.push(block);
  }
  return found;
}

export function blocksAt(blocks: readonly StructureBlock[], doc: Text, at: number): StructureBlock[] {
  const line = doc.lineAt(at);
  const exact = touching(blocks, at, at);
  const inner = exact.at(-1);
  if (inner && (inner.from >= line.from || inner.to <= line.to)) return exact;
  return touching(blocks, line.from, line.to);
}

export function currentBlock(around: readonly StructureBlock[], doc: Text): CurrentBlock | null {
  const block = around.at(-1);
  if (!block) return null;
  const sameRows = (other: StructureBlock) =>
    doc.lineAt(other.from).from === doc.lineAt(block.from).from && doc.lineAt(other.to).to === doc.lineAt(block.to).to;
  const parents = around.filter((other) => other !== block && other.to > block.from && !sameRows(other));
  return { block, parent: parents.at(-1) ?? null };
}
