export type LogStream = "out" | "err";

export interface LogLine {
  text: string;
  stream: LogStream;
}

export interface LogSnapshot {
  blocks: readonly (readonly LogLine[])[];
  /** Lines and characters left out, so a flood of output can't fill memory. */
  droppedLines: number;
  skippedBytes: number;
  /** The block that the skipped output comes before. */
  skippedAt: number;
}

const BLOCK_LINES = 200;
const MAX_LINES = 5000;
const MAX_LINE = 4000;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal colour and cursor codes start with ESC
const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\^_])/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: a code cut off by the end of a chunk
const OPEN_ESCAPE = /\u001b(?:\[[0-?]*[ -/]*|\][^\u0007\u001b]*)?$/u;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the other control characters draw nothing
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/** A progress bar goes back with `\r` and writes over itself. Only its last state is kept. */
function shown(raw: string): string {
  const bare = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
  return bare.slice(bare.lastIndexOf("\r") + 1).replace(OPEN_ESCAPE, "").replace(CONTROLS, "");
}

/** The output of one step. Appending copies only the last block, so long logs stay quick. */
export class StepLog {
  private blocks: (readonly LogLine[])[] = [];
  private open: { raw: string; stream: LogStream; started: boolean } = { raw: "", stream: "out", started: false };
  private droppedLines = 0;
  private skippedBytes = 0;
  private skippedAt = -1;
  private listeners = new Set<() => void>();
  private snapshot: LogSnapshot = { blocks: [], droppedLines: 0, skippedBytes: 0, skippedAt: -1 };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LogSnapshot => this.snapshot;

  append(text: string, stream: LogStream): void {
    if (!text) return;
    if (this.open.started && this.open.stream !== stream && this.open.raw) this.closeLine();
    this.open.stream = stream;
    const joined = (this.open.raw + text).replace(ESCAPES, "");
    const cut = OPEN_ESCAPE.exec(joined);
    const parts = (cut ? joined.slice(0, cut.index) : joined).split("\n");
    const last = parts.pop() ?? "";
    for (const part of parts) {
      this.setOpen(part);
      this.closeLine();
    }
    this.setOpen(last + (cut ? cut[0] : ""));
    this.publish();
  }

  skip(bytes: number): void {
    if (this.open.started) this.closeLine();
    this.skippedBytes += bytes;
    this.skippedAt = this.blocks.length;
    this.publish();
  }

  get isEmpty(): boolean {
    return this.blocks.length === 0;
  }

  text(): string {
    return this.blocks.flatMap((block) => block.map((line) => line.text)).join("\n");
  }

  private setOpen(raw: string): void {
    let rest = raw;
    while (rest.length > MAX_LINE && !rest.includes("\r")) {
      this.draw(rest.slice(0, MAX_LINE));
      this.closeLine();
      rest = rest.slice(MAX_LINE);
    }
    this.draw(rest.length > MAX_LINE * 4 ? rest.slice(-MAX_LINE) : rest);
  }

  private draw(raw: string): void {
    const { stream } = this.open;
    if (raw === "" && !this.open.started) {
      this.open.raw = "";
      return;
    }
    const line = { text: shown(raw), stream };
    const block = this.blocks.at(-1);
    if (this.open.started && block) this.blocks[this.blocks.length - 1] = [...block.slice(0, -1), line];
    else if (block && block.length < BLOCK_LINES && this.blocks.length !== this.skippedAt) this.blocks[this.blocks.length - 1] = [...block, line];
    else this.blocks.push([line]);
    this.open = { raw, stream, started: true };
  }

  private closeLine(): void {
    if (!this.open.started) this.draw("\r");
    this.open = { raw: "", stream: this.open.stream, started: false };
    if (this.blocks.length * BLOCK_LINES <= MAX_LINES + BLOCK_LINES) return;
    this.droppedLines += this.blocks.shift()?.length ?? 0;
    if (this.skippedAt > 0) this.skippedAt -= 1;
  }

  private publish(): void {
    this.snapshot = { blocks: [...this.blocks], droppedLines: this.droppedLines, skippedBytes: this.skippedBytes, skippedAt: this.skippedAt };
    for (const listener of this.listeners) listener();
  }
}
