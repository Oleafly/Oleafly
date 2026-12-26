export interface OutputLink {
  from: number;
  to: number;
  path: string;
  line: number;
}

const MAX_LINE = 2000;
const EXTENSION = /[^.]\.[A-Za-z][A-Za-z0-9]{0,9}$/u;
const OUTSIDE_PATH = /[\s:"'<>|*?()[\]]/u;
const GOES_ON = /[\w:/\\.-]/u;
const DRIVE = /(?:\\\\\?\\)?[A-Za-z]:$/u;

/** Where the file name that ends at `end` starts, or -1. It never starts in the middle of a longer one. */
function pathStart(text: string, end: number): number {
  let from = end;
  while (from > 0 && !OUTSIDE_PATH.test(text[from - 1])) from -= 1;
  // `C:\` and the `\\?\` that Windows programs may print before it.
  const drive = /[\\/]/u.test(text[from] ?? "") ? DRIVE.exec(text.slice(Math.max(0, from - 6), from))?.[0].length ?? 0 : 0;
  for (let start = from - drive; start < end; start += 1) {
    if (start > from - drive && start < from) continue;
    if (start === 0 || !GOES_ON.test(text[start - 1])) return start;
  }
  return -1;
}

/** `file.tex:12:3`, `file.tex:12` and `file.typ:4:1`. */
function numberedLinks(text: string): OutputLink[] {
  return [...text.matchAll(/:(\d{1,7})(?::\d{1,5})?/gu)].flatMap((match) => {
    const from = pathStart(text, match.index);
    const path = from < 0 ? "" : text.slice(from, match.index);
    return EXTENSION.test(path) ? [{ from, to: match.index + match[0].length, path, line: Number(match[1]) }] : [];
  });
}

/** `"file.py", line 3`, as Python prints it. */
function quotedLinks(text: string): OutputLink[] {
  return [...text.matchAll(/", line (\d{1,7})/gu)].flatMap((match) => {
    const from = match.index > 0 ? text.lastIndexOf('"', match.index - 1) : -1;
    const path = from < 0 ? "" : text.slice(from + 1, match.index);
    return EXTENSION.test(path) && !/[<>|*?]/u.test(path) ? [{ from, to: match.index + match[0].length, path, line: Number(match[1]) }] : [];
  });
}

/** Places in a line of output that name a file and a line. */
export function outputLinks(text: string): OutputLink[] {
  if (text.length > MAX_LINE) return [];
  let end = 0;
  return [...numberedLinks(text), ...quotedLinks(text)]
    .sort((left, right) => left.from - right.from)
    .filter((link) => {
      if (link.from < end) return false;
      end = link.to;
      return link.line > 0;
    });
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
