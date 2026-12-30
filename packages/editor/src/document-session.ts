export interface Utf16Edit {
  from: number;
  to: number;
  insert: string;
}

export type LocalOrigin = "undo" | "redo" | "cut" | "paste" | "assistant";

export interface RemoteChange {
  edits: Utf16Edit[];
  version: number;
}

export interface DocumentSession {
  readonly path: string;
  readonly readOnly: boolean;
  version(): number;
  text(): string;
  applyLocal(edits: Utf16Edit[], baseVersion: number, origin?: LocalOrigin): void;
  subscribe(listener: (change: RemoteChange) => void): () => void;
  subscribeLocal?(listener: (change: RemoteChange) => void): () => void;
  holdLocal?(): void;
  releaseLocal?(): void;
  subscribeMove?(listener: (path: string) => void): () => void;
}

export function subscribeEdits(
  session: Pick<DocumentSession, "subscribe" | "subscribeLocal">,
  remote: (change: RemoteChange) => void,
  local: (change: RemoteChange) => void,
): () => void {
  const stopRemote = session.subscribe(remote);
  const stopLocal = session.subscribeLocal?.(local);
  return () => {
    stopRemote();
    stopLocal?.();
  };
}

function splitsSurrogatePair(text: string, position: number): boolean {
  const point = text.codePointAt(position - 1);
  return point !== undefined && point > 0xffff;
}

function checkEdits(text: string, edits: readonly Utf16Edit[]): void {
  let previousEnd = 0;
  for (const edit of edits) {
    if (!Number.isSafeInteger(edit.from) || !Number.isSafeInteger(edit.to)) {
      throw new RangeError("Edit offsets must be whole numbers.");
    }
    if (edit.from < previousEnd || edit.to < edit.from || edit.to > text.length) {
      throw new RangeError("Edits must be in order and inside the text.");
    }
    if (splitsSurrogatePair(text, edit.from) || splitsSurrogatePair(text, edit.to)) {
      throw new RangeError("Edits must not split a surrogate pair.");
    }
    if (edit.insert.includes("\r")) {
      throw new RangeError("Edits must use LF line breaks.");
    }
    previousEnd = edit.to;
  }
}

function applyEdits(text: string, edits: readonly Utf16Edit[]): string {
  let result = "";
  let position = 0;
  for (const edit of edits) {
    result += text.slice(position, edit.from) + edit.insert;
    position = edit.to;
  }
  return result + text.slice(position);
}

export class LocalDocumentSession implements DocumentSession {
  readonly path: string;
  readonly readOnly: boolean;
  private content: string;
  private revision = 0;
  private readonly listeners = new Set<(change: RemoteChange) => void>();
  private readonly localListeners = new Set<(change: RemoteChange) => void>();

  constructor(path: string, text: string, readOnly = false) {
    this.path = path;
    this.content = text.replace(/\r\n?/gu, "\n");
    this.readOnly = readOnly;
  }

  version(): number {
    return this.revision;
  }

  text(): string {
    return this.content;
  }

  applyLocal(edits: Utf16Edit[], baseVersion: number): void {
    if (this.readOnly) throw new Error(`${this.path} is read-only.`);
    if (baseVersion !== this.revision) {
      throw new Error(
        `Edits to ${this.path} are based on version ${baseVersion}, but the document is at version ${this.revision}.`,
      );
    }
    this.tell(this.localListeners, edits);
  }

  pushRemote(edits: Utf16Edit[]): void {
    this.tell(this.listeners, edits);
  }

  subscribe(listener: (change: RemoteChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeLocal(listener: (change: RemoteChange) => void): () => void {
    this.localListeners.add(listener);
    return () => {
      this.localListeners.delete(listener);
    };
  }

  private tell(listeners: ReadonlySet<(change: RemoteChange) => void>, edits: readonly Utf16Edit[]): void {
    if (!this.apply(edits)) return;
    const change: RemoteChange = { edits: edits.map((edit) => ({ ...edit })), version: this.revision };
    for (const listener of Array.from(listeners)) listener(change);
  }

  private apply(edits: readonly Utf16Edit[]): boolean {
    if (edits.length === 0) return false;
    checkEdits(this.content, edits);
    this.content = applyEdits(this.content, edits);
    this.revision += 1;
    return true;
  }
}
