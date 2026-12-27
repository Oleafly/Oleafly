import { bodyUses } from "./body";
import { formulaHasFields } from "./formula";
import type { BodyNode } from "./types";

type Field = Extract<BodyNode, { kind: "field" }>;
type Variable = Extract<BodyNode, { kind: "variable" }>;

export interface Affixes {
  before: string;
  after: string;
}

const MOST_AFFIXES = 64;

function isSelection(node: BodyNode): node is Variable {
  return node.kind === "variable" && node.name === "SELECTION" && node.regex === undefined;
}

function everyNode(nodes: readonly BodyNode[], visit: (node: BodyNode) => void): void {
  for (const node of nodes) {
    visit(node);
    if (node.kind === "field") everyNode(node.placeholder, visit);
    if (node.kind === "variable") everyNode(node.fallback, visit);
  }
}

/** Whether something is left to fill in once the snippet is in the document. */
export function bodyHasFields(nodes: readonly BodyNode[]): boolean {
  let found = false;
  everyNode(nodes, (node) => {
    if (node.kind === "formula" ? formulaHasFields(node.source) : "index" in node && node.index !== 0) found = true;
  });
  return found;
}

/**
 * The field for selected text in a snippet that doesn't say where it goes: the
 * first empty one, then a `$0` with text after it, then the only field there is.
 * With several filled-in fields nobody can tell, so there is none.
 */
function fieldForSelection(nodes: readonly BodyNode[]): number | null {
  const fields = new Map<number, Field>();
  const mirrored = new Set<number>();
  everyNode(nodes, (node) => {
    if (node.kind === "field" && !fields.has(node.index)) fields.set(node.index, node);
    if (node.kind === "mirror") mirrored.add(node.index);
  });
  const numbered = [...fields.values()].filter(({ index }) => index > 0).sort((a, b) => a.index - b.index);
  const empty = numbered.find(({ index, placeholder }) => placeholder.length === 0 && !mirrored.has(index));
  if (empty) return empty.index;
  const exit = nodes.findIndex((node) => node.kind === "field" && node.index === 0);
  if (exit >= 0 && nodes.slice(exit + 1).some((node) => node.kind !== "text" || node.text.trim() !== "")) return 0;
  if (numbered.length === 1) return numbered[0].index;
  return numbered.length === 0 && fields.has(0) ? 0 : null;
}

/** The body with a place for the selected text, or null when it has none and replaces the text. */
export function bodyForSelection(nodes: BodyNode[]): BodyNode[] | null {
  if (bodyUses(nodes, "SELECTION")) return nodes;
  const index = fieldForSelection(nodes);
  if (index === null) return null;
  const fill = (list: BodyNode[]): BodyNode[] =>
    list.map((node) => {
      if (node.kind !== "field") return node;
      if (node.index !== index) return { ...node, placeholder: fill(node.placeholder) };
      return { ...node, placeholder: [{ kind: "variable", name: "SELECTION", fallback: node.placeholder }] };
    });
  return fill(nodes);
}

function onlySelection(node: BodyNode): boolean {
  return node.kind === "field" && node.placeholder.length === 1 && isSelection(node.placeholder[0]);
}

/** With nothing selected, the place for the selection becomes a field, so the cursor lands in it. */
export function bodyWithoutSelection(nodes: BodyNode[]): BodyNode[] {
  if (!nodes.some(isSelection)) return nodes;
  let highest = 0;
  let index = 0;
  everyNode(nodes, (node) => {
    if (!("index" in node)) return;
    highest = Math.max(highest, node.index);
    if (index === 0 && onlySelection(node)) index = node.index;
  });
  return nodes.map((node) => {
    if (!isSelection(node)) return node;
    if (index !== 0) return { kind: "mirror", index };
    index = highest + 1;
    return { kind: "field", index, placeholder: node.fallback };
  });
}

/**
 * The text a snippet puts before and after a selection, once for each of its
 * choices. Null for a snippet that does more than that, or that adds lines.
 */
export function wrapAffixes(nodes: readonly BodyNode[]): Affixes[] | null {
  let before: string[] = [""];
  let after: string[] | null = null;
  for (const node of nodes) {
    if (isSelection(node) || onlySelection(node)) {
      if (after) return null;
      after = [""];
      continue;
    }
    let texts: readonly string[];
    if (node.kind === "text") texts = [node.text];
    else if (node.kind === "choice") texts = node.options;
    else if (node.kind === "field" && node.index === 0 && node.placeholder.length === 0) texts = [""];
    else return null;
    const longer: string[] = (after ?? before).flatMap((start) => texts.map((text) => start + text));
    if (longer.length > MOST_AFFIXES || longer.some((text) => /[\n\t]/u.test(text))) return null;
    if (after) after = longer;
    else before = longer;
  }
  const ends = after;
  if (!ends || before.length * ends.length > MOST_AFFIXES) return null;
  const affixes = before.flatMap((start) => ends.map((end) => ({ before: start, after: end })));
  return affixes.every(({ before: start, after: end }) => (start + end).trim() !== "") ? affixes : null;
}

const OPENERS: Readonly<Record<string, string>> = { "}": "{", "]": "[", ")": "(" };

/** Whether `after` closes what `before` opened, and not something inside or between. */
function closesOnlyAtTheEnd(inner: string, after: string): boolean {
  if (after === "") return true;
  const closer = after.trimStart()[0];
  const opener = OPENERS[closer];
  if (!opener) return !inner.includes(after);
  let depth = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index];
    if (char === "\\") index += 1;
    else if (char === opener) depth += 1;
    else if (char === closer) {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/** `**bold**` also starts with the `*` of italics, so a longer run of the same mark isn't this one. */
function sameMark(run: number, mark: string): boolean {
  return run === mark.length || (run >= 3 && (mark.startsWith("*") || mark.startsWith("_")));
}

/** How many times `char` stands at the end of the text. */
function runAtEnd(text: string, char: string): number {
  let run = 0;
  while (text[text.length - 1 - run] === char) run += 1;
  return run;
}

function startsMark(before: string, textBefore: string): boolean {
  const char = before[0];
  if (!char) return true;
  if (char === "\\") return runAtEnd(textBefore, char) % 2 === 0;
  if ([...before].some((other) => other !== char)) return true;
  return sameMark(before.length + runAtEnd(textBefore, char), before);
}

export interface Wrapping {
  /** Whether it is around the text rather than part of it. */
  outside: boolean;
  affixes: Affixes;
}

/** Finds the wrapping around or inside the selected text, so using a snippet again can take it off. */
export function findWrapping(text: string, textBefore: string, textAfter: string, affixes: readonly Affixes[]): Wrapping | null {
  for (const pair of affixes) {
    const { before, after } = pair;
    const room = textBefore.length - before.length;
    if (
      textBefore.endsWith(before) &&
      textAfter.startsWith(after) &&
      startsMark(before, textBefore.slice(0, room)) &&
      closesOnlyAtTheEnd(text, after)
    ) {
      return { outside: true, affixes: pair };
    }
    if (
      text.length >= before.length + after.length &&
      text.startsWith(before) &&
      text.endsWith(after) &&
      insideMark(text, before) &&
      closesOnlyAtTheEnd(text.slice(before.length, text.length - after.length), after)
    ) {
      return { outside: false, affixes: pair };
    }
  }
  return null;
}

function insideMark(text: string, before: string): boolean {
  const char = before[0];
  if (!char || [...before].some((other) => other !== char)) return true;
  let run = 0;
  while (text[run] === char) run += 1;
  return sameMark(run, before);
}
