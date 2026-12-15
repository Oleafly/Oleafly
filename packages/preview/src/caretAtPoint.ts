type CaretLookups = {
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
};

export function caretAtPoint(
  clientX: number,
  clientY: number,
  doc: Document = document,
): { node: Node | null; offset: number } {
  const lookups: CaretLookups = doc;
  const range = lookups.caretRangeFromPoint?.(clientX, clientY); // WebKit + Chromium
  if (range) return { node: range.startContainer, offset: range.startOffset };
  const pos = lookups.caretPositionFromPoint?.(clientX, clientY); // Firefox / standard
  return pos ? { node: pos.offsetNode, offset: pos.offset } : { node: null, offset: 0 };
}
