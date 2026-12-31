// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { currentDictionaryLocale } from "./effective-locale";

function open(main: string, chapter?: string) {
  useFilesStore.setState({
    mainDoc: "main.tex",
    activePath: chapter === undefined ? "main.tex" : "chapter.tex",
    files: {
      "main.tex": { content: main, dirty: false },
      "chapter.tex": { content: chapter ?? "", dirty: false },
    },
  });
  return currentDictionaryLocale();
}

describe("the initial LaTeX spelling language", () => {
  beforeEach(() => {
    useSettingsStore.setState({ dictionaryLocale: "en_US" });
    useFilesStore.setState({ projectDictionaryLocale: "en_GB" });
  });

  it.each([
    ["\\usepackage[english,spanish,catalan]{babel}", "ca_ES"],
    ["\\usepackage[main=spanish,catalan]{babel}", "es_ES"],
    ["% \\begin{document}\n\\usepackage[catalan]{babel}\n\\begin{document}", "ca_ES"],
    ["\\documentclass[ngerman]{article}\n\\usepackage{babel}", "de_DE"],
    ["\\setmainlanguage{portuguese}", "pt_PT"],
    ["\\setdefaultlanguage[variant=us]{english}", "en_US"],
    ["\\setdefaultlanguage{english}", "en_GB"],
    ["\\setmainlanguage{\\mylanguage}", "en_GB"],
    ["\\usepackage[unknown]{babel}", "en_GB"],
    ["% \\setmainlanguage{french}\n\\begin{document}\\selectlanguage{spanish}", "en_GB"],
  ])("reads %s", (source, locale) => {
    expect(open(source)).toBe(locale);
  });

  it("inherits the main preamble, with file and main magic comments taking precedence", () => {
    const babel = "\\usepackage[english,catalan]{babel}\n\\begin{document}";
    expect(open(babel, "Bon dia")).toBe("ca_ES");
    const magic = `% !TeX spellcheck = es\n${babel}`;
    expect(open(magic, "Buenos días")).toBe("es_ES");
    expect(open(magic, "% !TeX spellcheck = fr\nBonjour")).toBe("fr_FR");
    useFilesStore.setState({ activePath: "notes.md", mainDoc: "notes.md" });
    expect(currentDictionaryLocale()).toBe("en_GB");
  });
});
