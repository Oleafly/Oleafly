import { afterEach, describe, expect, it, vi } from "vitest";
import { orderedCategories, pinnedCompiler, templateLanguage, wrappedModalFocus } from "./NewProjectDialog";
import { visibleFocusable } from "./modal-coordinator";
import type { TemplateInfo } from "./types";
import type { TemplatesMessageKey } from "./messages";

const stubT = (key: TemplatesMessageKey) => key;

const template = (document_engine: TemplateInfo["document_engine"], engine: string): TemplateInfo => ({
  id: "blank", name: "Blank", description: "", category: "Blank", document_engine, engine,
  ats_profile: null, default_color: null, license: null, has_preview: false, assets_ready: true, source: "bundled",
});

describe("modal focus wrapping", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("wraps Tab at both boundaries without disturbing middle focus", () => {
    const first = {};
    const last = {};
    expect(wrappedModalFocus(last, first, last, false)).toBe("first");
    expect(wrappedModalFocus(first, first, last, true)).toBe("last");
    expect(wrappedModalFocus({}, first, last, false)).toBeNull();
  });

  it("excludes hidden controls from the focus cycle", () => {
    const visible = { hidden: false, closest: () => null } as unknown as HTMLElement;
    const hidden = { hidden: true, closest: () => null } as unknown as HTMLElement;
    expect(visibleFocusable([visible, hidden])).toEqual([visible]);
  });

  it("excludes controls inside CSS-hidden ancestors", () => {
    const parent = { hidden: false, closest: () => null, parentElement: null } as unknown as HTMLElement;
    const child = { hidden: false, closest: () => null, parentElement: parent } as unknown as HTMLElement;
    vi.stubGlobal("window", {
      getComputedStyle: (element: HTMLElement) => ({
        display: element === parent ? "none" : "block",
        visibility: "visible",
      }),
    });
    expect(visibleFocusable([child])).toEqual([]);
  });
});

describe("templateLanguage", () => {
  it("names the language, never the engine", () => {
    expect(templateLanguage(template("latex", "xetex"), stubT)).toEqual({ language: "latex", label: "LaTeX" });
    expect(templateLanguage(template("latex", "tectonic"), stubT)).toEqual({ language: "latex", label: "LaTeX" });
    expect(templateLanguage(template("typst", "typst"), stubT)).toEqual({ language: "typst", label: "Typst" });
    expect(templateLanguage(template("markdown", "markdown"), stubT)).toEqual({ language: "markdown", label: "Markdown" });
    expect(templateLanguage(template("quarto", "quarto"), stubT)).toEqual({ language: "quarto", label: "Quarto" });
    expect(templateLanguage(template("calepin", "calepin"), stubT)).toEqual({ language: "calepin", label: "Calepin" });
    expect(templateLanguage(template("unknown", "unknown"), stubT).label).toBe("compiler.unknown");
  });
});

describe("pinnedCompiler", () => {
  it("names only a compiler a LaTeX template was made for", () => {
    const pinned = (tex_flavor: string | null) => ({ ...template("latex", "xetex"), tex_flavor });
    expect(pinnedCompiler(pinned("pdflatex"))).toBe("pdfLaTeX");
    expect(pinnedCompiler(pinned("xelatex"))).toBe("XeLaTeX");
    expect(pinnedCompiler(pinned("lualatex"))).toBe("LuaLaTeX");
    expect(pinnedCompiler(pinned("uplatex"))).toBe("upLaTeX");
    expect(pinnedCompiler(pinned("platex"))).toBe("pLaTeX");
    expect(pinnedCompiler(pinned("bogus"))).toBeNull();
    expect(pinnedCompiler(pinned(null))).toBeNull();
    expect(pinnedCompiler(template("latex", "luatex"))).toBe("LuaLaTeX");
    expect(pinnedCompiler({ ...template("typst", "typst"), tex_flavor: "pdflatex" })).toBeNull();
  });
});

describe("orderedCategories", () => {
  const of = (...categories: string[]) => categories.map((category) => ({ category }));

  it("always leads with All", () => {
    expect(orderedCategories(of("Blank"))[0]).toBe("All");
  });

  it("keeps the curated order rather than sorting it alphabetically", () => {
    const result = orderedCategories(of("Assignments", "Blank", "CVs & Resumes"));
    expect(result).toEqual(["All", "Blank", "CVs & Resumes", "Assignments"]);
  });

  it("puts the person's own templates first: Custom, then AI Generated", () => {
    expect(orderedCategories(of("Blank", "AI Generated", "Custom")).slice(0, 4)).toEqual([
      "All",
      "Custom",
      "AI Generated",
      "Blank",
    ]);
    expect(orderedCategories(of("Zebra", "Custom"))).toEqual(["All", "Custom", "Zebra"]);
  });

  it("puts AI Generated directly after All, ahead of the curated order", () => {
    const result = orderedCategories(of("Blank", "AI Generated"));
    expect(result).toEqual(["All", "AI Generated", "Blank"]);
  });

  it("appends unrecognised categories alphabetically after the curated ones", () => {
    const result = orderedCategories(of("Zebra", "Blank", "Aardvark"));
    expect(result).toEqual(["All", "Blank", "Aardvark", "Zebra"]);
  });

  it("treats a blank category as Other and de-duplicates", () => {
    const result = orderedCategories(of("", "", "Blank"));
    expect(result).toEqual(["All", "Blank", "Other"]);
  });

  it("lists only the categories actually present", () => {
    expect(orderedCategories(of("Blank"))).not.toContain("Assignments");
  });
});

