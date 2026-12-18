export interface LineTarget {
  readonly line: number;
  readonly column: number;
}

const TARGET = /^([+-])?(\d+)?(?::(\d+))?(%)?$/u;

function signed(sign: string | undefined, amount: number): number {
  return sign === "-" ? -amount : amount;
}

function targetLine(
  sign: string | undefined,
  digits: string | undefined,
  percent: string | undefined,
  current: number,
  lines: number,
): number {
  if (digits === undefined) return current;
  const amount = Number(digits);
  if (percent !== undefined) {
    const share = sign === undefined ? amount / 100 : signed(sign, amount) / 100 + current / lines;
    return Math.round(lines * share);
  }
  return sign === undefined ? amount : current + signed(sign, amount);
}

export function parseLineTarget(input: string, current: number, lines: number): LineTarget | null {
  const match = TARGET.exec(input.trim());
  if (!match) return null;
  const [, sign, digits, columnDigits, percent] = match;
  if (digits === undefined && (columnDigits === undefined || sign !== undefined || percent !== undefined)) return null;
  return {
    line: Math.max(1, Math.min(lines, targetLine(sign, digits, percent, current, lines))),
    column: columnDigits === undefined ? 1 : Math.max(1, Number(columnDigits)),
  };
}
