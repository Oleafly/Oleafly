import { describe, expect, it } from "vitest";
import { commandLine, fillTemplate, programNamed, shellNeed, showArgv, type TemplateValues, valueAsCode } from "./command-line";
import { matchingFiles } from "./glob";
import { ACTION_VARIABLES, type ActionVariable, questionsIn } from "./template";

const files = ["main.tex", "my chapter.tex", "sections/intro.tex", "sections/deep/end.tex", "refs.bib"];

function values(variables: Partial<Record<ActionVariable, string>> = {}, answers: Record<string, string> = {}): TemplateValues {
  const empty = Object.fromEntries(ACTION_VARIABLES.map((name) => [name, ""])) as Record<ActionVariable, string>;
  return { variables: { ...empty, MAIN_FILE: "main.tex", MAIN_NAME: "main", ...variables }, answers, files: (pattern) => matchingFiles(pattern, files) };
}

const argv = (command: string, given = values()) => {
  const line = commandLine(command, given);
  return line.ok ? line.argv : `${line.problem}:${line.detail}`;
};

describe("commandLine", () => {
  it("splits on spaces and keeps quoted words together", () => {
    expect(argv(`pandoc  "my file.md" -o 'out put.docx'`)).toEqual(["pandoc", "my file.md", "-o", "out put.docx"]);
    expect(argv(`tool --name="two words" ""`)).toEqual(["tool", "--name=two words", ""]);
  });

  it("keeps a value with spaces, quotes or shell syntax as one argument", () => {
    for (const name of ["my thesis.tex", `a"b.tex`, "$(touch pwned).tex", "x; rm -rf ~.tex", "`id`.tex", "a && b.tex", "-flag.tex"]) {
      expect(argv("texcount ${MAIN_FILE}", values({ MAIN_FILE: name }))).toEqual(["texcount", name]);
      expect(argv(`texcount "\${MAIN_FILE}"`, values({ MAIN_FILE: name }))).toEqual(["texcount", name]);
      expect(argv("tool --in=${MAIN_FILE}.bak", values({ MAIN_FILE: name }))).toEqual(["tool", `--in=${name}.bak`]);
    }
  });

  it("never reads a value as a template again", () => {
    expect(argv("echo ${SELECTION}", values({ SELECTION: "${PROJECT_FOLDER} ${1:x}" }))).toEqual(["echo", "${PROJECT_FOLDER} ${1:x}"]);
    expect(argv("echo ${1}", values({}, { "1": "${MAIN_FILE}" }))).toEqual(["echo", "${MAIN_FILE}"]);
  });

  it("keeps backslashes, so Windows paths work", () => {
    expect(argv(`C:\\Tools\\sumatra.exe "C:\\My Docs\\a.pdf"`)).toEqual(["C:\\Tools\\sumatra.exe", "C:\\My Docs\\a.pdf"]);
    expect(argv(`tool \\"x\\"`)).toEqual(["tool", '"x"']);
  });

  it("uses answers, then what the question suggests", () => {
    expect(argv("typst --input v=${1|draft,final|} ${1}", values({}, { "1": "final" }))).toEqual(["typst", "--input", "v=final", "final"]);
    expect(argv("typst --input v=${1|draft,final|}")).toEqual(["typst", "--input", "v=draft"]);
    expect(argv("tool ${2:two words}")).toEqual(["tool", "two words"]);
  });

  it("turns a file pattern into one argument for each file", () => {
    expect(argv("chktex ${FILES:*.tex}")).toEqual(["chktex", "main.tex", "my chapter.tex"]);
    expect(argv("chktex ${FILES:**/*.tex}")).toEqual(["chktex", "main.tex", "my chapter.tex", "sections/intro.tex", "sections/deep/end.tex"]);
    expect(argv("tool -f${FILES:sections/*.tex}")).toEqual(["tool", "-fsections/intro.tex"]);
    expect(argv("tool ${FILES:*.svg}")).toBe("no-files:*.svg");
  });

  it("says what is wrong", () => {
    expect(argv("   ")).toBe("empty:");
    expect(argv(`"" x`)).toBe("empty:");
    expect(argv(`pandoc "a.md`)).toBe("unclosed-quote:");
    expect(argv("tool ${NOT_A_THING}")).toBe("unknown-variable:NOT_A_THING");
  });

  it("stays fast on long input", () => {
    const started = performance.now();
    commandLine(`tool ${"a".repeat(60_000)} ${"${".repeat(2000)}`, values());
    matchingFiles("**/**/**/**/**/x*y*z*.tex", Array.from({ length: 2000 }, (_, index) => `${"d/".repeat(20)}${index}.tex`));
    matchingFiles(`${"*a".repeat(99)}b`, Array.from({ length: 100 }, () => "a".repeat(200)));
    // CI measures coverage as it runs, which takes several times as long.
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it("refuses more than a system could start, before it is built", () => {
    const many = { ...values(), files: () => Array.from({ length: 3000 }, (_, index) => `${index}.tex`) };
    for (const command of ["tool ${FILES:**}${FILES:**}${FILES:**}", "tool ${FILES:**} ${FILES:**}"]) expect(argv(command, many)).toBe("too-long:");
    expect(argv(`tool ${"${SELECTION}".repeat(4000)}`, values({ SELECTION: "x".repeat(10_000) }))).toBe("too-long:");
    expect(fillTemplate("${SELECTION}".repeat(4000), values({ SELECTION: "x".repeat(10_000) })).length).toBe(1_000_000);
  });
});

describe("shell syntax", () => {
  it("offers the shape each kind needs", () => {
    expect(shellNeed("latexdiff a.tex b.tex > diff.tex")).toEqual({ kind: "file", command: "latexdiff a.tex b.tex", file: "diff.tex" });
    expect(shellNeed(`tool > "my diff.tex"`)).toEqual({ kind: "file", command: "tool", file: "my diff.tex" });
    expect(shellNeed("typst compile a.typ && typst compile b.typ")).toEqual({ kind: "steps", commands: ["typst compile a.typ", "typst compile b.typ"] });
    for (const command of ["pdftotext a.pdf - | wc -w", "echo $(date)", "a || b", "sort < x"]) expect(shellNeed(command)).toEqual({ kind: "script" });
  });

  it("leaves plain commands and quoted text alone", () => {
    for (const command of ["texcount -inc ${MAIN_FILE}", `grep "a && b" x`, `chktex -f "%f:%l | %m"`, "tool ${1|a,b|}", "pandoc a>b"]) expect(shellNeed(command)).toBeNull();
  });
});

describe("display helpers", () => {
  it("quotes only what needs it", () => {
    expect(showArgv(["a", "b c", 'd"e', ""])).toBe('a "b c" "d\\"e" ""');
  });

  it("shows characters that would hide or turn the text", () => {
    expect(showArgv(["rm", "a\u202egpj.exe\u0007"])).toBe("rm a\\u{202e}gpj.exe\\u{7}");
    expect(showArgv(["پایان\u200cنامه.tex"])).toBe("پایان\u200cنامه.tex");
  });

  it("names the program unless a variable does", () => {
    expect(programNamed(`"C:/Program Files/x.exe" -a`)).toBe("C:/Program Files/x.exe");
    expect(programNamed("${1:tool} a")).toBeNull();
    expect(programNamed("")).toBeNull();
  });

  it("fills in text without changing the rest", () => {
    expect(fillTemplate("Shorten ${SELECTION} to ${1:150} ${what}", values({ SELECTION: "x y" }))).toBe("Shorten x y to 150 ${what}");
  });
});

describe("questions", () => {
  it("asks each number once, in order, and lets a bare number repeat it", () => {
    expect(questionsIn(["b ${2|x,y|} ${1}", "${1:one} ${3@image} ${2}"])).toEqual([
      { number: "1", kind: "text", fallback: "one", options: [] },
      { number: "2", kind: "choice", fallback: "x", options: ["x", "y"] },
      { number: "3", kind: "image", fallback: "", options: [] },
    ]);
  });
});

describe("valueAsCode", () => {
  it("finds values that an interpreter reads as code", () => {
    expect(valueAsCode('sh -c "wc ${OPEN_FILE}"')).toBe(true);
    expect(valueAsCode('C:/tools/bash.exe -lc "wc ${OPEN_FILE}"')).toBe(true);
    expect(valueAsCode("cmd /c type ${OPEN_FILE}")).toBe(true);
    expect(valueAsCode("pwsh -NoProfile -Command Get-Content ${OPEN_FILE}")).toBe(true);
    expect(valueAsCode('python3 -c "print(\'${SELECTION}\')"')).toBe(true);
    expect(valueAsCode("${1:latexmk} main.tex")).toBe(true);
  });

  it("lets values through as plain arguments", () => {
    expect(valueAsCode('sh -c "wc \\"$1\\"" count ${OPEN_FILE}')).toBe(false);
    expect(valueAsCode("python -c 1 ${OPEN_FILE}")).toBe(false);
    expect(valueAsCode("python count.py ${OPEN_FILE}")).toBe(false);
    expect(valueAsCode("gcc -c ${OPEN_FILE}")).toBe(false);
    expect(valueAsCode("makeglossaries ${BUILD_NAME}")).toBe(false);
  });
});
