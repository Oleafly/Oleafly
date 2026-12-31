import { characterWidth } from "./text-width";

const TAB = 0x09;
const SPACE = 0x20;
const NO_BREAK_SPACE = 0xa0;
const LAST_SINGLE_UNIT = 0xffff;

export interface RoleSpan {
  readonly from: number;
  readonly to: number;
  readonly role: number;
}

export interface RowLimits {
  readonly columns: number;
  readonly rows: number;
  readonly tabSize: number;
}

export type DrawRun = (row: number, column: number, width: number, role: number) => void;

class RowPen {
  private row = 0;
  private column = 0;

  constructor(
    private readonly text: string,
    private readonly limits: RowLimits,
    private readonly draw: DrawRun,
  ) {}

  get done(): boolean {
    return this.row >= this.limits.rows;
  }

  startWord(from: number): number {
    const { columns, rows } = this.limits;
    let width = 0;
    let end = from;
    for (let code = codeAt(this.text, end); !isBlank(code); code = codeAt(this.text, end)) {
      width += characterWidth(code);
      end += unitsOf(code);
    }
    if (rows > 1 && this.column > 0 && this.column + width > columns) this.breakRow();
    return end;
  }

  write(from: number, to: number, role: number): number {
    const { columns } = this.limits;
    let room = columns - this.column;
    let width = 0;
    let at = from;
    while (at < to) {
      const code = codeAt(this.text, at);
      const next = characterWidth(code);
      if (width + next > room) {
        this.advance(width, role);
        this.breakRow();
        if (this.done) return at;
        width = 0;
        room = columns;
      }
      width += next;
      at += unitsOf(code);
    }
    this.advance(width, role);
    return at;
  }

  skip(blank: number): void {
    const { tabSize } = this.limits;
    this.column += blank === TAB ? tabSize - (this.column % tabSize) : 1;
  }

  private advance(width: number, role: number): void {
    if (width > 0) this.draw(this.row, this.column, width, role);
    this.column += width;
  }

  private breakRow(): void {
    this.row += 1;
    this.column = 0;
  }
}

class RoleRuns {
  private next = 0;

  constructor(private readonly spans: readonly RoleSpan[]) {}

  from(at: number): { readonly role: number; readonly to: number } {
    while (this.next < this.spans.length && this.spans[this.next].to <= at) this.next += 1;
    const span = this.spans[this.next];
    if (!span) return { role: 0, to: Number.POSITIVE_INFINITY };
    return span.from <= at ? span : { role: 0, to: span.from };
  }
}

function codeAt(text: string, at: number): number {
  return text.codePointAt(at) ?? SPACE;
}

function isBlank(code: number): boolean {
  return code === SPACE || code === TAB || code === NO_BREAK_SPACE;
}

function unitsOf(code: number): number {
  return code > LAST_SINGLE_UNIT ? 2 : 1;
}

export function layoutLine(text: string, spans: readonly RoleSpan[], limits: RowLimits, draw: DrawRun): void {
  const pen = new RowPen(text, limits, draw);
  const runs = new RoleRuns(spans);
  let at = 0;
  while (at < text.length && !pen.done) {
    const code = codeAt(text, at);
    if (isBlank(code)) {
      pen.skip(code);
      at += 1;
      continue;
    }
    const end = pen.startWord(at);
    while (at < end && !pen.done) {
      const { role, to } = runs.from(at);
      at = pen.write(at, Math.min(to, end), role);
    }
  }
}

export interface MinimapGeometry {
  readonly offset: number;
  readonly slider: { readonly top: number; readonly height: number };
  readonly travel: number;
  readonly limit: number;
}

export interface MinimapInput {
  readonly content: number;
  readonly viewport: number;
  readonly scroll: number;
  readonly scale: number;
}

export function minimapGeometry({ content, viewport, scroll, scale }: MinimapInput): MinimapGeometry {
  const picture = content * scale;
  const limit = Math.max(0, content - viewport);
  const height = Math.min(viewport, viewport * scale);
  const travel = Math.max(0, Math.min(viewport, picture) - height);
  const share = limit > 0 ? Math.min(1, Math.max(0, scroll / limit)) : 0;
  return {
    offset: Math.max(0, picture - viewport) * share,
    slider: { top: travel * share, height },
    travel,
    limit,
  };
}

export function scrollCenteredOn(y: number, geometry: MinimapGeometry, { viewport, scale }: MinimapInput): number {
  return Math.min(geometry.limit, Math.max(0, (y + geometry.offset) / scale - viewport / 2));
}

export function scrollAfterDrag(start: number, distance: number, { travel, limit }: MinimapGeometry): number {
  if (travel <= 0) return start;
  return Math.min(limit, Math.max(0, start + (distance * limit) / travel));
}
