const DEFAULT_MAX_CHARS = 2_400;
const SHORT_LOG_CHARS = 600;
const TEX_ERROR_LOOKAHEAD = 10;
const GENERIC_ERROR_FOLLOW_LINES = 6;

const TEX_BANG = /^!\s*\S/;
const TEX_LINE_MARKER = /^l\.\d+\s/;
const TEX_HELP_BOILERPLATE =
  /^(?:See the .+ for explanation\.|Type\s+H <return>\s+for immediate help\.?|\s*\.\.\.\s*)$/;
const FILE_LINE_ERROR = /^(?:[^\s()]+:\d+:(?:\d+:)?\s|(?:error|fatal)\s*:|ERROR\s+-)/i;
const KEYWORD_ERROR =
  /\b(?:Emergency stop|Fatal error|Runaway argument|Undefined control sequence|LaTeX Error:|Missing \$ inserted|Missing \} inserted|Pandoc failed|I couldn't open|Cannot find)\b/i;
const CONTEXT_LINE = /^(?:\s*\d*\s*[|│┌├└─]|l\.\d+\s|\s*\^+|<\S|(?:=\s*)?hint:|help:|\s{2,}\S)/i;
const BOX_WARNING_LINE = /^\s*(?:Overfull|Underfull)\s+\\[vh]box\b/;
const NOISE_LINE =
  /^\s*(?:Package:|Document Class:|File:|LaTeX Font Info:|LaTeX Info:|\(\/|\(\.\/|\([A-Za-z]:\\|\[[0-9]+\]|Output written on|Transcript written on|This is (?:pdf|Xe|Lua)?TeX|restricted \\write18|entering extended mode|LaTeX2e <|\*\*\s)/;

export interface DistillLogOptions {
  readonly keepBoxWarnings?: boolean;
}

function clipTail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const prefix = "… [earlier log omitted]\n";
  const keep = Math.max(0, maxChars - prefix.length);
  return `${prefix}${text.slice(text.length - keep)}`;
}

function clipHead(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const suffix = "\n… [additional log errors omitted]";
  const keep = Math.max(0, maxChars - suffix.length);
  return `${text.slice(0, keep)}${suffix}`;
}

function takeTexBlock(lines: readonly string[], start: number): [string, number] {
  const block = [lines[start].trimEnd()];
  let index = start + 1;
  const limit = Math.min(lines.length, start + 1 + TEX_ERROR_LOOKAHEAD);
  while (index < limit) {
    const line = lines[index].trimEnd();
    if (TEX_BANG.test(line)) break;
    if (TEX_HELP_BOILERPLATE.test(line.trim()) || !line.trim()) {
      index += 1;
      continue;
    }
    if (TEX_LINE_MARKER.test(line)) {
      block.push(line);
      index += 1;
      if (index < lines.length && /^\s+\S/.test(lines[index])) {
        block.push(lines[index].trimEnd());
        index += 1;
      }
      break;
    }
    if (block.length < 5) block.push(line);
    index += 1;
  }
  return [block.join("\n"), index];
}

function takeGenericBlock(lines: readonly string[], start: number): [string, number] {
  const block = [lines[start].trimEnd()];
  let index = start + 1;
  const limit = Math.min(lines.length, start + 1 + GENERIC_ERROR_FOLLOW_LINES);
  while (index < limit) {
    const next = lines[index].trimEnd();
    if (!next.trim() || TEX_BANG.test(next) || !CONTEXT_LINE.test(next)) break;
    block.push(next);
    index += 1;
  }
  return [block.join("\n"), index];
}

function extractErrorBlocks(lines: readonly string[]): string[] {
  const seen = new Set<string>();
  const blocks: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    let taken: [string, number] | null = null;
    if (TEX_BANG.test(line)) taken = takeTexBlock(lines, index);
    else if (FILE_LINE_ERROR.test(line) || KEYWORD_ERROR.test(line)) taken = takeGenericBlock(lines, index);
    if (!taken) {
      index += 1;
      continue;
    }
    const [block, nextIndex] = taken;
    index = nextIndex;
    if (seen.has(block)) continue;
    seen.add(block);
    blocks.push(block);
  }
  return blocks;
}

function cleanedLines(lines: readonly string[], keepBoxWarnings: boolean): string {
  const kept: string[] = [];
  let lastBlank = true;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (NOISE_LINE.test(line)) continue;
    if (!keepBoxWarnings && BOX_WARNING_LINE.test(line)) continue;
    const blank = line.trim() === "";
    if (blank && lastBlank) continue;
    kept.push(line);
    lastBlank = blank;
  }
  return kept.join("\n").trim();
}

export function distillCompileLog(
  log: string,
  maxChars = DEFAULT_MAX_CHARS,
  options?: DistillLogOptions,
): string {
  const normalized = log.replaceAll("\r\n", "\n").trim();
  if (!normalized || normalized.length <= Math.min(SHORT_LOG_CHARS, maxChars)) return normalized;
  const lines = normalized.split("\n");
  const keepBoxWarnings = options?.keepBoxWarnings === true;
  const blocks = extractErrorBlocks(lines);
  if (blocks.length > 0 && !keepBoxWarnings) return clipHead(blocks.join("\n\n"), maxChars);
  const cleaned = cleanedLines(lines, keepBoxWarnings);
  if (cleaned) return clipTail(cleaned, maxChars);
  return clipTail(normalized, maxChars);
}
