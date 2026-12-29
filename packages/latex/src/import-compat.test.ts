import { describe, expect, it } from "vitest";
import {
  classifyCompileFailure,
  importCompatAction,
  importCompatFinding,
  latexmkFixesFinding,
  latexmkFlavorFor,
  loadsPackage,
  missingLatexFiles,
  needsShellEscapeFinding,
  offlineCacheMiss,
  scanImportCompatibility,
  stripLineComments,
} from "./import-compat";

describe("scanImportCompatibility", () => {
  it("flags biblatex + biber journal-style projects", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: String.raw`\usepackage[backend=biber,style=authoryear]{biblatex}
\addbibresource{references.bib}`,
        },
      ],
    });
    expect(findings.some((f) => f.id === "biblatex-biber")).toBe(true);
  });

  it("flags biblatex when latexmkrc selects biber", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: String.raw`\documentclass{article}\begin{document}Hi\end{document}`,
        },
      ],
      latexmkrc: "$bibtex = 'biber %O %S';\n",
    });
    expect(findings.some((f) => f.id === "biblatex-biber")).toBe(true);
  });

  it("flags minted and glossaries as blockers", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: String.raw`\usepackage{minted}\usepackage{glossaries}\makeglossaries`,
        },
      ],
    });
    expect(findings.map((f) => f.id).sort()).toEqual(
      expect.arrayContaining(["minted", "glossaries-index"]),
    );
    expect(findings.filter((f) => f.level === "blocker").length).toBeGreaterThanOrEqual(2);
  });

  it("flags pythontex, shell-escape, fontspec, and pdftex-oriented packages", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: [
            String.raw`\usepackage{pythontex}`,
            String.raw`\write18{echo hi}`,
            String.raw`\usepackage{fontspec}`,
            String.raw`\setmainfont{Times}`,
            String.raw`\usepackage{inputenc}`,
          ].join("\n"),
        },
      ],
    });
    const ids = findings.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining(["pythontex", "shell-escape", "fontspec", "pdftex-only"]),
    );
  });

  it("flags the pdfTeX-only CJK packages and offers pdfLaTeX", () => {
    for (const line of [
      String.raw`\usepackage{CJKutf8}`,
      String.raw`\usepackage[encapsulated]{CJK}`,
    ]) {
      const findings = scanImportCompatibility({ texFiles: [{ path: "main.tex", content: line }] });
      expect(findings.map((f) => f.id)).toContain("cjk-pdftex-package");
    }
    expect(importCompatAction("cjk-pdftex-package")).toBe("switch-to-pdflatex");
    expect(latexmkFlavorFor([{ id: "cjk-pdftex-package" }])).toBe("pdflatex");
    expect(latexmkFixesFinding("cjk-pdftex-package")).toBe(true);
    const others = scanImportCompatibility({
      texFiles: [{ path: "main.tex", content: String.raw`\usepackage{xeCJK}` }],
    });
    expect(others.map((f) => f.id)).not.toContain("cjk-pdftex-package");
  });

  it("ignores commented-out usepackage lines", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: [
            String.raw`% \usepackage{minted}`,
            String.raw`% \usepackage{glossaries}`,
            String.raw`% \usepackage{pythontex}`,
            String.raw`\documentclass{article}`,
            String.raw`\usepackage{amsmath}`,
            String.raw`\begin{document}Hello\end{document}`,
          ].join("\n"),
        },
      ],
    });
    expect(findings.map((f) => f.id)).toEqual([]);
  });

  it("stripLineComments keeps escaped percent", () => {
    expect(stripLineComments(String.raw`100\% done % trailing`)).toBe(
      String.raw`100\% done `,
    );
  });

  it("returns empty for a plain article", () => {
    const findings = scanImportCompatibility({
      texFiles: [
        {
          path: "main.tex",
          content: String.raw`\documentclass{article}\begin{document}Hi\end{document}`,
        },
      ],
    });
    expect(findings).toEqual([]);
  });

  it("loadsPackage matches option lists and multi-package braces linearly", () => {
    expect(loadsPackage(String.raw`\usepackage{graphicx}`, "graphicx")).toBe(true);
    expect(
      loadsPackage(String.raw`\usepackage[backend=biber]{biblatex}`, "biblatex"),
    ).toBe(true);
    expect(loadsPackage(String.raw`\usepackage{amsmath,minted}`, "minted")).toBe(true);
    expect(loadsPackage(String.raw`\usepackage{amsmath}`, "minted")).toBe(false);
  });
});

describe("classifyCompileFailure", () => {
  it("recognizes a minted shell-escape refusal", () => {
    const log =
      "Package minted Error: You must invoke LaTeX with the -shell-escape flag.";
    expect(classifyCompileFailure(log).map((f) => f.id)).toContain("minted");
  });

  it("does not double-report shell-escape when minted already matched", () => {
    const log =
      "Package minted Error: You must invoke LaTeX with the -shell-escape flag.";
    const ids = classifyCompileFailure(log).map((f) => f.id);
    expect(ids).not.toContain("shell-escape");
  });

  it("recognizes a missing glossary/index artifact", () => {
    const log = "No file _oleafly_entry.gls.\nOutput written on x.pdf";
    expect(classifyCompileFailure(log).map((f) => f.id)).toContain(
      "glossaries-index",
    );
  });

  it("recognizes the unresolved-Biber marker appended by the compile layer", () => {
    const log = "[Oleafly] Bibliography needs Biber (biblatex), but a usable .bbl was not produced.";
    expect(classifyCompileFailure(log).map((f) => f.id)).toContain(
      "biblatex-biber",
    );
  });

  it("recognizes pdfTeX primitives failing under XeTeX (Springer sn-jnl shape)", () => {
    const log = [
      "! Undefined control sequence.",
      String.raw`\burl@condpdflink ...f@box \dimen@ii \dp \pdf@box`,
    ].join("\n");
    expect(classifyCompileFailure(log).map((f) => f.id)).toContain("pdftex-only");
  });

  it("no longer sends a document to pdfLaTeX just for setting pdfoutput", () => {
    const scanned = scanImportCompatibility({
      texFiles: [{ path: "main.tex", content: "\\pdfoutput=1\n\\documentclass{article}\n" }],
    });
    expect(scanned.map((f) => f.id)).not.toContain("pdftex-only");
    const log = ["! Undefined control sequence.", String.raw`l.3 \pdfoutput=2\foo`].join("\n");
    expect(classifyCompileFailure(log).map((f) => f.id)).not.toContain("pdftex-only");
  });

  it("explains any other pdfTeX primitive the log stopped on", () => {
    const setting = ["! Undefined control sequence.", String.raw`l.1 \pdfgamma`, "             =1000"];
    expect(classifyCompileFailure(setting.join("\n")).map((f) => f.id)).toContain("pdftex-only");
    expect(classifyCompileFailure(setting.join("\r\n")).map((f) => f.id)).toContain("pdftex-only");
    const midLine = ["! Undefined control sequence.", String.raw`l.2 Text then \pdfdraftmode`, "  =1"].join("\n");
    expect(classifyCompileFailure(midLine).map((f) => f.id)).toContain("pdftex-only");
  });

  it("leaves a pdf-named line alone when no undefined command stopped on it", () => {
    const quoted = ["! Undefined control sequence.", String.raw`l.4 \oops`, String.raw`l.9 \pdfgamma`].join("\n");
    expect(classifyCompileFailure(quoted)).toEqual([]);
    const inMacro = ["! Undefined control sequence.", String.raw`\foo ->\pdfgamma`, String.raw`l.9 \foo`].join("\n");
    expect(classifyCompileFailure(inMacro)).toEqual([]);
    const capitalized = ["! Undefined control sequence.", String.raw`l.7 \pdfFigure`].join("\n");
    expect(classifyCompileFailure(capitalized)).toEqual([]);
  });

  it("ignores the info lines pdftexcmds prints on every compile", () => {
    const log = [
      String.raw`Package pdftexcmds Info: \pdf@primitive is available.`,
      "! Undefined control sequence.",
      String.raw`l.42 \foo`,
    ].join("\n");
    expect(classifyCompileFailure(log)).toEqual([]);
  });

  it("stays silent on ordinary user errors", () => {
    const log = [
      "! Undefined control sequence.",
      String.raw`l.42 \foo`,
      "! Missing $ inserted.",
    ].join("\n");
    expect(classifyCompileFailure(log)).toEqual([]);
  });

  it("recognizes a class that pins hyperref to the pdftex driver", () => {
    const log = [
      "! Package hyperref Error: Wrong driver option `pdftex',",
      "(hyperref)                because XeTeX is running.",
    ].join("\n");
    const finding = classifyCompileFailure(log).find(
      (f) => f.id === "hyperref-pdftex-driver",
    );
    expect(finding).toBeDefined();
    expect(latexmkFlavorFor([{ id: "hyperref-pdftex-driver" }])).toBe("pdflatex");
    expect(
      classifyCompileFailure("! Package hyperref Error: Wrong driver option `dvips'."),
    ).toEqual([]);
  });

  it("names the EPS image the bundled engine could not place", () => {
    const tectonic = classifyCompileFailure(
      'error: pdf: image inclusion failed for "images/MDHlogga.eps"',
    ).find((f) => f.id === "eps-image");
    expect(tectonic?.detail).toContain("images/MDHlogga.eps");

    const epstopdf = classifyCompileFailure(
      [
        "Package epstopdf Warning: Shell escape feature is not enabled.",
        "! LaTeX Error: File `images/MDUlogo-eps-converted-to.pdf' not found.",
      ].join("\n"),
    ).find((f) => f.id === "eps-image");
    expect(epstopdf?.detail).toContain("images/MDUlogo.eps");

    expect(
      classifyCompileFailure('error: pdf: image inclusion failed for "figure.png"').map(
        (f) => f.id,
      ),
    ).not.toContain("eps-image");
  });

  it("offers the package installer for a file missing from the bundled engine", () => {
    const log = "! LaTeX Error: File `thesisMDU.cls' not found.";
    const finding = classifyCompileFailure(log).find(
      (f) => f.id === "missing-sty-on-bundled-engine",
    );
    expect(finding?.detail).toContain("thesisMDU.cls");
    expect(importCompatAction("missing-sty-on-bundled-engine")).toBe(
      "install-after-switch",
    );
    expect(
      classifyCompileFailure(log, { bundledEngine: false }).map((f) => f.id),
    ).not.toContain("missing-sty-on-bundled-engine");
  });

  it("treats a warm-cache download failure as a download failure, with its status", () => {
    const forbidden = [
      'warning: failure fetching "biblatex.sty" from network (1/3)',
      "caused by: unexpected HTTP response code 403 Forbidden for URL https://mirrors.oleafly.com/tex-bundles/tlextras-2022.0r0.tar",
      "warning: open of input biblatex.sty failed",
      'caused by: failed to download "biblatex.sty"; please check your network connection.',
      "! LaTeX Error: File `biblatex.sty' not found.",
    ].join("\n");
    const [finding, ...rest] = classifyCompileFailure(forbidden);
    expect(rest).toEqual([]);
    expect(finding.id).toBe("bundle-fetch-failed");
    expect(finding.params?.status).toBe(403);
    const refused = [
      'warning: failure fetching "biblatex.sty" from network (1/3)',
      "caused by: error sending request for url (https://mirrors.oleafly.com/x.tar)",
      'caused by: failed to download "biblatex.sty"; please check your network connection.',
      "! LaTeX Error: File `biblatex.sty' not found.",
    ].join("\n");
    expect(classifyCompileFailure(refused).map((f) => f.id)).toEqual(["bundle-fetch-failed"]);
  });

  it("calls a package offline mode has not downloaded a cache miss", () => {
    const missing = "! LaTeX Error: File `tikz.sty' not found.\n";
    expect(offlineCacheMiss(missing, classifyCompileFailure(missing))).toBe(true);
    const format = 'error: failed to open input file "tectonic-format-latex.tex"\n';
    expect(offlineCacheMiss(format, classifyCompileFailure(format))).toBe(true);
    const library = "! Package tikz Error: I did not find the tikz library 'calc'.\n";
    expect(offlineCacheMiss(library, classifyCompileFailure(library))).toBe(true);
    const font = "! Package fontspec Error: The font \"Fira Sans\" cannot be found.\n";
    expect(offlineCacheMiss(font, classifyCompileFailure(font))).toBe(true);
    const minted = "! Package minted Error: You must invoke LaTeX with -shell-escape\n";
    expect(offlineCacheMiss(minted, classifyCompileFailure(minted))).toBe(false);
    expect(offlineCacheMiss("! Undefined control sequence.\n", [])).toBe(false);
  });

  it("never calls a project's own missing file a cache miss", () => {
    for (const log of [
      "! LaTeX Error: File `figures/plot.png' not found.\n",
      "! LaTeX Error: File `chapters/intro.tex' not found.\n",
      "! LaTeX Error: File `intro.tex' not found.\n",
      "! I can't find file `chapter1'.\n",
      "! I can't find file `chapters/intro.tex'.\n",
    ]) {
      expect(offlineCacheMiss(log, classifyCompileFailure(log, { bundledEngine: true }))).toBe(false);
    }
  });

  it("reports a failed bundle download on its own and never as a missing package", () => {
    const log = [
      "error: this bundle isn't cached, and we couldn't get it from the internet",
      'caused by: unexpected HTTP response code 429 Too Many Requests for URL https://mirrors.oleafly.com/tex-bundles/tlextras-2022.0r0.tar',
      "! LaTeX Error: File `amsmath.sty' not found.",
    ].join("\n");
    const findings = classifyCompileFailure(log);
    expect(findings.map((f) => f.id)).toEqual(["bundle-fetch-failed"]);
    expect(findings[0].detail).toContain("HTTP 429");
    expect(importCompatAction("bundle-fetch-failed")).toBe("retry-compile");
    expect(latexmkFixesFinding("bundle-fetch-failed")).toBe(false);

    const noStatus = classifyCompileFailure(
      'note: failed to download "msbm10.tfm" from https://mirrors.oleafly.com/tex-bundles/x.tar',
    );
    expect(noStatus.map((f) => f.id)).toEqual(["bundle-fetch-failed"]);
    expect(noStatus[0].detail).not.toContain("HTTP");
  });

  it("keeps unrelated connection text from hiding a missing package", () => {
    const unrelated = classifyCompileFailure(
      [
        "Package biblatex Warning: error connecting to the citation service",
        "! LaTeX Error: File `thesisMDU.cls' not found.",
      ].join("\n"),
    ).map((f) => f.id);
    expect(unrelated).toContain("missing-sty-on-bundled-engine");
    expect(unrelated).not.toContain("bundle-fetch-failed");

    const mirror = classifyCompileFailure(
      [
        "error: connecting to https://mirrors.oleafly.com/tex-bundles/tlextras-2022.0r0.tar failed",
        "! LaTeX Error: File `thesisMDU.cls' not found.",
      ].join("\n"),
    ).map((f) => f.id);
    expect(mirror).toEqual(["bundle-fetch-failed"]);
  });

  it("reads the HTTP status from the mirror failure, not from unrelated text", () => {
    const finding = classifyCompileFailure(
      [
        "Package foo Info: unexpected HTTP response code 418 from the linter",
        "error: failed to download the bundle",
        "caused by: unexpected HTTP response code 503 for URL https://mirrors.oleafly.com/tex-bundles/x.tar",
      ].join("\n"),
    )[0];
    expect(finding.id).toBe("bundle-fetch-failed");
    expect(finding.detail).toContain("HTTP 503");
    expect(finding.detail).not.toContain("418");
  });
});

describe("taxonomy catalog", () => {
  it("marks latexmk-fixable findings and exposes entries by id", () => {
    expect(latexmkFixesFinding("minted")).toBe(true);
    expect(latexmkFixesFinding("fontspec")).toBe(false);
    expect(latexmkFixesFinding("not-a-real-id")).toBe(false);
    const finding = importCompatFinding("class-compat");
    expect(finding.level).toBe("warning");
    expect(finding.title.length).toBeGreaterThan(0);
  });

  it("gives every entry an action and no em dashes", () => {
    for (const id of [
      "minted",
      "pdftex-only",
      "cjk-pdftex-package",
      "class-compat",
      "hyperref-pdftex-driver",
      "eps-image",
      "missing-sty-on-bundled-engine",
      "bundle-fetch-failed",
      "tex-capacity",
    ] as const) {
      const finding = importCompatFinding(id);
      expect(finding.detail).not.toMatch(/[\u2014\u2013]/);
      expect(importCompatAction(id)).toBeDefined();
    }
    expect(importCompatAction("not-a-real-id")).toBe("switch-to-latexmk");
    expect(latexmkFlavorFor([{ id: "minted" }])).toBeNull();
  });
});

describe("missingLatexFiles", () => {
  it("extracts filenames from missing .sty and .cls errors", () => {
    const log = [
      "! LaTeX Error: File `siunitx.sty' not found.",
      "! LaTeX Error: File `sn-jnl.cls' not found.",
      "! I can't find file `algorithmic.sty'.",
    ].join("\n");
    expect(missingLatexFiles(log).sort()).toEqual([
      "algorithmic.sty",
      "siunitx.sty",
      "sn-jnl.cls",
    ]);
  });

  it("ignores missing files that are not packages or classes", () => {
    const log = [
      "! LaTeX Error: File `figure1.pdf' not found.",
      "! I can't find file `chapters/intro.tex'.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual([]);
  });

  it("deduplicates repeated misses and rejects unsafe names", () => {
    const log = [
      "! LaTeX Error: File `siunitx.sty' not found.",
      "! LaTeX Error: File `siunitx.sty' not found.",
      "! LaTeX Error: File `bad name$.sty' not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["siunitx.sty"]);
  });
  it("preserves filenames and recognizes quote variants without treating project paths as packages", () => {
    const log = [
      "! LaTeX Error: File 'tikz.sty' not found.",
      '! LaTeX Error: File "university_thesis.cls" not found.',
      "! LaTeX Error: File `styles/custom.sty' not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["tikz.sty", "university_thesis.cls"]);
  });

});

describe("loadsPackage edge shapes", () => {
  it("finds biber selected through the biblatex options", () => {
    expect(loadsPackage(String.raw`\usepackage[style=apa, backend=biber]{biblatex}`, "biber")).toBe(true);
  });

  it("keeps scanning past malformed usepackage commands", () => {
    expect(loadsPackage(String.raw`\usepackage[draft \usepackage{minted}`, "minted")).toBe(true);
    expect(loadsPackage(String.raw`\usepackage\relax \usepackage{minted}`, "minted")).toBe(true);
    expect(loadsPackage(String.raw`\usepackage [opt] {minted}`, "minted")).toBe(true);
  });

  it("stops at an unclosed package list", () => {
    expect(loadsPackage(String.raw`\usepackage{amsmath, minted`, "minted")).toBe(false);
  });
});

describe("scanImportCompatibility input bounds", () => {
  it("returns nothing for a project without TeX files", () => {
    expect(scanImportCompatibility({})).toEqual([]);
  });

  it("only scans the first half megabyte of the project", () => {
    const filler = "x".repeat(512 * 1024);
    expect(scanImportCompatibility({ texFiles: [{ path: "a.tex", content: `${filler}\\usepackage{minted}` }] })).toEqual([]);
    expect(
      scanImportCompatibility({ texFiles: [{ path: "a.tex", content: `\\usepackage{minted}${filler}` }] }).map((f) => f.id),
    ).toEqual(["minted"]);
  });
});

describe("classifyCompileFailure log shapes", () => {
  it.each([
    String.raw`! Undefined control sequence. \write18 disabled.`,
    "runsystem(inkscape --export-pdf=fig.pdf fig.svg)...disabled.",
    "! Class standalone Error: Shell escape disabled! Cannot convert file 'fig.tex'.",
  ])("reports shell escape on its own for %j", (log) => {
    expect(classifyCompileFailure(log).map((f) => f.id)).toEqual(["shell-escape"]);
  });

  it("recognises PythonTeX in either spelling", () => {
    expect(classifyCompileFailure("Package pythontex Error").map((f) => f.id)).toContain("pythontex");
    expect(classifyCompileFailure("Run PythonTeX to create the output").map((f) => f.id)).toContain("pythontex");
  });

  it("recognises a fontspec error and a font that cannot be found", () => {
    expect(classifyCompileFailure("! Package fontspec Error: The font \"Inter\" cannot be loaded.").map((f) => f.id)).toEqual([
      "fontspec",
    ]);
    expect(classifyCompileFailure('error: the font "Inter" cannot be found.').map((f) => f.id)).toEqual(["fontspec"]);
    expect(classifyCompileFailure("Reference `fig:a' cannot be found.")).toEqual([]);
  });

  it("names no file when an EPS failure does not say which image", () => {
    const [finding] = classifyCompileFailure("Package epstopdf Warning: Shell escape feature is not enabled.\nfigure.eps");
    expect(finding.id).toBe("eps-image");
    expect(finding.detail).toBe(importCompatFinding("eps-image").detail);
  });

  it("skips image failures it cannot read and falls back to the converted-file name", () => {
    const longName = "a".repeat(300);
    const log = [
      `error: pdf: image inclusion failed for "${longName}.eps"`,
      'error: pdf: image inclusion failed for "never closed',
      '! LaTeX Error: File "plots/curve-eps-converted-to.pdf" not found.',
    ].join("\n");
    const finding = classifyCompileFailure(log).find((f) => f.id === "eps-image");
    expect(finding?.detail).toContain("plots/curve.eps");
  });

  it("names the EPS file when the log quotes it with straight quotes", () => {
    const finding = classifyCompileFailure("! LaTeX Error: File 'plots/curve-eps-converted-to.pdf' not found.").find(
      (f) => f.id === "eps-image",
    );
    expect(finding?.detail).toContain("plots/curve.eps");
  });

  it("names no file when the converted-file name is unreadable", () => {
    const blank = classifyCompileFailure("! LaTeX Error: File `-eps-converted-to.pdf' not found.").find(
      (f) => f.id === "eps-image",
    );
    expect(blank?.detail).toBe(importCompatFinding("eps-image").detail);

    const unquoted = classifyCompileFailure('File plots/curve-eps-converted-to.pdf" not found').find(
      (f) => f.id === "eps-image",
    );
    expect(unquoted?.detail).toBe(importCompatFinding("eps-image").detail);
  });

  it("ignores an HTTP status outside the valid range", () => {
    const log = [
      "error: this bundle isn't cached, and we couldn't get it from the internet",
      "caused by: unexpected HTTP response code 999 for URL https://mirrors.oleafly.com/tex-bundles/x.tar",
    ].join("\n");
    const [finding] = classifyCompileFailure(log);
    expect(finding.id).toBe("bundle-fetch-failed");
    expect(finding.detail).not.toContain("HTTP");
  });

  it("reads a missing index file reported without its trailing period", () => {
    const log = "No file main.toc.\nNo file main.ind";
    expect(classifyCompileFailure(log).map((f) => f.id)).toEqual(["glossaries-index"]);
  });

  it("does not mistake other missing files for index artifacts", () => {
    expect(classifyCompileFailure("No file main.toc.\nNo file main.bbl.")).toEqual([]);
  });

  it("only reads the first megabyte of a log", () => {
    const filler = "x".repeat(1024 * 1024);
    expect(classifyCompileFailure(`${filler}Package minted Error`)).toEqual([]);
    expect(missingLatexFiles(`${filler}! LaTeX Error: File \`late.sty' not found.`)).toEqual([]);
  });
});

describe("missingLatexFiles odd names", () => {
  it("ignores names without an extension and names whose quote never closes nearby", () => {
    const log = [
      "! LaTeX Error: File `README' not found.",
      `! LaTeX Error: File \`${"a".repeat(200)}.sty' not found.`,
      "! LaTeX Error: File `never-closed.sty",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual([]);
  });

  it("stops after eight distinct files", () => {
    const log = Array.from({ length: 10 }, (_, index) => `! LaTeX Error: File \`pkg${index}.sty' not found.`).join("\n");
    expect(missingLatexFiles(log)).toHaveLength(8);
  });
});

describe("missingLatexFiles beyond packages and classes", () => {
  it("keeps every kind of TeX support file that a package provides", () => {
    const log = [
      "! LaTeX Error: File `t1foo.fd' not found.",
      "! LaTeX Error: File `size13.clo' not found.",
      "! LaTeX Error: File `lucida.def' not found.",
      "! LaTeX Error: File `chapters/one.def' not found.",
      "! LaTeX Error: File `notes.tex' not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["t1foo.fd", "size13.clo", "lucida.def"]);
  });

  it("reads a missing BibTeX style from bibtex and from latexmk", () => {
    expect(missingLatexFiles("I couldn't open style file IEEEtran.bst\n---line 3 of file main.aux")).toEqual([
      "IEEEtran.bst",
    ]);
    const latexmk = [
      "Latexmk: Bst file not found in search path:",
      "  IEEEtran.bst",
      "  plain-old",
      "Latexmk: Summary of warnings from last run of *latex:",
    ].join("\n");
    expect(missingLatexFiles(latexmk)).toEqual(["IEEEtran.bst", "plain-old.bst"]);
  });

  it("reads biblatex styles only when biblatex reports the style as missing", () => {
    const log = [
      "Package biblatex Info: ... file 'ieee.dbx' not found.",
      "Package biblatex Info: ... file 'biblatex-dm.cfg' not found.",
      "Package biblatex Info: ... file 'ieee.bbx' not found.",
      "Package biblatex Info: ... file 'numeric.bbx' found.",
      "! Package biblatex Error: Style 'ieee' not found.",
      "Package biblatex Info: ... file 'ieee.cbx' not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["ieee.bbx", "ieee.cbx"]);
    expect(missingLatexFiles("Package biblatex Info: ... file 'numeric.dbx' not found.")).toEqual([]);
    expect(missingLatexFiles("Package biblatex Info: ... file 'custom.bbx' not found.")).toEqual([]);
  });

  it("maps an unknown babel language to its definition file", () => {
    expect(missingLatexFiles("! Package babel Error: Unknown option 'ngerman'.\n(babel) Suggested actions:")).toEqual(
      ["ngerman.ldf"],
    );
    expect(missingLatexFiles("(babel) or the language definition file french.ldf was not found.")).toEqual([
      "french.ldf",
    ]);
  });

  it("names the file babel looks for when a language option is spelled differently", () => {
    const missing = (language: string) =>
      missingLatexFiles(
        `! Package babel Error: Unknown option '${language}'. Either you misspelled it\n(babel)                or the language definition file ${language}.ldf\n(babel)                was not found.`,
      );
    expect(missing("russian")).toEqual(["russianb.ldf"]);
    expect(missing("ukrainian")).toEqual(["ukraineb.ldf"]);
    expect(missing("hungarian")).toEqual(["magyar.ldf"]);
    expect(missing("lowersorbian")).toEqual(["lsorbian.ldf"]);
    expect(missing("uppersorbian")).toEqual(["usorbian.ldf"]);
    expect(missing("friulian")).toEqual(["friulan.ldf"]);
    expect(missing("polutonikogreek")).toEqual(["greek.ldf"]);
    expect(missing("bulgarian")).toEqual(["bulgarian.ldf"]);
  });

  it("reads a missing font encoding", () => {
    expect(missingLatexFiles("! Package fontenc Error: Encoding file `t2aenc.def' not found.")).toEqual([
      "t2aenc.def",
    ]);
  });

  it("maps a missing tikz library to its code file", () => {
    const log = "! Package tikz Error: I did not find the tikz library 'quantikz2'. I looked for files named";
    expect(missingLatexFiles(log)).toEqual(["tikzlibraryquantikz2.code.tex"]);
  });

  it("reads missing font metrics from both wrapped and full log lines", () => {
    const wrapped = "! Font C70/mj/m/n/10/31=uwmj31 at 10.0pt not loadable: Metric (TFM) file not fo\nund.\n";
    expect(missingLatexFiles(wrapped)).toEqual(["uwmj31.tfm"]);
    const openType =
      "! Font TU/FandolSong-Regular.otf(0)/m/n/10=[FandolSong-Regular.otf]/OT at 10.0pt not loadable: Metric (TFM) file or installed font not found.";
    expect(missingLatexFiles(openType)).toEqual(["FandolSong-Regular.otf"]);
    expect(missingLatexFiles('! Font \\x="TeX Gyre Termes" at 10.0pt not loadable: Metric (TFM) file not found.')).toEqual(
      [],
    );
    expect(missingLatexFiles("(see ! Font x=cmr10 at 10.0pt not loadable: Metric (TFM) file not found.)")).toEqual([]);
  });

  it("names the font definition file only when a font really failed to load", () => {
    const undefinedShape = "LaTeX Font Warning: Font shape `C70/nanummj/m/n' undefined\n(Font) using `C70/song/m/n' instead";
    expect(missingLatexFiles(undefinedShape)).toEqual([]);
    const failed = `${undefinedShape}\n! Font C70/song/m/n/10/31=cyberb31 at 10.0pt not loadable: Metric (TFM) file not found.`;
    expect(missingLatexFiles(failed)).toEqual(["c70nanummj.fd", "cyberb31.tfm"]);
    expect(
      missingLatexFiles("LaTeX Font Warning: Font shape `OT1/cmr/m/n' in size <8.5> not available\n"),
    ).toEqual([]);
  });

  it("ignores the nullfont follow-up to a missing metric file", () => {
    const log = [
      "! Font OT1/pbk/m/n/10=pbkl7t at 10.0pt not loadable: Metric (TFM) file not found.",
      "<to be read again> ",
      "                   relax ",
      "! Font \\OT1/pbk/l/n/10=nullfont not loadable: Metric (TFM) file not found.",
      "<to be read again> ",
      "                   \\relax ",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["pbkl7t.tfm"]);
  });

  it("leaves out a font definition file the log shows as loaded", () => {
    const log = [
      "File: t1put.fd 2001/06/04 font definitions for T1/put.",
      ")",
      "! Font T1/put/m/n/10=putr8t at 10.0pt not loadable: Metric (TFM) file not found.",
      "LaTeX Font Warning: Font shape `T1/put/m/scit' undefined",
      "(Font)              using `T1/put/m/sc' instead on input line 5.",
      "! Font T1/put/m/sc/10=putrc8t at 10.0pt not loadable: Metric (TFM) file not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["putr8t.tfm", "putrc8t.tfm"]);
  });

  it("does not turn a system font family into a metric file", () => {
    const wrapped =
      "! Font TU/UnBatang(0)/m/n/10=UnBatang at 10.0pt not loadable: Metric (TFM) file\n or installed font not found.\n";
    expect(missingLatexFiles(wrapped)).toEqual([]);
    expect(classifyCompileFailure(wrapped).map((f) => f.id)).not.toContain("missing-sty-on-bundled-engine");
    expect(
      missingLatexFiles("! Font TU/Roboto(0)/m/n/10=Roboto at 10.0pt not loadable: Metric (TFM) file or installed font not found."),
    ).toEqual([]);
    expect(
      missingLatexFiles("! Font \\x=Roboto at 10.0pt not loadable: Metric (TFM) file or installed font not found."),
    ).toEqual([]);
  });

  it("keeps a metric file that XeTeX reports for a legacy encoded font", () => {
    const log = [
      "! Font OT1/pbk/m/n/10=pbkl7t at 10.0pt not loadable: Metric (TFM) file or installed font not found.",
      "! Font \\OT1/pbk/l/n/10=nullfont not loadable: Metric (TFM) file or installed font not found.",
    ].join("\n");
    expect(missingLatexFiles(log)).toEqual(["pbkl7t.tfm"]);
  });

  it("reads an unreadable font file from pdfTeX", () => {
    const log = "!pdfTeX error: pdflatex (file ./ptmr8a.pfb): cannot open Type 1 font file for reading";
    expect(missingLatexFiles(log)).toEqual(["ptmr8a.pfb"]);
  });

  it("keeps the eight-file cap across every source", () => {
    const fonts = Array.from({ length: 12 }, (_, index) => `! Font x=font${index} at 10.0pt not loadable: Metric (TFM) file not found.`);
    const log = ["! LaTeX Error: File `first.sty' not found.", ...fonts].join("\n");
    const files = missingLatexFiles(log);
    expect(files).toHaveLength(8);
    expect(files[0]).toBe("first.sty");
  });
});

describe("finding params", () => {
  it("carry what the appended sentences name", () => {
    const eps = classifyCompileFailure('error: pdf: image inclusion failed for "plots/curve.eps"')[0];
    expect(eps.params).toEqual({ file: "plots/curve.eps" });
    const missing = classifyCompileFailure("! LaTeX Error: File `siunitx.sty' not found.")[0];
    expect(missing.params).toEqual({ missing: ["siunitx.sty"] });
    const blank = classifyCompileFailure("Package epstopdf Warning: Shell escape feature is not enabled.\nfigure.eps")[0];
    expect(blank.params).toBeUndefined();
  });
});

describe("needsShellEscapeFinding", () => {
  it("is true only for findings that run external commands", () => {
    for (const id of ["minted", "pythontex", "shell-escape"]) {
      expect(needsShellEscapeFinding(id)).toBe(true);
    }
    for (const id of ["pdftex-only", "fontspec", "glossaries-index", "tex-capacity", "unknown"]) {
      expect(needsShellEscapeFinding(id)).toBe(false);
    }
  });
});

describe("shell escape notices that packages print on every run", () => {
  const shellescNotice = [
    "(shellesc.sty",
    "Package: shellesc 2019/11/08 v1.0c unified shell escape interface for LaTeX",
    "",
    "",
    "Package shellesc Warning: Shell escape disabled on input line 73.",
    "",
    ")",
  ];
  const ifplatformNotice = [
    "Package ifplatform Warning: ",
    String.raw`    shell escape is disabled, so I can only detect \ifwindows.`,
    "",
  ];
  const ids = (lines: readonly string[]) => classifyCompileFailure(lines.join("\n")).map((f) => f.id);

  it("ignores shellesc's notice when the document loops", () => {
    expect(
      ids([
        ...shellescNotice,
        "! TeX capacity exceeded, sorry [input stack size=5000].",
        String.raw`\station ->\station `,
        String.raw`                    \ weather station`,
        String.raw`l.6 ... anemometer on the church tower at \station`,
        "                                                  {} has fed a new logger.",
        "No pages of output.",
      ]),
    ).toEqual([]);
  });

  it("ignores shellesc's notice in a standalone document with a typo", () => {
    expect(
      ids([
        "Document Class: standalone 2018/03/26 v1.3a Class to compile TeX sub-files stan",
        "dalone",
        ...shellescNotice,
        "! Undefined control sequence.",
        String.raw`l.3 \foo`,
        "No pages of output.",
      ]),
    ).toEqual([]);
  });

  it("ignores ifplatform's notice", () => {
    expect(ids([...ifplatformNotice, "! Undefined control sequence.", String.raw`l.3 Hello \foo`])).toEqual([]);
  });

  it("ignores both notices in a tufte-handout transcript", () => {
    expect(
      ids([
        ")) (hardwrap.sty",
        "Package: hardwrap 2011/02/12 v0.2 Hard wrap messages",
        " (ifplatform.sty",
        "Package: ifplatform 2017/10/13 v0.4a Testing for the operating system",
        "",
        ...shellescNotice,
        " (pdftexcmds.sty",
        String.raw`Package pdftexcmds Info: \pdf@primitive is available.`,
        String.raw`Package pdftexcmds Info: \pdf@ifprimitive is available.`,
        String.raw`Package pdftexcmds Info: \pdfdraftmode not found.`,
        ")",
        "",
        ...ifplatformNotice,
        ") (ifxetex.sty",
        "! Undefined control sequence.",
        String.raw`l.3 Hello \foo`,
        "No pages of output.",
      ]),
    ).toEqual([]);
  });

  it("still reports a command the engine refused to run", () => {
    expect(
      ids([
        ...shellescNotice,
        "runsystem(echo hi > gen2.tex)...disabled.",
        "",
        "",
        "! ! LaTeX Error: File `gen2.tex' not found..",
      ]),
    ).toEqual(["shell-escape"]);
  });

  it("reports the svg package's refusal", () => {
    expect(
      ids([
        ...shellescNotice,
        "Package svg Warning: You didn't enable `shell escape' (or `write18')",
        "(svg)                so it wasn't possible to launch the Inkscape export",
        "(svg)                for `fig.svg' on input line 4.",
        "",
        "",
        "! Package svg Error: File `fig_svg-tex.pdf' is missing.",
        "",
        String.raw`l.4 Figure: \includesvg{fig}`,
      ]),
    ).toEqual(["shell-escape"]);
  });
});

describe("the memory finding", () => {
  it("asks for LuaLaTeX on system TeX without external commands", () => {
    expect(importCompatAction("tex-capacity")).toBe("switch-to-lualatex");
    expect(latexmkFixesFinding("tex-capacity")).toBe(true);
    expect(latexmkFlavorFor([importCompatFinding("tex-capacity")])).toBe("lualatex");
  });

  it("keeps pdfLaTeX only for findings that need real pdfTeX", () => {
    expect(
      latexmkFlavorFor([importCompatFinding("tex-capacity"), importCompatFinding("hyperref-pdftex-driver")]),
    ).toBe("lualatex");
    expect(
      latexmkFlavorFor([importCompatFinding("tex-capacity"), importCompatFinding("pdftex-only")]),
    ).toBe("pdflatex");
    expect(latexmkFlavorFor([importCompatFinding("shell-escape")])).toBeNull();
    expect(latexmkFlavorFor([])).toBeNull();
  });
});
