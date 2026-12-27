import { formatDate } from "./helpers";

export type FormulaPart = { kind: "text"; text: string } | { kind: "field"; text: string };

export interface FormulaScope {
  readonly captures: readonly string[];
  readonly selection: string;
  readonly now: Date;
}

export class FormulaError extends Error {}

const MAX_STEPS = 50_000;
const MAX_OUTPUT = 50_000;
const FIELD_OPEN = "\uE000";
const FIELD_CLOSE = "\uE001";

type Value = string | number | boolean;

type Expression =
  | { type: "value"; value: Value }
  | { type: "capture"; group: number }
  | { type: "name"; name: string }
  | { type: "not" | "negate"; of: Expression }
  | { type: "binary"; operator: string; left: Expression; right: Expression }
  | { type: "choose"; test: Expression; yes: Expression; no: Expression }
  | { type: "call"; name: string; args: Expression[] };

type Token = { type: "number" | "string" | "name" | "operator" | "capture"; text: string };

const TOKEN = /(\d+(?:\.\d+)?)|\[\[(\d+)\]\]|([A-Za-z_]\w*)|(==|!=|<=|>=|&&|\|\||[-+*/%<>!?:(),])/uy;
const BLANK = /\s/u;
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t" };
const PRECEDENCE: readonly (readonly string[])[] = [["||"], ["&&"], ["==", "!="], ["<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"]];

function quotedAt(source: string, from: number): { text: string; end: number } | null {
  const quote = source[from];
  if (quote !== '"' && quote !== "'") return null;
  let text = "";
  for (let at = from + 1; at < source.length; at += 1) {
    if (source[at] === quote) return { text, end: at + 1 };
    if (source[at] === "\\" && at + 1 < source.length) {
      at += 1;
      text += ESCAPES[source[at]] ?? source[at];
    } else text += source[at];
  }
  return null;
}

function tokens(source: string): Token[] {
  const found: Token[] = [];
  let at = 0;
  for (;;) {
    while (at < source.length && BLANK.test(source[at])) at += 1;
    if (at >= source.length) return found;
    const quoted = quotedAt(source, at);
    if (quoted) {
      found.push({ type: "string", text: quoted.text });
      at = quoted.end;
      continue;
    }
    TOKEN.lastIndex = at;
    const match = TOKEN.exec(source);
    if (!match) throw new FormulaError(`"${source.slice(at).trim().slice(0, 12)}" is not part of a formula`);
    at = TOKEN.lastIndex;
    if (match[1] !== undefined) found.push({ type: "number", text: match[1] });
    else if (match[2] !== undefined) found.push({ type: "capture", text: match[2] });
    else if (match[3] !== undefined) found.push({ type: "name", text: match[3] });
    else found.push({ type: "operator", text: match[4] });
  }
}

class Reader {
  private at = 0;
  constructor(private readonly list: readonly Token[]) {}

  read(): Expression {
    const expression = this.choice();
    if (this.at < this.list.length) throw new FormulaError(`"${this.list[this.at].text}" is not expected here`);
    return expression;
  }

  private takes(text: string): boolean {
    const token = this.list[this.at];
    if (token?.type !== "operator" || token.text !== text) return false;
    this.at += 1;
    return true;
  }

  private needs(text: string): void {
    if (!this.takes(text)) throw new FormulaError(`"${text}" is missing`);
  }

  private choice(): Expression {
    const test = this.binary(0);
    if (!this.takes("?")) return test;
    const yes = this.choice();
    this.needs(":");
    return { type: "choose", test, yes, no: this.choice() };
  }

  private binary(level: number): Expression {
    if (level >= PRECEDENCE.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const operator = PRECEDENCE[level].find((candidate) => this.takes(candidate));
      if (!operator) return left;
      left = { type: "binary", operator, left, right: this.binary(level + 1) };
    }
  }

  private unary(): Expression {
    if (this.takes("-")) return { type: "negate", of: this.unary() };
    if (this.takes("!")) return { type: "not", of: this.unary() };
    return this.primary();
  }

  private primary(): Expression {
    if (this.takes("(")) {
      const inner = this.choice();
      this.needs(")");
      return inner;
    }
    const token = this.list[this.at];
    if (!token || token.type === "operator") throw new FormulaError("A value is missing");
    this.at += 1;
    if (token.type === "number") return { type: "value", value: Number(token.text) };
    if (token.type === "string") return { type: "value", value: token.text };
    if (token.type === "capture") return { type: "capture", group: Number(token.text) };
    if (token.text === "true" || token.text === "false") return { type: "value", value: token.text === "true" };
    if (!this.takes("(")) return { type: "name", name: token.text };
    const args: Expression[] = [];
    if (!this.takes(")")) {
      do args.push(this.choice());
      while (this.takes(","));
      this.needs(")");
    }
    return this.call(token.text, args);
  }

  private call(name: string, args: Expression[]): Expression {
    const [least, most] = name === "for" ? [4, 5] : (ARGUMENTS[name] ?? [-1, -1]);
    if (least < 0) throw new FormulaError(`There is no "${name}"`);
    if (args.length < least || args.length > most) throw new FormulaError(`"${name}" has the wrong number of values`);
    if (name === "for" && args[0].type !== "name") throw new FormulaError('"for" starts with a name, as in for(i, 1, 3, i)');
    return { type: "call", name, args };
  }
}

const ARGUMENTS: Readonly<Record<string, readonly [number, number]>> = {
  repeat: [2, 3],
  field: [0, 1],
  upper: [1, 1],
  lower: [1, 1],
  length: [1, 1],
  pad: [2, 3],
  round: [1, 2],
  floor: [1, 1],
  ceil: [1, 1],
  abs: [1, 1],
  min: [1, 20],
  max: [1, 20],
  number: [1, 1],
  date: [0, 1],
  selection: [0, 0],
};

function parsed(source: string): Expression {
  const list = tokens(source);
  if (list.length === 0) throw new FormulaError("The formula is empty");
  return new Reader(list).read();
}

export function formulaProblem(source: string): string | null {
  try {
    parsed(source);
    return null;
  } catch (error) {
    return error instanceof FormulaError ? error.message : String(error);
  }
}

const NUMERIC = /^\s*-?\d+(?:\.\d+)?\s*$/u;

function asNumber(value: Value): number {
  const number = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
  if (!Number.isFinite(number)) throw new FormulaError(`"${String(value)}" is not a number`);
  return number;
}

function asText(value: Value): string {
  if (typeof value !== "number") return String(value);
  return String(Math.round(value * 1e10) / 1e10);
}

const truthy = (value: Value): boolean => value !== "" && value !== 0 && value !== false;
const numeric = (value: Value): boolean => typeof value === "number" || (typeof value === "string" && NUMERIC.test(value));

class Machine {
  private steps = 0;
  constructor(private readonly scope: FormulaScope) {}

  run(expression: Expression, names: ReadonlyMap<string, Value>): Value {
    this.steps += 1;
    if (this.steps > MAX_STEPS) throw new FormulaError("This formula takes too long");
    switch (expression.type) {
      case "value":
        return expression.value;
      case "capture":
        return this.scope.captures[expression.group] ?? "";
      case "name": {
        const value = names.get(expression.name);
        if (value === undefined) throw new FormulaError(`"${expression.name}" has no value here`);
        return value;
      }
      case "not":
        return !truthy(this.run(expression.of, names));
      case "negate":
        return -asNumber(this.run(expression.of, names));
      case "choose":
        return this.run(truthy(this.run(expression.test, names)) ? expression.yes : expression.no, names);
      case "binary":
        return this.binary(expression, names);
      case "call":
        return this.call(expression, names);
    }
  }

  private binary({ operator, left, right }: Extract<Expression, { type: "binary" }>, names: ReadonlyMap<string, Value>): Value {
    const first = this.run(left, names);
    if (operator === "&&") return truthy(first) ? this.run(right, names) : first;
    if (operator === "||") return truthy(first) ? first : this.run(right, names);
    const second = this.run(right, names);
    const numbers = numeric(first) && numeric(second);
    switch (operator) {
      case "==":
        return numbers ? asNumber(first) === asNumber(second) : asText(first) === asText(second);
      case "!=":
        return numbers ? asNumber(first) !== asNumber(second) : asText(first) !== asText(second);
      case "+":
        return numbers ? asNumber(first) + asNumber(second) : this.limited(asText(first) + asText(second));
      case "-":
        return asNumber(first) - asNumber(second);
      case "*":
        return asNumber(first) * asNumber(second);
      case "/":
      case "%": {
        const divisor = asNumber(second);
        if (divisor === 0) throw new FormulaError("Division by zero");
        return operator === "/" ? asNumber(first) / divisor : asNumber(first) % divisor;
      }
      case "<":
        return asNumber(first) < asNumber(second);
      case ">":
        return asNumber(first) > asNumber(second);
      case "<=":
        return asNumber(first) <= asNumber(second);
      default:
        return asNumber(first) >= asNumber(second);
    }
  }

  private limited(text: string): string {
    if (text.length > MAX_OUTPUT) throw new FormulaError("This formula makes too much text");
    return text;
  }

  private loop(args: Expression[], names: ReadonlyMap<string, Value>): string {
    const [name, first, last, body, between] = args;
    const from = Math.round(asNumber(this.run(first, names)));
    const to = Math.round(asNumber(this.run(last, names)));
    const parts: string[] = [];
    let size = 0;
    for (let index = from; index <= to; index += 1) {
      const inner = new Map(names).set((name as Extract<Expression, { type: "name" }>).name, index);
      const part = asText(this.run(body, inner));
      size += part.length;
      if (size > MAX_OUTPUT) throw new FormulaError("This formula makes too much text");
      parts.push(part);
    }
    return this.limited(parts.join(between ? asText(this.run(between, names)) : ""));
  }

  private call({ name, args }: Extract<Expression, { type: "call" }>, names: ReadonlyMap<string, Value>): Value {
    if (name === "for") return this.loop(args, names);
    if (name === "repeat") {
      const [count, body, between] = args;
      const loop: Expression[] = [{ type: "name", name: "" }, { type: "value", value: 1 }, count, body, ...(between ? [between] : [])];
      return this.loop(loop, names);
    }
    const values = args.map((arg) => this.run(arg, names));
    const text = (index: number) => asText(values[index] ?? "");
    const number = (index: number) => asNumber(values[index]);
    switch (name) {
      case "field":
        return `${FIELD_OPEN}${text(0)}${FIELD_CLOSE}`;
      case "upper":
        return text(0).toUpperCase();
      case "lower":
        return text(0).toLowerCase();
      case "length":
        return [...text(0)].length;
      case "pad":
        return text(0).padStart(Math.min(200, Math.max(0, number(1))), values.length > 2 ? text(2) : "0");
      case "round": {
        const scale = 10 ** Math.min(10, Math.max(0, values.length > 1 ? number(1) : 0));
        return Math.round(number(0) * scale) / scale;
      }
      case "floor":
        return Math.floor(number(0));
      case "ceil":
        return Math.ceil(number(0));
      case "abs":
        return Math.abs(number(0));
      case "min":
        return Math.min(...values.map(asNumber));
      case "max":
        return Math.max(...values.map(asNumber));
      case "number":
        return number(0);
      case "date":
        return formatDate(this.scope.now, text(0) || "YYYY-MM-DD");
      default:
        return this.scope.selection;
    }
  }
}

export function runFormula(source: string, scope: FormulaScope): FormulaPart[] {
  const text = asText(new Machine(scope).run(parsed(source), new Map()));
  const parts: FormulaPart[] = [];
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf(FIELD_OPEN, at);
    if (open < 0) {
      parts.push({ kind: "text", text: text.slice(at) });
      break;
    }
    if (open > at) parts.push({ kind: "text", text: text.slice(at, open) });
    const close = text.indexOf(FIELD_CLOSE, open);
    parts.push({ kind: "field", text: text.slice(open + 1, close).replaceAll(FIELD_OPEN, "") });
    at = close + 1;
  }
  return parts;
}

export function formulaHasFields(source: string): boolean {
  return /\bfield\s*\(/u.test(source);
}

export function formulaUsesSelection(source: string): boolean {
  return /\bselection\s*\(/u.test(source);
}
