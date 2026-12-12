import { describe, expect, it } from "vitest";
import type { PdfTextRun } from "@/components/pdf/pdfController";
import { sourceTokens, textMapper } from "./text-map";
import type { WordSource } from "./words";

function source(pages: Record<number, string[]>): WordSource {
  return {
    pages: Math.max(0, ...Object.keys(pages).map(Number)),
    text: async (page) =>
      (pages[page] ?? []).map(
        (text, index): PdfTextRun => ({ str: text, x: 72, top: 100 + index * 14, width: text.length * 5, height: 10, hasEOL: true }),
      ),
  };
}

const pdf = source({
  1: [
    "1 Introduction",
    "The quick red fox leaps over the sleepy dog. This",
    "sentence stays the same. We measure the effect on",
    "five datasets and report the median of each run.",
  ],
  2: ["2 Method", "The model uses a wide network with four layers and", "a residual path.", "y = ax2 + b (1)"],
});

const main = [
  "= Introduction",
  "The quick red fox leaps over the sleepy dog. This sentence stays the same.",
  "We measure the effect on five datasets and report the median of each run.",
  "",
  "= Method",
  "The model uses a wide network with four layers and a residual path.",
  "$ y = a x^2 + b $ <eq-one>",
].join("\n");

const rows = (boxes: readonly { page: number; y: number }[]) => boxes.map((box) => [box.page, (box.y - 100) / 14]);

describe("sourceTokens", () => {
  it("keeps the words of a source line and drops commands and single letters", () => {
    expect(sourceTokens(String.raw`\section{Method} The \textbf{deep} net, $x^2$ is a fit.`)).toEqual([
      "method",
      "the",
      "deep",
      "net",
      "is",
      "fit",
    ]);
    expect(sourceTokens("使用BERT 模型\\cite{key}。")).toEqual(["使用", "用", "bert", "模型", "型", "key"]);
    expect(sourceTokens('#set math.equation(numbering: "(1)")')).toEqual(["set", "math", "equation", "numbering"]);
  });
});

describe("textMapper", () => {
  it("places each source line on the PDF lines that hold its words", async () => {
    const mapper = textMapper(pdf, (path) => (path === "main.typ" ? main : null));
    const [heading, first, second, method] = await mapper.lines("main.typ", [1, 2, 3, 6]);
    expect(rows(heading)).toEqual([[1, 0]]);
    expect(rows(first)).toEqual([
      [1, 1],
      [1, 2],
    ]);
    expect(rows(second)).toEqual([
      [1, 2],
      [1, 3],
    ]);
    expect(rows(method)).toEqual([
      [2, 1],
      [2, 2],
    ]);
  });

  it("leaves math, blank lines and unknown files off the PDF", async () => {
    const mapper = textMapper(pdf, (path) => (path === "main.typ" ? main : null));
    expect(await mapper.lines("main.typ", [4, 7, 40])).toEqual([[], [], []]);
    expect(await mapper.lines("other.typ", [2])).toEqual([[]]);
  });

  it("picks the passage where most of the line's words sit together", async () => {
    const repeated = source({ 1: ["We report the mean of each run here.", "Later we report the median of each run and the spread."] });
    const mapper = textMapper(repeated, () => "We report the median of each run and the spread.");
    const [boxes] = await mapper.lines("main.tex", [1]);
    expect(rows(boxes)).toEqual([[1, 1]]);
  });

  it.each([
    ["Chinese", ["本文研究深度学习模型的泛化能力与训练数据之间的关系。", "实验结果表明更大的数据集可以提高模型的准确率。"], 14],
    ["Japanese", ["本研究では深層学習モデルの汎化性能を調べる。", "実験の結果、データの量が精度を高めることがわかった。"], 13],
    ["Thai", ["งานวิจัยนี้ศึกษาความสามารถของแบบจำลองการเรียนรู้", "ผลการทดลองแสดงว่าข้อมูลมากขึ้นช่วยเพิ่มความแม่นยำ"], 25],
  ])("places the lines of a %s source, which puts no spaces between words", async (_language, clauses, width) => {
    const typeset = clauses.flatMap((clause) => clause.match(new RegExp(`.{1,${width}}`, "gu")) ?? []);
    const filler = Array.from({ length: 60 }, () => [...clauses.join("")].reverse().join(""));
    const mapper = textMapper(source({ 1: typeset, 2: filler }), () => ["\\section{x}", ...clauses].join("\n"));
    const [first, second] = await mapper.lines("main.tex", [2, 3]);
    const perClause = Math.ceil([...clauses[0]].length / width);
    expect(rows(first)).toEqual(Array.from({ length: perClause }, (_, index) => [1, index]));
    expect(rows(second)).toEqual(Array.from({ length: typeset.length - perClause }, (_, index) => [1, perClause + index]));
  });

  it("reads each page once however many lines it places", async () => {
    let reads = 0;
    const counted: WordSource = {
      pages: pdf.pages,
      text: (page) => {
        reads += 1;
        return pdf.text(page);
      },
    };
    const mapper = textMapper(counted, () => main);
    await mapper.lines("main.typ", [2]);
    await mapper.lines("main.typ", [3, 6]);
    expect(reads).toBe(2);
  });
});
