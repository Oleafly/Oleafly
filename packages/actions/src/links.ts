export interface OutputLink {
  from: number;
  to: number;
  path: string;
  line: number;
}

const MAX_LINE = 2000;
/** `file.tex:12:3`, `file.tex:12`, `file.typ:4:1`, and `"file.py", line 3`. */
const LINK =
  /(?<![\w:/\\.-])(?<path>(?:\\\\\?\\)?(?:[A-Za-z]:[\\/])?[^\s:"'<>|*?()[\]]+\.[A-Za-z][A-Za-z0-9]{0,9}):(?<line>\d{1,7})(?::\d{1,5})?|"(?<quoted>[^"<>|*?]+\.[A-Za-z][A-Za-z0-9]{0,9})", line (?<quotedLine>\d{1,7})/gu;

/** Places in a line of output that name a file and a line. */
export function outputLinks(text: string): OutputLink[] {
  if (text.length > MAX_LINE) return [];
  const links: OutputLink[] = [];
  for (const match of text.matchAll(LINK)) {
    const groups = match.groups ?? {};
    const path = groups.path ?? groups.quoted;
    const line = Number(groups.line ?? groups.quotedLine);
    if (path && line > 0) links.push({ from: match.index, to: match.index + match[0].length, path, line });
  }
  return links;
}

const MAX_WORDS = 12;

/** Where the words before `at` start, furthest first, so a file name with spaces is found whole. */
function wordStarts(text: string, at: number): number[] {
  const starts = [at];
  for (let index = at - 1; index > 0 && starts.length < MAX_WORDS; index -= 1) {
    if (/\s/u.test(text[index - 1]) && /\S/u.test(text[index])) starts.push(index);
  }
  if (at > 0 && /\S/u.test(text[0])) starts.push(0);
  return starts.reverse();
}

/** The places in a line that `resolve` knows, with their project paths. */
export function resolvedLinks(text: string, resolve: (path: string) => string | null): OutputLink[] {
  let done = 0;
  return outputLinks(text).flatMap((link) => {
    const isQuoted = text[link.from] === '"';
    for (const from of isQuoted ? [link.from] : wordStarts(text, link.from)) {
      if (from < done) continue;
      const path = resolve(text.slice(from, link.from) + link.path);
      if (path === null) continue;
      done = link.to;
      return [{ ...link, from, path }];
    }
    return [];
  });
}

/** The project file a printed path means, or null when it is somewhere else. */
export function projectPath(path: string, projectFolder: string, folder: string, files: ReadonlySet<string>): string | null {
  // Windows programs may print a full path with `\\\\?\\` in front.
  let clean = path.replaceAll("\\", "/").replace(/^\/\/\?\//u, "").replace(/^\.\//u, "");
  const root = `${projectFolder.replaceAll("\\", "/").replace(/\/$/u, "")}/`;
  if (clean.toLowerCase().startsWith(root.toLowerCase())) clean = clean.slice(root.length);
  if (files.has(clean)) return clean;
  const inside = folder && !/^(?:[A-Za-z]:)?\//u.test(clean) ? `${folder}/${clean}` : null;
  return inside && files.has(inside) ? inside : null;
}
