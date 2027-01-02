export interface ReplaceQuery {
  readonly find: string;
  readonly replace: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly regex: boolean;
  readonly files: string;
}

export interface ReplaceMatch {
  readonly file: string;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly line: number;
  readonly before: string;
  readonly found: string;
  readonly after: string;
}

export interface ReplacePlan {
  readonly matches: readonly ReplaceMatch[];
  readonly limited: boolean;
}

export const MATCH_LIMIT = 5000;
const CONTEXT = 60;
const FILE_LIMIT = 5 * 1024 * 1024;
const WORD_BEFORE = String.raw`(?<![\p{L}\p{M}\p{N}_])`;
const WORD_AFTER = String.raw`(?![\p{L}\p{M}\p{N}_])`;

function escaped(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/]/gu, String.raw`\$&`);
}

export function searchPattern(query: ReplaceQuery): RegExp | null {
  if (query.find === "") return null;
  const body = query.regex ? query.find : escaped(query.find);
  const source = query.wholeWord ? `${WORD_BEFORE}(?:${body})${WORD_AFTER}` : body;
  return new RegExp(source, `gmu${query.matchCase ? "" : "i"}`);
}

export function patternProblem(query: ReplaceQuery): string | null {
  try {
    searchPattern(query);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message.replace(/^Invalid regular expression: (?:\/.*\/\w*: )?/u, "") : String(error);
  }
}

const REFERENCE = /\\([\\nt$])|\$(?:(\$)|(&)|(\d{1,2})|<([^>]+)>)/gu;

export function replacementFor(match: RegExpExecArray, query: ReplaceQuery): string {
  if (!query.regex) return query.replace;
  return query.replace.replace(REFERENCE, (whole: string, escaped?: string, dollar?: string, all?: string, group?: string, name?: string) => {
    if (escaped) return { n: "\n", t: "\t" }[escaped] ?? escaped;
    if (dollar) return "$";
    if (all) return match[0];
    if (name) return match.groups?.[name] ?? "";
    const index = Number(group);
    return index > 0 && index < match.length ? (match[index] ?? "") : whole;
  });
}

function fileFilter(pattern: string): (file: string) => boolean {
  const parts = pattern.split(/[,;\s]+/u).filter(Boolean);
  if (parts.length === 0) return () => true;
  const tests = parts.map((part) => {
    if (!/[*?]/u.test(part)) return (file: string) => file.toLowerCase().includes(part.toLowerCase());
    const source = escaped(part)
      .replaceAll(String.raw`\*\*`, ".*")
      .replaceAll(String.raw`\*`, "[^/]*")
      .replaceAll(String.raw`\?`, "[^/]");
    const expression = new RegExp(`(?:^|/)${source}$`, "iu");
    return (file: string) => expression.test(file);
  });
  return (file) => tests.some((test) => test(file));
}

export function planReplace(texts: Readonly<Record<string, string>>, query: ReplaceQuery): ReplacePlan {
  const matches: ReplaceMatch[] = [];
  const included = fileFilter(query.files);
  for (const file of Object.keys(texts).sort((left, right) => left.localeCompare(right))) {
    const text = texts[file];
    if (!included(file) || text.length > FILE_LIMIT) continue;
    const pattern = searchPattern(query);
    if (!pattern) break;
    let line = 1;
    let counted = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      if (match[0] === "") {
        pattern.lastIndex += 1;
        continue;
      }
      const from = match.index;
      const to = from + match[0].length;
      for (let at = text.indexOf("\n", counted); at >= 0 && at < from; at = text.indexOf("\n", at + 1)) line += 1;
      counted = from;
      const start = text.lastIndexOf("\n", from - 1) + 1;
      const end = text.indexOf("\n", to);
      matches.push({
        file,
        from,
        to,
        insert: replacementFor(match, query),
        line,
        before: text.slice(Math.max(start, from - CONTEXT), from).trimStart(),
        found: match[0],
        after: text.slice(to, Math.min(end < 0 ? text.length : end, to + CONTEXT)).trimEnd(),
      });
      if (matches.length >= MATCH_LIMIT) return { matches, limited: true };
    }
  }
  return { matches, limited: false };
}

export interface FileEdit {
  readonly file: string;
  readonly from: number;
  readonly to: number;
  readonly newText: string;
}

export function editsOf(matches: readonly ReplaceMatch[]): FileEdit[] {
  return matches.map(({ file, from, to, insert }) => ({ file, from, to, newText: insert }));
}

export interface ReplaceUndo {
  readonly edits: readonly FileEdit[];
  readonly texts: Readonly<Record<string, string>>;
}

export function undoOf(matches: readonly ReplaceMatch[], texts: Readonly<Record<string, string>>): ReplaceUndo {
  const edits: FileEdit[] = [];
  const replaced: Record<string, string> = {};
  for (const [index, { file, from, to, insert, found }] of matches.entries()) {
    const previous = matches[index - 1];
    const text = (replaced[file] ?? "") + texts[file].slice(previous?.file === file ? previous.to : 0, from);
    edits.push({ file, from: text.length, to: text.length + insert.length, newText: found });
    replaced[file] = text + insert;
    if (matches[index + 1]?.file !== file) replaced[file] += texts[file].slice(to);
  }
  return { edits, texts: replaced };
}
