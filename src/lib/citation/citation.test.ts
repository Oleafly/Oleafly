import { describe, it, expect } from "vitest";
import { detectInput } from "./detect";
import { parseEntry, generateCiteKey, setKey, stringifyBibEntry } from "./bibtex";
import { parseCrossrefSearch } from "./crossref";
import { arxivXmlToBibtex } from "./arxiv";
import { findKeyByDoi } from "./dedup";
import { required } from "../test-utils";

describe("detectInput", () => {
  it("detects a bare DOI", () => {
    expect(detectInput("10.1145/3292500")).toEqual({ kind: "doi", value: "10.1145/3292500" });
  });
  it("extracts a DOI from a doi.org URL", () => {
    expect(detectInput("https://doi.org/10.1000/xyz123")).toEqual({ kind: "doi", value: "10.1000/xyz123" });
  });
  it("detects a modern arXiv id (with version stripped)", () => {
    expect(detectInput("arXiv:1706.03762v5")).toEqual({ kind: "arxiv", value: "1706.03762" });
  });
  it("extracts an arXiv id from an abs URL", () => {
    expect(detectInput("https://arxiv.org/abs/1706.03762")).toEqual({ kind: "arxiv", value: "1706.03762" });
  });
  it("falls back to a title search for free text", () => {
    expect(detectInput("Attention is all you need")).toEqual({ kind: "title", value: "Attention is all you need" });
  });
  it("detects a hyphenated ISBN-13", () => {
    expect(detectInput("978-0-262-03561-3")).toEqual({ kind: "isbn", value: "9780262035613" });
  });
  it("detects an ISBN-10 ending in X with an isbn: prefix", () => {
    expect(detectInput("isbn:020163361X")).toEqual({ kind: "isbn", value: "020163361X" });
  });
  it("detects a bare PMID", () => {
    expect(detectInput("32172672")).toEqual({ kind: "pmid", value: "32172672" });
  });
  it("detects a PMID with prefix", () => {
    expect(detectInput("PMID: 33077593")).toEqual({ kind: "pmid", value: "33077593" });
  });
  it("does not read short numbers as PMIDs", () => {
    expect(detectInput("42")).toEqual({ kind: "title", value: "42" });
  });
  it("accepts a historical PMID when explicitly identified", () => {
    expect(detectInput("PMID: 42")).toEqual({ kind: "pmid", value: "42" });
  });
  it("accepts a PubMed paper URL", () => {
    expect(detectInput("https://pubmed.ncbi.nlm.nih.gov/32172672/?source=share")).toEqual({ kind: "pmid", value: "32172672" });
  });
  it("accepts an ISBN-10 prefix and lowercase check digit", () => {
    expect(detectInput("ISBN-10: 0-8044-2957-x")).toEqual({ kind: "isbn", value: "080442957X" });
  });
});

describe("parseEntry", () => {
  const bib = "@article{smith21, title = {A {Great} Paper}, author = {Smith, Jane and Doe, John}, year = {2021}, doi = {10.1/x}}";
  it("parses type, key, and fields (including nested braces)", () => {
    const p = required(parseEntry(bib));
    expect(p.type).toBe("article");
    expect(p.key).toBe("smith21");
    expect(p.fields.title).toBe("A {Great} Paper");
    expect(p.fields.year).toBe("2021");
    expect(p.fields.doi).toBe("10.1/x");
  });
  it("returns null for non-bibtex", () => {
    expect(parseEntry("not bibtex")).toBeNull();
  });
  it("reads quoted and bare values and skips junk before a field name", () => {
    const p = required(
      parseEntry('@misc{k, junk 9 note = "quoted", year = 2020}'),
    );
    expect(p.fields).toEqual({ note: "quoted", year: "2020" });
  });
  it("starts a field name at the beginning of a letter run", () => {
    const p = required(parseEntry("@misc{k, abctitle = {T}}"));
    expect(p.fields).toEqual({ abctitle: "T" });
  });
});

describe("stringifyBibEntry", () => {
  it("renders a valid bibtex entry, skipping empty fields", () => {
    const out = stringifyBibEntry({
      type: "article",
      key: "smith2021great",
      fields: { title: "A Great Paper", author: "Smith, Jane", year: "2021", journal: "" },
    });
    expect(out).toBe("@article{smith2021great,\n  title = {A Great Paper},\n  author = {Smith, Jane},\n  year = {2021}\n}");
    expect(required(parseEntry(out)).fields).toEqual({
      title: "A Great Paper",
      author: "Smith, Jane",
      year: "2021",
    });
  });
});

describe("generateCiteKey", () => {
  it("builds authorYEARword from the first author, year, and first title word", () => {
    const fields = { author: "Smith, Jane and Doe, John", year: "2021", title: "Deep learning of things" };
    expect(generateCiteKey(fields, new Set())).toBe("smith2021deep");
  });
  it("keys a braced corporate author by its first word, as the cleaner does", () => {
    expect(generateCiteKey({ author: "{Fenwick Soil Laboratory}", year: "2023", title: "Notes on rain" }, new Set())).toBe(
      "fenwick2023notes",
    );
    expect(generateCiteKey({ author: "{\\'E}mile Zola", year: "1880", title: "Nana" }, new Set())).toBe("zola1880nana");
  });
  it("dedupes against existing keys with a letter suffix", () => {
    const fields = { author: "Smith, Jane", year: "2021", title: "Deep nets" };
    expect(generateCiteKey(fields, new Set(["smith2021deep"]))).toBe("smith2021deepa");
  });
  it("handles 'First Last' author format", () => {
    const fields = { author: "Jane Smith", year: "2020", title: "Vision" };
    expect(generateCiteKey(fields, new Set())).toBe("smith2020vision");
  });
  it("decodes TeX accents and folds Latin diacritics", () => {
    const key = (author: string, year: string, title: string) => generateCiteKey({ author, year, title }, new Set());
    expect(key(String.raw`\v{C}apek, Karel`, "1920", "R.U.R. Rossumovi univerzální roboti")).toBe("capek1920rur");
    expect(key("Čapek, Karel", "1936", "Válka s mloky")).toBe("capek1936valka");
    expect(key(String.raw`Nov{\'a}k, Jan`, "2000", "Česká škola")).toBe("novak2000ceska");
    expect(key(String.raw`\c{C}elik, Ali`, "2010", "Ölçüm")).toBe("celik2010olcum");
    expect(key("Łukasiewicz, Jan", "1920", "Żółw")).toBe("lukasiewicz1920zolw");
    expect(key("Müller, Jörg", "2019", String.raw`\"Uber die Stra\ss e`)).toBe("muller2019uber");
  });
  it("keeps keys ASCII for classic BibTeX and never returns a bare year", () => {
    const key = (author: string, year: string, title: string) => generateCiteKey({ author, year, title }, new Set());
    expect(key("Novák, Jan", "2020", "Česká škola")).toBe("novak2020ceska");
    expect(key("Иванов, Иван", "2020", "Теория")).toBe("ref2020");
    expect(key("王小明", "2020", "机器学习")).toBe("ref2020");
    expect(key("शर्मा, राम", "2020", "सिद्धांत")).toBe("ref2020");
    expect(key("Иванов, Иван", "2020", "Deep learning")).toBe("2020deep");
    expect(key("", "2021", "")).toBe("ref2021");
    expect(key("---", "2021", "a b")).toBe("ref2021");
  });
  it("stays within [a-z] past 26 collisions (no invalid chars)", () => {
    const fields = { author: "Smith, Jane", year: "2021", title: "Deep nets" };
    const base = "smith2021deep";
    const existing = new Set([base]);
    for (let i = 0; i < 26; i++) existing.add(base + String.fromCharCode(97 + i));
    const key = generateCiteKey(fields, existing);
    expect(key).toBe(`${base}aa`);
    expect(key).toMatch(/^[a-z0-9]+$/);
  });
});

describe("setKey", () => {
  it("replaces the citation key", () => {
    const out = setKey("@article{OLD, title={x}}", "newkey");
    expect(out).toContain("@article{newkey,");
    expect(out).not.toContain("OLD");
  });
});

describe("parseCrossrefSearch", () => {
  const json = JSON.stringify({
    message: {
      items: [
        {
          DOI: "10.1/a",
          title: ["A Title"],
          author: [{ family: "Smith", given: "Jane" }],
          issued: { "date-parts": [[2019]] },
          "container-title": ["Journal X"],
          type: "journal-article",
        },
      ],
    },
  });
  it("maps items to hits", () => {
    const hits = parseCrossrefSearch(json);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ doi: "10.1/a", title: "A Title", year: "2019", venue: "Journal X" });
    expect(hits[0].authors[0]).toContain("Smith");
  });
  it("returns [] for empty/garbage", () => {
    expect(parseCrossrefSearch("{}")).toEqual([]);
  });
  it("shows rich-text titles and venues as plain text", () => {
    const rich = JSON.stringify({
      message: {
        items: [
          {
            title: ["The ASA Statement on <i>p</i> -Values &amp; CO<sub>2</sub>"],
            "container-title": ["<i>The American Statistician</i>"],
          },
        ],
      },
    });
    expect(parseCrossrefSearch(rich)[0]).toMatchObject({
      title: "The ASA Statement on p -Values & CO2",
      venue: "The American Statistician",
    });
  });
});

describe("arxivXmlToBibtex", () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>http://arxiv.org/abs/1706.03762v5</id>
      <published>2017-06-12T00:00:00Z</published>
      <title>Attention Is All You Need</title>
      <author><name>Ashish Vaswani</name></author>
      <author><name>Noam Shazeer</name></author>
    </entry></feed>`;
  it("builds a bibtex entry with title, authors, year, and eprint", () => {
    const bib = arxivXmlToBibtex(xml);
    const p = required(parseEntry(bib));
    expect(p.fields.title).toContain("Attention Is All You Need");
    expect(p.fields.author).toContain("Vaswani");
    expect(p.fields.author).toContain(" and ");
    expect(p.fields.year).toBe("2017");
    expect(p.fields.eprint).toBe("1706.03762");
  });
  it("returns empty string when there is no entry", () => {
    expect(arxivXmlToBibtex("<feed></feed>")).toBe("");
  });

  it("escapes LaTeX specials and decodes XML entities in the title", () => {
    const withSpecials = `<feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <id>http://arxiv.org/abs/2001.00001v1</id>
        <published>2020-01-01T00:00:00Z</published>
        <title>A &amp; B_C 50%</title>
        <author><name>Jane Doe</name></author>
      </entry></feed>`;
    const bib = arxivXmlToBibtex(withSpecials);
    expect(bib).toContain("A \\& B\\_C 50\\%");
    const p = required(parseEntry(bib));
    expect(p.fields.title).toBe("A \\& B\\_C 50\\%");
  });
});

describe("findKeyByDoi", () => {
  const bib = "@article{a2020, doi={10.1/AA}, title={x}}\n@book{b2019, title={y}}";
  it("finds an existing entry by DOI (case-insensitive)", () => {
    expect(findKeyByDoi(bib, "10.1/aa")).toBe("a2020");
  });
  it("returns null when the DOI is not present", () => {
    expect(findKeyByDoi(bib, "10.9/zz")).toBeNull();
  });
});

describe("parseCrossrefSearch item shapes", () => {
  it("returns no hits for text that is not JSON", () => {
    expect(parseCrossrefSearch("<html>rate limited</html>")).toEqual([]);
  });

  it("fills missing fields with empty values", () => {
    const json = JSON.stringify({
      message: {
        items: [
          {
            title: "Plain Title",
            author: [{ family: "Solo" }, { name: "The Consortium" }, { given: "Nameless" }],
            "container-title": "Proceedings X",
          },
          { title: [], "container-title": [] },
          {},
        ],
      },
    });
    expect(parseCrossrefSearch(json)).toEqual([
      {
        doi: null,
        title: "Plain Title",
        authors: ["Solo", "The Consortium"],
        year: null,
        venue: "Proceedings X",
        type: null,
      },
      { doi: null, title: "", authors: [], year: null, venue: null, type: null },
      { doi: null, title: "", authors: [], year: null, venue: null, type: null },
    ]);
  });
});

describe("arxivXmlToBibtex sparse entries", () => {
  it("keeps a published DOI", () => {
    const bib = arxivXmlToBibtex(`<feed><entry>
      <id>http://arxiv.org/abs/2101.00001v2</id>
      <title>T</title>
      <arxiv:doi>10.1000/pub</arxiv:doi>
    </entry></feed>`);
    expect(required(parseEntry(bib)).fields.doi).toBe("10.1000/pub");
  });

  it("falls back to a generic key when the entry has no id", () => {
    const bib = arxivXmlToBibtex("<feed><entry></entry></feed>");
    expect(bib.startsWith("@misc{arxiv,\n")).toBe(true);
    expect(required(parseEntry(bib)).fields).toMatchObject({ title: "", year: "", eprint: "" });
  });
});

describe("citation helpers on sparse input", () => {
  it("finds no key for an empty DOI", () => {
    expect(findKeyByDoi("@article{a, doi={10.1/a}}", "  ")).toBeNull();
  });

  it("detects old-style arXiv identifiers", () => {
    expect(detectInput("hep-th/9901001v2")).toEqual({ kind: "arxiv", value: "hep-th/9901001" });
    expect(detectInput("arXiv:math.GT/0309136")).toEqual({ kind: "arxiv", value: "math.GT/0309136" });
  });

  it("stops reading fields after a trailing comma", () => {
    expect(parseEntry("@misc{k, title = {T}, }")?.fields).toEqual({ title: "T" });
  });

  it("builds a key from whatever fields exist", () => {
    expect(generateCiteKey({}, new Set())).toBe("ref");
    expect(generateCiteKey({ author: "Jane Doe" }, new Set())).toBe("doe");
  });
});
