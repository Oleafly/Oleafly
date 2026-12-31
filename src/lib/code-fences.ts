export interface SourceRange {
  from: number;
  to: number;
  complete: boolean;
}

interface ContainerLine {
  content: string;
  offset: number;
  quoteDepth: number;
  listIndent: number;
}

export interface OpenContainer {
  quoteDepth: number;
  listIndent: number;
}

function stripQuotePrefix(line: string) {
  let offset = 0;
  let quoteDepth = 0;
  while (true) {
    const quote = /^[ \t]{0,3}>[ \t]?/u.exec(line.slice(offset));
    if (!quote) break;
    offset += quote[0].length;
    quoteDepth++;
  }
  return { offset, quoteDepth };
}

export function openingContainerLine(line: string, item?: OpenContainer): ContainerLine {
  const underItem = item ? continuationContainerLine(line, item) : null;
  const quote = stripQuotePrefix(line);
  let offset = underItem?.offset ?? quote.offset;
  let listIndent = underItem?.listIndent ?? 0;
  const list = /^[ \t]{0,3}(?:[*+-]|\d{1,9}[.)])[ \t]{1,4}(?=\S|$)/u.exec(
    line.slice(offset),
  );
  if (list) {
    offset += list[0].length;
    listIndent += list[0].length;
  }
  return {
    content: line.slice(offset),
    offset,
    quoteDepth: quote.quoteDepth,
    listIndent,
  };
}

export function continuationContainerLine(
  line: string,
  container: OpenContainer,
): ContainerLine | null {
  const quote = stripQuotePrefix(line);
  if (quote.quoteDepth !== container.quoteDepth) return null;
  let offset = quote.offset;
  if (container.listIndent > 0) {
    const indent = /^[ \t]+/u.exec(line.slice(offset))?.[0].length ?? 0;
    if (indent < container.listIndent) return null;
    offset += container.listIndent;
  }
  return {
    content: line.slice(offset),
    offset,
    quoteDepth: quote.quoteDepth,
    listIndent: container.listIndent,
  };
}

interface OpenFence {
  char: "`" | "~";
  from: number;
  length: number;
  container: OpenContainer;
}

function fenceCloses(line: string, open: OpenFence): boolean {
  const logical = continuationContainerLine(line, open.container);
  const close = logical
    ? /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u.exec(logical.content)
    : null;
  return close?.[1].startsWith(open.char) === true && close[1].length >= open.length;
}

const FENCE_RUN = /^[ \t]{0,3}(`{3,}|~{3,})/u;
// The characters JavaScript treats as line ends. scanFences splits on "\n"
// and drops a final "\r", so the others can still sit inside a line.
const LINE_TERMINATOR = /[\n\r\u2028\u2029]/u;

function openingFenceRun(content: string): string | null {
  const start = FENCE_RUN.exec(content);
  if (!start || LINE_TERMINATOR.test(content)) return null;
  const run = start[1];
  if (run.startsWith("`") && content.includes("`", start[0].length)) return null;
  return run;
}

function fenceOpensAt(logical: ContainerLine, lineFrom: number): OpenFence | null {
  const run = openingFenceRun(logical.content);
  if (!run) return null;
  return {
    char: run[0] as "`" | "~",
    from: lineFrom + logical.offset + logical.content.indexOf(run),
    length: run.length,
    container: logical,
  };
}

function leaveEndedItems(items: OpenContainer[], line: string): void {
  if (!line.trim()) return;
  let item = items.at(-1);
  while (item && !continuationContainerLine(line, item)) {
    items.pop();
    item = items.at(-1);
  }
}

function fenceOpenedBy(line: string, lineFrom: number, items: OpenContainer[]): OpenFence | null {
  leaveEndedItems(items, line);
  const logical = openingContainerLine(line, items.at(-1));
  const open = fenceOpensAt(logical, lineFrom);
  if (logical.listIndent > (items.at(-1)?.listIndent ?? 0)) items.push(logical);
  return open;
}

export function scanFences(source: string): SourceRange[] {
  const ranges: SourceRange[] = [];
  let open: OpenFence | null = null;
  const items: OpenContainer[] = [];
  let lineFrom = 0;

  while (lineFrom <= source.length) {
    const lineBreak = source.indexOf("\n", lineFrom);
    const lineTo = lineBreak < 0 ? source.length : lineBreak;
    const line = source.slice(lineFrom, lineTo).replace(/\r$/u, "");

    if (open) {
      if (fenceCloses(line, open)) {
        ranges.push({ from: open.from, to: lineTo, complete: true });
        open = null;
      }
    } else {
      open = fenceOpenedBy(line, lineFrom, items);
    }

    if (lineBreak < 0) break;
    lineFrom = lineBreak + 1;
  }

  if (open) ranges.push({ from: open.from, to: source.length, complete: false });
  return ranges;
}

export function lineInsideFence(
  fences: readonly SourceRange[],
  lineFrom: number,
  lineTo: number,
): boolean {
  return fences.some((fence) => fence.from < lineTo && fence.to >= lineFrom);
}

export interface FencedLine {
  text: string;
  from: number;
  fenced: boolean;
}

export function fencedLines(source: string): FencedLine[] {
  const fences = scanFences(source);
  const lines: FencedLine[] = [];
  let fence = 0;
  let lineFrom = 0;
  while (true) {
    const lineBreak = source.indexOf("\n", lineFrom);
    const lineTo = lineBreak < 0 ? source.length : lineBreak;
    while (fence < fences.length && fences[fence].to < lineFrom) fence++;
    lines.push({
      text: source.slice(lineFrom, lineTo).replace(/\r$/u, ""),
      from: lineFrom,
      fenced: fence < fences.length && fences[fence].from < lineTo,
    });
    if (lineBreak < 0) return lines;
    lineFrom = lineBreak + 1;
  }
}

export function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.matchAll(/`+/gu)) longest = Math.max(longest, run[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

export function backtickRunEnd(text: ArrayLike<string>, start: number, max = text.length): number {
  let end = start;
  while (end < max && text[end] === "`") end++;
  return end;
}

export function codeSpanEnd(text: ArrayLike<string>, start: number, max = text.length): number | null {
  const open = backtickRunEnd(text, start, max);
  const run = open - start;
  if (run === 0) return null;
  let cursor = open;
  while (cursor < max) {
    if (text[cursor] !== "`") {
      cursor++;
      continue;
    }
    const close = backtickRunEnd(text, cursor, max);
    if (close - cursor === run) return close;
    cursor = close;
  }
  return null;
}
