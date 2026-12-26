export interface SourceEdit {
  readonly base: number;
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

export interface SourceUpdate {
  readonly revisions: Record<string, number>;
  readonly edits: Record<string, SourceEdit>;
  readonly texts: Record<string, string>;
}

interface Known {
  revision: number;
  text: string;
  /** What the engine holds, or null when it needs the whole text. */
  sent: { revision: number; text: string } | null;
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The one replacement that turns `before` into `after`, never inside a surrogate pair. */
export function spliceBetween(before: string, after: string): Omit<SourceEdit, "base"> {
  const most = Math.min(before.length, after.length);
  let from = 0;
  while (from < most && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  if (from > 0 && isHighSurrogate(before.charCodeAt(from - 1))) from--;
  let same = 0;
  while (
    same < most - from &&
    before.charCodeAt(before.length - 1 - same) === after.charCodeAt(after.length - 1 - same)
  ) {
    same++;
  }
  if (same > 0 && isLowSurrogate(before.charCodeAt(before.length - same))) same--;
  return { from, to: before.length - same, insert: after.slice(from, after.length - same) };
}

/** Commands whose effect reaches other pages: numbers, references, contents. */
const REACHES_OTHER_PAGES =
  /\\(?:(?:sub)*section|chapter|part|(?:sub)?paragraph|label|[A-Za-z]*ref|[A-Za-z]*cite[A-Za-z]*|caption|tableofcontents|listof|bib|nocite|addbibresource|include|input|index|gls|begin|end|item|newcommand|renewcommand|def|use(?:package|theme)|setcounter)/;

function linesAround(text: string, from: number, to: number): string {
  const start = text.lastIndexOf("\n", Math.max(0, from - 1)) + 1;
  const end = text.indexOf("\n", to);
  return text.slice(start, end < 0 ? text.length : end);
}

export function reachesOtherPages(before: string, after: string): boolean {
  const { from, to, insert } = spliceBetween(before, after);
  return (
    REACHES_OTHER_PAGES.test(linesAround(before, from, to)) ||
    REACHES_OTHER_PAGES.test(linesAround(after, from, from + insert.length))
  );
}

/** The editor's texts as revisions, so an edit reaches the engine as one splice. */
export class LiveSources {
  private readonly files = new Map<string, Known>();

  paths(): string[] {
    return [...this.files.keys()];
  }

  /** Takes a file's text. Returns how far its change reaches, or null for no change. */
  set(path: string, text: string): "page" | "document" | null {
    const known = this.files.get(path);
    if (!known) {
      this.files.set(path, { revision: 1, text, sent: null });
      return "document";
    }
    if (known.text === text) return null;
    const reach = reachesOtherPages(known.text, text) ? "document" : "page";
    known.revision += 1;
    known.text = text;
    return reach;
  }

  update(): SourceUpdate {
    const revisions: Record<string, number> = {};
    const edits: Record<string, SourceEdit> = {};
    const texts: Record<string, string> = {};
    for (const [path, { revision, text, sent }] of this.files) {
      revisions[path] = revision;
      if (!sent) texts[path] = text;
      else if (sent.revision !== revision) edits[path] = { base: sent.revision, ...spliceBetween(sent.text, text) };
    }
    return { revisions, edits, texts };
  }

  /** The engine holds what `update` said. Takes what was current then. */
  sent(update: SourceUpdate, textOf: ReadonlyMap<string, string>): void {
    for (const [path, revision] of Object.entries(update.revisions)) {
      const known = this.files.get(path);
      const text = textOf.get(path);
      if (known && text !== undefined) known.sent = { revision, text };
    }
  }

  /** What `update` would send now, to remember what the engine will hold. */
  snapshot(): Map<string, string> {
    return new Map([...this.files].map(([path, { text }]) => [path, text]));
  }

  /** The engine lost its copies. */
  forgetSent(): void {
    for (const known of this.files.values()) known.sent = null;
  }
}
