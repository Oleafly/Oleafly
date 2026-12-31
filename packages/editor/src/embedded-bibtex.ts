import type { EditorState } from "@codemirror/state";
import { bibtexEntryType, isBibtexDirective } from "@oleafly/latex";
import { type BibtexEntryHead, bibtexEntryHead } from "./bibtex-entries";
import { lexedLatexIn, type Span } from "./latex-lexical";

export const PASTED_ENTRY_STOP =
  /^\s*\\(?:begin|end|part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|usepackage|bibliography|printbibliography)\b/;

export function pastedBibtexEntry(line: string): BibtexEntryHead | null {
  const head = bibtexEntryHead(line);
  return head && (bibtexEntryType(head.type) || isBibtexDirective(head.type)) ? head : null;
}

export function embeddedBibtexIn(state: EditorState): readonly Span[] {
  return lexedLatexIn(state).bibliographies;
}

export function embeddedBibtexAt(state: EditorState, position: number): Span | null {
  return embeddedBibtexIn(state).find(({ from, to }) => from <= position && position < to) ?? null;
}
