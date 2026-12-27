import { markdownToProse, maskToProse, typstToProse } from "@oleafly/editor";
import type { OutlineItem } from "./outline";

const READ_CHARS = 1500;
const EXCERPT_CHARS = 280;

function toProse(file: string, source: string): string {
  if (/\.typ$/iu.test(file)) return typstToProse(source).prose;
  if (/\.(?:latex|ltx|rnw|jnw|tex)$/iu.test(file)) return maskToProse(source).prose;
  return markdownToProse(source).prose;
}

export function outlineExcerpt(
  texts: Readonly<Record<string, string>>,
  items: readonly OutlineItem[],
  at: number,
): string {
  const item = items[at];
  const text = texts[item.file] ?? "";
  const start = text.indexOf("\n", item.to);
  if (start < 0) return "";
  const next = items.find((other) => other.file === item.file && other.from > item.from);
  const end = Math.min(next?.from ?? text.length, start + READ_CHARS);
  return toProse(item.file, text.slice(start, end)).slice(0, EXCERPT_CHARS);
}
