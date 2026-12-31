import { PARAGRAPH_BREAK } from "./latex-lexical";

const OPENING: Readonly<Record<string, string>> = { "}": "{", "]": "[", ")": "(" };

export const UNPAIRED = -1;

export class BracketPairs {
  readonly positions: number[] = [];
  private readonly brackets: string[] = [];
  private readonly paired: boolean[] = [];
  private readonly open: number[] = [];
  private floor = 0;

  readonly visit = (bracket: string, at: number): boolean => {
    if (bracket === PARAGRAPH_BREAK) {
      while (this.open.length > this.floor && this.lastOpen() !== "{") this.open.pop();
      return false;
    }
    const index = this.brackets.push(bracket) - 1;
    this.positions.push(at);
    this.paired.push(false);
    if (bracket in OPENING) this.close(index, OPENING[bracket]);
    else this.open.push(index);
    return false;
  };

  apart<T>(read: () => T): T {
    const floor = this.floor;
    this.floor = this.open.length;
    const result = read();
    this.open.length = this.floor;
    this.floor = floor;
    return result;
  }

  levels(): number[] {
    let depth = 0;
    return this.brackets.map((bracket, index) => {
      if (!this.paired[index]) return UNPAIRED;
      if (bracket in OPENING) {
        depth -= 1;
        return depth;
      }
      depth += 1;
      return depth - 1;
    });
  }

  private lastOpen(depth = this.open.length - 1): string {
    return this.brackets[this.open[depth]];
  }

  private close(index: number, opening: string): void {
    let depth = this.open.length - 1;
    while (depth >= this.floor && this.lastOpen(depth) !== opening) {
      if (this.lastOpen(depth) === "{") return;
      depth -= 1;
    }
    if (depth < this.floor) return;
    this.paired[index] = true;
    this.paired[this.open[depth]] = true;
    this.open.length = depth;
  }
}
