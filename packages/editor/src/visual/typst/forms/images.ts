import type { SyntaxNode } from "@lezer/common";
import { callArguments, type TextRange } from "../../../typst-arguments";
import type { TypstFieldKind } from "../../../typst-forms";
import { decodeTypstString, encodeTypstString, sanitizeTypstContent } from "../../../typst-literals";

export type ImageKind = Extract<TypstFieldKind, { type: "image" }>;

export interface ImageCaption {
  readonly text: string;
  readonly source: string;
}

export interface FormImage {
  readonly path: string;
  readonly alt: string | null;
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly written: { readonly source: string; readonly path: string; readonly alt: string | null } | null;
  readonly caption: ImageCaption | null;
}

export interface ImagesLayout {
  readonly open: string;
  readonly indent: string;
  readonly close: string;
}

type Slice = (range: TextRange) => string;

const ABOUT_THE_FILE = new Set(["format", "icc", "page"]);
const SEPARATORS = new Set(["LeftParen", "RightParen", "Comma"]);

export function newFormImage(path: string): FormImage {
  return { path, alt: null, before: [], after: [], written: null, caption: null };
}

function aboutTheFile(argument: string): boolean {
  const name = /^([\p{L}_][\p{L}\p{N}_-]*)\s*:/u.exec(argument)?.[1];
  return name !== undefined && ABOUT_THE_FILE.has(name);
}

export function withFile(image: FormImage, path: string): FormImage {
  if (path === image.path) return image;
  const keep = (args: readonly string[]) => args.filter((argument) => !aboutTheFile(argument));
  return { ...image, path, alt: null, before: keep(image.before), after: keep(image.after) };
}

export function withAlt(image: FormImage, text: string): FormImage {
  return { ...image, alt: text.trim() === "" ? null : text };
}

export function captioned(image: FormImage, text: string): FormImage {
  if (text.trim() === "") return { ...image, caption: null };
  const source = image.caption?.source.startsWith('"') ? encodeTypstString(text) : `[${sanitizeTypstContent(text)}]`;
  return { ...image, caption: { text, source } };
}

export function encodeImageCall(image: FormImage): string {
  const { written } = image;
  if (written && written.path === image.path && written.alt === image.alt) return written.source;
  const alt = image.alt === null ? [] : [`alt: ${encodeTypstString(image.alt)}`];
  return `image(${[...image.before, encodeTypstString(image.path), ...image.after, ...alt].join(", ")})`;
}

export function encodeFormImage(image: FormImage, caption: boolean): string {
  const call = encodeImageCall(image);
  return caption ? `(image: ${call}, caption: ${image.caption?.source ?? "none"})` : call;
}

export function encodeImageField(kind: ImageKind, images: readonly FormImage[], layout: ImagesLayout | null): string {
  if (!kind.multiple) return images[0] ? encodeFormImage(images[0], kind.caption) : "none";
  const items = images.map((image) => encodeFormImage(image, kind.caption));
  if (items.length === 0) return "()";
  if (layout) return `(${layout.open}${items.map((item) => `${layout.indent}${item},`).join("\n")}${layout.close})`;
  return items.length === 1 ? `(${items[0]},)` : `(${items.join(", ")})`;
}

export function nodeOfRange(call: SyntaxNode, range: TextRange): SyntaxNode | null {
  let node: SyntaxNode | null = call.resolve(range.from, 1);
  while (node && node.to < range.to) node = node.parent;
  return node && node.from === range.from && node.to === range.to ? node : null;
}

function children(node: SyntaxNode): SyntaxNode[] | null {
  const items: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name.endsWith("Comment") || child.type.isError) return null;
    if (!SEPARATORS.has(child.name)) items.push(child);
  }
  return items;
}

function namedParts(node: SyntaxNode, slice: Slice): { name: string; value: SyntaxNode } | null {
  if (node.name !== "Named") return null;
  const key = node.firstChild;
  const value = node.getChild("Colon")?.nextSibling ?? null;
  return key?.name === "Ident" && value ? { name: slice(key), value } : null;
}

export function readImageCall(node: SyntaxNode, slice: Slice): FormImage | null {
  const callee = node.firstChild;
  if (node.name !== "FuncCall" || callee?.name !== "Ident" || slice(callee) !== "image") return null;
  const args = callArguments(node);
  const items = args && args.firstChild?.name === "LeftParen" ? children(args) : null;
  if (!items) return null;
  let path: string | null = null;
  let alt: string | null = null;
  const before: string[] = [];
  const after: string[] = [];
  for (const item of items) {
    const named = namedParts(item, slice);
    if (named?.name === "alt") {
      if (named.value.name === "None") continue;
      if (named.value.name !== "Str") return null;
      alt = decodeTypstString(slice(named.value));
      if (alt === null) return null;
    } else if (!named) {
      if (path !== null || item.name !== "Str") return null;
      path = decodeTypstString(slice(item));
      if (path === null) return null;
    } else {
      (path === null ? before : after).push(slice(item));
    }
  }
  if (path === null) return null;
  return { path, alt, before, after, written: { source: slice(node), path, alt }, caption: null };
}

function readCaption(node: SyntaxNode, slice: Slice): ImageCaption | null | undefined {
  const source = slice(node);
  if (node.name === "None") return null;
  if (node.name === "ContentBlock") return { text: source.slice(1, -1), source };
  if (node.name !== "Str") return undefined;
  const text = decodeTypstString(source);
  return text === null ? undefined : { text, source };
}

function readCaptioned(node: SyntaxNode, slice: Slice): FormImage | null {
  if (node.name !== "Dict") return null;
  const items = children(node);
  if (!items || items.length !== 2) return null;
  const parts = items.map((item) => namedParts(item, slice));
  const picture = parts.find((part) => part?.name === "image");
  const label = parts.find((part) => part?.name === "caption");
  if (!picture || !label) return null;
  const image = readImageCall(picture.value, slice);
  const caption = readCaption(label.value, slice);
  return image && caption !== undefined ? { ...image, caption } : null;
}

export function readFormImage(node: SyntaxNode, slice: Slice, caption: boolean): FormImage | null {
  return caption ? readCaptioned(node, slice) : readImageCall(node, slice);
}

export function readImageField(kind: ImageKind, node: SyntaxNode, slice: Slice): FormImage[] | null {
  if (!kind.multiple) {
    if (node.name === "None") return [];
    const image = readFormImage(node, slice, kind.caption);
    return image ? [image] : null;
  }
  if (node.name !== "Array") return null;
  const items = children(node);
  if (!items) return null;
  const images: FormImage[] = [];
  for (const item of items) {
    const image = readFormImage(item, slice, kind.caption);
    if (!image) return null;
    images.push(image);
  }
  return images;
}

export function imagesLayout(source: string): ImagesLayout | null {
  const open = /^\([ \t]*\r?\n([ \t]*)/u.exec(source);
  const close = /\n([ \t]*)\)$/u.exec(source);
  return open && close && source.length > 3 ? { open: "\n", indent: open[1], close: `\n${close[1]}` } : null;
}

export interface ImageTile {
  readonly key: string;
  readonly image: FormImage;
}

export function newTile(tiles: readonly ImageTile[], image: FormImage): ImageTile {
  const used = new Set(tiles.map((tile) => tile.key));
  let copy = 0;
  while (used.has(`${image.path}#${copy}`)) copy += 1;
  return { key: `${image.path}#${copy}`, image };
}

export function matchTiles(before: readonly ImageTile[], images: readonly FormImage[]): ImageTile[] {
  const left = [...before];
  const keys: (string | undefined)[] = images.map(() => undefined);
  const match = (same: (tile: FormImage, image: FormImage) => boolean) => {
    for (const [index, image] of images.entries()) {
      if (keys[index] !== undefined) continue;
      const at = left.findIndex((tile) => same(tile.image, image));
      if (at >= 0) keys[index] = left.splice(at, 1)[0].key;
    }
  };
  match((tile, image) => encodeFormImage(tile, true) === encodeFormImage(image, true));
  match((tile, image) => tile.path === image.path);
  const known = images.flatMap((image, index) => {
    const key = keys[index];
    return key === undefined ? [] : [{ key, image }];
  });
  return images.map((image, index) => {
    const key = keys[index];
    if (key !== undefined) return { key, image };
    const tile = newTile(known, image);
    known.push(tile);
    return tile;
  });
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}
