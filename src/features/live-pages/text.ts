import type { PageText } from "@oleafly/preview/pageText";
import type { PdfOutlineItem } from "@oleafly/preview";
import type { SearchableDocument } from "@oleafly/preview/pdfSearch";
import type { LiveLink } from "./frame";

export interface LivePageText extends PageText {
  /** The links on the page, where the frames don't bring them. */
  readonly links: readonly LiveLink[] | null;
}

export interface LiveOutline {
  readonly items: PdfOutlineItem[];
  /** Where an item leads: a page, counted from 0, and points from its top. */
  placeOf: (id: string) => Promise<{ page: number; y: number } | null>;
}

/** The words on the live pages. */
export interface LiveText {
  /** Names the text of a page. Null while the page is newer than its text. */
  keyOf: (page: number) => string | null;
  read: (page: number) => Promise<LivePageText>;
  /** The whole document for a search, or null while it is being typeset. */
  document: () => SearchableDocument | null;
  /** The words of this document can't be read, so there is nothing to wait for. */
  readonly unreadable: boolean;
  outline: () => Promise<LiveOutline>;
}
