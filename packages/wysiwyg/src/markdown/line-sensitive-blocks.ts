import type { MarkdownNodeSpec } from "tiptap-markdown";
import { type BlockRule, type BlockState, keepLinesAsSource, lineText } from "./block-source";
import { markdownParseContext } from "./engine";

type MarkdownIt = Parameters<NonNullable<NonNullable<MarkdownNodeSpec["parse"]>["setup"]>>[0];

const LINE_SENSITIVE_BLOCK = "line_sensitive_block";
const LINE_BLOCK = /^\|(?:[ \t]|$)/u;
const TEX_ENVIRONMENT = /^\\begin\{[^{}\n]+\}/u;
const DEFINITION_MARKER = /^[:~](?:[ \t]|$)/u;
const FANCY_LIST_MARKER =
  /^(?:\(@[\p{L}\p{N}_-]*\)[ \t]|\(?(?:#|[a-z]|[ivxlcdm]{1,6}|[IVXLCDM]{1,6})[.)][ \t]|[A-Z]\)[ \t]|[A-Z]\.(?: {2}|\t))/u;
const GRID_TABLE_RULE = /^\+(?:[-=:]+\+)+[ \t]*$/u;
const LONE_SHORTCODE = /^\{\{<[^\n]*>\}\}[ \t]*$/u;

function laterLineKeepsSource(text: string, indent: number): boolean {
  return (indent <= 2 && DEFINITION_MARKER.test(text)) || LONE_SHORTCODE.test(text);
}

function paragraphEnd(state: BlockState, startLine: number, endLine: number): { end: number; sensitive: boolean } {
  const terminators = state.md.block.ruler.getRules("paragraph");
  const parentType = state.parentType;
  state.parentType = "paragraph";
  let sensitive = false;
  let line = startLine + 1;
  for (; line < endLine && !state.isEmpty(line); line++) {
    const indent = state.sCount[line] - state.blkIndent;
    if (indent > 3 || state.sCount[line] < 0) continue;
    if (terminators.some((rule) => rule(state, line, endLine, true))) break;
    sensitive ||= laterLineKeepsSource(lineText(state, line), indent);
  }
  state.parentType = parentType;
  return { end: line, sensitive };
}

const lineSensitiveBlock: BlockRule = (state, startLine, endLine, silent) => {
  if (silent || !markdownParseContext().pandoc || state.sCount[startLine] - state.blkIndent >= 4) return false;
  const first = lineText(state, startLine);
  const { end, sensitive } = paragraphEnd(state, startLine, endLine);
  const multiline = end - startLine > 1;
  const keep =
    LINE_BLOCK.test(first) ||
    TEX_ENVIRONMENT.test(first) ||
    (multiline && (sensitive || FANCY_LIST_MARKER.test(first) || GRID_TABLE_RULE.test(first) || LONE_SHORTCODE.test(first)));
  if (!keep) return false;
  keepLinesAsSource(state, LINE_SENSITIVE_BLOCK, startLine, end);
  state.line = end;
  return true;
};

export function setupLineSensitiveBlocks(md: MarkdownIt, render: (source: string) => string): void {
  md.block.ruler.before("paragraph", LINE_SENSITIVE_BLOCK, lineSensitiveBlock);
  md.renderer.rules[LINE_SENSITIVE_BLOCK] = (tokens, index) => render(tokens[index].content);
}
