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

const entersFolder = (part: Part): boolean => part.kind === "deep" || part.kind === "dirs" || (part.kind === "text" && part.char === "/");

function matches(parts: readonly Part[], path: string): boolean {
  let places = new Uint8Array(parts.length + 1);
  let next = new Uint8Array(parts.length + 1);
  const enter = (set: Uint8Array, place: number) => {
    for (let at = place; set[at] === 0; at += 1) {
      set[at] = 1;
      const kind = parts[at]?.kind;
      if (kind !== "star" && kind !== "deep" && kind !== "dirs") return;
    }
  };
  const folders: number[] = [];
  enter(places, 0);
  for (const char of path) {
    next.fill(0);
    folders.length = 0;
    let covered = false;
    for (let place = parts.length - 1; place >= 0; place -= 1) {
      const part = parts[place];
      if (entersFolder(part)) covered = false;
      if (covered || places[place] === 0) continue;
      covered = part.kind === "star";
      if (part.kind === "text") {
        if (part.char === char) enter(next, place + 1);
      } else if (part.kind === "any") {
        if (char !== "/") enter(next, place + 1);
      } else if (part.kind === "dirs") {
        folders.push(place);
        if (char === "/") enter(next, place + 1);
      } else if (part.kind === "deep" || char !== "/") enter(next, place);
      if (part.kind === "deep") break;
    }
    for (const place of folders) next[place] = 1;
    if (!next.includes(1)) return false;
    [places, next] = [next, places];
  }
  return places[parts.length] === 1;
}

const MAX_PATTERN = 200;

export function matchingFiles(pattern: string, paths: readonly string[]): string[] {
  if (pattern.length > MAX_PATTERN) return [];
  const parts = partsOf(pattern.replaceAll("\\", "/").replace(/^\.\//u, "").replace(/(?:\*\*\/)+/gu, "**/"));
  return paths.filter((path) => matches(parts, path));
}
