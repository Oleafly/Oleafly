import { describe, expect, it } from "vitest";
import { parseBody, serializeBody } from "./body";
import { formulaProblem, runFormula } from "./formula";
import { parseSnippetFile } from "./file";
import { type RenderEnv, renderBody } from "./render";

const scope = (captures: string[] = [], selection = "") => ({ captures, selection, now: new Date(2026, 11, 25) });
const text = (source: string, captures?: string[]) =>
  runFormula(source, scope(captures)).map((part) => (part.kind === "field" ? `«${part.text}»` : part.text)).join("");
const env = (captures: string[] = []): RenderEnv => ({
  selection: "sel",
  clipboard: "",
  now: new Date(2026, 11, 25),
  fileName: null,
  projectName: null,
  lineComment: "%",
  captures,
  indent: "",
  indentUnit: "  ",
});

describe("snippet formulas", () => {
  it.each([
    ["1 + 2 * 3", "7"],
    ["(1 + 2) * 3 - 4 / 2", "7"],
    ["7 % 4", "3"],
    ["0.1 + 0.2", "0.3"],
    ['"a" + 1 + "b"', "a1b"],
    ["1 < 2 ? \"yes\" : \"no\"", "yes"],
    ["1 == 1 && !(2 >= 3)", "true"],
    ["for(i, 1, 3, i * i, \", \")", "1, 4, 9"],
    ["repeat(3, \"x\", \"-\")", "x-x-x"],
    ["for(i, 3, 1, i)", ""],
    ["pad(7, 3)", "007"],
    ["round(3.14159, 2)", "3.14"],
    ["upper('abc') + length('été')", "ABC3"],
    ["max(1, 5, 3) - min(4, 2)", "3"],
    ["date('YYYY')", "2026"],
    ["-(2 + 1)", "-3"],
    ["2 > 1 && 2 <= 1", "false"],
    ["0 || 'none'", "none"],
    ["'a' || 'b'", "a"],
    ["0 && missing", "0"],
    ["1 != 2 && 'a' != 'b' && 'a' == 'a'", "true"],
    ["lower('ABC') + floor(1.9) + ceil(1.1) + abs(-4)", "abc124"],
    ["number('12') + 1", "13"],
    ["round(2.5)", "3"],
    ["pad('x', 3, '.')", "..x"],
    ["repeat(3, 'ab')", "ababab"],
    ["[[4]] + 'end'", "end"],
    ["'line\\nnext'", "line\nnext"],
    ["'it\\'s ' + \"\\\"fine\\\" \\\\\"", 'it\'s "fine" \\'],
  ])("%s", (source, expected) => {
    expect(text(source)).toBe(expected);
  });

  it("writes an identity matrix of the size that was typed", () => {
    const body = "\\begin{pmatrix}\n${=for(i, 1, [[0]], for(j, 1, [[0]], i == j ? 1 : 0, ' & '), ' \\\\\\\\\\n')}\n\\end{pmatrix}";
    const { nodes, errors } = parseBody(body, { captures: true });
    expect(errors).toEqual([]);
    expect(renderBody(nodes, env(["3"])).text).toBe("\\begin{pmatrix}\n1 & 0 & 0 \\\\\n0 & 1 & 0 \\\\\n0 & 0 & 1\n\\end{pmatrix}");
    expect(serializeBody(nodes)).toBe(body);
  });

  it("makes tab stops, and they come before the end of the snippet", () => {
    const { nodes } = parseBody("${=for(i, 1, 2, for(j, 1, 2, field(), ' & '), '; ')}$0 ${1:x}", { captures: true });
    const rendered = renderBody(nodes, env());
    expect(rendered.text).toBe(" & ;  &  x");
    expect(rendered.fields.map((field) => field.index)).toEqual([1, 2, 3, 4, 5, 0]);
  });

  it("keeps braces and strings inside a formula together", () => {
    const { nodes, errors } = parseBody('a ${="{" + "}" + field("x")} b');
    expect(errors).toEqual([]);
    expect(renderBody(nodes, env()).text).toBe("a {}x b");
  });

  it.each([
    ["", "empty"],
    ["1 +", "value is missing"],
    ["alert(1)", 'no "alert"'],
    ["for(1, 1, 3, 2)", "starts with a name"],
    ["1 2", "not expected"],
    ["a; b", "not part of a formula"],
    ["(1", "missing"],
    ["1 ? 2", "missing"],
    ["pad(1)", "pad"],
    ["1 + 'open", "not part of a formula"],
    ["'open\\'", "not part of a formula"],
  ])("explains what is wrong with %j", (source, message) => {
    expect(formulaProblem(source)).toContain(message);
  });

  it("stops formulas that run too long or write too much", () => {
    expect(() => text("for(i, 1, 999999999, 1)")).toThrow(/too/u);
    expect(() => text("repeat(300, repeat(300, 'xxxx'))")).toThrow(/too/u);
    expect(() => text("1 / 0")).toThrow(/zero/u);
    expect(renderBody(parseBody("a${=1 / 0}b").nodes, env()).text).toBe("ab");
  });

  it("reports a bad formula with the snippet it is in", () => {
    const { problems, records } = parseSnippetFile('{"x": {"prefix": "x", "body": "${=1 +}"}}', "mine", "user");
    expect(records).toEqual([]);
    expect(problems[0]).toMatchObject({ code: "bad-formula", id: "x" });
  });
});
