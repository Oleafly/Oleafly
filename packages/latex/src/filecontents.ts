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
  return header?.start === 0 ? { name: header.name, end: header.end } : null;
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

interface OpenBibliography extends Omit<EmbeddedBibliography, "to"> {
  readonly to?: undefined;
}

type Bibliography = EmbeddedBibliography | OpenBibliography;

function openedIn(line: string, at: number): Bibliography | null {
  const header = embeddedBibliographyHeader(line);
  if (!header) return null;
  const { name } = header;
  const from = at + header.end;
  const end = embeddedBibliographyEnd(line.slice(header.end));
  return end < 0 ? { name, from: at + line.length + 1 } : { name, from, to: from + end };
}

function continuedIn(open: OpenBibliography, line: string, at: number): Bibliography {
  const end = embeddedBibliographyEnd(line);
  return end < 0 ? open : { ...open, to: at + end };
}

export function embeddedBibliographiesIn(text: string): EmbeddedBibliography[] {
  if (!mentionsFilecontents(text)) return [];
  const found: EmbeddedBibliography[] = [];
  let open: OpenBibliography | null = null;
  let at = 0;
  for (const line of text.split("\n")) {
    const block: Bibliography | null = open ? continuedIn(open, line, at) : openedIn(line, at);
    at += line.length + 1;
    if (block?.to === undefined) {
      open = block;
      continue;
    }
    found.push(block);
    open = null;
  }
  if (open && open.from < at) found.push({ ...open, to: at - 1 });
  return found;
}
