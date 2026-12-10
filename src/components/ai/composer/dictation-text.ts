const OPENS_TEXT = /[\s([{«“‘"'/]$/;
const CLOSES_TEXT = /^[\s.,;:!?)\]}»”’"']/;

export function spliceDictation(
  value: string,
  start: number,
  end: number,
  text: string,
): { value: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, value.length));
  const to = Math.max(from, Math.min(Math.max(start, end), value.length));
  const before = value.slice(0, from);
  const after = value.slice(to);
  const lead = before !== "" && !OPENS_TEXT.test(before) ? " " : "";
  const trail = after !== "" && !CLOSES_TEXT.test(after) ? " " : "";
  return {
    value: `${before}${lead}${text}${trail}${after}`,
    caret: before.length + lead.length + text.length,
  };
}
