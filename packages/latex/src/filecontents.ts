import { normalizeBibliographyTarget } from "./bibliography-resolve";

export interface EmbeddedBibliography {
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

export interface EmbeddedBibliographyHeader {
  readonly name: string;
  readonly start: number;
  readonly end: number;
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

export function embeddedBibliographyHeader(line: string): EmbeddedBibliographyHeader | null {
  const header = mentionsFilecontents(line) ? HEADER.exec(line) : null;
  if (!header || commentedOut(line, header.index)) return null;
  return {
    name: normalizeBibliographyTarget(header[1]),
    start: header.index,
    end: header.index + header[0].length,
  };
}

export function embeddedBibliographyAtStart(line: string): { readonly name: string; readonly end: number } | null {
  const header = embeddedBibliographyHeader(line);
  return header && header.start === 0 ? { name: header.name, end: header.end } : null;
}

export function embeddedBibliographyName(line: string): string | null {
  return embeddedBibliographyHeader(line)?.name ?? null;
}

export function embeddedBibliographyEndSpan(text: string): { readonly from: number; readonly to: number } | null {
  if (!mentionsFilecontents(text)) return null;
  const match = FOOTER.exec(text);
  return match ? { from: match.index, to: match.index + match[0].length } : null;
}

export function embeddedBibliographyEnd(line: string): number {
  return embeddedBibliographyEndSpan(line)?.from ?? -1;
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
      const header = embeddedBibliographyHeader(line);
      if (header !== null) {
        const sameLineEnd = embeddedBibliographyEnd(line.slice(header.end));
        if (sameLineEnd >= 0) {
          found.push({ name: header.name, from: at + header.end, to: at + header.end + sameLineEnd });
        } else {
          open = { name: header.name, from: next };
        }
      }
    }
    at = next;
  }
  if (open && open.from < at) found.push({ ...open, to: at - 1 });
  return found;
}

export function embeddedBibliographiesIn(text: string): EmbeddedBibliography[] {
  return mentionsFilecontents(text) ? embeddedBibliographies(text.split("\n")) : [];
}
