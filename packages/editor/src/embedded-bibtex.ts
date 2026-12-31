import { type EditorState, StateField, type Text, type Transaction } from "@codemirror/state";
import {
  bibtexEntryType,
  type EmbeddedBibliography,
  embeddedBibliographies,
  isBibtexDirective,
  mentionsFilecontents,
} from "@oleafly/latex";
import { type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";
import { inLatexIgnoredRegion } from "./latex-lexical";

export const PASTED_ENTRY_STOP =
  /^\s*\\(?:begin|end|part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|usepackage|bibliography|printbibliography)\b/;

export function pastedBibtexEntry(line: string): BibtexEntryHead | null {
  const head = bibtexEntryHead(line);
  return head && (bibtexEntryType(head.type) || isBibtexDirective(head.type)) ? head : null;
}

function linesMention(doc: Text, from: number, to: number): boolean {
  return mentionsFilecontents(doc.sliceString(doc.lineAt(from).from, doc.lineAt(to).to));
}

function markersChanged({ changes, startState, newDoc }: Transaction): boolean {
  let changed = false;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    changed ||= linesMention(startState.doc, fromA, toA) || linesMention(newDoc, fromB, toB);
  });
  return changed;
}

export const embeddedBibtexField = StateField.define<readonly EmbeddedBibliography[]>({
  create: ({ doc }) => embeddedBibliographies(doc.iterLines()),
  update(regions, transaction) {
    if (!transaction.docChanged) return regions;
    if (markersChanged(transaction)) return embeddedBibliographies(transaction.newDoc.iterLines());
    return regions.map((region) => ({
      ...region,
      from: transaction.changes.mapPos(region.from, -1),
      to: transaction.changes.mapPos(region.to, 1),
    }));
  },
});

export function embeddedBibtexIn(state: EditorState): readonly EmbeddedBibliography[] {
  const raw = state.field(embeddedBibtexField, false) ?? embeddedBibliographies(state.doc.iterLines());
  return raw.filter((region) => !inLatexIgnoredRegion(state, region.from));
}

export function embeddedBibtexAt(state: EditorState, position: number): EmbeddedBibliography | null {
  return embeddedBibtexIn(state).find(({ from, to }) => from <= position && position < to) ?? null;
}
