import type { MarkdownNodeSpec } from "tiptap-markdown";

type MarkdownIt = Parameters<NonNullable<NonNullable<MarkdownNodeSpec["parse"]>["setup"]>>[0];
export type BlockRule = Parameters<MarkdownIt["block"]["ruler"]["before"]>[2];
export type BlockState = Parameters<BlockRule>[0];

export function lineText(state: BlockState, line: number): string {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
}

export function keepLinesAsSource(state: BlockState, type: string, startLine: number, endLine: number): void {
  const raw = state.push(type, "div", 0);
  raw.block = true;
  raw.content = state.getLines(startLine, endLine, state.blkIndent, false).replace(/\n$/u, "");
  raw.map = [startLine, endLine];
}
