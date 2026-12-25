import { describe, expect, it } from "vitest";
import { type Isolate, type LineOptions, type MarkupSyntax, readMarkupLine } from "./markup-direction";

const MARKS = { ltr: ["⟨", "⟩"], rtl: ["«", "»"] } as const;

/** Writes a line with ⟨⟩ around what is kept left to right and «» around what is kept right to left. */
function marked(line: string, isolates: readonly Isolate[], from = 0, to = line.length): string {
  let text = "";
  let at = from;
  for (const isolate of isolates) {
    const [open, close] = MARKS[isolate.direction];
    text += line.slice(at, isolate.from) + open + marked(line, isolate.inner, isolate.from, isolate.to) + close;
    at = isolate.to;
  }
  return text + line.slice(at, to);
}

function read(line: string, syntax: MarkupSyntax, options?: LineOptions) {
  const found = readMarkupLine(line, syntax, options);
  return { side: found.direction, line: marked(line, found.isolates(found.direction ?? "ltr")) };
}

const tex = String.raw;

describe("readMarkupLine", () => {
  it.each<[string, string, string | null]>([
    [tex`\title{این یک عنوان فارسی است}`, tex`\title{«این یک عنوان فارسی است»}`, "ltr"],
    [tex`\section[عنوان کوتاه]{عنوان اصلی}`, tex`\section[«عنوان کوتاه»]{«عنوان اصلی»}`, "ltr"],
    [tex`\section*{مقدمه}\label{sec:a}`, tex`\section*{«مقدمه»}\label{sec:a}`, "ltr"],
    [tex`\section {مقدمه}`, tex`\section {«مقدمه»}`, "ltr"],
    [tex`\title{עברית}`, tex`\title{«עברית»}`, "ltr"],
    [tex`\title{یہ اردو ہے}`, tex`\title{«یہ اردو ہے»}`, "ltr"],
    [tex`\title{ئەمە کوردییە}`, tex`\title{«ئەمە کوردییە»}`, "ltr"],
    [tex`\title{𞤆𞤵𞤤𞤢𞤪}`, tex`\title{«𞤆𞤵𞤤𞤢𞤪»}`, "ltr"],
    [tex`\section{Introduction}`, tex`\section{Introduction}`, "ltr"],
    [tex`\footnote{متن \textbf{مهم} است}`, tex`\footnote{«متن ⟨\textbf{«مهم»}⟩ است»}`, "ltr"],
    [tex`\footnote{این پانویس`, tex`\footnote{«این پانویس»`, "ltr"],
    [tex`\begin{قضیه}[نام]`, tex`\begin{«قضیه»}[«نام»]`, "ltr"],
    [tex`\put(0,0){متن}`, tex`\put(0,0){«متن»}`, "ltr"],
    [tex`\href{https://a.org/%20x}{پیوند}`, tex`\href{https://a.org/%20x}{«پیوند»}`, "ltr"],
    [tex`\"{ا}`, tex`\"{«ا»}`, "ltr"],
    [tex`\includegraphics{تصاویر/شکل.png}`, tex`\includegraphics{⟨تصاویر/شکل.png⟩}`, "ltr"],
  ])("keeps a Latin command and its brackets left to right: %s", (line, expected, side) => {
    expect(read(line, "latex")).toEqual({ side, line: expected });
  });

  it.each<[string, string, string]>([
    [tex`\متن{این یک متن فارسی است}`, tex`\متن{این یک متن فارسی است}`, "rtl"],
    [tex`\می‌خواهم{متن}`, tex`\می‌خواهم{متن}`, "rtl"],
    [tex`\فصل{Introduction}\label{a}`, tex`\فصل{⟨Introduction⟩}⟨\label{a}⟩`, "rtl"],
    [tex`The \متن{سلام} command`, tex`The «\متن{سلام}» command`, "ltr"],
    [tex`\newcommand{\نام}[1]{#1}`, tex`\newcommand{«\نام»}[1]{#1}`, "ltr"],
  ])("lets a command follow the script of its own name: %s", (line, expected, side) => {
    expect(read(line, "latex")).toEqual({ side, line: expected });
  });

  it.each<[string, string, string]>([
    ["این یک متن است.", "این یک متن است.", "rtl"],
    [tex`متن فارسی \textbf{عبارت برجسته} ادامه.`, tex`متن فارسی ⟨\textbf{«عبارت برجسته»}⟩ ادامه.`, "rtl"],
    [tex`\textbf{سینوس} باشد.`, tex`⟨\textbf{«سینوس»}⟩ باشد.`, "rtl"],
    [tex`\textbf{API} یک رابط`, tex`⟨\textbf{API}⟩ یک رابط`, "rtl"],
    [tex`\item مورد`, tex`⟨\item⟩ مورد`, "rtl"],
    [tex`\item {متن} ادامه`, tex`⟨\item⟩ {متن} ادامه`, "rtl"],
    [tex`\hline\hline متن`, tex`⟨\hline\hline⟩ متن`, "rtl"],
    [tex`متن\footnote{یک}\label{x}`, tex`متن⟨\footnote{«یک»}⟩⟨\label{x}⟩`, "rtl"],
    [tex`متن \cite[p.~3]{knuth} و $E = mc^2$`, tex`متن ⟨\cite[p.~3]{knuth}⟩ و ⟨$E = mc^2$⟩`, "rtl"],
    [tex`{\bfseries متن مهم} ادامه`, tex`{«⟨\bfseries⟩ متن مهم»} ادامه`, "rtl"],
    [tex`\only<2>{متن} و بقیه`, tex`⟨\only<2>{«متن»}⟩ و بقیه`, "rtl"],
    [tex`$x$ اگر $y = \text{اگر}$`, tex`⟨$x$⟩ اگر ⟨$y = \text{«اگر»}$⟩`, "rtl"],
    [tex`و \(x\) و \[y\]`, tex`و ⟨\(x\)⟩ و ⟨\[y\]⟩`, "rtl"],
    [tex`کد \verb|a\b{| تمام`, tex`کد ⟨\verb|a\b{|⟩ تمام`, "rtl"],
    ["قیمت $5 و $6 است", "قیمت $5 و $6 است", "rtl"],
    [tex`رشد 1,234.5\% و 7.\% و ,8\%`, tex`رشد ⟨1,234.5\%⟩ و 7.⟨\%⟩ و ,⟨8\%⟩`, "rtl"],
    [tex`\bfseries {متن} ادامه`, tex`⟨\bfseries⟩ {متن} ادامه`, "rtl"],
    [tex`هزینه \$5 و 50\% و ۵۰\%`, tex`هزینه ⟨\$5⟩ و ⟨50\%⟩ و ۵۰⟨\%⟩`, "rtl"],
    [tex`متن (\textbf{یک}) تمام`, tex`متن (⟨\textbf{«یک»}⟩) تمام`, "rtl"],
    [tex`طولانی است} ادامه`, tex`طولانی است} ادامه`, "rtl"],
  ])("leaves right-to-left prose on the right: %s", (line, expected, side) => {
    expect(read(line, "latex")).toEqual({ side, line: expected });
  });

  it.each<[string, string]>([
    ["LaTeX یک سیستم حروف‌چینی است.", "rtl"],
    ["LaTeX چیست؟", "rtl"],
    ["This has سلام in it", "ltr"],
    ["API متن", "ltr"],
    ["\u200fAPI متن", "rtl"],
    ["\u200eسلام API", "ltr"],
    ["\u200eAPI یک رابط است", "ltr"],
    ["سلام means hello in Persian", "rtl"],
    [tex`The word \textbf{سلام دنیا خوب} means`, "ltr"],
  ])("reads a line that opens in the other script by most of its words: %s", (line, side) => {
    expect(read(line, "latex").side).toBe(side);
  });

  it("keeps a list item beside its neighbours when it holds only a command", () => {
    expect(read(tex`\item \textbf{مورد}`, "latex")).toEqual({
      side: "rtl",
      line: tex`⟨\item⟩ ⟨\textbf{«مورد»}⟩`,
    });
    expect(read(tex`\item[نام]`, "latex").side).toBe("rtl");
    expect(read(tex`\item \label{a}`, "latex").side).toBe("ltr");
    expect(read(tex`\itemize{متن}`, "latex").side).toBe("ltr");
  });

  it("keeps option lists left to right however long their values are", () => {
    expect(read(tex`\hypersetup{pdftitle={عنوان من}, pdfauthor={نام من}}`, "latex")).toEqual({
      side: "ltr",
      line: tex`\hypersetup{⟨pdftitle={«عنوان من»}, pdfauthor={«نام من»}⟩}`,
    });
    expect(read("  pdftitle={عنوان پایان‌نامهٔ من},", "latex")).toEqual({
      side: "ltr",
      line: "  pdftitle={«عنوان پایان‌نامهٔ من»},",
    });
  });

  it("keeps table cells in the order of their row", () => {
    expect(read(tex`Name & نام & سن \\`, "latex", { code: true }).line).toBe(tex`Name & «نام» & «سن» \\`);
    expect(read(tex`نام & London & New York \\[2pt]`, "latex")).toEqual({
      side: "rtl",
      line: tex`نام & ⟨London⟩ & ⟨New York⟩ ⟨\\[2pt]⟩`,
    });
    expect(read(tex`Apple & سیب قرمز رسیده \\`, "latex").side).toBe("ltr");
    expect(read(tex`\textbf{نام} & \textbf{سن} \\ \hline`, "latex")).toEqual({
      side: "rtl",
      line: tex`⟨\textbf{«نام»}⟩ & ⟨\textbf{«سن»}⟩ ⟨\\⟩ ⟨\hline⟩`,
    });
    expect(read(tex`\ref{a} & \emph{\textbf{متن}} \\`, "latex").side).toBe("rtl");
    expect(read(tex`\ref{a} & $x$ \\`, "latex").side).toBe("ltr");
    expect(read(tex`۲۳ & 45 \\ \hline`, "latex").side).toBeNull();
    expect(read(tex`متن \& ادامه`, "latex").line).toBe(tex`متن ⟨\&⟩ ادامه`);
    expect(read("| نام | London | Paris |", "markdown").line).toBe("| نام | ⟨London⟩ | ⟨Paris⟩ |");
    expect(read("نام | London | Paris", "markdown").line).toBe("نام | London | Paris");
  });

  it.each<[MarkupSyntax, string, string, string | null]>([
    ["latex", "% این یک توضیح است", "% این یک توضیح است", "rtl"],
    ["latex", tex`% \section{مقدمه}`, tex`% \section{«مقدمه»}`, "ltr"],
    ["latex", tex`\hline % توضیح`, tex`\hline % «توضیح»`, "ltr"],
    ["latex", "} % پایان", "} % «پایان»", "ltr"],
    ["latex", "متن % TODO fix", "متن % ⟨TODO fix⟩", "rtl"],
    ["latex", tex`\title{ % توضیح {`, tex`\title{ % «توضیح {»`, "ltr"],
    ["latex", tex`۵۰\% متن`, tex`۵۰⟨\%⟩ متن`, "rtl"],
    ["typst", "// این یک توضیح است", "// این یک توضیح است", "rtl"],
    ["typst", "#let x = 1 // توضیح", "#let x = 1 // «توضیح»", "ltr"],
    ["typst", "متن https://a.org/x پایان", "متن ⟨https://a.org/x⟩ پایان", "rtl"],
  ])("lets a comment decide only when it is alone (%s): %s", (syntax, line, expected, side) => {
    expect(read(line, syntax)).toEqual({ side, line: expected });
  });

  it("keeps code lines left to right with their text the right way round", () => {
    expect(read(tex`  \text{اگر} x > 0`, "latex", { code: true })).toEqual({
      side: "ltr",
      line: tex`  \text{«اگر»} x > 0`,
    });
    expect(read(tex`\node (a) {متن اول};`, "latex", { code: true }).line).toBe(tex`\node (a) {«متن اول»};`);
    expect(read('  caption: [شرح *مهم*], alt: "متن",', "typst", { code: true })).toEqual({
      side: "ltr",
      line: '  caption: [«شرح *مهم*»], alt: "«متن»",',
    });
    expect(read("  نام: 1, سن: 2,", "typst", { code: true }).line).toBe("  «نام»: 1, «سن»: 2,");
  });

  it("reads an argument as text where command names are hidden", () => {
    const visual = { argumentsAreText: true };
    expect(read(tex`\section{مقدمه}`, "latex", visual)).toEqual({ side: "rtl", line: tex`⟨\section{«مقدمه»}⟩` });
    expect(read(tex`\textbf{API} یک رابط`, "latex", visual).side).toBe("rtl");
    expect(read(tex`\section{Introduction}`, "latex", visual).side).toBe("ltr");
    expect(read("#strong[متن]", "typst", visual).side).toBe("rtl");
  });

  it.each<[MarkupSyntax, string, string, string | null]>([
    ["typst", "#text(size: 12pt)[متن فارسی]", "#text(size: 12pt)[«متن فارسی»]", "ltr"],
    ["typst", "متن #strong[مهم] ادامه", "متن ⟨#strong[«مهم»]⟩ ادامه", "rtl"],
    ["typst", '#image("شکل.png", alt: "توضیح")', '#image("⟨شکل.png⟩", alt: "«توضیح»")', "ltr"],
    ["typst", "متن #calc.max(1, 2).foo. پایان", "متن ⟨#calc.max(1, 2).foo⟩. پایان", "rtl"],
    ["typst", "#let عنوان = [متن]", "#let «عنوان» = [«متن»]", "ltr"],
    ["typst", "متن #if x [بله] else [خیر] ادامه", "متن ⟨#if x [«بله»] else [«خیر»]⟩ ادامه", "rtl"],
    ["typst", "#عنوان و # تنها", "#عنوان و # تنها", "rtl"],
    ["typst", "#[متن] ادامه", "#[متن] ادامه", "rtl"],
    ["typst", "= مقدمه <sec:one>", "= مقدمه ⟨<sec:one>⟩", "rtl"],
    ["typst", "متن `code()` و @knuth و \\#", "متن ⟨`code()`⟩ و ⟨@knuth⟩ و ⟨\\#⟩", "rtl"],
    ["typst", "@منبع", "@منبع", "rtl"],
    ["markdown", "# مقدمه {#sec:intro}", "# مقدمه ⟨{#sec:intro}⟩", "rtl"],
    ["markdown", "[پیوند](https://a.org/x) و [@a; @b]", "[پیوند]⟨(https://a.org/x)⟩ و ⟨[@a; @b]⟩", "rtl"],
    ["markdown", "متن ``a`b`` <br> (توضیح) @key.", "متن ⟨``a`b``⟩ ⟨<br>⟩ (توضیح) ⟨@key⟩.", "rtl"],
    ["markdown", tex`\textbf{متن}`, tex`\textbf{«متن»}`, "ltr"],
    ["markdown", "یک ` باز", "یک ` باز", "rtl"],
  ])("reads %s markup: %s", (syntax, line, expected, side) => {
    expect(read(line, syntax)).toEqual({ side, line: expected });
  });

  it.each<[MarkupSyntax, string, string | null]>([
    ["latex", "", null],
    ["latex", "12. --", null],
    ["latex", "}", "ltr"],
    ["latex", "\\", "ltr"],
    ["latex", tex`\[`, "ltr"],
    ["latex", "$$", "ltr"],
    ["latex", tex`\foo{bar`, "ltr"],
    ["latex", tex`{\foo[bar}`, "ltr"],
    ["markdown", "```", "ltr"],
  ])("reads a line with no prose (%s): %j", (syntax, line, side) => {
    expect(read(line, syntax).side).toBe(side);
  });

  it("gives a wrapped command its name alone and lets its text join the line", () => {
    const line = tex`متن \footnote[2]{پانویس \emph{مهم}} ادامه`;
    const [footnote] = readMarkupLine(line, "latex").isolates("rtl");
    expect(marked(line, footnote.wrapped?.() ?? [])).toBe(tex`متن ⟨\footnote[2]⟩{«پانویس ⟨\emph{«مهم»}⟩»} ادامه`);
    const [cite] = readMarkupLine(tex`متن \cite{knuth}`, "latex").isolates("rtl");
    expect(cite.wrapped).toBeUndefined();
  });

  it("stays fast and safe on hostile lines", () => {
    const started = performance.now();
    for (const line of [
      "{".repeat(20_000),
      tex`\a{`.repeat(6_000),
      `${tex`\a{ب`.repeat(2_000)}${"}".repeat(2_000)}`,
      "[(".repeat(8_000),
      `ب${"$".repeat(20_000)}`,
      `ب${"&".repeat(20_000)}`,
      `ب${"%".repeat(20_000)}`,
      `ب${"1".repeat(7_000)}x${tex`\%`.repeat(500)}`,
      `ب${"1,".repeat(3_500)}x${tex`\%`.repeat(500)}`,
      `ب${tex`1\%`.repeat(2_700)}`,
      `ب${"{".repeat(8_000)}%`,
    ]) {
      for (const syntax of ["latex", "typst", "markdown"] as const) {
        expect(() => readMarkupLine(line, syntax).isolates("rtl")).not.toThrow();
      }
    }
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
