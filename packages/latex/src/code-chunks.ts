const CHUNK_HEADER = /^[ \t]*<<[^\n]*>>=[ \t\r]*$/;
const CHUNK_END = /^[ \t]*@[ \t]*(?:%.*)?\r?$/;

export const isCodeChunkHeader = (line: string): boolean => CHUNK_HEADER.test(line);
export const isCodeChunkEnd = (line: string): boolean => CHUNK_END.test(line);

export const LATEX_CODE_SOURCE = /\.(?:rnw|jnw)$/iu;

export interface CodeChunkRange {
  readonly from: number;
  readonly to: number;
}

export function codeChunkRanges(text: string): CodeChunkRange[] {
  if (!text.includes(">>=")) return [];
  const ranges: CodeChunkRange[] = [];
  let open = -1;
  let at = 0;
  for (const line of text.split("\n")) {
    const end = at + line.length;
    if (open < 0) {
      if (isCodeChunkHeader(line)) open = at;
    } else if (isCodeChunkEnd(line)) {
      ranges.push({ from: open, to: end });
      open = -1;
    }
    at = end + 1;
  }
  if (open >= 0) ranges.push({ from: open, to: text.length });
  return ranges;
}

const INLINE_CODE = "\\Sexpr{";

export function inlineCodeEnd(text: string, open: number): number | null {
  let depth = 0;
  for (let at = open; at < text.length && text[at] !== "\n"; at += 1) {
    if (text[at] === "{") depth += 1;
    else if (text[at] === "}" && --depth === 0) return at + 1;
  }
  return null;
}

function blankInlineCode(text: string): string {
  let masked = "";
  let at = 0;
  for (let found = text.indexOf(INLINE_CODE); found >= 0; found = text.indexOf(INLINE_CODE, found + 1)) {
    const open = found + INLINE_CODE.length - 1;
    const end = inlineCodeEnd(text, open);
    if (end === null || found < at) continue;
    masked += `${text.slice(at, open + 1)}${" ".repeat(end - open - 2)}}`;
    at = end;
  }
  return at === 0 ? text : masked + text.slice(at);
}

export function withoutCode(text: string): string {
  return maskCodeChunks(text).replace(/\\Sexpr\{\s*\}/gu, "??");
}

export function maskCodeChunks(text: string): string {
  let masked = "";
  let at = 0;
  for (const { from, to } of codeChunkRanges(text)) {
    masked += text.slice(at, from) + text.slice(from, to).replace(/[^\n]/gu, (character) => " ".repeat(character.length));
    at = to;
  }
  return blankInlineCode(at === 0 ? text : masked + text.slice(at));
}
