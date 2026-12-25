/** `dirs` is `**` with its slash, `deep` is any other `**`, `star` is `*` and `any` is `?`. */
type Part = { kind: "text"; char: string } | { kind: "any" | "star" | "deep" | "dirs" };

function partsOf(pattern: string): Part[] {
  const parts: Part[] = [];
  const chars = [...pattern];
  for (let index = 0; index < chars.length; index += 1) {
    if (chars[index] === "?") parts.push({ kind: "any" });
    else if (chars[index] !== "*") parts.push({ kind: "text", char: chars[index] });
    else if (chars[index + 1] !== "*") parts.push({ kind: "star" });
    else {
      const dirs = chars[index + 2] === "/";
      parts.push({ kind: dirs ? "dirs" : "deep" });
      index += dirs ? 2 : 1;
    }
  }
  return parts;
}

/**
 * Walks the path once with every place in the pattern it could be at. The time
 * grows with the lengths only, so no pattern in a shared file can hang the app.
 */
function matches(parts: readonly Part[], path: string): boolean {
  let places = new Set<number>();
  const enter = (set: Set<number>, place: number) => {
    let next = place;
    while (!set.has(next)) {
      set.add(next);
      const kind = parts[next]?.kind;
      // These can also stand for nothing.
      if (kind !== "star" && kind !== "deep" && kind !== "dirs") return;
      next += 1;
    }
  };
  enter(places, 0);
  for (const char of path) {
    const next = new Set<number>();
    const insideFolders: number[] = [];
    for (const place of places) {
      const part = parts[place];
      if (!part) continue;
      if (part.kind === "text") {
        if (part.char === char) enter(next, place + 1);
      } else if (part.kind === "any") {
        if (char !== "/") enter(next, place + 1);
      } else if (part.kind === "dirs") {
        insideFolders.push(place);
        if (char === "/") enter(next, place + 1);
      } else if (part.kind === "deep" || char !== "/") enter(next, place);
    }
    // In the middle of a folder's name, what follows can't start yet.
    for (const place of insideFolders) next.add(place);
    if (next.size === 0) return false;
    places = next;
  }
  return places.has(parts.length);
}

const MAX_PATTERN = 200;

/** Matches project paths the way a shell would: `*.tex` stays in the project folder, `**` goes into folders. */
export function matchingFiles(pattern: string, paths: readonly string[]): string[] {
  if (pattern.length > MAX_PATTERN) return [];
  const parts = partsOf(pattern.replaceAll("\\", "/").replace(/^\.\//u, "").replace(/(?:\*\*\/)+/gu, "**/"));
  return paths.filter((path) => matches(parts, path));
}
