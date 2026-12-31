import type { UndoStep } from "@oleafly/editor/undo-step";
import { getEditorView, insertAtCursor, replaceRange } from "@/components/editor/cm/controller";
import { isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import { countUse } from "@/lib/app-usage";
import { formattingProfileForPath } from "@/lib/document-engine";
import {
  caretCiteSite,
  citationInsert,
  citeSiteAtCaret,
  dominantLatexCommand,
  prefersBareMarkdown,
  type CiteFormat,
  type CiteSite,
} from "@/lib/zotero/cite-syntax";
import { useFilesStore } from "@/store/files";
import { latexCiteSources } from "./zotero-cite";

function activeCiteFormat(): CiteFormat | null {
  const files = useFilesStore.getState();
  const profile = formattingProfileForPath(files.engine, files.engineLoaded, files.activePath);
  if (profile === "latex" || profile === "typst" || profile === "markdown") return profile;
  return null;
}

export function citationText(doc: string, format: CiteFormat, site: CiteSite, key: string): string {
  const prose = site.kind === "prose";
  return citationInsert(format, site, key, {
    latexCommand: prose && format === "latex" ? dominantLatexCommand(latexCiteSources(doc)) : "cite",
    markdownBare:
      prose &&
      format === "markdown" &&
      !site.bracketed &&
      prefersBareMarkdown(doc.slice(0, site.from) + doc.slice(site.to)),
  });
}

export function insertCitationKey(key: string, step?: UndoStep): string | null {
  const format = activeCiteFormat();
  const view = getEditorView();
  if (!format || !view) return null;
  const doc = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  const site = isWysiwygActive() ? caretCiteSite(from, to) : citeSiteAtCaret(doc, from, to, format);
  const text = citationText(doc, format, site, key);
  if (site.from === from && site.to === to) insertAtCursor(text, { step });
  else replaceRange(site.from, site.to, text, { step });
  countUse("doc.cite.insert");
  return text.slice(site.separator.length);
}

function citationGroup(doc: string, format: CiteFormat, site: CiteSite, keys: readonly string[]): string {
  if (format === "latex") return citationText(doc, format, site, keys.join(","));
  if (format === "markdown") {
    return `[${keys.map((key) => citationText(doc, format, { ...site, bracketed: true }, key)).join("; ")}]`;
  }
  return keys.map((key) => citationText(doc, format, site, key)).join(" ");
}

export function insertCitationKeys(keys: readonly string[], at: number): string | null {
  const format = activeCiteFormat();
  const view = getEditorView();
  if (!format || !view || keys.length === 0) return null;
  const doc = view.state.doc.toString();
  const text = citationGroup(doc, format, caretCiteSite(at, at), keys);
  const spaced = at === 0 || /\s/u.test(doc.charAt(at - 1));
  const lead = format === "latex" ? "~" : " ";
  replaceRange(at, at, spaced ? text : lead + text);
  countUse("doc.cite.insert");
  return text;
}
