import { normalizeBibliographyTarget } from "./bibliography-resolve";

export interface EmbeddedBibliography {
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

const MARKER = "filecontents";
const HEADER = /\\begin\s*\{filecontents\*?\}\s*(?:\[[^[\]]*\]\s*)?\{([^{}]*\.[bB][iI][bB]"?)\s*\}/;
const FOOTER = /\\end\s*\{filecontents\*?\}/;

export function mentionsFilecontents(text: string): boolean {
  return text.includes(MARKER);
}

function commentedOut(line: string, at: number): boolean {
  for (let index = 0; index < at; index += 1) {
    if (line[index] === "\\") index += 1;
    else if (line[index] === "%") return true;
  }
  return false;
}

export function embeddedBibliographyName(line: string): string | null {
  const header = mentionsFilecontents(line) ? HEADER.exec(line) : null;
  return header && !commentedOut(line, header.index) ? normalizeBibliographyTarget(header[1]) : null;
}

export function embeddedBibliographyEnd(line: string): number {
  return mentionsFilecontents(line) ? line.search(FOOTER) : -1;
}

export function embeddedBibliographies(lines: Iterable<string>): EmbeddedBibliography[] {
  const found: EmbeddedBibliography[] = [];
  let open: { readonly name: string; readonly from: number } | null = null;
  let at = 0;
  for (const line of lines) {
    const next = at + line.length + 1;
    if (open) {
      const end = embeddedBibliographyEnd(line);
      if (end >= 0) {
        found.push({ ...open, to: at + end });
        open = null;
      }
    } else {
      const name = embeddedBibliographyName(line);
      if (name !== null) open = { name, from: next };
    }
    at = next;
  }
  if (open && open.from < at) found.push({ ...open, to: at - 1 });
  return found;
}

export function embeddedBibliographiesIn(text: string): EmbeddedBibliography[] {
  return mentionsFilecontents(text) ? embeddedBibliographies(text.split("\n")) : [];
}
